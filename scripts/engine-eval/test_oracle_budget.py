"""Controls for known-fit admission and the pre-repair checkpoint."""
import sys
from pathlib import Path
import unittest

import numpy as np

from oracleBudget import checked

sys.path.insert(0, str(checked(Path(__file__).parents[2] / "runtime" / "general-image-worker")))
from oracleBudgetWorker import bootstrap, cast, instrument


class WorkerOracleTest(unittest.TestCase):
    def test_known_coefficients_bypass_fit_with_detected_support(self):
        namespace = {"edit": lambda *a: None, "refine_overlay_residue": lambda *a: None}
        trace = dict.fromkeys(("opacityClassSubstitutions", "inkFitCalls", "inkSubstitutions"), 0)
        instrument(namespace, {"opaque": False, "opacity": .65, "colour": [205, 70, 51],
                               "singleCast": False}, trace)
        self.assertFalse(namespace["_removal_has_occluder"]())
        self.assertIsNone(namespace["_uot_estimate_overlay"](None, np.ones((3, 5))))
        fit = namespace["_uot_estimate_overlay"](None, np.ones((4, 4)))
        self.assertEqual(fit["alpha"], .65)
        np.testing.assert_array_equal(fit["overlay"], [205, 70, 51])
        self.assertEqual(trace, {"opacityClassSubstitutions": 1, "inkFitCalls": 2, "inkSubstitutions": 1})

    def test_supplied_cast_accepts_the_fit_cache_and_passes_it_to_later_real_fits(self):
        # The worker hands its fit cache to the drop-shadow fit as a keyword; the supplied fit must take it.
        seen = []

        def real_fit(luma, strokes, *, directional=False, evidence=None):
            seen.append((directional, evidence))
            return "real"

        def unmix(*args, **kwargs):
            cache = {"key": 1}
            luma, strokes = np.zeros((4, 4), dtype=np.float32), np.zeros((4, 4), dtype=bool)
            first = namespace["_uot_fit_drop_shadow"](luma, strokes, directional=True, evidence=cache)
            return first, namespace["_uot_fit_drop_shadow"](luma, strokes, directional=True, evidence=cache)

        namespace = {"edit": lambda *a: None, "refine_overlay_residue": lambda *a: None, "unmix_overlay_text": unmix,
                     "_uot_fit_drop_shadow": real_fit, "_uot_shadow_reference": lambda *a: (0, 0)}
        trace = dict.fromkeys(("opacityClassSubstitutions", "inkFitCalls", "inkSubstitutions", "castSubstitutions"), 0)
        instrument(namespace, {"opaque": False, "opacity": .65, "colour": [205, 70, 51], "singleCast": True,
                               "shadow": None}, trace)
        self.assertEqual(namespace["unmix_overlay_text"](), (None, "real"))
        self.assertEqual(seen, [(True, {"key": 1})])
        self.assertEqual(trace["castSubstitutions"], 1)

    def test_shift_and_blur_use_direction_and_strength(self):
        glyph = np.zeros((31, 31), dtype=np.float32)
        glyph[15, 15] = 1
        model = (4, -3, 1.5, .7, 1, 0)
        shadow = cast(glyph, model)
        self.assertEqual(np.unravel_index(np.argmax(shadow), shadow.shape), (19, 12))
        self.assertAlmostEqual(float(shadow.sum()), .7, places=5)
        self.assertGreater(shadow[19, 13], 0)

    def test_checkpoint_keeps_permission_and_does_not_change_main(self):
        source = np.full((2, 2, 4), 255, dtype=np.uint8)
        permission = np.array([[True, False], [False, False]])
        base = source.copy()
        base[..., :3] = 80

        def refinement(base, src, permitted, **kwargs):
            base[permitted, :3] = 60
            return {"pixels": base}

        def edit(images, context):
            edited = namespace["refine_overlay_residue"](base.copy(), images["source"], permission)["pixels"]
            out = images["source"].copy()
            out[permission] = edited[permission]
            return {"pixels": out, "summary": "Fixture", "measurements": {"removalMethod": 2}}

        namespace = {"edit": edit, "refine_overlay_residue": refinement}
        control = edit({"source": source}, {})
        trace = {"refinements": 0}
        instrument(namespace, None, trace)
        result = namespace["edit"]({"source": source}, {})
        np.testing.assert_array_equal(result["pixels"], control["pixels"])
        checkpoint = bootstrap.decode_pixels(trace["before"]["pixels"])
        self.assertEqual(trace["refinements"], 1)
        self.assertEqual(int(checkpoint[0, 0, 0]), 80)
        self.assertTrue(np.all(checkpoint[~permission] == 255))


if __name__ == "__main__":
    unittest.main()
