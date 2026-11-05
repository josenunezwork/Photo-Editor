"""Behaviour of harmonize_subject_to_scene v1 on synthetic pasted subjects.

Run with host python3 (NumPy/SciPy): python3 -I scripts/generalImageWorker/harmonizeSubject_test.py
"""
import os
import unittest

import numpy as np

HELPER = os.path.join(os.path.dirname(os.path.abspath(__file__)), "harmonizeSubject.py")
NS = {}
exec(compile(open(HELPER, encoding="utf-8").read(), HELPER, "exec"), NS)
harmonize = NS["harmonize_subject_to_scene"]
lab = NS["_hrm_lab"]

SIZE = 160


def scene(seed=0):
    """Textured neutral scene with a warm (+b) light; subject square is cool and too bright."""
    rng = np.random.default_rng(seed)
    img = np.zeros((SIZE, SIZE, 4), np.uint8)
    base = rng.normal(0, 18, (SIZE, SIZE))[..., None] + np.array([150.0, 147.0, 138.0])  # warm grey scene
    img[..., :3] = np.clip(base, 0, 255).astype(np.uint8)
    img[..., 3] = 255
    inside = np.zeros((SIZE, SIZE), bool)
    inside[40:120, 50:110] = True
    sub = rng.normal(0, 12, (SIZE, SIZE))[..., None] + np.array([200.0, 201.0, 210.0])  # cool, brighter subject
    img[inside, :3] = np.clip(sub[inside], 0, 255).astype(np.uint8)
    return img, inside


class HarmonizeTest(unittest.TestCase):
    def test_a_moves_subject_toward_scene_and_keeps_everything_else(self):
        img, inside = scene()
        img[..., 3] = np.arange(SIZE, dtype=np.uint8)[:, None] | 1  # uneven alpha must survive byte for byte
        r = harmonize(img, inside)
        out, m = r["pixels"], r["measurements"]
        self.assertTrue((out[..., 3] == img[..., 3]).all(), "alpha bytes preserved")
        self.assertTrue((out[~inside] == img[~inside]).all(), "scene pixels never change")
        self.assertLess(m["deltaEAfter"], m["deltaEBefore"] - 4)
        self.assertEqual(m["colorFromNeutrals"], 1)
        self.assertLess(m["castDeltaEAfter"], m["castDeltaEBefore"])
        self.assertLess(lab(out[inside, :3]).mean(0)[0], lab(img[inside, :3]).mean(0)[0])  # darker
        self.assertGreater(lab(out[inside, :3]).mean(0)[2], lab(img[inside, :3]).mean(0)[2])  # warmer (+b)

    def test_b_edit_mask_and_strength_bound_the_change(self):
        img, inside = scene(1)
        allowed = np.zeros_like(inside)
        allowed[:, :80] = True
        out = harmonize(img, inside, edit_mask=allowed)["pixels"]
        self.assertTrue((out[~(inside & allowed)] == img[~(inside & allowed)]).all())
        self.assertTrue((out[inside & allowed] != img[inside & allowed]).any())
        self.assertTrue((harmonize(img, inside, strength=0.0)["pixels"] == img).all(), "strength 0 is a no-op")

    def test_c_corrections_are_clamped(self):
        img, inside = scene(2)
        img[inside, :3] = (250, 250, 255)  # very bright, flat, blue subject
        img[inside & (np.arange(SIZE)[None, :] % 2 == 0), :3] = (240, 240, 250)
        m = harmonize(img, inside)["measurements"]
        self.assertGreaterEqual(m["lShift"], -12.0)
        self.assertLessEqual(m["lGain"], 1.25)
        self.assertLessEqual(abs(m["aShift"]), 6.0)
        self.assertLessEqual(abs(m["bShift"]), 6.0)
        self.assertLessEqual(m["chromaGain"], 1.1)
        self.assertGreaterEqual(m["clampedGains"], 1)

    def test_d_rim_is_excluded_from_subject_statistics(self):
        img, inside = scene(3)
        from scipy import ndimage as ndi
        rim = inside & (ndi.distance_transform_edt(inside) <= 2)
        bright = img.copy()
        bright[rim, :3] = 255
        a = harmonize(img, inside)["measurements"]
        b = harmonize(bright, inside)["measurements"]
        self.assertEqual(a["subjectLBefore"], b["subjectLBefore"])
        self.assertEqual(a["lShift"], b["lShift"])

    def test_e_match_selects_the_corrections(self):
        img, inside = scene(4)
        m = harmonize(img, inside, match=("tone",))["measurements"]
        self.assertNotEqual(m["lShift"], 0.0)
        self.assertEqual((m["lGain"], m["aShift"], m["bShift"], m["chromaGain"]), (1.0, 0.0, 0.0, 1.0))
        with self.assertRaises(ValueError):
            harmonize(img, inside, match=("relight",))

    def test_f_measurements_fit_the_flat_budget(self):
        img, inside = scene(5)
        m = harmonize(img, inside)["measurements"]
        self.assertLessEqual(len(m), 20)
        self.assertTrue(all(isinstance(v, (int, float)) and np.isfinite(v) for v in m.values()))


if __name__ == "__main__":
    unittest.main()
