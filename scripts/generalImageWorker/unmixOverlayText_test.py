"""Behaviour of unmix_overlay_text on synthetic translucent overlays, small white plates, and base_rgba repair compositing.

Run with host python3 (NumPy/SciPy): python3 -I scripts/generalImageWorker/unmixOverlayText_test.py
"""
import math
import os
import tracemalloc
import unittest

import numpy as np

HELPER = os.path.join(os.path.dirname(os.path.abspath(__file__)), "unmixOverlayText.py")


def load_helper():
    ns = {}
    with open(HELPER, encoding="utf-8") as fh:
        exec(compile(fh.read(), HELPER, "exec"), ns)
    return ns["unmix_overlay_text"]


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
    def test_estimates_overlay_color_and_opacity_and_recovers_plate_on_device(self):
        unmix = load_helper()
        clean, composited, stroke = make_scene_with_translucent_red()
        res = unmix(composited, stroke)
        self.assertEqual(res["revision"], "unmix-overlay-text-v1")
        m = res["measurements"]
        self.assertLessEqual(len(m), 20)
        for k, v in m.items():
            self.assertIsInstance(v, (int, float), k)
            self.assertTrue(math.isfinite(float(v)), k)
        self.assertEqual(m["isTranslucent"], 1)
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


if __name__ == "__main__":
    unittest.main()
