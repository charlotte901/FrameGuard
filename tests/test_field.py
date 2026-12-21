"""Offline checks of the motion, grouping and field comparison logic."""

import json
import tempfile
import unittest
from pathlib import Path

import numpy as np

from backend import engine, field


class FieldTests(unittest.TestCase):
    def setUp(self):
        self.blank = np.zeros((16, 108, 192), np.uint8)
        self.slate = self.blank.copy()
        self.slate[:, 52:55, 66:125:2] = 190
        self.row = dict(
            start=0,
            end=4,
            title="疑似黑场",
            ruleId="7",
            dimension="技术质检",
            level="低",
        )

    def test_black_is_not_a_card(self):
        self.assertFalse(field.group_slates([self.row], self.blank))

    def test_timestamp_not_card(self):
        self.blank[:, :5, :100] = 215
        self.assertFalse(field.card(self.blank[0]))

    def test_significant_black_gap_retained(self):
        self.slate[5:11] = 0
        self.assertFalse(field.group_slates([self.row], self.slate))

    def test_merge_preserves_marks(self):
        original = [self.row | dict(end=2), self.row | dict(start=2)]
        hits = list(original)
        segments = field.group_slates(hits, self.slate)
        self.assertEqual(len(hits), 1)
        self.assertEqual([x["start"] for x in segments], [0, 2])
        self.assertEqual(hits[0]["title"], "黑底图文待核")

    def test_high_priority_not_grouped(self):
        self.assertFalse(field.group_slates([self.row | dict(level="高")], self.slate))

    def test_motion_not_in_static(self):
        self.assertEqual(field.peaks(self.slate), [])

    def test_local_motion_without_global_cut(self):
        self.blank[8:, :18, :24] = 218
        stamps = field.peaks(self.blank)
        self.assertTrue(any(abs(x - 2) < 0.4 for x in stamps))
        self.assertLessEqual(len(stamps), 3)

    def test_burst_evidence_links(self):
        batch = [[1, 1.2, "画面", Path("m01.jpg")], [1.7, 1.9, "画面", Path("m02.jpg")]]
        hit = dict(title="肢体冲突画面", related=[dict(ref=1)])
        field.bind(hit, batch, 0)
        self.assertTrue(hit["scene"])
        self.assertEqual(hit["focus"], 1.1)
        self.assertEqual(hit["related"][0]["shot"], "m02.jpg")

    def test_not_a_timestamp_only_proof(self):
        hit = dict(
            title="个人信息暴露",
            source="画面",
            dimension="个人隐私与权益",
            start=0,
            end=1,
            reason="待核",
            evidence="拍摄时间戳可见",
        )
        field.guard_visual([hit], None)
        self.assertTrue(hit["needsEvidence"])
        self.assertEqual(hit["originalEvidence"], "拍摄时间戳可见")

    def test_contradictory_face_claim(self):
        hit = dict(
            title="个人信息暴露",
            source="画面",
            dimension="个人隐私与权益",
            start=0,
            end=1,
            reason="待核",
            evidence="面部清晰",
            level="高",
        )
        field.guard_visual([hit], self.slate)
        self.assertEqual(hit["title"], "隐私证据待核")
        self.assertEqual(hit["level"], "高")

    def test_no_blind_dismissal(self):
        hit = dict(
            title="个人信息暴露",
            source="画面",
            dimension="个人隐私与权益",
            start=0,
            end=1,
            reason="待核",
            evidence="时间戳及个人姓名",
        )
        field.guard_visual([hit], None)
        self.assertNotIn("needsEvidence", hit)

    def test_dedup_and_preserve_strongest(self):
        hit = dict(
            title="危险交通画面", scene=True, start=0, end=1, evidence="ab", level="高"
        )
        hits = field.merge_scenes(
            [
                hit,
                hit | dict(start=2, end=3, shot="m01.jpg", level="低"),
                hit | dict(start=12, end=13),
            ]
        )
        self.assertEqual(len(hits), 2)
        self.assertEqual(hits[0]["level"], "高")
        self.assertEqual(len(hits[0]["corroboration"]), 1)

    def test_intro_is_context_only(self):
        self.assertTrue(field.intro([[0, 5, "语音", "揭秘骗局"]]))
        self.assertFalse(field.intro([[44, 55, "语音", "揭秘骗局"]]))
        payload, _ = engine.compose(
            [[1, 3, "字幕", "测试"]], "新闻资讯", warning_intro=True
        )
        self.assertIn("语境线索", payload["messages"][0]["content"])

    def test_missing_binding_and_invalid_url(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)
            self.assertEqual(field.comparisons(path, []), [])
            row = dict(
                name="X",
                check="Y",
                url="javascript:alert(0)",
                a="1",
                b="2",
                publisher="Z",
            )
            (path / "field.json").write_text(json.dumps([row]))
            task = dict(id="1", info={}, status="失败", risks=[])
            self.assertEqual(field.comparisons(path, [task]), [])
            row.update(url="https://example.org", seek=99)
            (path / "field.json").write_text(json.dumps([row]))
            self.assertIsNone(field.comparisons(path, [task])[0]["seek"])
