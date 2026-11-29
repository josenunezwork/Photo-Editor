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


def _make_drop_shadow_scene(offset=(7, -5), softness=4.0, strength=0.58):
    h, w = 260, 480
    clean = np.full((h, w, 4), 231, dtype=np.uint8)
    clean[:170, 240:, :3] = (197, 199, 201)
    clean[170:, :, :3] = (160, 163, 165)
    clean[168:170, :, :3] = (60, 62, 64)
    clean[66:93, 150:191, :3] = 248
    clean[73:87, 159:162, :3] = 40
    clean[73:87, 167:172, :3] = 40
    yy, xx = np.ogrid[:h, :w]
    lock = (yy - 149) ** 2 + (xx - 310) ** 2 <= 7 ** 2
    clean[lock, :3] = 74
    ink = np.zeros((h, w), dtype=np.float32)
    ink[76:151, 58:118] = 1
    ink[90:136, 71:104] = 0
    ink[101:177, 160:175] = 1
    ink[101:177, 196:211] = 1
    ink[130:145, 174:197] = 1
    ink[np.abs(xx - 279 - (yy - 98) * 0.33) < 9] = 1
    ink[:98, 240:] = ink[185:, 240:] = 0
    ink[79:151, 346:415] = 1
    ink[94:135, 361:401] = 0
    coverage = ndimage.gaussian_filter(ink, sigma=0.7)
    shadow = ndimage.shift(ndimage.gaussian_filter(ink, softness), offset, order=0) * strength * (1 - coverage)
    shaded = clean[..., :3] * (1 - shadow[..., None])
    alpha = coverage[..., None] * 0.64

    def rgba(rgb):
        result = clean.copy()
        result[..., :3] = np.rint(rgb).astype(np.uint8)
        return result

    source = rgba(shaded * (1 - alpha) + np.array([205, 68, 48]) * alpha)
    grown = ndimage.binary_dilation(coverage > 0.03, iterations=22)
    return clean, source, rgba(shaded), coverage, shadow, grown, lock


