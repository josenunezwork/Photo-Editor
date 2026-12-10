"""Behaviour of unmix_overlay_text on synthetic translucent overlays, small white plates, and base_rgba repair compositing.

Run with host python3 (NumPy/SciPy): python3 -I scripts/generalImageWorker/unmixOverlayText_test.py
"""
import math
import os
import tracemalloc
import unittest

import numpy as np
from scipy import ndimage

HELPER = os.path.join(os.path.dirname(os.path.abspath(__file__)), "unmixOverlayText.py")


def load_helper():
    ns = {}
    with open(HELPER, encoding="utf-8") as fh:
        exec(compile(fh.read(), HELPER, "exec"), ns)
    return ns["unmix_overlay_text"]


def load_helpers():
    ns = {}
    with open(HELPER, encoding="utf-8") as fh:
        exec(compile(fh.read(), HELPER, "exec"), ns)
    return ns["unmix_overlay_text"], ns["level_flat_panels"]


def make_scene_with_translucent_red(
    *,
    overlay_rgb=(205.0, 68.0, 48.0),
    alpha=0.64,
):
    """Creates a synthetic 320x320 studio mailbox scene with a small white nameplate and embossed text under translucent red."""
    h, w = 320, 320
    clean = np.full((h, w, 4), 255, dtype=np.uint8)
    # Silver mailbox body on x=90..260, y=30..290
    clean[30:290, 90:260, :3] = (188, 188, 190)
    # Dark interior recess strip x=160..190
    clean[40:280, 160:190, :3] = (48, 48, 50)
    # Small white U.S. MAIL nameplate (x=200..244, y=150..186) with crisp black lettering strokes
    clean[150:186, 200:244, :3] = (246, 246, 246)
    for gx in range(205, 240, 6):
        clean[156:166, gx:gx + 3, :3] = (24, 24, 26)
        clean[171:179, gx:gx + 2, :3] = (32, 32, 34)
    # Embossed small dark text on light metal strip (x=196..250, y=112..126)
    clean[110:128, 194:254, :3] = (206, 206, 208)
    for gx in range(198, 248, 5):
        clean[115:123, gx:gx + 2, :3] = (28, 28, 30)

    # Translucent red diagonal/horizontal overlay crossing white backdrop, silver body, dark recess, plate, and embossed text
    stroke = np.zeros((h, w), dtype=bool)
    stroke[145:195, 20:300] = True
    stroke[105:132, 175:295] = True

    composited = clean.astype(np.float64)
    o = np.array(overlay_rgb, dtype=np.float64)
    composited[stroke, :3] = alpha * o + (1.0 - alpha) * composited[stroke, :3]
    composited = np.round(np.clip(composited, 0, 255)).astype(np.uint8)
    composited[..., 3] = 255
    return clean, composited, stroke


