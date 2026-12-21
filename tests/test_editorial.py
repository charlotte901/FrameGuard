"""No live API, customer data or credentials are needed for these tests."""

import json
import unittest
from pathlib import Path
from unittest.mock import patch

from backend import editorial as ed
from backend import engine as e
from backend import evaluation


class EditorialTests(unittest.TestCase):
    def setUp(self):
        self.batch = [
            [1, 5, "字幕", "请警惕稳赚不赔的骗局。"],
            [2, 3, "画面", Path("frame.jpg")],
        ]
        self.hit = e.detect(self.batch[:1], "", e.rules(), 6)[0]
        self.req = ed.candidates([self.hit])
        self.note = dict(
            ref=0, title="投资收益承诺", verdict="警示引用", reason="警惕骗局"
        )
        self.answer = dict(
            ref=0,
            title="投资收益承诺",
            level="高",
            reason="存在营销行为",
            evidence="模型引文",
            tip="回听原声",
            related=[1],
        )

    def notes(self):
        return ed.read_context({"contexts": [self.note]}, self.batch, self.req)

    def test_dimensions(self):
        self.assertEqual(len(set(ed.DIMENSIONS)), 8)
        self.assertEqual(self.hit["dimension"], "广告与商业宣传")
        self.assertIn("稳赚不赔", self.hit["reason"])
        self.assertEqual(
            e.detect([], "black_start:0 black_end:3", e.rules(), 5)[0]["dimension"],
            "技术质检",
        )

    def test_direct_evidence_over_model_quote(self):
        out, _ = e.parse(json.dumps({"risks": [self.answer]}), self.batch, self.req, [])
        self.assertEqual(out[0]["evidence"], self.batch[0][3])
        self.assertEqual(out[0]["related"][0]["start"], 2)
        self.assertEqual(out[0]["reason"], "存在营销行为")
        self.assertEqual(out[0]["dimension"], "广告与商业宣传")

    def test_invalid_refs_and_reasons(self):
        for bad in [
            dict(related=[2]),
            dict(ref=True),
            dict(reason=""),
            dict(related=[-1]),
            dict(related=[False]),
        ]:
            with self.assertRaises(ValueError):
                e.parse(json.dumps({"risks": [self.answer | bad]}), self.batch, {}, [])

    def test_advisory_keeps_human_gate(self):
        self.assertEqual(ed.apply_context([self.hit], [], self.notes(), False), 1)
        self.assertEqual(
            [self.hit[k] for k in ("decision", "originalLevel", "level")],
            ["待复核", "高", "低"],
        )

    def test_conflicting_or_incomplete_not_demoted(self):
        for m, n, incomplete in [
            ([self.hit], self.notes(), False),
            ([], self.notes(), True),
            ([], self.notes() * 2, False),
        ]:
            hit = self.hit.copy()
            self.assertEqual(ed.apply_context([hit], m, n, incomplete), 0)
            self.assertEqual(hit["level"], "高")
            self.assertFalse(hit.get("advisory"))

    def test_context_hallucinations_not_bound_to_other_refs(self):
        for bad in [
            dict(title="其他"),
            dict(ref=7),
            dict(ref=True),
            dict(ref=1),
            dict(reason=""),
            dict(verdict="通过"),
        ]:
            self.assertEqual(
                ed.read_context({"contexts": [self.note | bad]}, self.batch, self.req),
                [],
            )

    def test_no_demotion_on_unquoted_promises(self):
        hit = e.detect([[0, 2, "语音", "保证收益"]], "", e.rules(), 3)[0]
        notes = [(next(iter(ed.candidates([hit]))), hit["title"], "警示引用", "提醒")]
        self.assertEqual(ed.apply_context([hit], [], notes, False), 0)
        self.assertEqual(hit["context"], "存疑")

    def test_pii_never_enters_context_demotion(self):
        hit = e.detect(
            [[0, 2, "字幕", "警惕骗局，电话 138-0013-8000"]], "", e.rules(), 3
        )[0]
        self.assertEqual(ed.candidates([hit]), {})

    def test_subtitle_number_must_exist(self):
        row = dict(
            title="音画信息矛盾",
            source="语音",
            reason="核实数字",
            level="高",
            evidence="30人",
            related=[dict(source="字幕", start=1, end=2, text="1300人")],
            start=0,
            end=3,
        )
        ed.cross_check(
            row, dict(compare=dict(speech="30", visual="300", subject="人数"))
        )
        self.assertTrue(row["needsEvidence"])

    def test_number_comparison(self):
        row = dict(
            title="音画信息矛盾",
            source="语音",
            reason="数量不同",
            level="高",
            evidence="参加者30人",
            related=[dict(source="画面", start=1, end=2)],
            start=0,
            end=4,
        )
        for a, b, valid in [
            ("30", "300", True),
            ("30", "30", False),
            ("3", "300", False),
            ("30", "不详", False),
            ("30", "30.0", False),
        ]:
            hit = row.copy()
            ed.cross_check(hit, dict(compare=dict(speech=a, visual=b, subject="人数")))
            self.assertEqual("comparison" in hit, valid)
            self.assertEqual(hit["level"], "高" if valid else "低")
        hit = row | {"related": []}
        ed.cross_check(hit, {})
        self.assertTrue(hit["needsEvidence"])

    def test_no_key_passed_to_ffmpeg(self):
        with (
            patch.dict(e.os.environ, DEEPSEEK_API_KEY="dummy"),
            patch.object(e.subprocess, "run") as runner,
        ):
            runner.return_value.returncode = 0
            e.run(["-version"])
            self.assertNotIn("DEEPSEEK_API_KEY", runner.call_args.kwargs["env"])

    def test_rule_ai_merge_retains_explanation(self):
        result, _ = e.parse(
            json.dumps({"risks": [self.answer]}), self.batch, self.req, []
        )
        hits = e.consolidate([self.hit] + result)
        self.assertEqual(len(hits), 1)
        self.assertEqual(hits[0]["ruleId"], "3")
        self.assertEqual(len(hits[0]["related"]), 1)
        self.assertEqual(hits[0]["reason"], "存在营销行为")


