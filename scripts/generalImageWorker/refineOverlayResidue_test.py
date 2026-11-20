"""Behaviour of refine_overlay_residue on synthetic antialiased red text over white and textured grey panels with a real crossing seam.

Run with host python3 (NumPy/SciPy): python3 -I scripts/generalImageWorker/refineOverlayResidue_test.py
"""
import math
import os
import tracemalloc
import unittest

import numpy as np
from scipy import ndimage

HELPER = os.path.join(os.path.dirname(os.path.abspath(__file__)), "unmixOverlayText.py")


def load_helpers():
    ns = {}
    with open(HELPER, encoding="utf-8") as fh:
        exec(compile(fh.read(), HELPER, "exec"), ns)
    return ns["unmix_overlay_text"], ns["refine_overlay_residue"]


def _make_antialiased_red_strokes(h, w):
    """Builds antialiased diagonal and horizontal letter strokes at 4x supersampling."""
    hi = np.zeros((h * 4, w * 4), dtype=np.float32)
    yy4, xx4 = np.mgrid[0:h * 4, 0:w * 4]
    d1 = np.abs((yy4 - 160 * 4) * 0.65 + (xx4 - 160 * 4) * 0.76)
    hi[(d1 < 13 * 4) & (xx4 > 50 * 4) & (xx4 < 270 * 4) & (yy4 > 50 * 4) & (yy4 < 270 * 4)] = 1.0
    hi[(yy4 >= 100 * 4) & (yy4 < 126 * 4) & (xx4 >= 65 * 4) & (xx4 < 255 * 4)] = 1.0
    aa_cov = ndimage.gaussian_filter(hi.reshape(h, 4, w, 4).mean(axis=(1, 3)), sigma=0.75)
    alpha_map = np.clip(aa_cov * 0.64, 0.0, 0.64)
    return aa_cov, alpha_map


def _inject_first_pass_ghosts(clean_rgba, aa_cov, *, seam_mask=None, rng_seed=23):
    """Simulates a first-pass removal that erased the red text but left 5-15 level edge ghosts and mottling."""
    h, w = aa_cov.shape
    rng = np.random.default_rng(rng_seed)
    yy, xx = np.mgrid[0:h, 0:w]
    core = aa_cov >= 0.80
    rim = (aa_cov > 0.05) & (~ndimage.binary_erosion(core, iterations=3))
    interior = ndimage.binary_erosion(core, iterations=3)

    base = clean_rgba.astype(np.float64)
    # 9-14 level bright/dark rim ghost outline along antialiased letter border + subtle pink tint
    rim_sign = np.where((xx + yy) % 14 < 7, -11.0, 9.0)
    base[rim, 0] += rim_sign[rim] + 3.0
    base[rim, 1] += rim_sign[rim] - 1.5
    base[rim, 2] += rim_sign[rim] - 1.0
    # 6-12 level low-frequency mottling inside the letter interior
    mottle = -8.5 + 3.5 * np.sin(yy / 14.0) * np.cos(xx / 18.0) + rng.normal(0.0, 1.5, size=(h, w))
    for ch in range(3):
        base[interior, ch] += mottle[interior]
    # Keep real seam crisp in base (first pass preserved the seam except slight rim ticks)
    if seam_mask is not None:
        base[seam_mask, :3] = clean_rgba[seam_mask, :3].astype(np.float64)
    out = np.round(np.clip(base, 0.0, 255.0)).astype(np.uint8)
    out[..., 3] = clean_rgba[..., 3]
    return out, rim, interior


