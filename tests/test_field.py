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

    def moving(self, seconds):
        """整幅都在变的画面，4 Hz。"""
        rng = np.random.default_rng(1)
        return rng.integers(0, 255, (seconds * 4, 108, 192), np.uint8)

    def test_static_camera_is_not_freeze(self):
        # 固定机位：只有角上一小块在走，整幅平均几乎不变
        shot = np.full((40, 108, 192), 90, np.uint8)
        for i in range(40):
            shot[i, 6:12, 6 + i % 4 * 6 : 12 + i % 4 * 6] = 200
        freeze, still = field.stuck(shot, [[0, 4], [4.2, 10]])
        self.assertEqual((freeze, still), ([], [[0, 10]]))

    def test_freeze_found_inside_static_shot(self):
        shot = np.full((40, 108, 192), 90, np.uint8)
        for i in range(40):
            x = 6 + (12 if 12 <= i <= 28 else i) % 5 * 6  # 3 至 7 秒停住
            shot[i, 6:12, x : x + 6] = 200
        freeze, still = field.stuck(shot, [[0, 10]])
        self.assertEqual(still, [])
        self.assertEqual(len(freeze), 1)
        self.assertAlmostEqual(freeze[0][0], 3, delta=0.3)
        self.assertAlmostEqual(freeze[0][1], 7.25, delta=0.3)

    def test_freeze_after_motion(self):
        gray = np.concatenate([self.moving(3), np.repeat(self.moving(1)[:1], 16, axis=0)])
        self.assertEqual(field.stuck(gray, [[3, 7]]), ([[3, 7]], []))

    def test_freezes_grouped(self):
        row = dict(title="疑似冻结帧", ruleId="11", dimension="技术质检", level="低")
        hits = [row | dict(start=9, end=12, level="中"), row | dict(start=1, end=4), self.row]
        field.group_freezes(hits)
        self.assertEqual(len(hits), 2)
        self.assertEqual([x["start"] for x in hits[-1]["segments"]], [1, 9])
        self.assertEqual((hits[-1]["start"], hits[-1]["level"]), (1, "中"))
        self.assertIn("共 2 段", hits[-1]["evidence"])
        # 只有一处时保持原样；自定义规则不受影响
        alone = [row | dict(start=1, end=4), row | dict(start=5, end=8, dimension="其他待核查")]
        field.group_freezes(alone)
        self.assertEqual(len(alone), 2)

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
