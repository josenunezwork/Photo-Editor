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


class UnmixOverlayTextTests(unittest.TestCase):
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
        self.assertEqual(res["revision"], "unmix-overlay-text-v5")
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


if __name__ == "__main__":
    unittest.main()
