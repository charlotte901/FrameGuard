"""离线回归测试。始终使用临时数据库，不发送素材。"""

import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend import engine as e
from backend import main as api


class Rules(unittest.TestCase):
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

    def test_quality(self):
        result = e.detect(
            [],
            "black_start:0 black_end:1.6 silence_start: 2 silence_end: 7.5",
            e.rules(),
            7,
        )
        self.assertEqual([r["end"] for r in result], [1.6, 7])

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
        self.assertEqual(
            self.c.post(
                "/api/members",
                json={"name": "审核管理员", "password": "example-demo-password"},
            ).status_code,
            200,
        )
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

    def test_untrusted(self):
        self.assertEqual(
            self.c.get(
                self.path, headers={"Origin": "https://invalid.example"}
            ).status_code,
            403,
        )
        self.assertEqual(
            self.c.delete(self.path, headers={"X-FG-Token": "bad"}).status_code, 403
        )
        r = self.c.post(
            "/api/tasks",
            files={"file": ("bad.mp4", b"bad")},
            data={"title": "bad", "kind": "新闻资讯"},
        )
        self.assertEqual(r.status_code, 400)
        self.assertEqual(self.c.get("/api/media/check/source").status_code, 404)

    def test_incomplete(self):
        with api.db() as con:
            t = api.read(con, "check")
            t["info"]["incomplete"] = True
            api.save(con, t)
        self.assertEqual(
            self.act(2, "submit", decision="复核通过", note="通过").status_code, 409
        )
