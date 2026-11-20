"""Behaviour of glass_recess on synthetic multi-pane cabinets and contact-occlusion fixtures.

Run with host python3 (NumPy/SciPy): python3 -I scripts/generalImageWorker/glassRecess_test.py
"""
import math
import os
import tracemalloc
import unittest

import numpy as np

HELPER = os.path.join(os.path.dirname(os.path.abspath(__file__)), "glassRecess.py")


def load_helper():
    ns = {}
    with open(HELPER, encoding="utf-8") as fh:
        exec(compile(fh.read(), HELPER, "exec"), ns)
    return ns["glass_recess"], ns["GLASS_RECESS_REVISION"]


def make_pane_bank(rows=3, cols=4, pw=46, ph=82, gap_x=18, gap_y=20, margin=16):
    """Creates a synthetic metal locker bank with bright studio-lit items inside each pane."""
    w = margin * 2 + cols * pw + (cols - 1) * gap_x
    h = margin * 2 + rows * ph + (rows - 1) * gap_y
    img = np.full((h, w, 4), 255, dtype=np.uint8)
    # Dark steel locker body frame
    img[..., :3] = (62, 58, 54)
    mask = np.zeros((h, w), dtype=bool)
    boxes = []
    palette = [
        (218, 72, 54),   # red cooler
        (232, 198, 48),  # yellow hard hat
        (215, 222, 228), # white lunchbox
        (228, 128, 44),  # orange case
    ]
    for r in range(rows):
        for c in range(cols):
            x0 = margin + c * (pw + gap_x)
            y0 = margin + r * (ph + gap_y)
            x1 = x0 + pw
            y1 = y0 + ph
            mask[y0:y1, x0:x1] = True
            boxes.append((x0, y0, x1, y1))
            # Mid-dark grey interior shelf & back wall
            img[y0:y1, x0:x1, :3] = (88, 90, 94)
            # Lower shelf strip (bright enough to show contact shadow below item)
            shelf_y = y0 + int(ph * 0.76)
            img[shelf_y:y1, x0:x1, :3] = (128, 130, 134)
            # Bright pasted-in item sitting on shelf (from 22% to 76% of pane height)
            color = palette[(r * cols + c) % len(palette)]
            ix0, ix1 = x0 + 8, x1 - 8
            iy0, iy1 = y0 + int(ph * 0.22), shelf_y
            img[iy0:iy1, ix0:ix1, :3] = color
    return img, mask, boxes


def luma(rgba):
    rgb = rgba[..., :3].astype(np.float64)
    return 0.2126 * rgb[..., 0] + 0.7152 * rgb[..., 1] + 0.0722 * rgb[..., 2]


def chroma_sat(rgba):
    rgb = rgba[..., :3].astype(np.float64)
    return rgb.max(axis=-1) - rgb.min(axis=-1)


