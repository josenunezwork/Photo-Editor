"""Behaviour of add_contact_shadow v1 (with ringSharpness) on synthetic pasted subjects.

Run with host python3 (NumPy/SciPy): python3 -I scripts/generalImageWorker/contactShadow_test.py
"""
import os
import time
import tracemalloc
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

    def test_f_a_tall_subject_at_the_catalog_maximum_fits_the_sandbox(self):
        # 2048 x 2048 (= maximumPixels), subject 88% of the height, cast 0.3: the
        # full-frame float64 version peaked at ~650 MB traced and was OOM-killed
        # under --memory 512m; the windowed float32 version must stay far below.
        n = 2048
        img = np.zeros((n, n, 4), np.uint8)
        img[..., :3] = (170, 165, 160)
        img[..., 3] = 255
        inside = np.zeros((n, n), bool)
        inside[82:1884, 819:1228] = True
        inside[614:1024, 614:1433] = True
        img[inside, :3] = (60, 90, 160)
        tracemalloc.start()
        started = time.perf_counter()
        try:
            r = shadow(img, inside, cast_strength=0.3)
            peak = tracemalloc.get_traced_memory()[1]
        finally:
            tracemalloc.stop()
        self.assertLess(time.perf_counter() - started, 10.0)
        self.assertLess(peak, 256 * 1024 * 1024, f"traced peak {peak / 1e6:.0f} MB")
        m = r["measurements"]
        self.assertGreater(m["castPixels"], 100_000)
        self.assertGreater(m["contactPixels"], 0)
        self.assertTrue((r["pixels"][inside] == img[inside]).all())
        self.assertTrue((r["pixels"][..., 3] == img[..., 3]).all())
        self.assertEqual(r["shadow"].dtype, np.float32)

    def test_g_subject_interior_and_zero_ground_never_change(self):
        img, inside = standing()
        soft = inside.astype(np.float32)
        soft[50:151, 84] = soft[50:151, 115] = 0.4  # a soft rim darkens only by its scene share
        for mask in (inside, soft):
            r = shadow(img, mask, cast_strength=0.4)
            self.assertTrue((r["pixels"][mask >= 0.5] == img[mask >= 0.5]).all(), "subject interior is byte-identical")
            self.assertTrue((r["shadow"][mask >= 0.5] == 0).all())
        for ground in (np.zeros_like(inside), np.zeros(inside.shape, np.float32)):
            r = shadow(img, inside, cast_strength=0.4, ground_mask=ground)
            self.assertTrue((r["pixels"] == img).all(), "ground_mask 0 everywhere darkens nothing")
            self.assertEqual(r["measurements"]["shadowPixels"], 0)
        ground = np.ones(inside.shape, np.float32)
        ground[:, :100] = 0.0
        out = shadow(img, inside, cast_strength=0.4, ground_mask=ground)["pixels"]
        self.assertTrue((out[:, :100] == img[:, :100]).all(), "no darkening where ground_mask is 0")
        self.assertTrue((out[:, 100:] != img[:, 100:]).any())

    def test_h_a_wide_base_gets_a_capped_monotone_soft_shadow(self):
        # 200 px base: darkening stays at most contact_strength (0.45), luminance rises monotonically away
        # from the contact row (no ring), and ringSharpness sits under the 8.9 measured on soft winners.
        img = np.zeros((400, 400, 4), np.uint8)
        img[..., :3] = (170, 165, 160)
        img[..., 3] = 255
        inside = np.zeros((400, 400), bool)
        inside[100:301, 100:300] = True
        img[inside, :3] = (60, 90, 160)
        r = shadow(img, inside)
        m = r["measurements"]
        self.assertLessEqual(m["maxDarkening"], 0.45)
        self.assertLessEqual(float(r["shadow"].max()), 0.45)
        luma = r["pixels"][..., :3].astype(int).sum(-1)
        for x in (100, 150, 200, 250, 299):
            self.assertTrue((np.diff(luma[301:, x]) >= 0).all(), f"no local minimum below the base at x={x}")
        for row in range(285, 330):
            self.assertTrue((np.diff(luma[row, 300:]) >= 0).all() and (np.diff(luma[row, :100][::-1]) >= 0).all(), f"no ring beside the base at y={row}")
        self.assertIn("ringSharpness", m)
        self.assertGreater(m["ringSharpness"], 0.0)
        self.assertLess(m["ringSharpness"], 8.9)
        self.assertLessEqual(len(m), 16)

    def test_i_ring_sharpness_flags_a_painted_outline(self):
        before = np.full((120, 240, 3), 170, np.uint8)
        hard = before.copy()
        hard[60:63, 40:200] = 20  # a 3 px black line: what the w34 s02 image-edit painted under the bases
        sharp = np.zeros((120, 240), np.float32)
        sharp[60:63, 40:200] = 1.0
        ring = NS["_shd_ring_sharpness"]
        self.assertGreater(ring(before, hard, sharp), 25.0)
        soft = before.copy()  # a Gaussian dip, sigma 12 px, 0.45 deep in linear light (about 0.24 in sRGB), no outline
        ramp = np.exp(-0.5 * ((np.arange(120) - 60) / 12.0) ** 2)
        soft[:, 40:200] = np.rint(170 * (1 - 0.24 * ramp))[:, None, None].astype(np.uint8)
        self.assertLess(ring(before, soft, (soft[..., 0] < 170).astype(np.float32)), 8.9)
        self.assertEqual(ring(before, before, np.zeros((120, 240), np.float32)), 0.0)


if __name__ == "__main__":
    unittest.main()
