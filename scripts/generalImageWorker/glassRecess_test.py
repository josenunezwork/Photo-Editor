"""Behaviour of glass_recess on synthetic multi-pane cabinets and contact-occlusion fixtures.

Run with host python3 (NumPy/SciPy): python3 -I scripts/generalImageWorker/glassRecess_test.py
"""
import math
import os
import tracemalloc
import unittest

import numpy as np
from scipy import ndimage as ndi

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


def measure_pane_streak_repetition(src_rgba, cand_rgba, mask_bool):
    """Exact mirror of measureGeneralImagePaneStreakRepetition in generalImageCriticEvidence.ts."""
    lbl, _ = ndi.label(mask_bool)
    slices = ndi.find_objects(lbl)
    panes = []
    for comp_id, sl in enumerate(slices, 1):
        if sl is None:
            continue
        sub = lbl[sl] == comp_id
        area = int(sub.sum())
        bw = sl[1].stop - sl[1].start
        bh = sl[0].stop - sl[0].start
        if area >= 300 and bw >= 12 and bh >= 16:
            panes.append((sl[1].start, sl[0].start, bw, bh))
    if len(panes) < 4:
        return None

    pane_side = 16
    pane_len = pane_side * pane_side
    active = []
    hazy = 0
    total_pos_sum = 0.0
    total_signed_sum = 0.0

    for bx, by, bw, bh in panes:
        pos_grid = np.zeros(pane_len, dtype=np.float32)
        pos_sum = 0.0
        pos_sq_sum = 0.0
        signed_sum = 0.0
        valid = 0
        for gy in range(pane_side):
            py = by + min(bh - 1, (gy * (bh - 1)) // (pane_side - 1))
            for gx in range(pane_side):
                px = bx + min(bw - 1, (gx * (bw - 1)) // (pane_side - 1))
                if not mask_bool[py, px]:
                    continue
                s = src_rgba[py, px, :3].astype(np.float64)
                c = cand_rgba[py, px, :3].astype(np.float64)
                dl = 0.2126 * (c[0] - s[0]) + 0.7152 * (c[1] - s[1]) + 0.0722 * (c[2] - s[2])
                pos = dl if dl > 0.0 else 0.0
                pos_grid[gy * pane_side + gx] = pos
                pos_sum += pos
                pos_sq_sum += pos * pos
                signed_sum += dl
                valid += 1
        if valid < 16:
            continue
        pos_mean = pos_sum / pane_len
        signed_mean = signed_sum / valid
        pos_var = max(0.0, pos_sq_sum / pane_len - pos_mean * pos_mean)
        pos_std = math.sqrt(pos_var)
        total_pos_sum += pos_mean
        total_signed_sum += signed_mean
        if pos_mean >= 6.0 and signed_mean >= 3.0:
            hazy += 1
        if pos_mean >= 2.0 and pos_std >= 2.0:
            vec = pos_grid - pos_mean
            norm = float(np.linalg.norm(vec))
            if norm > 1e-5:
                active.append(vec / norm)

    pane_count = len(panes)
    mean_pos = total_pos_sum / pane_count
    mean_signed = total_signed_sum / pane_count
    uniform_haze = hazy >= 4 and (hazy / pane_count) >= 0.5 and mean_signed >= 3.0
    mean_corr = 0.0
    med_best = 0.0
    high_share = 0.0
    if len(active) >= 4:
        n_a = len(active)
        best = np.full(n_a, -1.0)
        pair_sum = 0.0
        high_pairs = 0
        total_pairs = 0
        for i in range(n_a):
            for j in range(i + 1, n_a):
                dot = float(np.dot(active[i], active[j]))
                pair_sum += dot
                total_pairs += 1
                if dot >= 0.5:
                    high_pairs += 1
                if dot > best[i]:
                    best[i] = dot
                if dot > best[j]:
                    best[j] = dot
        mean_corr = pair_sum / total_pairs
        high_share = high_pairs / total_pairs
        sb = np.sort(best)
        mid = len(sb) // 2
        med_best = float(sb[mid] if len(sb) % 2 == 1 else (sb[mid - 1] + sb[mid]) / 2.0)

    repeated_streaks = (
        len(active) >= 4
        and (len(active) / pane_count) >= 0.25
        and ((mean_corr >= 0.24 and med_best >= 0.55) or (mean_corr >= 0.18 and high_share >= 0.20))
    )
    return {
        "paneCount": pane_count,
        "brightenedPaneCount": len(active),
        "meanPairwiseCorrelation": mean_corr,
        "medianBestMatchCorrelation": med_best,
        "highCorrelationPairShare": high_share,
        "meanPositiveBrightening": mean_pos,
        "meanSignedLumaDelta": mean_signed,
        "uniformHaze": uniform_haze,
        "repeated": repeated_streaks or uniform_haze,
    }


class GlassRecessTests(unittest.TestCase):
    def test_changes_stay_strictly_inside_pane_mask_and_preserve_alpha(self):
        glass_recess, rev = load_helper()
        src, mask, _ = make_pane_bank(rows=2, cols=3)
        src[..., 3] = 240
        src[10:25, 10:25, 3] = 180
        res = glass_recess(src, mask, light_dir="top-right")
        self.assertEqual(res["revision"], rev)
        self.assertEqual(rev, "glass-recess-v2")
        out = res["pixels"]
        self.assertEqual(out.shape, src.shape)
        self.assertEqual(out.dtype, np.uint8)
        # Alpha preserved bit-exact everywhere
        self.assertTrue(np.array_equal(out[..., 3], src[..., 3]))
        # Outside pane mask bit-exact everywhere (ADR 0163)
        self.assertTrue(np.array_equal(out[~mask], src[~mask]))
        # Inside pane mask visibly changed
        diff = np.abs(out[mask, :3].astype(np.int16) - src[mask, :3].astype(np.int16))
        self.assertGreater(float(diff.mean()), 6.0)
        self.assertEqual(res["measurements"]["paneCount"], 6)
        self.assertEqual(res["measurements"]["panesEdited"], 6)
        # Measurements flat, finite, numeric, no bools
        m = res["measurements"]
        self.assertLessEqual(len(m), 20)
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
        top_band = ly[25:38, 32:68].mean()
        mid_band = ly[56:72, 32:68].mean()
        low_band = ly[88:104, 32:68].mean()
        # Visible interior luminance gradient: smooth darkening toward top/back
        self.assertLess(top_band, mid_band - 8.0)
        self.assertLess(mid_band, low_band - 4.0)
        self.assertLess(low_band, 165.0)
        # Smooth vertical profile inside pane: no abrupt row-to-row jump
        col_profile = ly[24:116, 50]
        self.assertLess(float(np.abs(np.diff(col_profile)).max()), 6.0)

    def test_back_cavity_behind_foreground_item_darkens_deeply_for_3d_depth(self):
        glass_recess, _ = load_helper()
        h, w = 140, 100
        src = np.full((h, w, 4), 255, dtype=np.uint8)
        src[..., :3] = (60, 60, 60)
        mask = np.zeros((h, w), dtype=bool)
        mask[16:124, 16:84] = True
        # Uniform grey back cavity behind a bright centered item
        src[16:124, 16:84, :3] = (92, 94, 98)
        src[44:98, 32:68, :3] = (224, 178, 56)
        out = glass_recess(src, mask, light_dir="top", contact_strength=0.0, reflection_strength=0.0)["pixels"]
        # Compare against a pane with the exact same grey back wall but no foreground item
        empty = src.copy()
        empty[44:98, 32:68, :3] = (92, 94, 98)
        out_empty = glass_recess(empty, mask, light_dir="top", contact_strength=0.0, reflection_strength=0.0)["pixels"]
        # Back-cavity wall right beside and behind the item should be significantly darker than in an unoccluded cavity
        side_cavity_with_item = luma(out)[50:90, 21:29].mean()
        side_cavity_empty = luma(out_empty)[50:90, 21:29].mean()
        self.assertLess(side_cavity_with_item, side_cavity_empty - 8.0)
        # And visibly darker than the foreground item sitting in front of it
        item_center = luma(out)[56:86, 40:60].mean()
        self.assertLess(side_cavity_with_item, item_center - 45.0)

    def test_light_dir_shifts_side_frame_shadow_asymmetry(self):
        glass_recess, _ = load_helper()
        h, w = 140, 120
        src = np.full((h, w, 4), 255, dtype=np.uint8)
        src[..., :3] = (165, 165, 165)
        mask = np.zeros((h, w), dtype=bool)
        mask[20:120, 20:100] = True
        from_right = glass_recess(src, mask, light_dir="top-right", contact_strength=0.0, reflection_strength=0.0)["pixels"]
        from_left = glass_recess(src, mask, light_dir="top-left", contact_strength=0.0, reflection_strength=0.0)["pixels"]
        r_left_side = luma(from_right)[45:95, 26:38].mean()
        r_right_side = luma(from_right)[45:95, 82:94].mean()
        l_left_side = luma(from_left)[45:95, 26:38].mean()
        l_right_side = luma(from_left)[45:95, 82:94].mean()
        self.assertLess(r_right_side, r_left_side - 3.0)
        self.assertLess(l_left_side, l_right_side - 3.0)
        by_deg = glass_recess(src, mask, light_dir=45.0, contact_strength=0.0, reflection_strength=0.0)["pixels"]
        by_vec = glass_recess(src, mask, light_dir=(0.7, -0.7), contact_strength=0.0, reflection_strength=0.0)["pixels"]
        self.assertLess(luma(by_deg)[45:95, 82:94].mean(), luma(by_deg)[45:95, 26:38].mean())
        self.assertLess(luma(by_vec)[45:95, 82:94].mean(), luma(by_vec)[45:95, 26:38].mean())

    def test_contact_occlusion_darkens_directly_beneath_lowest_bright_object(self):
        glass_recess, _ = load_helper()
        h, w = 140, 100
        src = np.full((h, w, 4), 255, dtype=np.uint8)
        src[..., :3] = (60, 60, 60)
        mask = np.zeros((h, w), dtype=bool)
        mask[15:125, 18:82] = True
        src[15:125, 18:82, :3] = (72, 74, 78)
        src[85:125, 18:82, :3] = (145, 145, 148)
        src[42:85, 30:70, :3] = (232, 210, 64)
        with_contact = glass_recess(src, mask, light_dir="top", contact_strength=0.75, reflection_strength=0.0)["pixels"]
        no_contact = glass_recess(src, mask, light_dir="top", contact_strength=0.0, reflection_strength=0.0)["pixels"]
        under_with = luma(with_contact)[85:93, 32:68].mean()
        under_without = luma(no_contact)[85:93, 32:68].mean()
        self.assertLess(under_with, under_without - 10.0)
        above_diff = abs(luma(with_contact)[25:36, 32:68].mean() - luma(no_contact)[25:36, 32:68].mean())
        self.assertLess(above_diff, 1.5)

    def test_glass_attenuation_reduces_saturation_and_contrast_of_contents(self):
        glass_recess, _ = load_helper()
        h, w = 120, 100
        src = np.full((h, w, 4), 255, dtype=np.uint8)
        mask = np.zeros((h, w), dtype=bool)
        mask[15:105, 18:82] = True
        src[15:105, 18:82, :3] = (95, 95, 95)
        src[45:75, 28:50, :3] = (235, 35, 35)
        src[45:75, 50:72, :3] = (240, 240, 240)
        attenuated = glass_recess(src, mask, depth_strength=0.0, contact_strength=0.0, glass_attenuation=0.5, reflection_strength=0.0)["pixels"]
        raw = glass_recess(src, mask, depth_strength=0.0, contact_strength=0.0, glass_attenuation=0.0, reflection_strength=0.0)["pixels"]
        self.assertLess(chroma_sat(attenuated)[48:72, 30:48].mean(), chroma_sat(raw)[48:72, 30:48].mean() - 10.0)
        self.assertLess(float(luma(attenuated)[mask].std()), float(luma(raw)[mask].std()) - 2.0)

    def test_bank_wide_reflection_is_global_continuous_low_contrast_and_below_streak_threshold(self):
        glass_recess, _ = load_helper()
        src, mask, boxes = make_pane_bank(rows=3, cols=4)
        # Test both regular studio-lit interiors and dark-cavity interiors
        dark_src = src.copy()
        for x0, y0, x1, y1 in boxes:
            dark_src[y0:y1, x0:x1, :3] = (14, 15, 17)
            dark_src[y0 + 24:y0 + 62, x0 + 12:x1 - 12, :3] = (165, 125, 70)

        r1 = glass_recess(dark_src, mask, light_dir="top-right", seed=7)
        r2 = glass_recess(dark_src, mask, light_dir="top-right", seed=7)
        r3 = glass_recess(dark_src, mask, light_dir="top-right", seed=42)
        self.assertTrue(np.array_equal(r1["pixels"], r2["pixels"]))
        self.assertFalse(np.array_equal(r1["pixels"], r3["pixels"]))

        # Measure pure reflection contribution on a uniform dark-glass bank so sRGB gamma on
        # foreground items does not confound the spatial profile of the global reflection field.
        uniform_dark = dark_src.copy()
        for x0, y0, x1, y1 in boxes:
            uniform_dark[y0:y1, x0:x1, :3] = (24, 26, 28)
        u_refl = glass_recess(uniform_dark, mask, light_dir="top-right", seed=7)["pixels"]
        u_no_refl = glass_recess(uniform_dark, mask, light_dir="top-right", reflection_strength=0.0, seed=7)["pixels"]
        delta_refl = luma(u_refl) - luma(u_no_refl)

        # Bank-wide continuity: reflection varies smoothly across columns rather than repeating identically per pane,
        # and never piles up as bright vertical smudges along left/right pane edges.
        pane_means = []
        edge_vs_center_excess = []
        for x0, y0, x1, y1 in boxes:
            patch = delta_refl[y0 + 4:y1 - 4, x0 + 4:x1 - 4]
            pane_means.append(float(patch.mean()))
            ph, pw = patch.shape
            left_right_edges = np.concatenate([patch[:, :4].ravel(), patch[:, -4:].ravel()])
            center_strip = patch[:, pw // 3: 2 * pw // 3].ravel()
            edge_vs_center_excess.append(float(left_right_edges.mean() - center_strip.mean()))

        # Reflection is visible on the bank-wide band and varies smoothly across panes (some panes catch more than others)
        self.assertGreater(max(pane_means), 1.5)
        self.assertGreater(max(pane_means) - min(pane_means), 1.0)
        # Low contrast: never washes panes out into milky glare
        self.assertLess(max(pane_means), 14.0)
        # No vertical edge smudge concentrating brightness along left/right pane borders
        self.assertLess(max(edge_vs_center_excess), 1.0)

        # Repeated-stripe metric strictly below the streak check's threshold on both standard and dark-cavity banks
        for label, img_case in (("standard", src), ("dark-cavity", dark_src)):
            for rs in (0.5, 0.8):
                out_case = glass_recess(img_case, mask, light_dir="top-right", seed=7, reflection_strength=rs)["pixels"]
                streak = measure_pane_streak_repetition(img_case, out_case, mask)
                self.assertIsNotNone(streak, label)
                self.assertFalse(streak["repeated"], f"{label} rs={rs}: {streak}")
                self.assertFalse(streak["uniformHaze"], f"{label} rs={rs}: {streak}")
                self.assertLess(streak["meanPairwiseCorrelation"], 0.18, f"{label} rs={rs}: {streak}")

        # Overall signed luma delta inside panes stays negative (recessed darkening, never uniform haze)
        self.assertLess(r1["measurements"]["meanSignedLumaDelta"], -5.0)

    def test_inward_edge_feathering_softens_pane_boundary_without_spilling_outside(self):
        glass_recess, _ = load_helper()
        h, w = 120, 100
        src = np.full((h, w, 4), 255, dtype=np.uint8)
        src[..., :3] = (175, 175, 175)
        mask = np.zeros((h, w), dtype=bool)
        mask[20:100, 20:80] = True
        feathered = glass_recess(src, mask, light_dir="top", contact_strength=0.0, reflection_strength=0.0, erode_px=2, feather_px=3.0)
        hard = glass_recess(src, mask, light_dir="top", contact_strength=0.0, reflection_strength=0.0, erode_px=2, feather_px=0.0)
        self.assertEqual(feathered["measurements"]["featherPx"], 3.0)
        # Outside mask stays strictly byte-identical in both cases
        self.assertTrue(np.array_equal(feathered["pixels"][~mask], src[~mask]))
        # Horizontal step right across the eroded pane edge (x=21 -> x=22) is much smaller with feathering than hard step
        row = 60
        f_ly = luma(feathered["pixels"])[row, 20:32]
        h_ly = luma(hard["pixels"])[row, 20:32]
        self.assertLess(float(np.abs(np.diff(f_ly)).max()), float(np.abs(np.diff(h_ly)).max()) * 0.65)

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
        with self.assertRaises(ValueError):
            glass_recess(src, mask, feather_px=-1.0)
        with self.assertRaises(ValueError):
            glass_recess(src, mask, feather_px=9.0)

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
        self.assertEqual(res["measurements"]["erodePx"], 1)
        self.assertEqual(res["measurements"]["reflectionStrength"], 0.2)
        self.assertEqual(res["measurements"]["depthStrength"], 0.78)
        self.assertEqual(res["measurements"]["contactStrength"], 0.72)
        self.assertEqual(res["measurements"]["glassAttenuation"], 0.42)
        self.assertEqual(res["measurements"]["featherPx"], 1.5)
        # Outer 1 px perimeter of every interior pane stays bit-exact so loose SAM masks never spill onto frames/keypads
        # without leaving a wide frosty border ring inside the window opening.
        for x0, y0, x1, y1 in boxes:
            self.assertTrue(np.array_equal(out[y0:y0 + 1, x0:x1], src[y0:y0 + 1, x0:x1]))
            self.assertTrue(np.array_equal(out[y1 - 1:y1, x0:x1], src[y1 - 1:y1, x0:x1]))
            self.assertTrue(np.array_equal(out[y0:y1, x0:x0 + 1], src[y0:y1, x0:x0 + 1]))
            self.assertTrue(np.array_equal(out[y0:y1, x1 - 1:x1], src[y0:y1, x1 - 1:x1]))
            # Interior stays visibly recessed.
            self.assertFalse(np.array_equal(out[y0 + 3:y1 - 3, x0 + 3:x1 - 3], src[y0 + 3:y1 - 3, x0 + 3:x1 - 3]))


if __name__ == "__main__":
    unittest.main()