class GlassRecessTests(unittest.TestCase):
    def test_changes_stay_strictly_inside_pane_mask_and_preserve_alpha(self):
        glass_recess, rev = load_helper()
        src, mask, _ = make_pane_bank(rows=2, cols=3)
        src[..., 3] = 240
        src[10:25, 10:25, 3] = 180
        res = glass_recess(src, mask, light_dir="top-right")
        self.assertEqual(res["revision"], rev)
        self.assertEqual(rev, "glass-recess-v1")
        out = res["pixels"]
        self.assertEqual(out.shape, src.shape)
        self.assertEqual(out.dtype, np.uint8)
        # Alpha preserved bit-exact everywhere
        self.assertTrue(np.array_equal(out[..., 3], src[..., 3]))
        # Outside pane mask bit-exact everywhere
        self.assertTrue(np.array_equal(out[~mask], src[~mask]))
        # Inside pane mask visibly changed
        diff = np.abs(out[mask, :3].astype(np.int16) - src[mask, :3].astype(np.int16))
        self.assertGreater(float(diff.mean()), 6.0)
        self.assertEqual(res["measurements"]["paneCount"], 6)
        self.assertEqual(res["measurements"]["panesEdited"], 6)
        # Measurements flat, finite, numeric, no bools
        m = res["measurements"]
        self.assertLessEqual(len(m), 24)
        for k, v in m.items():
            self.assertNotIsInstance(v, bool, k)
            self.assertIsInstance(v, (int, float), k)
            self.assertTrue(math.isfinite(float(v)), k)

    def test_edit_mask_further_confines_edits(self):
        glass_recess, _ = load_helper()
        src, mask, boxes = make_pane_bank(rows=1, cols=3)
        edit_mask = np.zeros(mask.shape, dtype=bool)
        x0, y0, x1, y1 = boxes[0]
        edit_mask[y0:y1, x0:x1] = True
        res = glass_recess(src, mask, edit_mask=edit_mask)
        out = res["pixels"]
        self.assertTrue(np.array_equal(out[~edit_mask], src[~edit_mask]))
        self.assertFalse(np.array_equal(out[edit_mask], src[edit_mask]))

    def test_top_recess_darkens_more_than_lower_center_with_smooth_falloff(self):
        glass_recess, _ = load_helper()
        h, w = 140, 100
        src = np.full((h, w, 4), 255, dtype=np.uint8)
        src[..., :3] = (170, 170, 170)
        mask = np.zeros((h, w), dtype=bool)
        mask[20:120, 20:80] = True
        res = glass_recess(src, mask, light_dir="top", contact_strength=0.0, reflection_strength=0.0)
        out = res["pixels"]
        ly = luma(out)
        top_band = ly[22:36, 32:68].mean()
        mid_band = ly[56:72, 32:68].mean()
        low_band = ly[88:104, 32:68].mean()
        # Smooth darkening toward top/back
        self.assertLess(top_band, mid_band - 8.0)
        self.assertLess(mid_band, low_band - 4.0)
        self.assertLess(low_band, 165.0)
        # Smooth vertical profile: no abrupt row-to-row jump
        col_profile = ly[22:118, 50]
        self.assertLess(float(np.abs(np.diff(col_profile)).max()), 6.0)

    def test_light_dir_shifts_side_frame_shadow_asymmetry(self):
        glass_recess, _ = load_helper()
        h, w = 140, 120
        src = np.full((h, w, 4), 255, dtype=np.uint8)
        src[..., :3] = (165, 165, 165)
        mask = np.zeros((h, w), dtype=bool)
        mask[20:120, 20:100] = True
        from_right = glass_recess(src, mask, light_dir="top-right", contact_strength=0.0, reflection_strength=0.0)["pixels"]
        from_left = glass_recess(src, mask, light_dir="top-left", contact_strength=0.0, reflection_strength=0.0)["pixels"]
        # Light from top-right means right frame jamb blocks rays entering rightward -> right interior side darker than left
        r_left_side = luma(from_right)[45:95, 24:36].mean()
        r_right_side = luma(from_right)[45:95, 84:96].mean()
        l_left_side = luma(from_left)[45:95, 24:36].mean()
        l_right_side = luma(from_left)[45:95, 84:96].mean()
        self.assertLess(r_right_side, r_left_side - 3.0)
        self.assertLess(l_left_side, l_right_side - 3.0)
        # Numeric degree and tuple forms also accepted
        by_deg = glass_recess(src, mask, light_dir=45.0, contact_strength=0.0, reflection_strength=0.0)["pixels"]
        by_vec = glass_recess(src, mask, light_dir=(0.7, -0.7), contact_strength=0.0, reflection_strength=0.0)["pixels"]
        self.assertLess(luma(by_deg)[45:95, 84:96].mean(), luma(by_deg)[45:95, 24:36].mean())
        self.assertLess(luma(by_vec)[45:95, 84:96].mean(), luma(by_vec)[45:95, 24:36].mean())

    def test_contact_occlusion_darkens_directly_beneath_lowest_bright_object(self):
        glass_recess, _ = load_helper()
        h, w = 140, 100
        src = np.full((h, w, 4), 255, dtype=np.uint8)
        src[..., :3] = (60, 60, 60)
        mask = np.zeros((h, w), dtype=bool)
        mask[15:125, 18:82] = True
        # Uniform grey interior + bright shelf floor in lower third
        src[15:125, 18:82, :3] = (72, 74, 78)
        src[85:125, 18:82, :3] = (145, 145, 148)
        # Bright object sitting from y=42..85 on the shelf
        src[42:85, 30:70, :3] = (232, 210, 64)
        with_contact = glass_recess(src, mask, light_dir="top", contact_strength=0.75, reflection_strength=0.0)["pixels"]
        no_contact = glass_recess(src, mask, light_dir="top", contact_strength=0.0, reflection_strength=0.0)["pixels"]
        # Region directly below the object bottom edge (y=85..93, x=32..68) must be notably darker with contact occlusion
        under_with = luma(with_contact)[85:93, 32:68].mean()
        under_without = luma(no_contact)[85:93, 32:68].mean()
        self.assertLess(under_with, under_without - 10.0)
        # Region well above the object (y=25..36) should be essentially unaffected by contact occlusion
        above_diff = abs(luma(with_contact)[25:36, 32:68].mean() - luma(no_contact)[25:36, 32:68].mean())
        self.assertLess(above_diff, 1.5)

    def test_glass_attenuation_reduces_saturation_and_contrast_of_contents(self):
        glass_recess, _ = load_helper()
        h, w = 120, 100
        src = np.full((h, w, 4), 255, dtype=np.uint8)
        mask = np.zeros((h, w), dtype=bool)
        mask[15:105, 18:82] = True
        src[15:105, 18:82, :3] = (95, 95, 95)
        # Vivid red stripe and bright white stripe inside pane
        src[45:75, 28:50, :3] = (235, 35, 35)
        src[45:75, 50:72, :3] = (240, 240, 240)
        attenuated = glass_recess(src, mask, depth_strength=0.0, contact_strength=0.0, glass_attenuation=0.5, reflection_strength=0.0)["pixels"]
        raw = glass_recess(src, mask, depth_strength=0.0, contact_strength=0.0, glass_attenuation=0.0, reflection_strength=0.0)["pixels"]
        # Saturation drops on the vivid red object
        self.assertLess(chroma_sat(attenuated)[48:72, 30:48].mean(), chroma_sat(raw)[48:72, 30:48].mean() - 12.0)
        # Contrast (std of luma inside pane) drops slightly
        self.assertLess(float(luma(attenuated)[mask].std()), float(luma(raw)[mask].std()) - 2.0)

    def test_reflections_are_deterministic_edge_only_and_varied_across_panes(self):
        glass_recess, _ = load_helper()
        src, mask, boxes = make_pane_bank(rows=3, cols=4)
        # Make interiors mostly dark so any positive edge reflection is cleanly measurable
        for x0, y0, x1, y1 in boxes:
            src[y0:y1, x0:x1, :3] = (14, 15, 17)
            src[y0 + 24:y0 + 62, x0 + 12:x1 - 12, :3] = (165, 125, 70)
        r1 = glass_recess(src, mask, light_dir="top-right", seed=7)
        r2 = glass_recess(src, mask, light_dir="top-right", seed=7)
        r3 = glass_recess(src, mask, light_dir="top-right", seed=42)
        # Strictly deterministic for same seed
        self.assertTrue(np.array_equal(r1["pixels"], r2["pixels"]))
        # Different seed produces different edge reflections
        self.assertFalse(np.array_equal(r1["pixels"], r3["pixels"]))

        # Reflections stay edge-only: compare reflection_strength=0.5 vs 0.0
        no_refl = glass_recess(src, mask, light_dir="top-right", reflection_strength=0.0, seed=7)["pixels"]
        delta_refl = luma(r1["pixels"]) - luma(no_refl)
        center_lifts = []
        edge_lifts = []
        pane_pos_vecs = []
        for x0, y0, x1, y1 in boxes:
            patch = delta_refl[y0:y1, x0:x1]
            ph, pw = patch.shape
            center_lifts.append(float(patch[ph // 3: 2 * ph // 3, pw // 3: 2 * pw // 3].mean()))
            edge_mask = np.ones((ph, pw), dtype=bool)
            edge_mask[ph // 4: 3 * ph // 4, pw // 4: 3 * pw // 4] = False
            edge_lifts.append(float(patch[edge_mask].max()))
            # Resample positive brightening vs source onto 16x16 grid (same check as measureGeneralImagePaneStreakRepetition)
            dl_src = luma(r1["pixels"][y0:y1, x0:x1]) - luma(src[y0:y1, x0:x1])
            pos = np.maximum(0.0, dl_src)
            gy = np.floor(np.arange(16) * (ph - 1) / 15).astype(int)
            gx = np.floor(np.arange(16) * (pw - 1) / 15).astype(int)
            grid = pos[np.ix_(gy, gx)].ravel()
            if grid.mean() >= 1.0 and grid.std() >= 1.0:
                v = grid - grid.mean()
                v = v / np.linalg.norm(v)
                pane_pos_vecs.append(v)

        # Edge reflections should stay near pane edges, barely lifting pane centers
        self.assertLess(max(center_lifts), 2.5)
        self.assertGreater(max(edge_lifts), 5.0)
        # Cross-pane correlation must stay low (varied, never repeated streak)
        if len(pane_pos_vecs) >= 4:
            dots = [float(np.dot(pane_pos_vecs[i], pane_pos_vecs[j]))
                    for i in range(len(pane_pos_vecs)) for j in range(i + 1, len(pane_pos_vecs))]
            self.assertLess(sum(dots) / len(dots), 0.18)
        # Overall signed luma delta inside panes must be negative (recessed darkening, never uniform haze)
        self.assertLess(r1["measurements"]["meanSignedLumaDelta"], -5.0)

    def test_validates_bad_inputs_and_stays_within_memory_budget(self):
        glass_recess, _ = load_helper()
        src, mask, _ = make_pane_bank(rows=2, cols=2)
        with self.assertRaises(ValueError):
            glass_recess(src[..., :3], mask)
        with self.assertRaises(ValueError):
            glass_recess(src, np.zeros((10, 10), dtype=bool))
        with self.assertRaises(ValueError):
            glass_recess(src, np.zeros_like(mask))
        with self.assertRaises(ValueError):
            glass_recess(src, mask, light_dir="diagonal-nonsense")
        with self.assertRaises(ValueError):
            glass_recess(src, mask, depth_strength=1.5)

        tracemalloc.start()
        try:
            _ = glass_recess(src, mask)
            _, peak = tracemalloc.get_traced_memory()
        finally:
            tracemalloc.stop()
        self.assertLess(peak, 64 * 1024 * 1024)

    def test_erodes_pane_masks_clear_of_frames_and_keypads_by_default(self):
        glass_recess, _ = load_helper()
        src, mask, boxes = make_pane_bank(rows=2, cols=2)
        res = glass_recess(src, mask, light_dir="top-right")
        out = res["pixels"]
        self.assertEqual(res["measurements"]["erodePx"], 2)
        # Outer 2 px perimeter of every interior pane stays bit-exact so loose SAM masks never spill onto frames/keypads.
        for x0, y0, x1, y1 in boxes:
            self.assertTrue(np.array_equal(out[y0:y0 + 2, x0:x1], src[y0:y0 + 2, x0:x1]))
            self.assertTrue(np.array_equal(out[y1 - 2:y1, x0:x1], src[y1 - 2:y1, x0:x1]))
            self.assertTrue(np.array_equal(out[y0:y1, x0:x0 + 2], src[y0:y1, x0:x0 + 2]))
            self.assertTrue(np.array_equal(out[y0:y1, x1 - 2:x1], src[y0:y1, x1 - 2:x1]))
            # Interior stays visibly recessed.
            self.assertFalse(np.array_equal(out[y0 + 4:y1 - 4, x0 + 4:x1 - 4], src[y0 + 4:y1 - 4, x0 + 4:x1 - 4]))


if __name__ == "__main__":
    unittest.main()