class RefineOverlayResidueTests(unittest.TestCase):
    def test_removes_ghosts_and_mottling_on_white_panel_and_textured_grey_panel_while_keeping_crossing_seam_sharp(self):
        _, refine = load_helpers()
        h, w = 320, 320
        yy, xx = np.mgrid[0:h, 0:w]
        aa_cov, alpha_map = _make_antialiased_red_strokes(h, w)
        overlay_rgb = np.array([205.0, 68.0, 48.0], dtype=np.float64)
        grown_mask = ndimage.binary_dilation(aa_cov > 0.02, iterations=8)

        # Case 1: Interior white panel (x=28..292, y=28..292) with a real vertical dark seam at x=160..162 crossing the text.
        white_clean = np.full((h, w, 4), 255, dtype=np.uint8)
        white_clean[..., :3] = (92, 94, 98)
        white_clean[28:292, 28:292, :3] = (246, 246, 246)
        seam_v = (xx >= 159) & (xx <= 161) & (yy >= 28) & (yy < 292)
        white_clean[seam_v, :3] = (96, 96, 98)
        white_clean[..., 3] = 231

        white_src = white_clean.astype(np.float64)
        white_src[..., :3] = alpha_map[..., None] * overlay_rgb + (1.0 - alpha_map[..., None]) * white_src[..., :3]
        white_src_u8 = np.round(np.clip(white_src, 0.0, 255.0)).astype(np.uint8)
        white_src_u8[..., 3] = white_clean[..., 3]

        white_base, rim, interior = _inject_first_pass_ghosts(white_clean, aa_cov, seam_mask=seam_v, rng_seed=11)
        edit_mask = np.zeros((h, w), dtype=bool)
        edit_mask[40:280, 40:280] = True

        res_w = refine(white_base, white_src_u8, grown_mask, edit_mask=edit_mask, overlay_color="red")
        self.assertEqual(res_w["revision"], "refine-overlay-residue-v1")
        mw = res_w["measurements"]
        self.assertLessEqual(len(mw), 20)
        for k, v in mw.items():
            self.assertIsInstance(v, (int, float), k)
            self.assertTrue(math.isfinite(float(v)), k)
        self.assertGreater(mw["residuePixelsFound"], 2000)
        self.assertGreater(mw["residuePixelsFixed"], mw["residuePixelsFound"] * 0.9)
        self.assertGreater(mw["maxDeltaBefore"], 7.0)
        self.assertLess(mw["maxDeltaAfter"], 3.0)
        self.assertLess(mw["p95DeltaAfter"], 1.5)

        out_w = res_w["pixels"]
        # Pixels outside footprint ∩ edit_mask (including outside edit_mask) and all alpha bytes are byte-identical.
        self.assertTrue(np.array_equal(out_w[..., 3], white_base[..., 3]))
        self.assertTrue(np.array_equal(out_w[~edit_mask], white_base[~edit_mask]))
        outside_fp = ~ndimage.binary_dilation(aa_cov > 0.02, iterations=7)
        self.assertTrue(np.array_equal(out_w[outside_fp], white_base[outside_fp]))

        # Residue inside the white panel (away from the crossing seam) drops below 2.0 MAE (from > 7.5 before).
        near_seam = ndimage.binary_dilation(seam_v, iterations=4)
        eval_w = (rim | interior) & edit_mask & (~near_seam)
        mae_w_before = float(np.abs(white_base[eval_w, :3].astype(float) - white_clean[eval_w, :3].astype(float)).mean())
        mae_w_after = float(np.abs(out_w[eval_w, :3].astype(float) - white_clean[eval_w, :3].astype(float)).mean())
        self.assertGreater(mae_w_before, 7.0)
        self.assertLess(mae_w_after, 1.5)

        # Real vertical seam crossing the red text stays sharp (high contrast preserved, no blurring).
        seam_crossing = seam_v & (aa_cov > 0.5) & edit_mask
        seam_luma_after = float(out_w[seam_crossing, :3].mean())
        panel_luma_after = float(out_w[eval_w, :3].mean())
        self.assertGreater(panel_luma_after - seam_luma_after, 130.0)
        seam_mae = float(np.abs(out_w[seam_crossing, :3].astype(float) - white_clean[seam_crossing, :3].astype(float)).mean())
        self.assertLess(seam_mae, 4.0)

        # Case 2: Textured brushed-grey panel with linear lighting gradient + fine grain + real horizontal seam crossing text.
        rng = np.random.default_rng(37)
        grey_clean = np.full((h, w, 4), 255, dtype=np.uint8)
        panel_grad = 176.0 + 0.03 * (xx - 30) - 0.02 * (yy - 30)
        grain = rng.normal(0.0, 1.8, size=(h, w)) + rng.normal(0.0, 1.0, size=(h, 1))
        panel = (xx >= 24) & (xx < 296) & (yy >= 24) & (yy < 296)
        for ch in range(3):
            grey_clean[..., ch] = np.where(panel, np.round(np.clip(panel_grad + grain, 0.0, 255.0)), 255).astype(np.uint8)
        seam_h = (yy >= 158) & (yy <= 160) & (xx >= 24) & (xx < 296)
        grey_clean[seam_h, :3] = (72, 72, 74)
        grey_clean[..., 3] = 219

        grey_src = grey_clean.astype(np.float64)
        grey_src[..., :3] = alpha_map[..., None] * overlay_rgb + (1.0 - alpha_map[..., None]) * grey_src[..., :3]
        grey_src_u8 = np.round(np.clip(grey_src, 0.0, 255.0)).astype(np.uint8)
        grey_src_u8[..., 3] = grey_clean[..., 3]

        grey_base, rim_g, int_g = _inject_first_pass_ghosts(grey_clean, aa_cov, seam_mask=seam_h, rng_seed=41)
        res_g = refine(grey_base, grey_src_u8, grown_mask, edit_mask=edit_mask, overlay_color="red")
        mg = res_g["measurements"]
        out_g = res_g["pixels"]
        self.assertGreater(mg["residuePixelsFound"], 2000)
        self.assertGreater(mg["residuePixelsFixed"], mg["residuePixelsFound"] * 0.9)
        self.assertLess(mg["p95DeltaAfter"], 2.5)
        self.assertTrue(np.array_equal(out_g[..., 3], grey_base[..., 3]))
        self.assertTrue(np.array_equal(out_g[~edit_mask], grey_base[~edit_mask]))
        self.assertTrue(np.array_equal(out_g[outside_fp], grey_base[outside_fp]))

        near_seam_h = ndimage.binary_dilation(seam_h, iterations=4)
        eval_g = (rim_g | int_g) & edit_mask & (~near_seam_h)
        mae_g_before = float(np.abs(grey_base[eval_g, :3].astype(float) - grey_clean[eval_g, :3].astype(float)).mean())
        mae_g_after = float(np.abs(out_g[eval_g, :3].astype(float) - grey_clean[eval_g, :3].astype(float)).mean())
        self.assertGreater(mae_g_before, 7.0)
        self.assertLess(mae_g_after, 2.5)
        # Brushed texture stays alive inside the refined grey panel (not flat-filled).
        hf_after = float(np.diff(out_g[int_g & edit_mask & (~near_seam_h), 0].astype(float)).std())
        self.assertGreater(hf_after, 1.2)
        # Real horizontal seam crossing the text stays sharp.
        seam_h_cross = seam_h & (aa_cov > 0.5) & edit_mask
        self.assertGreater(float(out_g[eval_g, :3].mean()) - float(out_g[seam_h_cross, :3].mean()), 90.0)

    def test_limits_refinement_to_critic_finding_boxes_and_leaves_clean_base_untouched(self):
        _, refine = load_helpers()
        h, w = 240, 240
        aa_cov, alpha_map = _make_antialiased_red_strokes(h, w)
        overlay_rgb = np.array([205.0, 68.0, 48.0], dtype=np.float64)
        grown_mask = ndimage.binary_dilation(aa_cov > 0.02, iterations=8)

        clean = np.full((h, w, 4), 255, dtype=np.uint8)
        clean[20:220, 20:220, :3] = (186, 186, 188)
        src = clean.astype(np.float64)
        src[..., :3] = alpha_map[..., None] * overlay_rgb + (1.0 - alpha_map[..., None]) * src[..., :3]
        src_u8 = np.round(np.clip(src, 0.0, 255.0)).astype(np.uint8)
        src_u8[..., 3] = 255

        # Already clean base produces zero residue and byte-identical pixels.
        clean_res = refine(clean, src_u8, grown_mask, overlay_color="red")
        self.assertEqual(clean_res["measurements"]["residuePixelsFound"], 0)
        self.assertEqual(clean_res["measurements"]["changedPixels"], 0)
        self.assertTrue(np.array_equal(clean_res["pixels"], clean))

        # Normalized critic finding box restricts writes strictly to that box.
        ghosted, _, _ = _inject_first_pass_ghosts(clean, aa_cov, rng_seed=9)
        box = [0.25, 0.35, 0.35, 0.30]  # x=60..144, y=84..156
        res_box = refine(ghosted, src_u8, grown_mask, boxes=[box], overlay_color="red")
        self.assertEqual(res_box["measurements"]["boxFiltered"], 1)
        self.assertGreater(res_box["measurements"]["residuePixelsFixed"], 200)
        box_mask = np.zeros((h, w), dtype=bool)
        box_mask[84:156, 60:144] = True
        self.assertTrue(np.array_equal(res_box["pixels"][~box_mask], ghosted[~box_mask]))

    def test_validates_inputs_and_stays_within_sandbox_memory_budget_at_one_megapixel(self):
        _, refine = load_helpers()
        h, w = 1000, 1000
        clean = np.full((h, w, 4), 255, dtype=np.uint8)
        clean[120:880, 180:820, :3] = (184, 184, 186)
        stroke = np.zeros((h, w), dtype=bool)
        stroke[380:520, 140:860] = True
        src = clean.astype(np.float32)
        o = np.array([205.0, 68.0, 48.0], dtype=np.float32)
        src[stroke, :3] = 0.64 * o + 0.36 * src[stroke, :3]
        src_u8 = np.round(np.clip(src, 0.0, 255.0)).astype(np.uint8)
        src_u8[..., 3] = 255
        base_u8 = clean.copy()
        base_u8[400:500, 220:780, :3] = (174, 174, 176)
        del clean, src

        with self.assertRaises(ValueError):
            refine(base_u8[:10, :10], src_u8, stroke)
        with self.assertRaises(ValueError):
            refine(base_u8, src_u8, stroke, antialias_px=0)

        tracemalloc.start()
        res = refine(base_u8, src_u8, stroke, overlay_color="red")
        _, peak = tracemalloc.get_traced_memory()
        tracemalloc.stop()
        self.assertGreater(res["measurements"]["residuePixelsFixed"], 10000)
        self.assertLess(res["measurements"]["maxDeltaAfter"], 3.0)
        self.assertLess(peak, 90_000_000)


if __name__ == "__main__":
    unittest.main()
