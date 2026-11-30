from types import SimpleNamespace
import unittest
from unittest.mock import patch

from PIL import Image

from independentTruthBank import Scene, plant
from truthRevisionReport import add_receipts, measure


class TruthReportTests(unittest.TestCase):
    def test_sham_scores_false_edits_as_error_without_a_mark(self):
        scene = Scene("unit", "test", "white", False, 7, None)
        pair = plant(Image.new("RGB", (1000, 1000), "white"), scene, "sham")

        def paint(images, _context):
            result = images["source"]
            result[images["mask"][..., 3] > 0, :3] = 238
            return {"pixels": result, "measurements": {"removalMethod": 1}}

        score = measure(pair, paint)
        self.assertEqual(score["truthError"], 17)
        self.assertEqual(score["markedError"], 0)
        self.assertGreater(score["exteriorWrites"], 0)
        self.assertEqual(score["forbiddenWrites"], 0)

    def test_worker_receives_only_pixel_crop_and_coarse_matte_and_audit_counts_collateral(self):
        scene = Scene("unit", "fit", "white", False, 6, None)
        pair = plant(Image.new("RGB", (1000, 1000), "white"), scene, "logo")

        def damage(images, context):
            self.assertEqual(set(images), {"source", "mask"})
            self.assertEqual(context, {"sourceAssetId": "source"})
            self.assertGreater((images["mask"][..., 3] > 0).sum(), 0)
            result = images["source"]
            result[0, 0] = [1, 2, 3, 4]
            return {"pixels": result, "measurements": {"removalMethod": 0}}

        report = measure(pair, damage)
        self.assertEqual(report["exteriorWrites"], 1)
        self.assertEqual(report["forbiddenWrites"], 1)
        self.assertEqual(report["alphaWrites"], 1)


    def test_only_reports_a_live_effect_with_a_revision_match_and_uncertainty(self):
        receipt = {"offline": False, "revisions": {"A": "main-sha", "B": "candidate-sha"},
                   "comparisons": [{"pair": "AB", "rubric": {"estimate": {
                       "difference": .02, "interval": [-.01, .03], "detectableDifference": .04}}}]}
        args = SimpleNamespace(guards=None, identity=None, live="dummy-live")
        report = {"main": "main-sha", "revision": "candidate-sha"}
        with patch("truthRevisionReport.read_report", return_value=receipt):
            add_receipts(report, args)
            self.assertEqual(report["live"], {"difference": .02, "interval90": (-.01, .03),
                                              "mde": .04, "power": "below MDE"})
            with self.assertRaisesRegex(ValueError, "revisions"):
                add_receipts({"main": "main-sha", "revision": "wrong"}, args)


if __name__ == "__main__":
    unittest.main()