def make_thin_stroke_scene(low_tone, *, speckled=False, width=2, alpha=0.6, ink=(200.0, 40.0, 40.0)):
    """Thin translucent strokes over a 24 px checker of 205 and low_tone: no stroke has a uniform 7x7 core.

    speckled=True instead puts sparse low_tone specks on one 205 tone, which defeats the wide-window estimate too.
    """
    h, w = 160, 240
    y, x = np.indices((h, w))
    clean = np.full((h, w, 4), 255, dtype=np.uint8)
    clean[..., :3] = 205
    low = (x * 7 + y * 13) % 10 == 0 if speckled else ((y // 24 + x // 24) % 2).astype(bool)
    clean[low, :3] = low_tone
    stroke = np.zeros((h, w), dtype=bool)
    for row in range(40, 130, 12):
        stroke[row:row + width, 30:210] = True
    marked = clean.copy()
    mixed = alpha * np.array(ink) + (1.0 - alpha) * clean[stroke, :3].astype(np.float64)
    marked[stroke, :3] = np.rint(mixed).astype(np.uint8)
    return clean, marked, stroke, ndimage.binary_dilation(stroke, iterations=4)


class UnmixOverlayTextTests(unittest.TestCase):
    def test_measured_removal_fits_thin_strokes_over_two_tones_only_when_corroborated(self):
        ns = {}
        with open(HELPER, encoding="utf-8") as fh:
            exec(compile(fh.read(), HELPER, "exec"), ns)
        unmix = ns["unmix_overlay_text"]
        clean, marked, stroke, mask = make_thin_stroke_scene(120)
        # Without the opt-in the measured fit refuses exactly as before.
        established = unmix(marked, mask, edit_mask=mask, report_opacity_evidence=True,
                            _measured_evidence={}, _require_measured_fit=True)
        np.testing.assert_array_equal(established["pixels"], marked)
        self.assertNotIn("thinStrokeFit", established["measurements"])
        evidence = {}
        res = unmix(marked, mask, edit_mask=mask, report_opacity_evidence=True,
                    _measured_evidence=evidence, _require_measured_fit=True, _thin_stroke_fit=True)
        m = res["measurements"]
        self.assertEqual(m["thinStrokeFit"], 1)
        self.assertEqual(m["isTranslucent"], 1)
        self.assertGreaterEqual(m["pairedSurfaceSpan"], 25)
        self.assertLessEqual(m["fitMae"], 3)
        self.assertAlmostEqual(m["overlayAlpha"], 0.6, delta=0.03)
        self.assertGreater(m["changedPixels"], 0)
        self.assertLessEqual(len(m), 20)
        error = np.abs(res["pixels"][stroke, :3].astype(float) - clean[stroke, :3])
        self.assertLess(float(error.mean()), 2.0)
        # The corroborated thin fit is what later measured steps read from the shared cache.
        (fits,) = [entry[2] for entry in evidence.values()]
        self.assertTrue(fits["without_shadow"]["thinFit"])
        # Callers outside measured removal never see the thin estimator.
        plain = unmix(marked, mask, edit_mask=mask, _thin_stroke_fit=True)
        np.testing.assert_array_equal(plain["pixels"], marked)
        self.assertNotIn("thinStrokeFit", plain["measurements"])

    def test_thin_stroke_fit_on_one_tone_is_refused_and_never_shared(self):
        ns = {}
        with open(HELPER, encoding="utf-8") as fh:
            exec(compile(fh.read(), HELPER, "exec"), ns)
        _, marked, _, mask = make_thin_stroke_scene(120, speckled=True)
        rgb = marked[..., :3].astype(np.float32)
        seed = np.zeros(mask.shape, dtype=bool)
        for row in range(40, 130, 12):
            seed[row:row + 2, 30:210] = True
        thin = ns["_uot_estimate_overlay_thin"](rgb, seed, seed, None)
        self.assertTrue(thin["thinFit"])
        self.assertLess(thin["pairedSurfaceSpan"], 25)
        self.assertFalse(ns["_uot_corroborated_fit"](thin))
        evidence = {}
        res = ns["unmix_overlay_text"](marked, mask, edit_mask=mask, report_opacity_evidence=True,
                                       _measured_evidence=evidence, _require_measured_fit=True, _thin_stroke_fit=True)
        np.testing.assert_array_equal(res["pixels"], marked)
        self.assertNotIn("thinStrokeFit", res["measurements"])
        (fits,) = [entry[2] for entry in evidence.values()]
        self.assertIn("without_shadow", fits)
        self.assertIsNone(fits["without_shadow"])

    def test_recovers_original_metal_and_hardware_where_a_soft_stroke_crosses_them(self):
        unmix = load_helper()
        h, w = 424, 600
        y, x = np.indices((h, w))
        clean = np.full((h, w, 4), 255, dtype=np.uint8)
        grain = np.rint(2 * np.sin(x / 4) + 1.5 * np.cos(y * 1.3)).astype(np.int16)
        cabinet = (x >= 162) & (x < 440) & (y >= 24) & (y < 400)
        clean[cabinet, :3] = np.array([76, 58, 49]) + grain[cabinet, None]
        recess = cabinet & (x >= 292) & (x <= 365)
        clean[recess, :3] = np.array([47, 46, 43]) + grain[recess, None]
        shelf = recess & (y >= 199) & (y < 203)
        clean[shelf, :3] = (184, 185, 185)
        clean[197:224, 236:264, :3] = 222
        clean[204:217, 240:244, :3] = 22
        clean[204:217, 248:252, :3] = 22
        clean[((x - 389) ** 2 + (y - 198) ** 2) <= 36, :3] = 186
        clean[((x - 390) ** 2 + (y - 198) ** 2) <= 4, :3] = 24
        clean[150:153, 363:435, :3] = 21
        clean[..., 3] = 213
        amount = np.clip((24 - np.abs(y + 0.30 * x - 289)) / 1.8, 0, 1) * 0.64
        rgb = clean[..., :3].astype(np.float32)
        observed = (1 - amount[..., None]) * rgb + amount[..., None] * np.array([205, 68, 48])
        luma_weights = np.array([0.299, 0.587, 0.114])
        light = observed @ luma_weights
        # Reproduce the watermark's color spreading a little farther than its luminance in a JPEG.
        luma_added = light - rgb @ luma_weights
        chroma_added = observed - rgb - luma_added[..., None]
        source = clean.copy()
        source[..., :3] = np.rint(np.clip(rgb + luma_added[..., None] + ndimage.gaussian_filter(
            chroma_added, sigma=(0.8, 0.8, 0),
        ), 0, 255)).astype(np.uint8)
        # A few dark JPEG samples around a letter can survive chroma removal on an otherwise white margin.
        stroke_distance = np.abs(y + 0.30 * x - 289)
        open_margin = (x > 60) & (x < 130) & (x % 13 == 0)
        beside_cabinet = (x == 153) | (x == 156)
        white_ringing = (open_margin | beside_cabinet) & (stroke_distance > 24) & (stroke_distance < 26)
        source[white_ringing, :3] -= 72
        footprint = ndimage.binary_dilation(amount > 0, iterations=10)
        allowed = footprint & (x != 309)

        result = unmix(source, footprint, edit_mask=allowed)
        restored = result["pixels"]
        error = np.abs(restored[..., :3].astype(float) - rgb)
        self.assertLess(error[allowed & cabinet].mean(), 2.0)
        self.assertLess(error[allowed & shelf].mean(), 9.0)
        self.assertLess(error[204:217, 240:252].mean(), 8.0)
        self.assertLess(error[allowed & ~cabinet].mean(), 3.0)
        np.testing.assert_array_equal(restored[white_ringing], clean[white_ringing])
        self.assertEqual(result["measurements"].get("sourceDetailRecovered", 0), 1)
        self.assertEqual(result["measurements"]["shadowPixelsCorrected"], 0)
        self.assertLessEqual(len(result["measurements"]), 20)
        np.testing.assert_array_equal(restored[~allowed], source[~allowed])
        np.testing.assert_array_equal(restored[..., 3], source[..., 3])

    def test_estimates_overlay_color_and_opacity_and_recovers_plate_on_device(self):
        unmix = load_helper()
        clean, composited, stroke = make_scene_with_translucent_red()
        res = unmix(composited, stroke)
        self.assertEqual(res["revision"], "unmix-overlay-text-v7")
        m = res["measurements"]
        self.assertLessEqual(len(m), 20)
        for k, v in m.items():
            self.assertIsInstance(v, (int, float), k)
            self.assertTrue(math.isfinite(float(v)), k)
        self.assertEqual(m["isTranslucent"], 1)
        self.assertEqual(m["hasDropShadow"], 0)
        self.assertEqual(m["unmixFirstAllowed"], 1)
        self.assertGreaterEqual(len(res["plateRects"]), 1)
        self.assertEqual(len(res["plateRects"][0]), 4)
        self.assertAlmostEqual(m["overlayAlpha"], 0.64, delta=0.04)
        self.assertAlmostEqual(m["overlayR"], 205.0, delta=8.0)
        self.assertAlmostEqual(m["overlayG"], 68.0, delta=8.0)
        self.assertAlmostEqual(m["overlayB"], 48.0, delta=8.0)
        self.assertGreaterEqual(m["platesRecovered"], 1)

        out = res["pixels"]
        self.assertEqual(out.shape, composited.shape)
        self.assertEqual(out.dtype, np.uint8)
        self.assertTrue(np.array_equal(out[..., 3], composited[..., 3]))

        # White plate background and black printed lettering are cleanly recovered with zero red tint.
        plate_bg = out[152:155, 202:242, :3].astype(np.float64)
        self.assertGreater(plate_bg.mean(), 235.0)
        self.assertLess(np.abs(plate_bg[..., 0] - plate_bg[..., 1]).max(), 8.0)
        plate_ink = out[158:164, 205:208, :3].astype(np.float64)
        self.assertLess(plate_ink.mean(), 55.0)
        # Embossed dark text on light metal strip is also crisp and readable.
        embossed_ink = out[117:121, 198:200, :3].astype(np.float64)
        self.assertLess(embossed_ink.mean(), 60.0)
        # Overall error against clean ground truth inside the white plate is tiny.
        plate_mae = np.abs(out[150:186, 200:244, :3].astype(float) - clean[150:186, 200:244, :3].astype(float)).mean()
        self.assertLess(plate_mae, 4.0)

    def test_plates_mode_transplants_only_recovered_plates_onto_base_rgba(self):
        unmix = load_helper()
        clean, composited, stroke = make_scene_with_translucent_red()
        # Simulate a Gemini candidate that cleaned the silver body well but hallucinated an orange box over the white plate.
        gemini_cand = clean.copy()
        gemini_cand[150:186, 200:244, :3] = (232, 148, 108)
        res = unmix(composited, stroke, mode="plates", base_rgba=gemini_cand)
        out = res["pixels"]
        # The orange hallucination on the white plate is replaced with crisp black-on-white recovered pixels.
        plate_mae = np.abs(out[150:186, 200:244, :3].astype(float) - clean[150:186, 200:244, :3].astype(float)).mean()
        self.assertLess(plate_mae, 5.0)
        # Unrelated silver door region away from plates keeps base_rgba exact.
        self.assertTrue(np.array_equal(out[210:260, 100:150], gemini_cand[210:260, 100:150]))

    def test_local_plate_restore_analyzes_full_nameplate_but_writes_only_inside_both_masks(self):
        unmix = load_helper()
        clean, composited, stroke = make_scene_with_translucent_red()
        base = clean.copy()
        base[158:164, 210:215, :3] = (220, 100, 90)
        base[..., 3] = 199
        allowed = np.zeros(stroke.shape, dtype=bool)
        allowed[158:164, 210:215] = True
        result = unmix(composited, stroke, mode="plates", base_rgba=base, edit_mask=allowed)
        out = result["pixels"]
        self.assertLess(np.abs(out[allowed, :3].astype(float) - clean[allowed, :3]).mean(), 5.0)
        np.testing.assert_array_equal(out[~allowed], base[~allowed])
        np.testing.assert_array_equal(out[..., 3], base[..., 3])

    def test_plate_restore_does_not_paste_source_detail_back_onto_a_plain_rail(self):
        unmix = load_helper()
        clean, composited, stroke = make_scene_with_translucent_red()
        clean[154:182, 117:133, :3] = 243
        clean[156:180, 122:124, :3] = 48
        region = np.s_[154:182, 117:133, :3]
        composited[region] = np.rint(0.64 * np.array([205, 68, 48]) + 0.36 * clean[region])
        base = clean.copy()
        base[region] = 200
        result = unmix(composited, stroke, mode="plates", base_rgba=base)
        self.assertTrue(any(rect[0] <= 205 < rect[2] for rect in result["plateRects"]))
        np.testing.assert_array_equal(result["pixels"][region], base[region])

    def test_plates_mode_cleans_exterior_white_backdrop_speckles_and_spares_nonwhite_backdrops(self):
        unmix = load_helper()
        clean, composited, stroke = make_scene_with_translucent_red()
        # Simulate an image-edit candidate with faint gray speckles on the exterior white backdrop inside the text mask.
        gemini_cand = clean.copy()
        gemini_cand[150:186, 200:244, :3] = (232, 148, 108)
        gemini_cand[160:176, 30:70, :3] = (234, 234, 234)
        gemini_cand[160:176, 270:294, :3] = (238, 236, 236)
        res = unmix(composited, stroke, mode="plates", base_rgba=gemini_cand, clean_white_backdrop=True)
        out = res["pixels"]
        # Both exterior white backdrop patches snap to pure (255, 255, 255).
        self.assertEqual(int(out[165:172, 35:65, :3].min()), 255)
        self.assertEqual(int(out[165:172, 274:290, :3].min()), 255)
        self.assertGreater(res["measurements"]["whiteBackdropCleanedPx"], 200)
        # Disabling clean_white_backdrop leaves the exterior speckles untouched.
        res_no_bg = unmix(composited, stroke, mode="plates", base_rgba=gemini_cand, clean_white_backdrop=False)
        self.assertEqual(int(res_no_bg["measurements"]["whiteBackdropCleanedPx"]), 0)
        self.assertTrue(np.array_equal(res_no_bg["pixels"][160:176, 30:70], gemini_cand[160:176, 30:70]))

        # Non-white grey backdrop must never be snapped to white even with clean_white_backdrop=True.
        grey_clean = clean.copy()
        grey_clean[clean[..., 0] == 255, :3] = (180, 182, 185)
        grey_comp = grey_clean.astype(np.float64)
        o = np.array([205.0, 68.0, 48.0])
        grey_comp[stroke, :3] = 0.64 * o + 0.36 * grey_comp[stroke, :3]
        grey_comp = np.round(np.clip(grey_comp, 0, 255)).astype(np.uint8)
        grey_comp[..., 3] = 255
        res_grey = unmix(grey_comp, stroke, mode="plates", base_rgba=grey_clean, clean_white_backdrop=True)
        self.assertEqual(int(res_grey["measurements"]["whiteBackdropCleanedPx"]), 0)
        self.assertTrue(np.array_equal(res_grey["pixels"][160:176, 30:70], grey_clean[160:176, 30:70]))

    def test_detects_dark_drop_shadow_and_light_halo_companions_within_16px(self):
        unmix = load_helper()
        clean, _, stroke = make_scene_with_translucent_red()
        h, w = stroke.shape
        # Dark drop shadow shifted (-5, +5) around the translucent red strokes (like T3).
        shadow_scene = clean.copy().astype(np.float64)
        shifted = np.zeros_like(stroke)
        shifted[5:, :-5] = stroke[:-5, 5:]
        shadow_only = shifted & ~stroke
        shadow_scene[shadow_only, :3] = np.maximum(0.0, shadow_scene[shadow_only, :3] - 75.0)
        o = np.array([205.0, 68.0, 48.0])
        shadow_scene[stroke, :3] = 0.64 * o + 0.36 * shadow_scene[stroke, :3]
        shadow_u8 = np.round(np.clip(shadow_scene, 0, 255)).astype(np.uint8)
        shadow_u8[..., 3] = 255
        grown_mask = stroke | shifted
        res_dark = unmix(shadow_u8, grown_mask, mode="auto")
        self.assertEqual(res_dark["measurements"]["hasDropShadow"], 1)
        self.assertEqual(res_dark["measurements"]["unmixFirstAllowed"], 0)
        self.assertGreaterEqual(len(res_dark["plateRects"]), 1)

        # Light halo companion within 16 px on a dark background also forbids unmix-first.
        dark_bg = np.full((h, w, 4), 255, dtype=np.uint8)
        dark_bg[..., :3] = (48, 48, 52)
        dark_bg[150:186, 200:244, :3] = (242, 242, 242)
        for gx in range(205, 240, 6):
            dark_bg[156:166, gx:gx + 3, :3] = (20, 20, 22)
        halo_scene = dark_bg.astype(np.float64)
        halo_scene[shadow_only, :3] = np.minimum(255.0, halo_scene[shadow_only, :3] + 85.0)
        halo_scene[stroke, :3] = 0.64 * o + 0.36 * halo_scene[stroke, :3]
        halo_u8 = np.round(np.clip(halo_scene, 0, 255)).astype(np.uint8)
        halo_u8[..., 3] = 255
        res_light = unmix(halo_u8, grown_mask, mode="auto")
        self.assertEqual(res_light["measurements"]["hasDropShadow"], 1)
        self.assertEqual(res_light["measurements"]["unmixFirstAllowed"], 0)

    def test_a_crossing_panel_seam_is_not_a_displaced_glyph(self):
        unmix = load_helper()
        y, x = np.indices((140, 210))
        stroke = ((y >= 64) & (y < 73) & (x >= 35) & (x < 155)) | (
            (x >= 120) & (x < 131) & (y >= 39) & (y < 100)
        )
        clean = np.full((140, 210, 4), 255, dtype=np.uint8)
        clean[:, :88, :3] = 176
        clean[:, 88:, :3] = 224
        clean[74:82, :, :3] -= 60
        source = clean.copy()
        source[stroke, :3] = np.rint(0.39 * clean[stroke, :3] + 0.61 * np.array([26, 65, 222]))
        permission = ndimage.binary_dilation(stroke, iterations=7)
        result = unmix(source, permission, overlay_color="blue", report_opacity_evidence=True,
                       allow_boundary_recovery=True)
        self.assertEqual(result["measurements"]["hasDropShadow"], 0)
        self.assertEqual(result["measurements"]["unmixFirstAllowed"], 1)
        np.testing.assert_array_equal(result["pixels"][~permission], source[~permission])
        np.testing.assert_array_equal(result["pixels"][..., 3], source[..., 3])

    def test_respects_edit_mask_and_preserves_alpha(self):
        unmix = load_helper()
        _, composited, stroke = make_scene_with_translucent_red()
        composited[..., 3] = 200
        edit_mask = np.zeros(stroke.shape, dtype=bool)
        edit_mask[140:200, 190:255] = True
        res = unmix(composited, stroke, edit_mask=edit_mask)
        out = res["pixels"]
        self.assertTrue(np.array_equal(out[..., 3], composited[..., 3]))
        self.assertTrue(np.array_equal(out[~edit_mask], composited[~edit_mask]))
        self.assertGreater(res["measurements"]["changedPixels"], 0)

    def test_handles_single_plain_white_background_estimation(self):
        unmix = load_helper()
        h, w = 220, 220
        clean = np.full((h, w, 4), 255, dtype=np.uint8)
        # Small white plate with black text on a slightly grey border, surrounded only by white background
        clean[80:130, 80:140, :3] = (242, 242, 242)
        for gx in range(86, 134, 6):
            clean[92:118, gx:gx + 3, :3] = (15, 15, 15)
        stroke = np.zeros((h, w), dtype=bool)
        stroke[70:140, 20:200] = True
        comp = clean.astype(np.float64)
        o = np.array([210.0, 60.0, 50.0])
        comp[stroke, :3] = 0.6 * o + 0.4 * comp[stroke, :3]
        comp = np.round(np.clip(comp, 0, 255)).astype(np.uint8)
        comp[..., 3] = 255
        res = unmix(comp, stroke)
        self.assertEqual(res["measurements"]["isTranslucent"], 1)
        plate_mae = np.abs(res["pixels"][85:125, 85:135, :3].astype(float) - clean[85:125, 85:135, :3].astype(float)).mean()
        self.assertLess(plate_mae, 8.0)

    def test_plates_mode_spares_dark_warm_cabinet_surround_and_cleans_green_ringing_on_neutral_plates(self):
        unmix = load_helper()
        h, w = 320, 320
        clean = np.full((h, w, 4), 255, dtype=np.uint8)
        # Warm dark-bronze cabinet body (like T4) where naive d_o chroma subtraction turns unstroked metal dark green.
        clean[40:280, 60:260, :3] = (82, 58, 44)
        # Narrow white "1P" tag (16x22) surrounded immediately by dark bronze.
        clean[148:170, 152:168, :3] = (242, 242, 242)
        clean[152:166, 155:157, :3] = (24, 24, 24)
        clean[152:166, 160:162, :3] = (24, 24, 24)
        clean[152:154, 162:166, :3] = (24, 24, 24)
        clean[158:160, 162:166, :3] = (24, 24, 24)
        clean[152:160, 164:166, :3] = (24, 24, 24)
        # Compact white "U.S. MAIL" plate (36x18) on the same bronze cabinet.
        clean[90:108, 142:178, :3] = (244, 244, 244)
        for gx in range(146, 174, 5):
            clean[94:102, gx:gx + 2, :3] = (22, 22, 24)

        stroke = np.zeros((h, w), dtype=bool)
        stroke[82:182, 136:186] = True
        stroke[140:180, 20:300] = True
        comp = clean.astype(np.float64)
        o = np.array([205.0, 68.0, 48.0], dtype=np.float64)
        comp[stroke, :3] = 0.64 * o + 0.36 * comp[stroke, :3]
        # Inject synthetic green 4:2:0 JPEG ringing spikes on a few stroked white-plate pixels.
        comp[92:94, 148:170, 1] = np.minimum(255.0, comp[92:94, 148:170, 1] + 22.0)
        comp_u8 = np.round(np.clip(comp, 0, 255)).astype(np.uint8)
        comp_u8[..., 3] = 255

        # Simulate an IE1 result with clean warm bronze and blurred/garbled plates.
        ie1 = clean.copy()
        ie1[148:170, 152:168, :3] = (195, 190, 188)
        ie1[90:108, 142:178, :3] = (210, 160, 150)

        res = unmix(comp_u8, stroke, mode="plates", base_rgba=ie1, clean_white_backdrop=True)
        out = res["pixels"]
        # Both plates are recovered as crisp dark ink on bright neutral white with zero green spike.
        self.assertGreaterEqual(res["measurements"]["platesRecovered"], 2)
        for (x0, y0, x1, y1) in res["plateRects"]:
            # Overlapping bright + glyph detections of the same tag must merge instead of duplicating.
            self.assertGreater(x1, x0)
            self.assertGreater(y1, y0)
        # No two returned plateRects overlap each other.
        rects = res["plateRects"]
        for i in range(len(rects)):
            for j in range(i + 1, len(rects)):
                ax0, ay0, ax1, ay1 = rects[i]
                bx0, by0, bx1, by1 = rects[j]
                overlaps = ax0 < bx1 and ax1 > bx0 and ay0 < by1 and ay1 > by0
                self.assertFalse(overlaps, f"overlapping plateRects {rects[i]} and {rects[j]}")
        # Warm dark bronze 2 px outside the 1P tag keeps its warm bronze RGB with zero dark-green ring.
        ring = np.zeros((h, w), dtype=bool)
        ring[144:174, 148:172] = True
        ring[147:171, 151:169] = False
        ring_rgb = out[ring, :3].astype(np.int16)
        self.assertTrue(np.all(ring_rgb[..., 0] > ring_rgb[..., 1]), "dark bronze surround turned greenish")
        self.assertLessEqual(int(np.abs(ring_rgb - ie1[ring, :3].astype(np.int16)).max()), 4)
        # Green JPEG ringing spike inside the U.S. MAIL plate is neutralized.
        usmail = out[90:108, 142:178, :3].astype(np.int16)
        self.assertLessEqual(int((usmail[..., 1] - usmail[..., 0]).max()), 4)
        self.assertLess(float(out[94:102, 146:148, :3].mean()), 60.0)
        self.assertLess(float(out[152:166, 155:157, :3].mean()), 60.0)

    def test_validates_inputs(self):
        unmix = load_helper()
        _, composited, stroke = make_scene_with_translucent_red()
        with self.assertRaises(ValueError):
            unmix(composited, stroke, mode="bogus")
        with self.assertRaises(ValueError):
            unmix(composited, stroke[:10, :10])

    def test_stays_well_within_docker_memory_budget_at_one_megapixel(self):
        unmix = load_helper()
        h, w = 1000, 1000
        clean = np.full((h, w, 4), 255, dtype=np.uint8)
        clean[150:850, 200:800, :3] = (188, 188, 190)
        clean[380:430, 650:710, :3] = (246, 246, 246)
        for gx in range(656, 704, 6):
            clean[392:418, gx:gx + 3, :3] = (20, 20, 22)
        stroke = np.zeros((h, w), dtype=bool)
        stroke[350:550, 150:850] = True
        comp = clean.astype(np.float32)
        o = np.array([205.0, 68.0, 48.0], dtype=np.float32)
        comp[stroke, :3] = 0.64 * o + 0.36 * comp[stroke, :3]
        comp_u8 = np.round(np.clip(comp, 0, 255)).astype(np.uint8)
        comp_u8[..., 3] = 255
        del clean, comp

        tracemalloc.start()
        res = unmix(comp_u8, stroke, mode="auto")
        _, peak = tracemalloc.get_traced_memory()
        tracemalloc.stop()
        self.assertEqual(res["measurements"]["isTranslucent"], 1)
        # Must stay well under 90 MB at 1 MP so the 512 MiB Docker sandbox never trips runtime:resource-limit.
        self.assertLess(peak, 90_000_000)

    def test_level_flat_panels_evens_low_freq_tonal_ghost_preserving_grain_hardware_and_outside_mask(self):
        _, level_flat_panels = load_helpers()
        h, w = 320, 320
        rng = np.random.default_rng(7)
        # Studio white background + brushed silver door panel (x=70..250, y=40..280) with gentle vertical lighting gradient + fine grain.
        clean = np.full((h, w, 4), 255, dtype=np.uint8)
        yy, xx = np.mgrid[0:h, 0:w]
        plane = 190.0 - 0.02 * (yy - 40) + 0.01 * (xx - 70)
        grain = rng.normal(0.0, 1.4, size=(h, w))
        panel_region = (xx >= 70) & (xx < 250) & (yy >= 40) & (yy < 280)
        for ch in range(3):
            clean[..., ch] = np.where(panel_region, np.round(np.clip(plane + grain, 0, 255)), 255).astype(np.uint8)
        # Dark vertical cabinet seam at x=70..73 and x=247..250.
        clean[40:280, 70:73, :3] = (90, 90, 92)
        clean[40:280, 247:250, :3] = (90, 90, 92)
        # Metallic lock cylinder (x=96..114, y=148..166) with crisp concentric contrast.
        clean[148:166, 96:114, :3] = (120, 120, 122)
        clean[152:162, 100:110, :3] = (52, 52, 54)
        clean[155:159, 104:106, :3] = (210, 210, 212)
        # Crisp white 1P plate (x=150..180, y=145..170) protected via protect_mask.
        plate_mask = np.zeros((h, w), dtype=bool)
        plate_mask[145:170, 150:180] = True
        clean[plate_mask, :3] = (246, 246, 246)
        clean[150:164, 156:160, :3] = (20, 20, 20)

        # Removed-text edit_mask crosses the middle of the door (y=115..225, x=75..245).
        edit_mask = np.zeros((h, w), dtype=bool)
        edit_mask[115:225, 75:245] = True

        # Simulate post-edit tonal ghost: -6 luma wave inside edit_mask across the flat panel (outside lock and plate).
        ghosted = clean.copy().astype(np.float32)
        wave = -5.5 - 2.0 * np.sin((yy - 115.0) / 16.0) * np.cos((xx - 75.0) / 20.0)
        ghost_zone = edit_mask & ~plate_mask & ~((xx >= 94) & (xx < 116) & (yy >= 146) & (yy < 168))
        for ch in range(3):
            ghosted[..., ch] = np.where(ghost_zone, np.clip(ghosted[..., ch] + wave, 0.0, 255.0), ghosted[..., ch])
        ghosted_u8 = np.round(ghosted).astype(np.uint8)
        ghosted_u8[..., 3] = 200

        res = level_flat_panels(ghosted_u8, edit_mask, protect_mask=plate_mask)
        out = res["pixels"]
        m = res["measurements"]
        self.assertEqual(m["flatPanelLeveled"], 1)
        self.assertGreaterEqual(m["flatPanelCount"], 1)
        self.assertGreater(m["flatPanelPixels"], 5000)
        self.assertGreater(m["flatPanelShiftBefore"], 3.0)
        self.assertLess(m["flatPanelShiftAfter"], m["flatPanelShiftBefore"] * 0.5)
        self.assertGreaterEqual(len(res["panelRects"]), 1)

        # Outside edit_mask and alpha channel stay bit-identical.
        self.assertTrue(np.array_equal(out[~edit_mask], ghosted_u8[~edit_mask]))
        self.assertTrue(np.array_equal(out[..., 3], ghosted_u8[..., 3]))
        # Hardware lock core and protected 1P plate stay untouched.
        self.assertTrue(np.array_equal(out[150:164, 98:112, :3], ghosted_u8[150:164, 98:112, :3]))
        self.assertTrue(np.array_equal(out[plate_mask, :3], ghosted_u8[plate_mask, :3]))
        # Interior flat metal matches the clean ground truth closely AND preserves brushed micro-grain.
        eval_zone = (xx >= 128) & (xx < 238) & (yy >= 180) & (yy < 218)
        mae_before = float(np.abs(ghosted_u8[eval_zone, :3].astype(float) - clean[eval_zone, :3].astype(float)).mean())
        mae_after = float(np.abs(out[eval_zone, :3].astype(float) - clean[eval_zone, :3].astype(float)).mean())
        self.assertGreater(mae_before, 3.5)
        self.assertLess(mae_after, 1.5)
        hf_after = float(np.diff(out[eval_zone, 0].astype(float)).std())
        hf_clean = float(np.diff(clean[eval_zone, 0].astype(float)).std())
        self.assertGreater(hf_after, hf_clean * 0.75)

        # Already-uniform clean panel is not altered unnecessarily.
        clean_res = level_flat_panels(clean, edit_mask, protect_mask=plate_mask)
        self.assertEqual(clean_res["measurements"]["flatPanelLeveled"], 0)
        self.assertTrue(np.array_equal(clean_res["pixels"], clean))

    def test_base_rgba_rejects_non_plates_modes(self):
        unmix = load_helper()
        clean, composited, stroke = make_scene_with_translucent_red()
        with self.assertRaises(ValueError):
            unmix(composited, stroke, mode="auto", base_rgba=clean)
        with self.assertRaises(ValueError):
            unmix(composited, stroke, mode="unmix", base_rgba=clean)
        with self.assertRaises(ValueError):
            unmix(composited, stroke, base_rgba=clean)

    def test_auto_mode_cleans_antialiased_stroke_rim_on_white_and_textured_grey_panels_strictly_inside_mask(self):
        unmix = load_helper()
        h, w = 320, 320
        yy, xx = np.mgrid[0:h, 0:w]

        # Build antialiased diagonal + horizontal red strokes (4x supersampled + Gaussian AA) with subtle
        # compression-style chroma/luma ringing along the stroke boundary (as seen on real JPEG product photos).
        hi = np.zeros((h * 4, w * 4), dtype=np.float32)
        yy4, xx4 = np.mgrid[0:h * 4, 0:w * 4]
        d1 = np.abs((yy4 - 160 * 4) * 0.65 + (xx4 - 160 * 4) * 0.76)
        hi[(d1 < 14 * 4) & (xx4 > 65 * 4) & (xx4 < 255 * 4) & (yy4 > 65 * 4) & (yy4 < 255 * 4)] = 1.0
        hi[(yy4 >= 100 * 4) & (yy4 < 126 * 4) & (xx4 >= 90 * 4) & (xx4 < 230 * 4)] = 1.0
        aa_cov = ndimage.gaussian_filter(hi.reshape(h, 4, w, 4).mean(axis=(1, 3)), sigma=0.75)
        alpha_map = np.clip(aa_cov * 0.64, 0.0, 0.64)
        o = np.array([205.0, 68.0, 48.0], dtype=np.float64)

        # Synthetic 4:2:0-style edge ringing impulses concentrated 2-4 px inside the stroke boundary
        # (which 1/(1 - alpha) amplifies into a bright/dark/green rim unless cleaned).
        core_stroke = aa_cov >= 0.85
        inner_ring = core_stroke & ~ndimage.binary_erosion(core_stroke, iterations=4) & ndimage.binary_erosion(core_stroke, iterations=1)
        rng = np.random.default_rng(19)
        ring_impulse = np.zeros((h, w, 3), dtype=np.float64)
        impulse_spots = inner_ring & (rng.random((h, w)) < 0.35)
        signs = np.where(rng.random((h, w)) < 0.5, 1.0, -1.0)
        ring_impulse[impulse_spots, 0] = signs[impulse_spots] * 5.0
        ring_impulse[impulse_spots, 1] = signs[impulse_spots] * 9.0
        ring_impulse[impulse_spots, 2] = -signs[impulse_spots] * 4.0

        grown_mask = ndimage.binary_dilation(aa_cov > 0.02, iterations=6)
        tight_mask = ndimage.binary_dilation(aa_cov > 0.02, iterations=1)
        rim_eval = ndimage.binary_dilation(aa_cov > 0.05, iterations=2) & ~ndimage.binary_erosion(core_stroke, iterations=5)

        # Case 1: Antialiased red text over an interior white panel (non-border-connected).
        white_clean = np.full((h, w, 4), 255, dtype=np.uint8)
        white_clean[..., :3] = (88, 90, 94)
        white_clean[30:290, 30:290, :3] = (246, 246, 246)
        white_comp = white_clean.astype(np.float64)
        white_comp[..., :3] = alpha_map[..., None] * o + (1.0 - alpha_map[..., None]) * white_comp[..., :3] + ring_impulse
        white_u8 = np.round(np.clip(white_comp, 0, 255)).astype(np.uint8)
        white_u8[..., 3] = 240

        res_white = unmix(white_u8, grown_mask, mode="auto", overlay_color="red")
        out_white = res_white["pixels"]
        self.assertTrue(np.array_equal(out_white[~grown_mask], white_u8[~grown_mask]))
        self.assertTrue(np.array_equal(out_white[..., 3], white_u8[..., 3]))
        white_rim_err = np.abs(out_white[rim_eval, :3].astype(float) - white_clean[rim_eval, :3].astype(float)).mean(axis=-1)
        self.assertLess(float(white_rim_err.mean()), 2.0)
        self.assertLess(float(np.percentile(white_rim_err, 95)), 5.0)
        # Tight mask must also leave every pixel outside overlay_mask byte-identical.
        res_white_tight = unmix(white_u8, tight_mask, mode="auto", overlay_color="red")
        self.assertTrue(np.array_equal(res_white_tight["pixels"][~tight_mask], white_u8[~tight_mask]))

        # Case 2: Antialiased red text over a textured brushed-grey panel with fine grain.
        grey_clean = np.full((h, w, 4), 255, dtype=np.uint8)
        panel_grad = 178.0 + 0.03 * (xx - 30) - 0.02 * (yy - 30)
        grain = rng.normal(0.0, 2.0, size=(h, w)) + rng.normal(0.0, 1.2, size=(h, 1))
        panel = (xx >= 30) & (xx < 290) & (yy >= 30) & (yy < 290)
        for ch in range(3):
            grey_clean[..., ch] = np.where(panel, np.round(np.clip(panel_grad + grain, 0, 255)), 255).astype(np.uint8)
        grey_comp = grey_clean.astype(np.float64)
        grey_comp[..., :3] = alpha_map[..., None] * o + (1.0 - alpha_map[..., None]) * grey_comp[..., :3] + ring_impulse
        grey_u8 = np.round(np.clip(grey_comp, 0, 255)).astype(np.uint8)
        grey_u8[..., 3] = 225

        res_grey = unmix(grey_u8, grown_mask, mode="auto", overlay_color="red")
        out_grey = res_grey["pixels"]
        self.assertTrue(np.array_equal(out_grey[~grown_mask], grey_u8[~grown_mask]))
        self.assertTrue(np.array_equal(out_grey[..., 3], grey_u8[..., 3]))
        grey_rim_err = np.abs(out_grey[rim_eval, :3].astype(float) - grey_clean[rim_eval, :3].astype(float)).mean(axis=-1)
        self.assertLess(float(grey_rim_err.mean()), 3.0)
        self.assertLess(float(np.percentile(grey_rim_err, 95)), 7.0)
        # No residual green/red chroma rim on the neutral grey panel.
        grey_rim_chroma = np.abs(out_grey[rim_eval, :3].astype(float) - out_grey[rim_eval, :3].astype(float).mean(axis=-1, keepdims=True)).max(axis=-1)
        self.assertLess(float(np.percentile(grey_rim_chroma, 95)), 3.0)
        # Deep interior keeps fine brushed texture (not flat-filled).
        deep_core = ndimage.binary_erosion(core_stroke, iterations=5)
        hf_after = float(np.diff(out_grey[deep_core, 0].astype(float)).std())
        self.assertGreater(hf_after, 1.5)
        # Tight mask leaves every pixel outside overlay_mask byte-identical.
        res_grey_tight = unmix(grey_u8, tight_mask, mode="auto", overlay_color="red")
        self.assertTrue(np.array_equal(res_grey_tight["pixels"][~tight_mask], grey_u8[~tight_mask]))

        # Case 3: Warm bronze panel beside a studio-white backdrop keeps its warm brown hue in mode="auto".
        bronze_clean = np.full((h, w, 4), 255, dtype=np.uint8)
        bronze_clean[40:280, 120:280, :3] = (86, 62, 48)
        bronze_comp = bronze_clean.astype(np.float64)
        bronze_comp[..., :3] = alpha_map[..., None] * o + (1.0 - alpha_map[..., None]) * bronze_comp[..., :3]
        bronze_u8 = np.round(np.clip(bronze_comp, 0, 255)).astype(np.uint8)
        bronze_u8[..., 3] = 255
        res_bronze = unmix(bronze_u8, grown_mask, mode="auto", overlay_color="red")
        bronze_core = deep_core & (xx >= 140) & (xx < 260) & (yy >= 60) & (yy < 260)
        bronze_rgb = res_bronze["pixels"][bronze_core, :3].astype(float)
        self.assertGreater(float((bronze_rgb[..., 0] - bronze_rgb[..., 1]).mean()), 15.0)
        self.assertGreater(float((bronze_rgb[..., 1] - bronze_rgb[..., 2]).mean()), 8.0)

    def test_preserves_rivet_highlight_and_shadow_inside_spread_drop_shadow(self):
        unmix = load_helper()
        h, w = 260, 420
        yy, xx = np.mgrid[0:h, 0:w]
        clean = np.full((h, w, 4), 255, dtype=np.uint8)
        clean[..., :3] = (224, 224, 222)
        # Left gray studio wall so opacity estimation has a second surface anchor.
        clean[:, :90, :3] = (162, 162, 160)
        # Horizontal door seam above the rivet row.
        clean[132:134, 90:, :3] = (86, 86, 88)
        # Two round embossed rivets sitting directly in the cast shadow of the letters.
        for cy, cx in ((149, 152), (149, 212)):
            r2 = (yy - cy) ** 2 + (xx - cx) ** 2
            hi = (r2 <= 25) & ((xx - cx) + (yy - cy) <= -1)
            sh = (r2 <= 25) & ((xx - cx) + (yy - cy) >= 2)
            clean[hi, :3] = (248, 248, 246)
            clean[sh, :3] = (158, 158, 160)
        clean[..., 3] = 247

        # Red lettering strokes with a spread/saturated drop shadow (gamma < 1) offset (+4, -4).
        ink = np.zeros((h, w), dtype=np.float32)
        ink[72:144, 48:114] = 1.0
        ink[88:128, 62:100] = 0.0
        ink[72:144, 134:150] = 1.0
        ink[72:144, 176:236] = 1.0
        ink[88:128, 192:220] = 0.0
        ink[72:144, 258:318] = 1.0
        ink[88:128, 274:302] = 0.0
        coverage = ndimage.gaussian_filter(ink, sigma=0.7)
        blurred = np.clip(ndimage.shift(ndimage.gaussian_filter(ink, 2.8), (4, -4), order=1), 0.0, 1.0)
        shadow = (0.48 * np.power(blurred, 0.52) * (1.0 - coverage)).astype(np.float32)
        shaded = clean[..., :3].astype(np.float32) * (1.0 - shadow[..., None]) + 14.0 * shadow[..., None]
        alpha = (coverage * 0.66)[..., None]
        comp = shaded * (1.0 - alpha) + np.array([204.0, 72.0, 53.0], dtype=np.float32) * alpha
        source = clean.copy()
        source[..., :3] = np.rint(np.clip(comp, 0.0, 255.0)).astype(np.uint8)
        grown = ndimage.binary_dilation(coverage > 0.03, iterations=22)

        res = unmix(source, grown, mode="auto", edit_mask=grown, clean_white_backdrop=False)
        out = res["pixels"]
        self.assertEqual(res["measurements"].get("sourceDetailRecovered", 0), 1)
        np.testing.assert_array_equal(out[~grown], source[~grown])
        np.testing.assert_array_equal(out[..., 3], source[..., 3])
        # Both rivets inside the shadow keep crisp 3D highlight-to-shadow contrast instead of smearing.
        for cy, cx in ((149, 152), (149, 212)):
            patch = out[cy - 6:cy + 7, cx - 6:cx + 7, :3].astype(float).mean(axis=-1)
            self.assertGreater(float(patch.max() - patch.min()), 75.0)
            self.assertGreater(float(patch.max()), 240.0)
            self.assertLess(float(patch.min()), 168.0)
        # Flat panel under the shadow recovers its clean tone without an overbright halo.
        flat_sh = (yy >= 146) & (yy <= 160) & (xx >= 252) & (xx <= 300) & (coverage == 0) & (shadow > 0.12)
        self.assertLess(float(np.abs(out[flat_sh, :3].astype(float) - clean[flat_sh, :3].astype(float)).mean()), 4.5)

    def test_reconstructs_tilted_seam_and_preserves_black_slot_across_chroma_blurred_rim(self):
        unmix = load_helper()
        h, w = 360, 460
        yy, xx = np.mgrid[0:h, 0:w]
        clean = np.full((h, w, 4), 255, dtype=np.uint8)
        # Brushed silver cabinet on x=110..420 with a dark outgoing slot, a bright vertical step edge,
        # and a perspective-tilted horizontal door seam (slope -1/8).
        cab = (xx >= 110) & (xx < 420) & (yy >= 24) & (yy < 336)
        clean[cab, :3] = (184, 185, 186)
        # Dark recessed cavity on x=330..365 and a bright vertical silver trim edge at x=322..327.
        clean[cab & (xx >= 330) & (xx < 365), :3] = (76, 77, 79)
        clean[cab & (xx >= 322) & (xx < 327), :3] = (232, 233, 234)
        clean[cab & (xx >= 327) & (xx < 330), :3] = (118, 119, 120)
        # Black outgoing mail slot at y=118..128, x=150..300.
        slot = (yy >= 118) & (yy < 128) & (xx >= 150) & (xx < 300)
        clean[slot, :3] = (14, 14, 15)
        # Perspective-tilted horizontal door seam (slope -1/8) crossing the stroke rim.
        tilted_y = 216.0 - (xx - 150.0) / 8.0
        tilted_seam = (xx >= 120) & (xx < 320) & (np.abs(yy - tilted_y) <= 1.0)
        clean[tilted_seam, :3] = (62, 63, 65)
        clean[..., 3] = 233

        # Diagonal translucent red stroke crossing white backdrop, black slot, tilted seam, and vertical edge
        # with 4:2:0-style 2x2 chroma subsampling blur so the chroma edge lags the crisp luminance edge.
        cov = np.clip((26.0 - np.abs((yy - 175.0) * 0.62 - (xx - 250.0) * 0.78)) / 1.5, 0.0, 1.0)
        cov *= (xx >= 40) & (xx < 410) & (yy >= 55) & (yy < 305)
        alpha = (cov * 0.64).astype(np.float32)
        rgb = clean[..., :3].astype(np.float32)
        obs = (1.0 - alpha[..., None]) * rgb + alpha[..., None] * np.array([205.0, 68.0, 48.0], dtype=np.float32)
        lw = np.array([0.299, 0.587, 0.114], dtype=np.float32)
        obs_l = obs @ lw
        obs_c = obs - obs_l[..., None]
        # 2x2 downsample + bilinear upsample + mild Gaussian blur reproduces JPEG 4:2:0 chroma spread.
        sub_c = obs_c.reshape(h // 2, 2, w // 2, 2, 3).mean(axis=(1, 3))
        up_c = ndimage.zoom(sub_c, (2.0, 2.0, 1.0), order=1)
        up_c = ndimage.gaussian_filter(up_c, sigma=(0.9, 0.9, 0.0))
        source = clean.copy()
        source[..., :3] = np.rint(np.clip(obs_l[..., None] + up_c, 0, 255)).astype(np.uint8)
        grown = ndimage.binary_dilation(cov > 0.02, iterations=8)

        res = unmix(source, grown, mode="auto", edit_mask=grown)
        out = res["pixels"]
        np.testing.assert_array_equal(out[~grown], source[~grown])
        np.testing.assert_array_equal(out[..., 3], source[..., 3])
        # Black outgoing slot stays dark right through the crossing stroke rim (no silver bar painted across it).
        rim_band = ndimage.binary_dilation(cov > 0.05, iterations=3) & ~ndimage.binary_erosion(cov >= 0.85, iterations=4)
        slot_cross = slot & rim_band
        self.assertGreater(int(slot_cross.sum()), 20)
        self.assertLess(float(out[slot_cross, :3].mean()), 35.0)
        # Bright vertical step edge stays crisp and continuous through the diagonal rim crossing.
        edge_cross = (xx >= 323) & (xx < 326) & rim_band
        self.assertGreater(int(edge_cross.sum()), 20)
        edge_err = np.abs(out[edge_cross, :3].astype(float) - clean[edge_cross, :3].astype(float))
        self.assertLess(float(edge_err.mean()), 4.5)
        self.assertLess(float(edge_err.max()), 20.0)
        # Perspective-tilted horizontal seam stays dark and continuous through the rim crossing.
        seam_cross = tilted_seam & rim_band
        self.assertGreater(int(seam_cross.sum()), 20)
        self.assertLess(float(np.abs(out[seam_cross, :3].astype(float) - clean[seam_cross, :3].astype(float)).mean()), 12.0)


if __name__ == "__main__":
    unittest.main()