class RefineOverlayResidueTests(unittest.TestCase):
    def test_preserves_a_low_contrast_bevel_alongside_a_clean_white_margin(self):
        _, refine = load_helpers()
        y, x = np.indices((170, 210))
        base = np.full((170, 210, 4), 255, dtype=np.uint8)
        base[:, 50:160, :3] = 162
        bevel = (x == 106)
        base[bevel, :3] = 142
        overlay = (y >= 76) & (y < 90) & (x >= 35) & (x < 176)
        source = base.copy()
        source[overlay, :3] = np.rint(0.4 * base[overlay, :3] + 0.6 * np.array([205, 64, 42]))
        candidate = base.copy()
        candidate[overlay & (x >= 58) & (x < 95), :3] += 12
        permission = ndimage.binary_dilation(overlay, iterations=9)
        result = refine(candidate, source, permission, edit_mask=permission, overlay_color="red", from_measured_unmix=True)
        actual = result["pixels"]
        np.testing.assert_array_equal(actual[bevel], base[bevel])
        np.testing.assert_array_equal(actual[(base[..., :3] == 255).all(axis=-1)], base[(base[..., :3] == 255).all(axis=-1)])
        self.assertLess(np.abs(actual[82, 64:84, :3].astype(float) - 162).mean(), 5)

    def test_residual_ink_on_a_seam_is_eligible_without_losing_its_contrast(self):
        _, refine = load_helpers()
        clean = np.full((120, 170, 4), 200, dtype=np.uint8)
        clean[..., 3] = 255
        clean[:, 82:88, :3] = 106
        ink = np.array([205, 64, 42], dtype=np.float32)
        stroke = np.zeros(clean.shape[:2], dtype=bool)
        stroke[53:67, 45:125] = True
        source = clean.copy()
        source[stroke, :3] = np.rint(0.4 * clean[stroke, :3] + 0.6 * ink)
        candidate = clean.copy()
        candidate[stroke & (clean[..., 0] == 106), :3] = (153, 95, 81)
        scope = ndimage.binary_dilation(stroke, iterations=5)
        protected = np.zeros_like(scope)
        protected[55, 82] = True
        result = refine(candidate, source, scope, edit_mask=scope, protect_mask=protected,
                        overlay_color="red", from_measured_unmix=True, fitted_ink=ink)["pixels"]
        np.testing.assert_array_equal(result[protected | ~scope], candidate[protected | ~scope])
        np.testing.assert_array_equal(result[..., 3], candidate[..., 3])
        np.testing.assert_allclose(result[59:64, 83:87, :3], 106, atol=2)
        np.testing.assert_array_equal(result[45:50, 82:88, :3], clean[45:50, 82:88, :3])

    def test_unmix_removes_displaced_soft_shadows_beyond_the_letter_rim(self):
        unmix, _ = load_helpers()
        for mode, offset, softness in (("auto", (7, -5), 4.0), ("unmix", (-5, 8), 2.5)):
            with self.subTest(mode=mode, offset=offset, softness=softness):
                clean, source, _, coverage, shadow, grown, _ = _make_drop_shadow_scene(offset, softness)
                permission = np.ones(grown.shape, dtype=bool)
                permission[70:150, 370:390] = False
                result = unmix(source, grown, mode=mode, edit_mask=permission, clean_white_backdrop=False)
                output = result["pixels"]
                self.assertEqual(result["measurements"]["hasDropShadow"], 1)
                letter_rim = ndimage.binary_dilation(coverage > 0.03, iterations=6)
                flat = np.zeros(grown.shape, dtype=bool)
                flat[45:148, 33:143] = True
                tail = flat & ~letter_rim & (shadow > 0.035) & grown & permission
                self.assertGreater(int(tail.sum()), 100)
                before = np.abs(source[tail, :3].astype(float) - clean[tail, :3]).mean()
                after = np.abs(output[tail, :3].astype(float) - clean[tail, :3]).mean()
                self.assertLess(after, before * 0.25)
                self.assertGreater(result["measurements"]["shadowPixelsCorrected"], 500)
                np.testing.assert_array_equal(output[~(grown & permission)], source[~(grown & permission)])
                np.testing.assert_array_equal(output[..., 3], source[..., 3])

    def test_refine_fits_the_full_source_but_writes_only_the_shadow_in_the_finding(self):
        _, refine = load_helpers()
        clean, source, candidate, coverage, shadow, grown, lock = _make_drop_shadow_scene()
        candidate[lock] = clean[lock]
        candidate[65:95, 150:191] = clean[65:95, 150:191]
        candidate[168:170] = clean[168:170]
        protect = lock.copy()
        protect[65:95, 150:191] = True
        protect[156:160, 57:67] = True
        h, w = grown.shape
        box = [33 / w, 153 / h, 100 / w, 12 / h]
        allowed = np.zeros_like(grown)
        allowed[153:165, 33:133] = True
        edit_mask = np.ones_like(grown)
        edit_mask[:, 78:83] = False
        result = refine(candidate, source, grown, boxes=[box], edit_mask=edit_mask, protect_mask=protect, antialias_px=1)
        out = result["pixels"]
        tail = allowed & edit_mask & grown & ~protect & (coverage == 0) & (shadow >= 0.035)
        self.assertGreater(int(tail.sum()), 100)
        before = np.abs(candidate[tail, :3].astype(float) - clean[tail, :3]).mean()
        after = np.abs(out[tail, :3].astype(float) - clean[tail, :3]).mean()
        self.assertLess(after, before * 0.25)
        self.assertGreater(result["measurements"]["shadowPixelsCorrected"], 100)
        exact = ~(allowed & edit_mask & grown) | protect
        np.testing.assert_array_equal(out[exact], candidate[exact])
        np.testing.assert_array_equal(out[..., 3], candidate[..., 3])
        already_clean = refine(clean, source, grown, boxes=[box], edit_mask=edit_mask, antialias_px=1)
        np.testing.assert_array_equal(already_clean["pixels"], clean)

    def test_existing_seam_and_hardware_do_not_substitute_for_drop_shadow_evidence(self):
        unmix, refine = load_helpers()
        clean, source, candidate, _, _, grown, lock = _make_drop_shadow_scene(strength=0)
        self.assertEqual(unmix(source, grown, clean_white_backdrop=False)["measurements"]["shadowPixelsCorrected"], 0)
        repaired = refine(candidate, source, grown, protect_mask=lock)
        self.assertEqual(repaired["measurements"]["shadowPixelsCorrected"], 0)
        np.testing.assert_array_equal(repaired["pixels"], clean)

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
        self.assertEqual(res_w["revision"], "refine-overlay-residue-v4")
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

        no_findings = refine(ghosted, src_u8, grown_mask, boxes=[], overlay_color="red")
        self.assertEqual(no_findings["measurements"]["changedPixels"], 0)
        np.testing.assert_array_equal(no_findings["pixels"], ghosted)

        protected = np.zeros((h, w), dtype=bool)
        protected[90:110, 80:120] = True
        restricted = grown_mask.copy()
        restricted[110:120, 80:120] = False
        result = refine(ghosted, src_u8, restricted, boxes=[box], protect_mask=protected, overlay_color="red")
        np.testing.assert_array_equal(result["pixels"][protected | ~restricted], ghosted[protected | ~restricted])

    def test_panel_refinement_preserves_a_one_pixel_door_seam(self):
        _, refine = load_helpers()
        h, w = 240, 240
        coverage, alpha = _make_antialiased_red_strokes(h, w)
        clean = np.full((h, w, 4), 255, dtype=np.uint8)
        clean[..., :3] = 180
        seam = np.zeros((h, w), dtype=bool)
        seam[145, :] = True
        clean[seam, :3] = 65
        source = clean.copy()
        source[..., :3] = np.rint(alpha[..., None] * np.array([205, 68, 48]) + (1 - alpha[..., None]) * clean[..., :3])
        base, _, _ = _inject_first_pass_ghosts(clean, coverage, seam_mask=seam)
        overlay = ndimage.binary_dilation(coverage > 0.02, iterations=8)
        result = refine(base, source, overlay, boxes=[{"x": 90, "y": 130, "width": 115, "height": 45}], overlay_color="red")
        self.assertGreater(result["measurements"]["changedPixels"], 0)
        np.testing.assert_array_equal(result["pixels"][seam], base[seam])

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

    def test_removes_dark_whiskers_and_notches_along_straight_cabinet_silhouette_with_clean_antialiased_edge(self):
        _, refine = load_helpers()
        h, w = 320, 320
        # 4x supersampled dark bronze cabinet with straight vertical left edge (x=104),
        # slightly tilted straight right edge (x = 220 - 0.03 * y), and straight top edge (y=48).
        yy4, xx4 = np.mgrid[0:h * 4, 0:w * 4]
        cab4 = (
            (xx4 >= 104.2 * 4.0)
            & (xx4 <= (220.4 - 0.03 * (yy4 / 4.0)) * 4.0)
            & (yy4 >= 48.3 * 4.0)
            & (yy4 <= 292.0 * 4.0)
        ).astype(np.float32)
        cab_cov = ndimage.gaussian_filter(cab4.reshape(h, 4, w, 4).mean(axis=(1, 3)), sigma=0.45)

        yy, xx = np.mgrid[0:h, 0:w]
        bronze_door = np.empty((h, w, 3), dtype=np.float64)
        bronze_door[..., 0] = 66.0 + 0.02 * (xx - 104.0) - 0.01 * (yy - 48.0)
        bronze_door[..., 1] = 48.0 + 0.015 * (xx - 104.0) - 0.008 * (yy - 48.0)
        bronze_door[..., 2] = 40.0 + 0.012 * (xx - 104.0) - 0.006 * (yy - 48.0)
        clean_rgb = cab_cov[..., None] * bronze_door + (1.0 - cab_cov[..., None]) * 255.0
        clean = np.full((h, w, 4), 255, dtype=np.uint8)
        clean[..., :3] = np.round(np.clip(clean_rgb, 0.0, 255.0)).astype(np.uint8)
        clean[..., 3] = 244
        # Unrelated dark grey caption mark on the white backdrop well away from the cabinet (x=28..56, y=130..145).
        clean[130:145, 28:56, :3] = (140, 140, 140)

        # Antialiased diagonal red strokes crossing left, right, and top cabinet edges onto pure white.
        hi = np.zeros((h * 4, w * 4), dtype=np.float32)
        d_diag1 = np.abs((yy4 - 165 * 4) * 0.62 + (xx4 - 160 * 4) * 0.78)
        d_diag2 = np.abs((yy4 - 60 * 4) * 0.75 - (xx4 - 162 * 4) * 0.66)
        hi[(d_diag1 < 14 * 4) & (xx4 >= 64 * 4) & (xx4 <= 258 * 4) & (yy4 >= 88 * 4) & (yy4 <= 250 * 4)] = 1.0
        hi[(d_diag2 < 11 * 4) & (xx4 >= 120 * 4) & (xx4 <= 205 * 4) & (yy4 >= 22 * 4) & (yy4 <= 105 * 4)] = 1.0
        aa_cov = ndimage.gaussian_filter(hi.reshape(h, 4, w, 4).mean(axis=(1, 3)), sigma=0.7)
        alpha_map = np.clip(aa_cov * 0.64, 0.0, 0.64)
        overlay_rgb = np.array([205.0, 68.0, 48.0], dtype=np.float64)
        src_f = alpha_map[..., None] * overlay_rgb + (1.0 - alpha_map[..., None]) * clean[..., :3].astype(np.float64)
        src_u8 = np.full((h, w, 4), 255, dtype=np.uint8)
        src_u8[..., :3] = np.round(np.clip(src_f, 0.0, 255.0)).astype(np.uint8)
        src_u8[..., 3] = clean[..., 3]
        grown_mask = ndimage.binary_dilation(aa_cov > 0.02, iterations=8)

        # Simulate a refined door candidate that still has dark bronze whiskers sticking onto the white backdrop
        # and pale/dark notches bitten into the 1-3 px cabinet silhouette rim where the red stroke rim crossed.
        base = clean.copy()
        stroke_rim = (aa_cov > 0.04) & (aa_cov < 0.92)
        right_x = 220.4 - 0.03 * yy
        left_whiskers = stroke_rim & (xx >= 92) & (xx < 104) & (yy >= 80) & (yy <= 260)
        right_whiskers = stroke_rim & (xx > right_x + 0.5) & (xx <= right_x + 12.0) & (yy >= 80) & (yy <= 260)
        top_whiskers = stroke_rim & (yy >= 36) & (yy < 48) & (xx >= 115) & (xx <= 205)
        whiskers = left_whiskers | right_whiskers | top_whiskers
        base[whiskers, :3] = (86, 74, 70)

        # Pale notch bitten into the left cabinet rim and dark smudge on the right rim.
        left_notch = stroke_rim & (xx >= 104) & (xx <= 107) & (yy >= 160) & (yy <= 235)
        right_notch = stroke_rim & (xx >= right_x - 3.0) & (xx <= right_x) & (yy >= 90) & (yy <= 155)
        base[left_notch, :3] = (196, 188, 184)
        base[right_notch, :3] = (18, 14, 14)

        res = refine(base, src_u8, grown_mask, edit_mask=grown_mask, overlay_color="red")
        out = res["pixels"]

        # Outside footprint & edit_mask and all alpha bytes remain byte-identical; unrelated backdrop caption untouched.
        self.assertTrue(np.array_equal(out[..., 3], base[..., 3]))
        self.assertTrue(np.array_equal(out[~grown_mask], base[~grown_mask]))
        self.assertTrue(np.array_equal(out[130:145, 28:56], clean[130:145, 28:56]))

        # Zero dark whiskers remain on the white backdrop (>= 2 px outside the straight cabinet silhouette).
        backdrop_left = left_whiskers & (xx <= 102)
        backdrop_right = right_whiskers & (xx >= right_x + 2.0)
        backdrop_top = top_whiskers & (yy <= 46)
        self.assertGreater(int(backdrop_left.sum()), 30)
        self.assertGreater(int(backdrop_right.sum()), 30)
        self.assertGreater(int(backdrop_top.sum()), 15)
        self.assertEqual(int(out[backdrop_left, :3].min()), 255)
        self.assertEqual(int(out[backdrop_right, :3].min()), 255)
        self.assertEqual(int(out[backdrop_top, :3].min()), 255)

        # Notches on the left and right cabinet rim are healed without altering the refined door interior.
        notch_before_mae = float(np.abs(base[left_notch | right_notch, :3].astype(float) - clean[left_notch | right_notch, :3].astype(float)).mean())
        notch_after_mae = float(np.abs(out[left_notch | right_notch, :3].astype(float) - clean[left_notch | right_notch, :3].astype(float)).mean())
        self.assertGreater(notch_before_mae, 40.0)
        self.assertLess(notch_after_mae, 8.0)

        # Clean antialiased silhouette edge matches original clean transition closely (no hard step or notch).
        edge_band = stroke_rim & (
            ((xx >= 103) & (xx <= 105) & (yy >= 160) & (yy <= 235))
            | ((np.abs(xx - right_x) <= 1.2) & (yy >= 90) & (yy <= 155))
        )
        edge_mae = float(np.abs(out[edge_band, :3].astype(float) - clean[edge_band, :3].astype(float)).mean())
        self.assertLess(edge_mae, 14.0)

        # Product interior (refined door away from rim) stays exact to the refined door.
        door_interior = (aa_cov > 0.2) & (xx >= 112) & (xx <= right_x - 8.0) & (yy >= 58) & (yy <= 280)
        door_mae = float(np.abs(out[door_interior, :3].astype(float) - base[door_interior, :3].astype(float)).mean())
        self.assertLess(door_mae, 1.5)

        # Box-scoped call around only the left crossing cleans left whiskers while leaving right side byte-identical.
        left_box = [0.25, 0.50, 0.14, 0.30]  # x=80..125, y=160..256
        res_box = refine(base, src_u8, grown_mask, edit_mask=grown_mask, boxes=[left_box], overlay_color="red")
        out_box = res_box["pixels"]
        box_mask = np.zeros((h, w), dtype=bool)
        box_mask[160:256, 80:125] = True
        self.assertTrue(np.array_equal(out_box[~box_mask], base[~box_mask]))
        self.assertEqual(int(out_box[backdrop_left & box_mask, :3].min()), 255)


if __name__ == "__main__":
    unittest.main()
