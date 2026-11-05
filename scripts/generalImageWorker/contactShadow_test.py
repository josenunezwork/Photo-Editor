"""Behaviour of add_contact_shadow v1 on synthetic pasted subjects.

Run with host python3 (NumPy/SciPy): python3 -I scripts/generalImageWorker/contactShadow_test.py
"""
import os
import unittest

import numpy as np

HELPER = os.path.join(os.path.dirname(os.path.abspath(__file__)), "contactShadow.py")
NS = {}
exec(compile(open(HELPER, encoding="utf-8").read(), HELPER, "exec"), NS)
shadow = NS["add_contact_shadow"]

H, W = 200, 200


def standing(bottom=150):
    img = np.zeros((H, W, 4), np.uint8)
    img[..., :3] = (170, 165, 160)
    img[..., 3] = 255
    inside = np.zeros((H, W), bool)
    inside[bottom - 100:bottom + 1, 85:115] = True
    img[inside, :3] = (60, 90, 160)
    return img, inside


class ContactShadowTest(unittest.TestCase):
    def test_a_contact_shadow_darkens_only_scene_below_the_base(self):
        img, inside = standing()
        img[..., 3] = np.arange(W, dtype=np.uint8)[None, :] | 1
        r = shadow(img, inside)
        out, m = r["pixels"].astype(int), r["measurements"]
        self.assertTrue((r["pixels"][..., 3] == img[..., 3]).all(), "alpha bytes preserved")
        self.assertTrue((out[inside] == img[inside]).all(), "subject pixels never change")
        self.assertTrue((out[..., :3] <= img[..., :3]).all(), "never brightens")
        self.assertEqual((m["contactRowY"], m["contactOffFrame"]), (150, 0))
        self.assertGreater(m["contactPixels"], 0)
        self.assertEqual(m["castPixels"], 0)
        self.assertLess(out[153, 100, 0], img[153, 100, 0] - 15, "dark just under the base")
        self.assertTrue((out[100, :80] == img[100, :80]).all(), "no shadow beside the body above the contact slab")
        self.assertTrue((out[:, :40] == img[:, :40]).all(), "far scene untouched")
        wide = shadow(img, inside, softness_px=12)["pixels"]
        self.assertTrue((wide[:136] == img[:136]).all(), "the contact shadow fades out one softness above the base slab")
        self.assertTrue((wide[136:147, 80:85] != img[136:147, 80:85]).any())

    def test_b_edit_and_ground_masks_confine_the_shadow(self):
        img, inside = standing()
        allowed = np.zeros_like(inside)
        allowed[:, 100:] = True
        out = shadow(img, inside, edit_mask=allowed)["pixels"]
        self.assertTrue((out[:, :100] == img[:, :100]).all())
        ground = np.zeros_like(inside)
        ground[152:] = True
        out = shadow(img, inside, ground_mask=ground)["pixels"]
        self.assertTrue((out[:152] == img[:152]).all())
        self.assertTrue((out[152:] != img[152:]).any())

    def test_c_off_frame_base_skips_the_contact_shadow(self):
        img, inside = standing(bottom=H - 1)
        r = shadow(img, inside)
        self.assertEqual(r["measurements"]["contactOffFrame"], 1)
        self.assertTrue((r["pixels"] == img).all())

    def test_d_cast_shadow_falls_away_from_the_light(self):
        img, inside = standing()
        out = shadow(img, inside, contact_strength=0.0, cast_strength=0.6, light_dir_deg=0.0, cast_length_px=60)
        dark = img[..., 0].astype(int) - out["pixels"][..., 0].astype(int)
        self.assertGreater(dark[:, :85].sum(), 10 * dark[:, 115:].sum() + 1, "light from the right casts left")
        self.assertGreater(out["measurements"]["castPixels"], 0)
        self.assertEqual(out["measurements"]["lightDirDeg"], 0.0)
        behind = shadow(img, inside, contact_strength=0.0, cast_strength=0.6, light_dir_deg=270.0, cast_length_px=60)
        dark = img[..., 0].astype(int) - behind["pixels"][..., 0].astype(int)
        self.assertGreater(dark[90:150].sum(), dark[151:].sum(), "camera-side light casts behind (up the frame)")

    def test_e_measurements_fit_the_flat_budget(self):
        img, inside = standing()
        m = shadow(img, inside, cast_strength=0.3)["measurements"]
        self.assertLessEqual(len(m), 16)
        self.assertTrue(all(isinstance(v, (int, float)) and np.isfinite(v) for v in m.values()))
        with self.assertRaises(ValueError):
            shadow(img, inside, contact_strength=1.5)


if __name__ == "__main__":
    unittest.main()
