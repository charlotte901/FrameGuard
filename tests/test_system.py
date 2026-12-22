"""离线回归测试。始终使用临时数据库，不发送素材。"""

import json
import os
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend import engine as e
from backend import main as api


class Rules(unittest.TestCase):
    def test_safety_persists_on_bad_output(self):
        batch = [[0, 2, "字幕", "开场"]]
        junk = {"choices": [{"message": {"content": "格式错误"}}]}
        with patch.object(e, "request", return_value=junk) as req:
            with self.assertRaises(RuntimeError):
                e.infer(batch, "新闻资讯")
        self.assertEqual(req.call_count, 2)
        for call in req.call_args_list:
            self.assertIn("safety_check", call.kwargs["json"])
        self.assertTrue(e.safety_on())

    def test_rejected_request_does_not_change_policy(self):
        batch = [[0, 2, "字幕", "开场"]]
        with patch.object(e, "request", side_effect=e.Rejected("image too large")):
            with self.assertRaisesRegex(RuntimeError, "image too large"):
                e.infer(batch, "广告宣传")
        self.assertTrue(e.safety_on())

    def test_cues(self):
        cues = e.subtitles("WEBVTT\n\n00:00.300 --> 00:04.000\n<b>全网最低</b>", 3)
        self.assertEqual(cues, [[0.3, 3, "字幕", "全网最低"]])
        self.assertEqual(e.detect(cues, "", e.rules(), 3)[0]["title"], "绝对化表述")
        with self.assertRaises(ValueError):
            e.subtitles("broken", 1)

    def test_shared_quotes(self):
        cue = "这里是全球最宜居的城市，没有之一。"
        hits = e.detect([[0, 4, "语音", cue]], "", e.rules(), 4)
        hits += [
            e.item(0, 1, "画面", title, "中", cue, "请核验", "DeepSeek")
            for title in ["绝对化用语", "标识存疑"]
        ]
        results = e.consolidate(hits)
        self.assertEqual(len(results), 2)
        self.assertIn("规则", results[0]["by"])
        self.assertEqual(results[1]["by"], "DeepSeek")

    def test_pii(self):
        """号码前后还有别的数字、用汉字读出、分段书写都要能找到；长串编号不误报。"""
        for text in (
            "订购热线 138 0013 8000，名额有限",
            "电话 13800138000 12 号楼",
            "拨打 138-0013-8000 100 元起",
            "一三八零零一三八零零零",
            "幺三八 零零幺三 八零零零",
            "身份证 11010119900307123X",
        ):
            self.assertTrue(e.pii(text), text)
        for text in ("2026 年 12 月 21 日", "订单 2026122100011380013800012", "全场 1299 元", "一三五不开放"):
            self.assertFalse(e.pii(text), text)

    def test_request_retry(self):
        """临时故障会重试；已发出却超时的不重发，避免重复计费。"""
        import httpx

        req = httpx.Request("POST", "https://example.invalid")
        busy, ok = httpx.Response(429, request=req), httpx.Response(200, json={"a": 1}, request=req)
        with patch.object(e, "RETRY_WAIT", 0):
            with patch.object(httpx, "post", side_effect=[busy, httpx.ConnectError("x"), ok]) as post:
                self.assertEqual(e.request("/x"), {"a": 1})
                self.assertEqual(post.call_count, 3)
            with patch.object(httpx, "post", return_value=busy) as post:
                with self.assertRaisesRegex(RuntimeError, "请求过于频繁"):
                    e.request("/x")
                self.assertEqual(post.call_count, 3)
            for once in (httpx.ReadTimeout("x"), httpx.Response(402, request=req)):
                with patch.object(httpx, "post", side_effect=[once]) as post:
                    with self.assertRaises(RuntimeError):
                        e.request("/x")
                    self.assertEqual(post.call_count, 1)

    def test_quality(self):
        result = e.detect(
            [],
            "black_start:0 black_end:1.6 silence_start: 2 silence_end: 7.5",
            e.rules(),
            7,
        )
        self.assertEqual([r["end"] for r in result], [1.6, 7])

    def test_rule_checks(self):
        log = "black_start:0 black_end:1.6 silence_start: 2 silence_end: 7.5"
        text = [[0, 4, "语音", "联系电话 138-0013-8000，全网最低"]]
        expected = sorted(r["title"] for r in e.detect(text, log, e.rules(), 8))
        # 内置规则顺序变化不影响检测方式
        shuffled = list(reversed(e.rules()))
        self.assertEqual(
            sorted(r["title"] for r in e.detect(text, log, shuffled, 8)), expected
        )
        # 旧版本保存的规则快照没有 check 字段，按固定编号识别
        legacy = [{k: v for k, v in r.items() if k != "check"} for r in e.rules()]
        self.assertEqual(
            sorted(r["title"] for r in e.detect(text, log, legacy, 8)), expected
        )
        self.assertIn("个人信息暴露", expected)
        self.assertIn("疑似黑场", expected)
        # 自定义规则即使编号与内置规则相同，也只做关键词匹配
        custom = dict(
            id="7", name="自定义", level="低", keywords="全网", tip="检查", builtin=False
        )
        hits = e.detect(text, log, [custom], 8)
        self.assertEqual([h["source"] for h in hits], ["语音"])

    def test_key_priority(self):
        with tempfile.TemporaryDirectory() as d:
            with patch.dict(os.environ, {"DEEPSEEK_API_KEY": "from-env"}):
                self.assertEqual(e.load_key(Path(d) / "key.dpapi"), "env")
            with patch.dict(
                os.environ, {"DEEPSEEK_API_KEY": "", "FG_KEY_FILE": ""}
            ):
                self.assertIsNone(e.load_key(Path(d) / "missing.dpapi"))

    def test_measure(self):
        log = (
            "black_start:4 black_end:6.5 lavfi.freezedetect.freeze_start: 4.1\n"
            "lavfi.freezedetect.freeze_end: 6.4 lavfi.freezedetect.freeze_start: 9\n"
            "silence_start: 12\n[Parsed_ebur128_1] Summary:\n  Integrated loudness:\n"
            "    I:         -31.4 LUFS\n  Loudness range:\n    LRA:         5.2 LU\n"
            "  True peak:\n    Peak:        -1.2 dBFS\n"
        )
        qc = e.measure(log, 15)
        # 与黑场重合的静止画面不重复报冻结帧；片尾未结束的区间截到片尾
        self.assertEqual(qc["freeze"], [[9.0, 15]])
        self.assertEqual(qc["silence"], [[12.0, 15]])
        self.assertEqual((qc["loudness"], qc["lra"], qc["truePeak"]), (-31.4, 5.2, -1.2))
        self.assertFalse(qc["loudnessOk"])
        self.assertFalse(qc["truePeakOk"])
        titles = [h["title"] for h in e.detect([], qc, e.rules(), 15)]
        for name in ["疑似黑场", "疑似冻结帧", "长时静音", "响度不符合标准", "真峰值超标"]:
            self.assertIn(name, titles)
        # 静帧与静音重合时更像信号中断，提高一级；整片无声的素材不提级
        level = lambda q, d: next(h for h in e.detect([], q, e.rules(), d) if h["title"] == "疑似冻结帧")
        self.assertEqual(level(qc, 15)["level"], "中")
        self.assertIn("没有声音", level(qc, 15)["evidence"])
        self.assertEqual(level(qc | dict(silence=[[0, 15]]), 15)["level"], "低")
        self.assertEqual(level(qc | dict(silence=[]), 15)["level"], "低")
        quiet = e.measure("Summary:\n I: -70.0 LUFS\n Peak: -inf dBFS", 5)
        self.assertIsNone(quiet["loudnessOk"])

    def test_aigc_label(self):
        fields = {"Label": "1", "ContentProducer": "p", "ProduceID": "x"}
        self.assertEqual(e.label_object(json.dumps(fields))["ContentProducer"], "p")
        self.assertEqual(e.label_object(json.dumps({"AIGC": fields}))["ProduceID"], "x")
        self.assertIsNone(e.label_object('{"Label": "1"}'))
        self.assertIsNone(e.label_object("AIGC"))
        texts = [
            [0, 1, "字幕", "本片部分画面由 AI 生成"],
            [1, 2, "语音", "以下内容使用人工智能技术合成"],
            [2, 3, "字幕", "AI 行业发展综述"],
        ]
        self.assertEqual(len(e.explicit_labels(texts)), 2)
        status = e.aigc_status(e.label_object(json.dumps(fields)), [], "local")
        self.assertEqual(status["status"], "缺少显式标识")
        hit = e.detect([], "", e.rules(), 30, status)
        self.assertEqual([h["title"] for h in hit], ["AIGC 显式标识缺失"])
        self.assertEqual(hit[0]["end"], 5)

    def test_demo_local(self):
        with tempfile.TemporaryDirectory() as d:
            folder = Path(d)
            subs = e.demo(folder)
            self.assertEqual(e.read_label(folder / "source")["ProduceID"], "demo-0001")
            task = dict(mode="local", kind=e.DEMO_KIND, subtitles=subs, rules=e.rules())
            with patch.dict(os.environ, {"DEEPSEEK_API_KEY": ""}):
                result = e.analyze(folder, task, lambda *a: None)
        info = result["info"]
        self.assertEqual((info["mode"], info["aiBatches"]), ("local", 0))
        self.assertFalse(info["qc"]["loudnessOk"])
        self.assertEqual(info["aigc"]["status"], "缺少显式标识")
        self.assertEqual((len(info["qc"]["freeze"]), info["qc"]["still"]), (1, []))
        titles = {r["title"] for r in result["risks"]}
        expected = {
            "响度不符合标准", "AIGC 显式标识缺失", "绝对化表述", "疑似黑场",
            "夸大功效承诺", "疑似冻结帧", "个人信息暴露", "长时静音", "信息来源存疑",
        }
        self.assertEqual(titles, expected)

    def test_cloud_pipeline(self):
        """云端模式全流程：语音转写、分组研判、显式标识识别，DeepSeek 接口用桩替代。"""
        calls = []

        def fake(path, **kw):
            calls.append(path)
            if path == "/v1/tools/asr":
                return {"text": "本节目部分画面由人工智能生成"}
            batch = kw["json"]["messages"][1]["content"]
            self.assertEqual(kw["json"]["safety_check"], {"level": "high"})
            self.assertTrue(any(b["type"] == "image_url" for b in batch))
            risk = {"ref": 0, "reason":"示例依据", "title": "夸大宣传", "level": "中", "evidence": "x", "tip": "改"}
            return {"choices": [{"message": {"content": json.dumps({"risks": [risk], "aigc": []})}}]}

        with tempfile.TemporaryDirectory() as d:
            folder = Path(d)
            subs = e.demo(folder)
            task = dict(mode="cloud", kind=e.DEMO_KIND, subtitles=subs, rules=e.rules())
            with patch.dict(os.environ, {"DEEPSEEK_API_KEY": "test-only"}), patch.object(
                e, "request", side_effect=fake
            ):
                result = e.analyze(folder, task, lambda *a: None)
        info = result["info"]
        self.assertEqual(calls.count("/v1/tools/asr"), 2)  # 24 秒音轨按 15 秒分段
        self.assertEqual(info["aiBatches"], info["batches"])
        self.assertFalse(info["incomplete"])
        self.assertEqual(info["aigc"]["status"], "标识齐全")
        titles = {r["title"] for r in result["risks"]}
        self.assertNotIn("AIGC 显式标识缺失", titles)
        self.assertIn("夸大宣传", titles)

    def test_cloud_requires_key(self):
        with tempfile.TemporaryDirectory() as d, patch.dict(
            os.environ, {"DEEPSEEK_API_KEY": ""}
        ):
            with self.assertRaises(ValueError):
                e.analyze(Path(d), {"mode": "cloud"}, lambda *a: None)

    def test_safety_refusal(self):
        frame = Path(tempfile.mkstemp(suffix=".jpg")[1])
        self.addCleanup(frame.unlink)
        frame.write_bytes(b"\xff\xd8\xff")
        batch = [
            [0, 2, "字幕", "开场"],
            [0, 3, "画面", frame],
            [2, 4, "字幕", "结尾"],
        ]
        refused = {
            "choices": [
                {
                    "finish_reason": "content_filter",
                    "message": {
                        "content": "",
                        "refusal": "The following images were blocked by content moderation: messages.1.content.3",
                    },
                }
            ]
        }
        ok = {"choices": [{"message": {"content": '{"risks":[],"aigc":[0]}'}}]}
        with patch.object(e, "request", side_effect=[refused, ok]) as req:
            risks, labels, complete = e.infer(batch, "广告宣传")
        self.assertFalse(complete)  # 被拦截画面未经分析，必须标为不完整
        self.assertEqual([(r["title"], r["start"], r["by"]) for r in risks],
                         [("云端安全审核拦截", 0, "DeepSeek 安全审核")])
        retried = req.call_args_list[1].kwargs["json"]
        self.assertEqual(len(retried["messages"][1]["content"]), 4)
        self.assertEqual(retried["safety_check"], {"level": "high"})
        self.assertEqual(labels, [])  # aigc 只接受画面证据
        with patch.object(e, "request", side_effect=e.Blocked("x")):
            risks, _, complete = e.infer(batch, "广告宣传")
        self.assertFalse(complete)
        self.assertEqual((risks[0]["start"], risks[0]["end"]), (0, 4))

    def test_model_labels(self):
        frame = Path("f.jpg")
        risks, labels = e.parse(
            '{"risks":[{"ref":1,"title":"夸大宣传","level":"中","evidence":"画面","tip":"改"}],"aigc":[1,0,9]}',
            [[0, 1, "字幕", "文字"], [1, 2, "画面", frame]],
        )
        self.assertEqual(risks[0]["evidence"], "画面")
        self.assertEqual(labels, [[1, 2, "画面", "抽样画面中可见生成合成内容提示"]])

    def test_bad_model_output(self):
        with patch.object(
            e, "request", return_value={"choices": [{"message": {"content": "{}"}}]}
        ):
            with self.assertRaises(RuntimeError):
                e.infer([], "专题纪录")

    def test_movie(self):
        with tempfile.TemporaryDirectory() as d:
            folder = Path(d)
            e.run(
                [
                    "-f",
                    "lavfi",
                    "-i",
                    "color=black:size=320x240:duration=2",
                    "-f",
                    "mp4",
                    folder / "source",
                ]
            )
            info = e.normalize(folder, folder / "source")
            pcm, log = e.extract(folder, info)
            self.assertFalse(pcm)
            self.assertTrue((folder / "f01.jpg").exists())
            self.assertIn("black_start:", log)


