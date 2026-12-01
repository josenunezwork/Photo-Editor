from collections import defaultdict
from contextlib import redirect_stdout
from io import StringIO
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from PIL import Image

from independentTruthBank import Scene, plant
from truthRevisionReport import add_receipts, compare, measure, print_summary, summarize


class TruthReportTests(unittest.TestCase):
    def test_source_losses_survive_improving_family_mean_and_equal_exterior_total(self):
        def score(error, exterior):
            return {"truthError": error, "markedError": 26, "exteriorWrites": exterior,
                    "forbiddenWrites": 0, "protectedWrites": 0, "alphaWrites": 0,
                    "changed": 30, "method": 1}

        rows = {("fit", "text"): [
            {"main": score(26, 12), "candidate": score(14, 1)},
            {"main": score(5, 0), "candidate": score(16, 11)},
        ], ("test", "text"): [
            {"main": score(5, 1), "candidate": score(6, 0)},
            {"main": score(5, 0), "candidate": score(5, 0)},
        ]}
        truth = summarize(rows)
        fit, test = (truth[bank]["text"] for bank in ("fit", "test"))
        self.assertLess(fit["candidate"]["truthError"], fit["main"]["truthError"])
        self.assertEqual(fit["candidate"]["exteriorWrites"], fit["main"]["exteriorWrites"])
        self.assertEqual(fit["paired"], {"worstTruthErrorIncrease": 11, "materialTruthRegressions": 1,
                                         "worstExteriorWritesIncrease": 11, "exteriorWriteRegressions": 1})
        self.assertEqual(test["paired"], {"worstTruthErrorIncrease": 1, "materialTruthRegressions": 0,
                                          "worstExteriorWritesIncrease": 0, "exteriorWriteRegressions": 0})
        self.assertEqual(summarize(rows, 11)["fit"]["text"]["paired"]["materialTruthRegressions"], 0)

        output = StringIO()
        with redirect_stdout(output):
            print_summary({"revision": "candidate", "main": "main", "truth": truth,
                           "materialTruthErrorIncrease": 1, "identity": {"cases": 4, "differentCases": []}}, None)
        self.assertIn("11.000 / 1", output.getvalue())
        self.assertIn("Truth regressions count paired MAE increases > 1", output.getvalue())

    def test_compares_both_revisions_on_the_same_registered_codec_pair(self):
        scene = Scene("unit", "fit", "studio", False, 42, None)
        source = Image.effect_noise((1000, 1000), 30).convert("RGB")
        inputs = defaultdict(list)

        def make_worker(revision):
            def edit(images, _context):
                inputs[revision].append({name: pixels.tobytes() for name, pixels in images.items()})
                return {"pixels": images["source"], "measurements": {"removalMethod": 0}}
            return edit

        with (patch("truthRevisionReport.scenes", return_value=[scene]),
              patch("truthRevisionReport.source_scene", return_value=source),
              patch("truthRevisionReport.FAMILIES", ("text",)),
              patch("truthRevisionReport.worker_sources", side_effect=lambda revision: revision),
              patch("truthRevisionReport.worker", side_effect=make_worker)):
            report = compare("candidate", "main", None, scene.seed)
        self.assertEqual(report["measureEditCalls"], {"main": 1, "candidate": 1})
        self.assertEqual(report["materialTruthErrorIncrease"], 1)
        self.assertEqual(inputs["main"], inputs["candidate"])
        self.assertEqual(len(inputs["main"]), 1)
        pair = report["inputs"][0]
        self.assertTrue(pair["parameters"]["codecs"])
        self.assertNotEqual(pair["clean"], pair["marked"])
        self.assertEqual(report["identity"], {"cases": 1, "differentCases": []})
        self.assertEqual(report["truth"]["fit"]["text"]["paired"], {
            "worstTruthErrorIncrease": 0, "materialTruthRegressions": 0,
            "worstExteriorWritesIncrease": 0, "exteriorWriteRegressions": 0})

    def test_refuses_mismatched_truth_grid_before_running_worker(self):
        scene = Scene("unit", "fit", "white", False, 7, None)
        pair = plant(Image.new("RGB", (1000, 1000), "white"), scene, "text")
        pair.clean = pair.clean.crop((0, 0, 999, 1000))
        with self.assertRaisesRegex(ValueError, "same RGB pixel grid"):
            measure(pair, lambda *_: self.fail("Worker saw an unregistered truth pair."))

    def test_refuses_invalid_development_cutoff_before_resolving_workers(self):
        for cutoff in (-1, 256, float("nan"), float("inf")):
            with self.subTest(cutoff=cutoff), self.assertRaisesRegex(ValueError, "between 0 and 255"):
                compare("candidate", "main", None, 42, cutoff)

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