class EvaluationTests(unittest.TestCase):
    def setUp(self):
        self.label = dict(
            task="s1",
            name="实验",
            id="T",
            kind="新闻资讯",
            target="矛盾",
            positive=1,
            start=1,
            end=3,
        )
        risk = dict(start=0, end=2, title="矛盾", source="语音", level="高")
        self.sample = dict(
            id="s1",
            kind="新闻资讯",
            status="已归档",
            mode="cloud",
            risks=[risk],
            info={"processingSeconds": 2},
        )

    def test_empty_denominators(self):
        e = evaluation.evaluate([self.label], [])
        self.assertEqual(e["valid"], 0)
        self.assertIsNone(e["all"]["recall"])

    def test_counting_rules(self):
        rows = [
            self.sample,
            self.sample
            | dict(id="s2", risks=[self.sample["risks"][0] | dict(level="低")]),
        ]
        labels = [self.label, self.label | dict(task="s2", positive=0)]
        e = evaluation.evaluate(labels, rows)
        self.assertEqual(e["priority"]["tp"], 1)
        self.assertEqual(e["priority"]["fp"], 0)
        self.assertEqual(e["all"]["fp"], 1)
        self.assertEqual(e["all"]["startError"], 1)
        self.assertEqual(e["all"]["precision"], 0.5)

    def test_exclude_incomplete_and_manual(self):
        self.sample["info"]["incomplete"] = True
        self.assertEqual(evaluation.evaluate([self.label], [self.sample])["valid"], 0)
        self.sample["info"]["incomplete"] = False
        self.sample["risks"][0]["source"] = "人工"
        self.assertEqual(
            evaluation.evaluate([self.label], [self.sample])["all"]["fn"], 1
        )

    def test_outside_interval(self):
        self.sample["risks"][0].update(start=3, end=4)
        self.assertEqual(
            evaluation.evaluate([self.label], [self.sample])["all"]["fn"], 1
        )

    def test_no_double_count(self):
        with self.assertRaises(ValueError):
            evaluation.evaluate([self.label, self.label], [self.sample])