class Review(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        for m in [
            patch.object(api, "DATA", Path(tmp.name)),
            patch.object(api, "SITE", ""),
            patch.dict(
                os.environ, {"FG_ADMIN_PASSWORD": "", "DEEPSEEK_API_KEY": "test-only"}
            ),
        ]:
            m.start()
            self.addCleanup(m.stop)
        self.c = TestClient(api.app)
        self.c.__enter__()
        self.addCleanup(self.c.__exit__, None, None, None)
        self.c.headers.update(
            {
                "Origin": api.ORIGINS[0],
                "X-FG-Token": self.c.get("/api/status").json()["token"],
            }
        )
        # 每个用例都从“第一个人注册成为管理员”开始
        self.addCleanup(api.ATTEMPTS.clear)
        self.boss = dict(name=api.ADMIN, password="example-demo-password")
        self.c.post("/api/register", json=self.boss)
        self.path = "/api/tasks/check"
        t = api.base("check", "测试", "新闻资讯", "cloud", e.rules())
        t.update(info={"duration": 7}, status="待复核")
        with api.db() as con:
            api.save(con, t)

    def act(self, v, act, **kw):
        return self.c.patch(self.path, json=dict(version=v, action=act, **kw))

    def test_state_machine(self):
        self.assertEqual(
            self.act(1, "mark", start=4, end=10, title="错误", note="测试").status_code,
            400,
        )
        mark = self.act(
            1, "mark", start=1, end=3, title="疑点", note="画面", actor="伪造名称"
        )
        self.assertEqual(mark.status_code, 200)
        self.assertEqual(mark.json()["events"][-1]["actor"], api.ADMIN)
        self.assertEqual(
            self.act(2, "submit", decision="复核通过", note="已通看").status_code, 409
        )
        rid = mark.json()["risks"][0]["id"]
        self.assertEqual(
            self.act(1, "resolve", risk=rid, decision="排除风险").status_code, 409
        )
        self.assertEqual(
            self.act(2, "resolve", risk=rid, decision="确认风险").status_code, 200
        )
        self.assertEqual(
            self.act(3, "submit", decision="复核通过", note="确认").status_code, 409
        )
        self.assertEqual(
            self.act(3, "submit", decision="提请复审", note="另请核对").json()[
                "status"
            ],
            "待复核",
        )
        self.assertEqual(
            self.act(4, "submit", decision="退回修改", note="修改并重审").json()[
                "status"
            ],
            "已归档",
        )
        self.assertEqual(
            self.act(5, "resolve", risk=rid, decision="排除风险").status_code, 409
        )

    def test_access(self):
        user = dict(name="编辑一", password="editor-test-password", role="编辑")
        self.assertEqual(self.c.post("/api/members", json=user).status_code, 200)
        self.c.post("/api/logout")
        self.assertEqual(self.c.get(self.path).status_code, 401)
        self.assertEqual(self.c.post("/api/login", json=user).status_code, 200)
        self.assertEqual(self.c.get("/api/members").status_code, 403)
        self.assertEqual(
            self.act(1, "submit", decision="复核通过", note="已看").status_code, 403
        )
        self.assertEqual(self.c.get(self.path).status_code, 200)

    def team(self):
        user = dict(name="审核一", password="reviewer-password", role="审核员")
        self.c.post("/api/members", json=user)
        return user

    def test_register(self):
        """第一个人成为管理员；之后的人在通过前进不来，角色由管理员决定。"""
        with api.db() as con:
            con.execute("DELETE FROM members")
        self.c.cookies.clear()
        s = self.c.get("/api/status").json()
        self.assertEqual((s["first"], s["user"]), (True, None))
        self.assertEqual(self.c.get("/api/tasks").status_code, 401)

        def join(**kw):
            return self.c.post("/api/register", json=dict(password="p" * 10, **kw))

        for name in (" ", "..", "a/b", "零\u200b宽"):
            self.assertEqual(join(name=name).status_code, 400, repr(name))
        short = self.c.post("/api/register", json=dict(name="台长", password="short"))
        self.assertEqual(short.json()["detail"], "密码至少需要 10 位")
        self.assertEqual(join(name=" 台长 ").json(), {"pending": False})
        s = self.c.get("/api/status").json()
        self.assertEqual((s["first"], s["user"]), (False, {"name": "台长", "role": "管理员"}))

        self.c.post("/api/logout")
        self.assertEqual(join(name="台长").status_code, 409)
        self.assertEqual(join(name="系统").status_code, 409)
        self.assertEqual(join(name="小周", role="管理员").status_code, 422)
        api.ATTEMPTS.clear()
        self.assertEqual(join(name="小周", role="审核员").json(), {"pending": True})
        self.assertEqual(join(name="小周").status_code, 409)
        self.assertEqual(join(name="小吴").json(), {"pending": True})
        self.assertEqual(self.c.get("/api/tasks").status_code, 401)
        zhou = dict(name="小周", password="p" * 10)
        self.assertEqual(self.c.post("/api/login", json=zhou).status_code, 403)
        self.assertEqual(self.c.post("/api/login", json=dict(zhou, password="wrong")).status_code, 401)
        self.assertEqual(self.c.get("/api/status").json()["applicants"], 0)

        self.c.post("/api/login", json=dict(name="台长", password="p" * 10))
        self.assertEqual(self.c.get("/api/status").json()["applicants"], 2)
        self.assertIn(dict(name="小周", role="审核员", pending=True), self.c.get("/api/members").json())
        path = "/api/members/小周/approve"
        self.assertEqual(self.c.post(path, json=dict(role="管理员")).status_code, 422)
        self.assertEqual(self.c.post(path, json=dict(role="编辑")).status_code, 200)
        self.assertEqual(self.c.post(path, json=dict(role="编辑")).status_code, 404)
        self.c.delete("/api/members/小吴")
        self.assertEqual(self.c.get("/api/status").json()["applicants"], 0)

        self.c.post("/api/logout")
        self.assertEqual(self.c.post("/api/login", json=dict(zhou, name=" 小周 ")).status_code, 200)
        self.assertEqual(self.c.get("/api/status").json()["user"], {"name": "小周", "role": "编辑"})
        self.assertEqual(self.c.post("/api/members/x/approve", json=dict(role="编辑")).status_code, 403)
        self.c.post("/api/logout")
        self.assertEqual(self.c.post("/api/login", json=dict(name="小吴", password="p" * 10)).status_code, 401)

    def test_register_limits(self):
        self.c.post("/api/logout")
        body = dict(password="p" * 10)
        codes = [
            self.c.post("/api/register", json=dict(body, name=f"申请{i}")).status_code
            for i in range(11)
        ]
        self.assertEqual((codes[0], codes[-1]), (200, 429))
        api.ATTEMPTS.clear()
        with patch.object(api, "WAITING", 5):
            r = self.c.post("/api/register", json=dict(body, name="又一个"))
        self.assertEqual((r.status_code, r.json()["detail"]), (429, "待通过的申请太多，请联系管理员"))

    def test_login_throttle(self):
        user = self.team()
        self.c.post("/api/logout")
        wrong = dict(name="审核一", password="not-the-password")
        codes = [self.c.post("/api/login", json=wrong).status_code for _ in range(12)]
        self.assertEqual(codes[-1], 429)
        # 同一来源的其他成员不受影响
        admin = dict(name="审核管理员", password="example-demo-password")
        self.assertEqual(self.c.post("/api/login", json=admin).status_code, 200)
        self.assertEqual(self.c.post("/api/login", json=user).status_code, 429)

    def test_password_change(self):
        user = self.team()
        self.c.post("/api/logout")
        self.c.post("/api/login", json=user)
        bad = self.c.post(
            "/api/password", json=dict(current="wrong-password", password="x" * 12)
        )
        self.assertEqual(bad.status_code, 400)
        short = self.c.post(
            "/api/password", json=dict(current=user["password"], password="short")
        )
        self.assertEqual(short.json()["detail"], "密码至少需要 10 位")
        ok = self.c.post(
            "/api/password",
            json=dict(current=user["password"], password="brand-new-password"),
        )
        self.assertEqual(ok.status_code, 200)
        self.assertEqual(self.c.get(self.path).status_code, 200)
        self.c.post("/api/logout")
        self.assertEqual(self.c.post("/api/login", json=user).status_code, 401)
        user["password"] = "brand-new-password"
        self.assertEqual(self.c.post("/api/login", json=user).status_code, 200)
        # 非管理员不能重置他人密码
        self.assertEqual(
            self.c.post(
                "/api/members/审核管理员/password", json={"password": "y" * 12}
            ).status_code,
            403,
        )

    def test_admin_reset(self):
        user = self.team()
        self.c.post("/api/logout")
        self.c.post("/api/login", json=user)
        reviewer = self.c.cookies.get(api.COOKIE)
        self.c.post("/api/logout")
        admin = dict(name="审核管理员", password="example-demo-password")
        self.c.post("/api/login", json=admin)
        self.assertEqual(
            self.c.post("/api/members/无此人/password", json={"password": "z" * 12})
            .status_code,
            404,
        )
        r = self.c.post("/api/members/审核一/password", json={"password": "z" * 12})
        self.assertEqual(r.status_code, 200)
        # 被重置成员的旧会话失效
        self.assertNotIn(reviewer, api.SESSIONS)
        self.c.post("/api/logout")
        user["password"] = "z" * 12
        self.assertEqual(self.c.post("/api/login", json=user).status_code, 200)

    def wait(self, tid, timeout=60):
        end = time.time() + timeout
        while time.time() < end:
            t = self.c.get("/api/tasks/" + tid).json()
            if t["status"] not in ("排队中", "初筛中"):
                return t
            time.sleep(0.3)
        self.fail("初筛超时")

    def test_demo_and_events(self):
        with patch.dict(os.environ, {"DEEPSEEK_API_KEY": ""}):
            self.assertEqual(self.c.post("/api/demo", json={"mode": "cloud"}).status_code, 503)
            r = self.c.post("/api/demo", json={"mode": "local"})
            self.assertEqual(r.status_code, 202)
            tid = r.json()["id"]
            t = self.wait(tid)
        self.assertEqual(t["status"], "待复核", t["stage"])
        self.assertEqual(t["mode"], "local")
        self.assertGreaterEqual(len(t["risks"]), 9)
        row = next(x for x in self.c.get("/api/tasks").json() if x["id"] == tid)
        self.assertEqual(
            (row["high"], row["mid"], row["low"], row["total"]), (3, 3, 3, 9)
        )
        self.assertEqual((row["aigc"], row["loudnessOk"]), ("缺少显式标识", False))
        self.assertEqual((len(row["marks"]), row["frames"]), (9, 14))
        self.assertIn([10.8, 13.0, "高", False, False], row["marks"])
        self.assertEqual(self.c.get(f"/api/media/{tid}/video.mp4").status_code, 200)
        with patch.object(api, "STREAM_SECONDS", 1):
            with self.c.stream(
                "GET", "/api/events", headers={"Last-Event-ID": "0"}
            ) as res:
                self.assertEqual(res.headers["content-type"].split(";")[0], "text/event-stream")
                body = "".join(res.iter_text())
        events = [json.loads(x[6:]) for x in body.splitlines() if x.startswith("data: ")]
        mine = [x for x in events if x["id"] == tid]
        self.assertEqual(mine[-1]["status"], "待复核")
        self.assertEqual([x["percent"] for x in mine if x["status"] == "初筛中"][:1], [8])
        self.assertTrue(body.startswith("retry: 3000"))
        # 重新初筛沿用本地模式，无需密钥
        with patch.dict(os.environ, {"DEEPSEEK_API_KEY": ""}):
            child = self.c.post(f"/api/tasks/{tid}/retry").json()
            self.assertEqual((child["mode"], child["parent"]), ("local", tid))
            self.wait(child["id"])

    def test_local_upload(self):
        with tempfile.TemporaryDirectory() as d:
            e.run(["-f", "lavfi", "-i", "testsrc2=size=320x240:duration=2", "-f", "mp4", Path(d) / "a.mp4"])
            data = (Path(d) / "a.mp4").read_bytes()
        with patch.dict(os.environ, {"DEEPSEEK_API_KEY": ""}):
            form = {"title": "本地", "kind": "新闻资讯"}
            r = self.c.post("/api/tasks", files={"file": ("a.mp4", data)}, data=form)
            self.assertEqual(r.status_code, 503)
            r = self.c.post("/api/tasks", files={"file": ("a.mp4", data)}, data=dict(form, mode="local"))
            self.assertEqual(r.status_code, 202)
            t = self.wait(r.json()["id"])
        self.assertEqual(t["status"], "待复核", t["stage"])
        self.assertEqual(t["info"]["aigc"]["status"], "未检测到标识")

    def test_stats(self):
        mark = dict(start=1, end=2, title="疑点", note="画面")
        self.assertEqual(len(self.act(1, "mark", **mark).json()["risks"]), 1)
        second = self.act(2, "mark", **dict(mark, start=3, end=4)).json()
        a, b = [r["id"] for r in second["risks"]]
        self.act(3, "resolve", risk=a, decision="确认风险")
        self.act(4, "resolve", risk=b, decision="排除风险")
        s = self.c.get("/api/stats").json()
        self.assertEqual(s["tasks"], 1)
        self.assertEqual(s["engines"]["人工标注"], dict(total=2, confirmed=1, excluded=1, precision=0.5, decided=2))
        self.assertEqual(s["dimensions"].get("人工标注"), 2)
        self.assertEqual(s["levels"]["中"], 2)

    def test_key_settings(self):
        with patch.dict(os.environ, {"DEEPSEEK_API_KEY": ""}):
            self.assertFalse(self.c.get("/api/settings/key").json()["configured"])
            with patch.object(e, "balance", side_effect=ValueError("密钥无效")):
                r = self.c.post("/api/settings/key", json={"key": "sk-wrong-key-123"})
                self.assertEqual(r.status_code, 400)
                self.assertEqual(os.environ["DEEPSEEK_API_KEY"], "")
            with patch.object(e, "balance", side_effect=RuntimeError("无法连接 DeepSeek")):
                self.assertEqual(
                    self.c.post("/api/settings/key", json={"key": "sk-offline-123"}).status_code, 502
                )
            self.assertEqual(
                self.c.post("/api/settings/key", json={"key": "sk bad key"}).status_code, 400
            )
            with patch.object(e, "balance", return_value=(True, "12.50 CNY")) as bal:
                r = self.c.post("/api/settings/key", json={"key": " sk-good-key-abcd "})
            body = r.json()
            self.assertEqual(r.status_code, 200)
            bal.assert_called_once_with("sk-good-key-abcd")
            self.assertEqual((body["configured"], body["tail"], body["balance"]), (True, "abcd", "12.50 CNY"))
            self.assertNotIn("sk-good-key-abcd", r.text)
            self.assertEqual(os.environ["DEEPSEEK_API_KEY"], "sk-good-key-abcd")
            self.assertTrue(self.c.get("/api/status").json()["configured"])
            # 非管理员不能读写密钥
            user = dict(name="审核二", password="reviewer-password", role="审核员")
            self.c.post("/api/members", json=user)
            self.c.post("/api/logout")
            self.c.post("/api/login", json=user)
            self.assertEqual(self.c.get("/api/settings/key").status_code, 403)
            self.assertEqual(self.c.post("/api/settings/key", json={"key": "sk-x-12345678"}).status_code, 403)
            self.c.post("/api/logout")
            self.c.post("/api/login", json=dict(name="审核管理员", password="example-demo-password"))
            self.assertFalse(self.c.delete("/api/settings/key").json()["configured"])
            self.assertNotIn("DEEPSEEK_API_KEY", os.environ)

    def test_rule_migration(self):
        old = [{k: v for k, v in r.items() if k != "check"} for r in e.rules()[:9]]
        with api.db() as con:
            api.store_rules(con, old)
            api.migrate_rules(con)
            rows = api.current_rules(con)
        self.assertEqual(len(rows), len(e.rules()))
        self.assertTrue(all(r["check"] for r in rows))

    def test_rules(self):
        r = self.c.post(
            "/api/rules",
            json=dict(name="测试", level="低", keywords="可能|预计", tip="检查"),
        )
        rid = r.json()[-1]["id"]
        self.assertFalse(
            self.c.patch("/api/rules/" + rid + "?enabled=false").json()[-1]["enabled"]
        )
        self.assertEqual(len(self.c.get(self.path).json()["rules"]), len(e.rules()))
        self.assertEqual(len(self.c.delete("/api/rules/" + rid).json()), len(e.rules()))

    def test_rule_input(self):
        rule = dict(name="测试词", keywords="特效、速效，神效 | 奇效", level="中", tip="核对依据")
        self.assertEqual(self.c.post("/api/rules", json=rule).json()[-1]["keywords"], "特效|速效|神效|奇效")
        self.assertIn("已有名为", self.c.post("/api/rules", json=rule).json()["detail"])
        blank = dict(rule, name="空", keywords="、，|")
        self.assertIn("至少一个", self.c.post("/api/rules", json=blank).json()["detail"])

    def test_untrusted(self):
        self.assertEqual(
            self.c.get(
                self.path, headers={"Origin": "https://invalid.example"}
            ).status_code,
            403,
        )
        self.assertEqual(
            self.c.delete(self.path, headers={"X-FG-Token": "bad"}).json()["code"], "stale"
        )
        r = self.c.post(
            "/api/tasks",
            files={"file": ("bad.mp4", b"bad")},
            data={"title": "bad", "kind": "新闻资讯"},
        )
        self.assertEqual(r.status_code, 400)
        self.assertEqual(self.c.get("/api/media/check/source").status_code, 404)

    def test_escalation(self):
        """提请复审的人不能自己给出结论，要换人；管理员不受限，避免一个人时卡住。"""
        user = self.team()
        self.c.post("/api/logout")
        self.c.post("/api/login", json=user)
        self.assertEqual(self.act(1, "submit", decision="提请复审", note="拿不准").status_code, 200)
        r = self.act(2, "submit", decision="复核通过", note="通过")
        self.assertEqual((r.status_code, "其他审核员" in r.json()["detail"]), (409, True))
        self.c.post("/api/logout")
        self.c.post("/api/login", json=self.boss)
        r = self.act(2, "submit", decision="复核通过", note="可以播出")
        self.assertEqual(r.json()["events"][-1]["action"], "提交结论：复核通过，可以播出")

    def test_role_change(self):
        user = self.team()
        path = "/api/members/审核一"
        self.assertEqual(self.c.patch(path, json=dict(role="编辑")).status_code, 200)
        self.assertEqual(self.c.patch("/api/members/" + api.ADMIN, json=dict(role="编辑")).status_code, 404)
        self.c.post("/api/logout")
        self.c.post("/api/login", json=user)
        self.assertEqual(self.act(1, "submit", decision="提请复审", note="x").status_code, 403)
        self.assertEqual(self.c.patch(path, json=dict(role="审核员")).status_code, 403)

    def test_ask_reason(self):
        with api.db() as con:
            t = api.read(con, "check")
            api.save(con, t)
        q = dict(question="有什么问题")
        with patch.object(e, "consult", side_effect=RuntimeError("余额不足")):
            r = self.c.post(self.path + "/ask", json=q)
        self.assertEqual((r.status_code, r.json()["detail"]), (502, "没有得到回答：余额不足。"))
        with patch.object(e, "consult", side_effect=KeyError("choices")), self.assertLogs("frameguard"):
            r = self.c.post(self.path + "/ask", json=q)
        self.assertEqual(r.json()["detail"], "没有得到回答：请稍后重试。")

    def test_process_failure(self):
        """说得清的原因给用户看，说不清的写日志，两种都不能卡在初筛中。"""
        with api.db() as con:
            api.save(con, api.base("bad", "测试", "新闻资讯", "local", e.rules()))
        for error, text in (
            (e.Problem("无法解码视频"), "无法解码视频"),
            (ValueError("invalid json"), "处理出错"),
            (OSError("disk full"), "处理出错"),
        ):
            with patch.object(e, "analyze", side_effect=error):
                if isinstance(error, e.Problem):
                    api.process("bad")
                else:
                    with self.assertLogs("frameguard", "ERROR"):
                        api.process("bad")
            t = self.c.get("/api/tasks/bad").json()
            self.assertEqual((t["status"], t["stage"].startswith(text)), ("失败", True))
        # 文件夹已不在时仍能删除记录
        self.assertEqual(self.c.delete("/api/tasks/bad").status_code, 200)
        self.assertEqual(self.c.get("/api/tasks/bad").status_code, 404)

    def test_media_cache(self):
        tid = "a" * 32
        (api.DATA / tid).mkdir()
        (api.DATA / tid / "f01.jpg").write_bytes(b"jpg")
        url = f"/api/media/{tid}/f01.jpg"
        r = self.c.get(url)
        self.assertEqual((r.status_code, r.headers["cache-control"]), (200, "private, no-cache"))
        again = {"If-None-Match": r.headers["etag"]}
        self.assertEqual(self.c.get(url, headers=again).status_code, 304)
        self.c.post("/api/logout")
        self.assertEqual(self.c.get(url, headers=again).status_code, 401)

    def test_incomplete(self):
        with api.db() as con:
            t = api.read(con, "check")
            t["info"]["incomplete"] = True
            api.save(con, t)
        self.assertEqual(
            self.act(2, "submit", decision="复核通过", note="通过").status_code, 409
        )
