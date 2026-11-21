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
    def test_contents_separates_windows_joined_over_door_metal(self):
        glass_recess, _ = load_helper()
        src, mask, [(x0, y0, x1, y1), (next_x, _, next_right, _)] = make_pane_bank(rows=1, cols=2, pw=64, ph=100)
        for bridge_height in (3, 32):
            with self.subTest(bridge_height=bridge_height):
                loose = mask.copy()
                loose[y0 + 40:y0 + 40 + bridge_height, x1:next_x] = True
                result = glass_recess(src, loose, mode="contents")
                out = result["pixels"]
                self.assertEqual(result["measurements"]["paneCount"], 2)
                self.assertTrue(np.array_equal(out[~mask], src[~mask]))
                self.assertFalse(np.array_equal(out[y0:y1, x0:x1], src[y0:y1, x0:x1]))
                self.assertFalse(np.array_equal(out[y0:y1, next_x:next_right], src[y0:y1, next_x:next_right]))

    def test_contents_preserves_side_rails_and_keypad_inside_a_loose_mask(self):
        glass_recess, _ = load_helper()
        src, mask, [(x0, y0, x1, y1)] = make_pane_bank(rows=1, cols=1, pw=64, ph=100, margin=24)
        loose = mask.copy()
        loose[y0:y1, x0 - 12:x1 + 10] = True
        src[y0 + 38:y0 + 75, x0 - 10:x0, :3] = (28, 26, 24)
        src[y0 + 41:y0 + 71:4, x0 - 8:x0 - 3, :3] = (179, 176, 168)
        out = glass_recess(src, loose, mode="contents")["pixels"]
        self.assertTrue(np.array_equal(out[~mask], src[~mask]))
        self.assertFalse(np.array_equal(out[mask], src[mask]))

    def test_contents_adds_contact_only_where_an_item_reaches_a_shelf(self):
        glass_recess, _ = load_helper()
        src, mask, [(x0, y0, x1, y1)] = make_pane_bank(rows=1, cols=1, pw=84, ph=100)
        shelf_y = y0 + 76
        src[y0:shelf_y, x0:x1, :3] = (63, 62, 61)
        src[shelf_y:y1, x0:x1, :3] = (104, 103, 102)
        src[y0 + 34:shelf_y - 12, x0 + 9:x0 + 35, :3] = (225, 162, 53)
        src[y0 + 45:shelf_y, x0 + 50:x0 + 75, :3] = (136, 187, 227)
        for mode in ("contents", "through-glass"):
            with self.subTest(mode=mode):
                with_contact = glass_recess(src, mask, mode=mode)["pixels"]
                without_contact = glass_recess(src, mask, mode=mode, contact_strength=0)["pixels"]
                delta = luma(with_contact) - luma(without_contact)
                self.assertTrue(np.all(delta[y0 + 46:shelf_y + 3, x0 + 13:x0 + 31] == 0))
                self.assertLess(float(delta[shelf_y:shelf_y + 3, x0 + 54:x0 + 70].mean()), -12)
                self.assertLess(float(delta[shelf_y - 5:shelf_y - 2, x0 + 54:x0 + 70].mean()), -2)

    def test_through_glass_samples_one_field_across_panes_inside_both_masks(self):
        glass_recess, _ = load_helper()
        src, mask, boxes = make_pane_bank(rows=2, cols=3, pw=70, ph=80, gap_x=12)
        src[..., :3] = (30, 31, 32)
        reference_mask = np.zeros_like(mask)
        reference_mask[boxes[0][1]:boxes[-1][3], boxes[0][0]:boxes[-1][2]] = True
        allowed = mask.copy()
        allowed[40:48, 41:49] = False
        src[..., 3] = 203
        out = glass_recess(src, mask, mode="through-glass", edit_mask=allowed)["pixels"]
        reference = glass_recess(src, reference_mask, mode="through-glass")["pixels"]
        self.assertTrue(np.array_equal(out[~allowed], src[~allowed]))
        self.assertTrue(np.array_equal(out[..., 3], src[..., 3]))
        field = luma(out) - luma(src)
        self.assertGreater(float(field.max()), 4)
        self.assertLess(float(field.max()), 13)
        for x0, y0, x1, y1 in boxes:
            row, col = (y0 + y1) // 2, (x0 + x1) // 2
            self.assertTrue(np.array_equal(out[row, col], reference[row, col]))
            self.assertTrue(np.array_equal(out[y0, x0:x1], src[y0, x0:x1]))
        self.assertTrue(np.array_equal(
            glass_recess(src, mask, mode="through-glass", reflection_strength=0)["pixels"], src
        ))

    def test_through_glass_uses_consistent_transmission_on_items_and_back_wall(self):
        glass_recess, _ = load_helper()
        src, mask, [(x0, y0, x1, y1)] = make_pane_bank(rows=1, cols=1, pw=112, ph=100)
        src[y0:y1, x0:x1, :3] = (72, 78, 84)
        src[y0 + 21:y0 + 67, x0 + 43:x0 + 83, :3] = (151, 168, 184)
        out = glass_recess(src, mask, mode="through-glass", light_dir="top",
                           contact_strength=0, reflection_strength=0)["pixels"]
        row = y0 + 46
        wall, item = x0 + 20, x0 + 64
        gain = luma(out[row]) / luma(src[row])
        self.assertLess(float(gain[item]), 0.90)
        self.assertLess(float(abs(gain[wall] - gain[item])), 0.07)
        self.assertTrue(np.array_equal(out[~mask], src[~mask]))

    def test_contents_relights_the_object_softens_its_edge_and_removes_white_fringe(self):
        glass_recess, _ = load_helper()
        src, mask, [(x0, y0, _, _)] = make_pane_bank(rows=1, cols=1, pw=74, ph=100)
        left, right, top, bottom = x0 + 12, x0 + 61, y0 + 26, y0 + 76
        src[y0:y0 + 76, x0 + 7:x0 + 68, :3] = (75, 82, 91)
        src[top:bottom, left:right, :3] = (237, 181, 92)
        src[top:bottom, left, :3] = (252, 249, 245)
        src[top:bottom, right - 1, :3] = (252, 249, 245)
        out = glass_recess(src, mask, mode="contents")["pixels"]
        y = top + 20
        self.assertLess(luma(out[y, left]), luma(out[y, left + 4]))
        self.assertLess(luma(out[y, right - 1]), luma(out[y, right - 5]))
        self.assertLess(float(np.abs(np.diff(luma(out[y, left - 2:left + 5]))).max()), 85)
        self.assertGreater(luma(out[top + 6, x0 + 35]), luma(out[bottom - 8, x0 + 35]) + 12)
        self.assertLess(luma(out[bottom + 1, x0 + 35]), luma(out[bottom + 1, x0 + 9]) - 10)
        self.assertLess(luma(out[y, left - 2]), luma(src[y, left - 2]) - 3)
        self.assertTrue(np.array_equal(out[~mask], src[~mask]))

    def test_contents_can_relight_without_adding_a_reflection(self):
        glass_recess, _ = load_helper()
        src, mask, boxes = make_pane_bank(rows=2, cols=3)
        x0, y0, x1, y1 = boxes[0]
        src[y0:y1, x0:x1, :3] = (31, 33, 37)
        no_reflection = glass_recess(src, mask, mode="contents", reflection_strength=0)
        alternate_seed = glass_recess(src, mask, mode="contents", seed=29)
        out = no_reflection["pixels"]
        self.assertTrue(np.array_equal(out, alternate_seed["pixels"]))
        self.assertTrue(np.array_equal(out[y0:y1, x0:x1], src[y0:y1, x0:x1]))
        evidence = measure_pane_streak_repetition(src, out, mask)
        self.assertFalse(evidence["repeated"])
        self.assertFalse(evidence["uniformHaze"])
        self.assertGreater(no_reflection["measurements"]["panesEdited"], 4)

    def test_contents_reflection_is_faint_and_continuous_across_panes(self):
        glass_recess, _ = load_helper()
        src, mask, boxes = make_pane_bank(rows=2, cols=4, pw=65, ph=81)
        src[mask, :3] = (32, 33, 35)
        reflection = glass_recess(src, mask, mode="contents", reflection_strength=0.2, seed=5)
        rerun = glass_recess(src, mask, mode="contents", reflection_strength=0.2, seed=5)
        out = reflection["pixels"]
        np.testing.assert_array_equal(out, rerun["pixels"])
        np.testing.assert_array_equal(out[~mask], src[~mask])
        lift = luma(out) - luma(src)
        self.assertGreater(lift.max(), 3.0)
        self.assertLessEqual(lift.max(), 8.0)
        self.assertEqual(reflection["measurements"]["reflectionStrength"], 0.2)
        self.assertFalse(measure_pane_streak_repetition(src, out, mask)["repeated"])
        # Each gap moves only a few levels in the same field, but the centre of
        # each pane samples a different place on that field.
        centre_lifts = []
        for x0, y0, x1, y1 in boxes[:4]:
            centre_lifts.append(lift[(y0 + y1) // 2, (x0 + x1) // 2])
        self.assertGreater(max(centre_lifts) - min(centre_lifts), 2.0)
        for (_, y0, x1, y1), (next_x, _, _, _) in zip(boxes[:3], boxes[1:4]):
            y = (y0 + y1) // 2
            self.assertLessEqual(abs(lift[y, x1 - 10] - lift[y, next_x + 10]), 4.0)
        self.assertLessEqual(abs(np.diff(lift[boxes[0][1] + 40, boxes[0][0] + 10:boxes[0][2] - 10])).max(), 2.0)

    def test_reference_matches_light_and_colour_in_each_pane_without_copying_pixels(self):
        glass_recess, _ = load_helper()
        src, mask, boxes = make_pane_bank(rows=1, cols=2, pw=72, ph=100)
        src[..., 3] = 213
        for x0, y0, x1, _ in boxes:
            src[y0:y0 + 20, x0:x1, :3] = (16, 16, 16)
        allowed = mask.copy()
        allowed[40:46, 42:48] = False
        ref = np.full((120, 100, 4), 255, dtype=np.uint8)
        x = np.linspace(0, 1, 60)[None, :]
        light = np.broadcast_to(18 + 34 * x, (96, 60))
        patch = np.stack((light + 9, light, light - 5), axis=-1)
        ref[12:108, 20:80, :3] = patch
        mirrored = ref[:, ::-1].copy()
        plain = glass_recess(src, mask, mode="contents", edit_mask=allowed)["pixels"]
        params = dict(mode="contents", edit_mask=allowed, reference_pane=(0.2, 0.1, 0.6, 0.8))
        out = glass_recess(src, mask, reference_rgba=ref, **params)["pixels"]
        reversed_out = glass_recess(src, mask, reference_rgba=mirrored, **params)["pixels"]

        for x0, y0, x1, _ in boxes:
            row = y0 + 13
            left, right = x0 + 13, x1 - 14
            self.assertEqual(luma(plain[row, left]), luma(plain[row, right]))
            self.assertGreater(luma(out[row, right]) - luma(out[row, left]), 7)
            self.assertGreater(luma(reversed_out[row, left]) - luma(reversed_out[row, right]), 7)
            self.assertGreater(int(out[row, right, 0]) - int(out[row, right, 2]), 5)
            item = out[y0 + 48, x0 + 35, :3]
            self.assertGreater(luma(item), 0.85 * luma(plain[y0 + 48, x0 + 35]))
            self.assertGreater(luma(item) - luma(out[row, right]), 32)
            self.assertGreater(int(item[0]) - int(item[2]), 65)
        self.assertTrue(np.array_equal(out[~allowed], src[~allowed]))
        self.assertTrue(np.array_equal(out[..., 3], src[..., 3]))
        through = dict(params, mode="through-glass", light_dir="top")
        reflected = glass_recess(src, mask, reference_rgba=ref, **through)["pixels"]
        reflected_reversed = glass_recess(src, mask, reference_rgba=mirrored, **through)["pixels"]
        for x0, y0, x1, _ in boxes:
            self.assertGreater(luma(reflected[y0 + 13, x1 - 14]), luma(reflected_reversed[y0 + 13, x1 - 14]))
        self.assertTrue(np.array_equal(reflected[~allowed], src[~allowed]))
        self.assertTrue(np.array_equal(reflected[..., 3], src[..., 3]))

        # A small white mark within the reference and arbitrary pixels outside
        # the sampled aperture do not change its robust light fit.
        marked = ref.copy()
        marked[:12, :, :3] = 0
        marked[45:49, 50:54, :3] = 255
        self.assertLessEqual(np.abs(glass_recess(src, mask, reference_rgba=marked, **params)["pixels"].astype(int) - out).max(), 1)

    def test_reference_requires_a_dim_opaque_interior_patch_in_contents_mode(self):
        glass_recess, _ = load_helper()
        src, mask, _ = make_pane_bank(rows=1, cols=1)
        ref = np.full((32, 32, 4), 255, dtype=np.uint8)
        with self.assertRaisesRegex(ValueError, "supplied together"):
            glass_recess(src, mask, mode="contents", reference_rgba=ref)
        with self.assertRaisesRegex(ValueError, "require contents or through-glass mode"):
            glass_recess(src, mask, reference_rgba=ref, reference_pane=(0, 0, 1, 1))
        with self.assertRaisesRegex(ValueError, "normalized"):
            glass_recess(src, mask, mode="contents", reference_rgba=ref, reference_pane=(0.5, 0, 1, 1))
        with self.assertRaisesRegex(ValueError, "dim, empty cubby"):
            glass_recess(src, mask, mode="contents", reference_rgba=ref, reference_pane=(0, 0, 1, 1))

    def test_contents_leaves_smooth_empty_cubby_with_shelf_unchanged(self):
        glass_recess, _ = load_helper()
        src, mask, [(x0, y0, x1, y1)] = make_pane_bank(rows=1, cols=1, pw=80, ph=140)
        u = np.linspace(0, 1, x1 - x0)[None, :]
        v = np.linspace(0, 1, y1 - y0)[:, None]
        field = 48 + 46 * (0.55 * v + 0.45 * np.sin(np.pi * u))
        field[66:70] += 27
        src[y0:y1, x0:x1, :3] = np.stack([field + 16, field + 8, field], axis=-1)
        src[y0 + 90:y0 + 92, x0 + 30:x0 + 32, :3] = (151, 131, 118)
        out = glass_recess(src, mask, mode="contents")["pixels"]
        self.assertTrue(np.array_equal(out, src))

    def test_contents_tightens_loose_panes_and_respects_explicit_protection(self):
        glass_recess, _ = load_helper()
        src, mask, [(x0, y0, x1, _)] = make_pane_bank(rows=1, cols=1)
        src[..., 3] = 201
        # A shiny keypad nub and nameplate are briefly included by the pane mask.
        mask[y0 + 24:y0 + 31, x1:x1 + 7] = True
        src[y0 + 24:y0 + 31, x1:x1 + 7, :3] = (210, 218, 211)
        mask[y0 - 6:y0, x0 + 19:x0 + 27] = True
        src[y0 - 6:y0, x0 + 19:x0 + 27, :3] = (200, 200, 202)
        allowed = mask.copy()
        allowed[y0 + 34:y0 + 40, x0 + 20:x0 + 26] = False
        out = glass_recess(src, mask, mode="contents", edit_mask=allowed)["pixels"]
        self.assertTrue(np.array_equal(out[y0 + 24:y0 + 31, x1 + 2:x1 + 7], src[y0 + 24:y0 + 31, x1 + 2:x1 + 7]))
        self.assertTrue(np.array_equal(out[y0 - 6:y0 - 2], src[y0 - 6:y0 - 2]))
        self.assertTrue(np.array_equal(out[~allowed], src[~allowed]))
        self.assertTrue(np.array_equal(out[..., 3], src[..., 3]))
        self.assertTrue(np.any(out[allowed] != src[allowed]))

    def test_contents_clears_a_whole_masked_bezel_and_nameplate(self):
        glass_recess, _ = load_helper()
        src, mask, [(x0, y0, x1, y1)] = make_pane_bank(rows=1, cols=1, pw=60, ph=80, margin=24)
        src[..., :3][~mask] = (63, 62, 60)
        src[y0:y1, x0:x1, :3] = (30, 29, 28)
        src[y0 + 18:y1, x0 + 7:x1 - 7, :3] = (135, 168, 195)
        # A loose detection covers the metal beyond both cubby edges.
        loose = mask.copy()
        loose[y0 - 15:y1 + 15, x0:x1] = True
        src[y0 - 7:y0 - 4, x0 + 24:x0 + 36, :3] = (174, 174, 170)
        src[y1 + 2:y1 + 6, x0 + 24:x0 + 36, :3] = (82, 80, 77)
        out = glass_recess(src, loose, mode="contents")["pixels"]
        self.assertTrue(np.array_equal(out[~mask], src[~mask]))
        self.assertTrue(np.any(out[mask] != src[mask]))

    def test_contents_splits_panes_joined_by_mask_spill_across_the_frame(self):
        glass_recess, _ = load_helper()
        src, pane, boxes = make_pane_bank(rows=1, cols=2, pw=52, gap_x=15)
        left, right = boxes
        loose = pane.copy()
        loose[left[1] + 13:left[3] - 11, left[2]:right[0]] = True
        src[left[1] + 23:left[1] + 38, left[2] + 3:right[0] - 3, :3] = (190, 196, 192)
        result = glass_recess(src, loose, mode="contents")
        self.assertEqual(result["measurements"]["paneCount"], 2)
        np.testing.assert_array_equal(result["pixels"][~pane], src[~pane])
        self.assertEqual(result["measurements"]["contactPanes"], 2)

    def test_contents_leaves_wide_side_stile_and_keypad_byte_identical(self):
        glass_recess, _ = load_helper()
        src, pane, [(x0, y0, x1, y1)] = make_pane_bank(rows=1, cols=1, pw=72, margin=30)
        src[~pane, :3] = (114, 123, 141)
        src[y0:y1, x0:x1, :3] = (55, 58, 64)
        src[y0 + 17:y1 - 11, x0 + 8:x1 - 7, :3] = (229, 159, 85)
        loose = pane.copy()
        loose[y0:y1, x0 - 19:x1 + 19] = True
        for y in range(y0 + 23, y0 + 41, 5):
            src[y:y + 3, x1 + 2:x1 + 12, :3] = (218, 225, 223)
            src[y:y + 3, x0 - 12:x0 - 2, :3] = (20, 25, 31)
        out = glass_recess(src, loose, mode="contents")["pixels"]
        np.testing.assert_array_equal(out[~pane], src[~pane])
        self.assertTrue(np.any(out[pane] != src[pane]))

    def test_contents_does_not_draw_a_dark_line_where_permission_clips_an_item(self):
        glass_recess, _ = load_helper()
        src = np.full((120, 100, 4), 255, dtype=np.uint8)
        src[..., :3] = (54, 51, 49)
        mask = np.zeros(src.shape[:2], dtype=bool)
        mask[10:108, 28:74] = True
        src[10:108, 28:74, :3] = (20, 20, 19)
        src[42:99, 24:74, :3] = (222, 177, 82)
        out = glass_recess(src, mask, mode="contents", light_dir="top")["pixels"]
        profile = luma(out[66, 26:40])
        self.assertLess(float(np.abs(np.diff(profile)).max()), 16.0)
        self.assertGreater(profile[0] - profile[-1], 30.0)
        self.assertTrue(np.array_equal(out[~mask], src[~mask]))

    def test_changes_stay_strictly_inside_pane_mask_and_preserve_alpha(self):
        glass_recess, rev = load_helper()
        src, mask, _ = make_pane_bank(rows=2, cols=3)
        src[..., 3] = 240
        src[10:25, 10:25, 3] = 180
        res = glass_recess(src, mask, light_dir="top-right")
        self.assertEqual(res["revision"], rev)
        self.assertEqual(rev, "glass-recess-v5")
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

    def test_defaults_keep_outer_2px_non_brightening_and_explicit_erode_still_protects_perimeter(self):
        glass_recess, _ = load_helper()
        src, mask, boxes = make_pane_bank(rows=2, cols=2)
        res = glass_recess(src, mask, light_dir="top-right")
        out = res["pixels"]
        self.assertEqual(res["measurements"]["erodePx"], 0)
        self.assertEqual(res["measurements"]["reflectionStrength"], 0.2)
        self.assertEqual(res["measurements"]["depthStrength"], 0.78)
        self.assertEqual(res["measurements"]["contactStrength"], 0.72)
        self.assertEqual(res["measurements"]["glassAttenuation"], 0.42)
        self.assertEqual(res["measurements"]["featherPx"], 0.5)
        # Outside pane_mask remains bit-exact everywhere (ADR 0163).
        self.assertTrue(np.array_equal(out[~mask], src[~mask]))
        # Default erode_px=0 recesses all the way to the inner bezel with zero positive luma change in the outer 2 px.
        dl = luma(out) - luma(src)
        for x0, y0, x1, y1 in boxes:
            sub_m = mask[y0:y1, x0:x1]
            dist = ndi.distance_transform_edt(sub_m)
            outer2 = sub_m & (dist <= 2.0)
            self.assertLessEqual(float(dl[y0:y1, x0:x1][outer2].max()), 0.0)
            self.assertLess(float(dl[y0:y1, x0:x1][outer2].mean()), -5.0)
            # Interior stays visibly recessed.
            self.assertFalse(np.array_equal(out[y0 + 3:y1 - 3, x0 + 3:x1 - 3], src[y0 + 3:y1 - 3, x0 + 3:x1 - 3]))

        # Explicit erode_px=1 still keeps the outer 1 px perimeter bit-exact when a caller has an oversized loose mask.
        eroded = glass_recess(src, mask, light_dir="top-right", erode_px=1)["pixels"]
        for x0, y0, x1, y1 in boxes:
            self.assertTrue(np.array_equal(eroded[y0:y0 + 1, x0:x1], src[y0:y0 + 1, x0:x1]))
            self.assertTrue(np.array_equal(eroded[y1 - 1:y1, x0:x1], src[y1 - 1:y1, x0:x1]))
            self.assertTrue(np.array_equal(eroded[y0:y1, x0:x0 + 1], src[y0:y1, x0:x0 + 1]))
            self.assertTrue(np.array_equal(eroded[y0:y1, x1 - 1:x1], src[y0:y1, x1 - 1:x1]))

    def test_no_positive_luma_change_in_outer_2px_even_with_dark_cavities_and_strong_reflection(self):
        glass_recess, _ = load_helper()
        src, mask, boxes = make_pane_bank(rows=2, cols=3)
        # Stress dark interior cavities right against inner bezels where additive reflection previously caused bright rim halos.
        dark_cavity = src.copy()
        for x0, y0, x1, y1 in boxes:
            dark_cavity[y0:y1, x0:x1, :3] = (10, 12, 14)
            dark_cavity[y0 + 18:y1 - 10, x0:x1, :3] = (210, 195, 75)
        for rs in (0.20, 0.60, 1.0):
            for ep, fp in ((0, 0.5), (0, 1.5), (1, 1.5)):
                out = glass_recess(dark_cavity, mask, light_dir="top-right", reflection_strength=rs, erode_px=ep, feather_px=fp)["pixels"]
                dl = luma(out) - luma(dark_cavity)
                for x0, y0, x1, y1 in boxes:
                    sub_m = mask[y0:y1, x0:x1]
                    dist = ndi.distance_transform_edt(sub_m)
                    outer2 = sub_m & (dist <= 2.0)
                    self.assertLessEqual(float(dl[y0:y1, x0:x1][outer2].max()), 0.0, f"rs={rs} erode={ep} feather={fp}")

    def test_real_t1_composite_and_two_locker_photos_have_zero_outer_2px_brightening(self):
        glass_recess, _ = load_helper()
        try:
            from PIL import Image
        except ImportError:
            return
        bench_runs = "/private/tmp/claude-501/-Users-josenunez--claude-spares-spare-HM34va/9338108a-b2be-4bf6-b52f-720f3f41bf21/scratchpad/codex/out/engbench11.report/runs"
        t1_src_path = os.path.join(bench_runs, "T1-glass", "source.png")
        t1_mask_path = os.path.join(bench_runs, "T1-glass", "masks", "region_9.png")
        locker1_path = os.path.join(bench_runs, "T11-recolor-92", "source.png")
        locker2_path = os.path.join(bench_runs, "T12-recolor-95", "source.png")
        if not all(os.path.exists(p) for p in (t1_src_path, t1_mask_path, locker1_path, locker2_path)):
            return

        cases = []
        mask_img = Image.open(t1_mask_path).convert("L")
        t1_rgba = np.array(Image.open(t1_src_path).convert("RGBA").resize(mask_img.size, Image.Resampling.LANCZOS), dtype=np.uint8)
        cases.append(("T1-composite", t1_rgba, np.array(mask_img) > 127))

        l1_rgba = np.array(Image.open(locker1_path).convert("RGBA"), dtype=np.uint8)
        l1_mask = np.zeros(l1_rgba.shape[:2], dtype=bool)
        for x0, x1 in ((370, 468), (486, 584), (602, 700)):
            l1_mask[150:420, x0:x1] = True
        cases.append(("T11-locker", l1_rgba, l1_mask))

        l2_rgba = np.array(Image.open(locker2_path).convert("RGBA"), dtype=np.uint8)
        l2_mask = np.zeros(l2_rgba.shape[:2], dtype=bool)
        for y0, y1 in ((160, 410), (490, 740)):
            for x0, x1 in ((355, 455), (475, 575), (595, 695)):
                l2_mask[y0:y1, x0:x1] = True
        cases.append(("T12-locker", l2_rgba, l2_mask))

        for label, rgba, pane_mask in cases:
            res = glass_recess(rgba, pane_mask, light_dir="top-right")
            out = res["pixels"]
            self.assertTrue(np.array_equal(out[~pane_mask], rgba[~pane_mask]), label)
            dl = luma(out) - luma(rgba)
            lbl, _ = ndi.label(pane_mask)
            for cid, sl in enumerate(ndi.find_objects(lbl), 1):
                if sl is None:
                    continue
                sub = lbl[sl] == cid
                if int(sub.sum()) < 48:
                    continue
                dist = ndi.distance_transform_edt(sub)
                outer2 = sub & (dist <= 2.0)
                if outer2.any():
                    self.assertLessEqual(float(dl[sl][outer2].max()), 0.0, f"{label} comp={cid}")

    def test_erodes_frame_and_keypad_spillover_before_shading_without_touching_outside_mask(self):
        glass_recess, _ = load_helper()
        src, tight_mask, boxes = make_pane_bank(rows=2, cols=2, pw=54, ph=92, gap_x=28, gap_y=24, margin=22)
        # Neutral grey metal locker door frame + high-contrast digital keypad immediately left of each pane.
        src[~tight_mask, :3] = (80, 79, 77)
        keypad_mask = np.zeros(tight_mask.shape, dtype=bool)
        for x0, y0, x1, y1 in boxes:
            # Dark cavity top + bright red/yellow item filling lower cubby.
            src[y0:y0 + 30, x0:x1, :3] = (12, 13, 15)
            # Keypad bezel 2..11 px left of the pane with bright silver button grid.
            ky0, ky1 = y0 + 20, y1 - 20
            kx0, kx1 = x0 - 11, x0 - 2
            src[ky0:ky1, kx0:kx1, :3] = (46, 46, 48)
            keypad_mask[ky0:ky1, kx0:kx1] = True
            for by in range(ky0 + 4, ky1 - 4, 6):
                for bx in range(kx0 + 2, kx1 - 1, 3):
                    src[by:by + 3, bx:bx + 2, :3] = (205, 205, 210)
        # Loose SAM-style pane mask spilling 4 px onto the metal door frame and overlapping the right edge of each keypad.
        loose_mask = ndi.binary_dilation(tight_mask, iterations=4)
        spill_only = loose_mask & (~tight_mask)
        keypad_spill = loose_mask & keypad_mask
        self.assertGreater(int(spill_only.sum()), 1000)
        self.assertGreater(int(keypad_spill.sum()), 40)

        out = glass_recess(src, loose_mask, light_dir="top-right")["pixels"]
        # Outside loose_mask stays strictly byte-identical.
        self.assertTrue(np.array_equal(out[~loose_mask], src[~loose_mask]))
        # Keypad spillover pixels and >=90% of flat frame spillover pixels are eroded before shading (left unchanged).
        spill_diff = np.abs(out[spill_only, :3].astype(np.int16) - src[spill_only, :3].astype(np.int16)).max(axis=-1)
        kp_diff = np.abs(out[keypad_spill, :3].astype(np.int16) - src[keypad_spill, :3].astype(np.int16)).max(axis=-1)
        self.assertGreater(float((spill_diff == 0).mean()), 0.90)
        self.assertGreater(float((kp_diff == 0).mean()), 0.85)
        # Meanwhile the real glass interior inside tight_mask is still deeply recessed.
        inner_dl = luma(out)[tight_mask] - luma(src)[tight_mask]
        self.assertLess(float(inner_dl.mean()), -15.0)

    def test_cubby_floor_and_wall_ambient_occlusion_grounds_items_meeting_edges(self):
        glass_recess, _ = load_helper()
        h, w = 140, 100
        src = np.full((h, w, 4), 255, dtype=np.uint8)
        src[..., :3] = (62, 60, 58)
        mask = np.zeros((h, w), dtype=bool)
        mask[16:124, 18:82] = True
        # Dark upper cavity + uniform bright item extending all the way to cubby side walls and cubby floor (0 px shelf below).
        src[16:52, 18:82, :3] = (14, 15, 17)
        src[52:124, 18:82, :3] = (212, 92, 66)

        with_ao = glass_recess(src, mask, light_dir="top", contact_strength=0.72, reflection_strength=0.0)["pixels"]
        no_contact = glass_recess(src, mask, light_dir="top", contact_strength=0.0, reflection_strength=0.0)["pixels"]

        # Floor contact AO darkens the bottom strip where the item rests on the cubby floor even with 0 px shelf below.
        floor_with = float(luma(with_ao)[114:123, 28:72].mean())
        floor_without = float(luma(no_contact)[114:123, 28:72].mean())
        self.assertLess(floor_with, floor_without - 10.0)

        # Side-wall AO darkens the item's left & right flanks meeting the cubby walls relative to its front center.
        center_luma = float(luma(with_ao)[74:102, 42:58].mean())
        left_wall_luma = float(luma(with_ao)[74:102, 19:25].mean())
        right_wall_luma = float(luma(with_ao)[74:102, 75:81].mean())
        self.assertLess(left_wall_luma, center_luma - 12.0)
        self.assertLess(right_wall_luma, center_luma - 12.0)

    def test_bank_wide_specular_sheen_is_legible_and_consistent_across_the_bank(self):
        glass_recess, _ = load_helper()
        src, mask, boxes = make_pane_bank(rows=3, cols=4)
        dark_bank = src.copy()
        for x0, y0, x1, y1 in boxes:
            dark_bank[y0:y1, x0:x1, :3] = (20, 22, 24)
        with_sheen = glass_recess(dark_bank, mask, light_dir="top-right", seed=7)["pixels"]
        no_sheen = glass_recess(dark_bank, mask, light_dir="top-right", reflection_strength=0.0, seed=7)["pixels"]
        delta = luma(with_sheen) - luma(no_sheen)
        pane_lifts = [float(delta[y0 + 4:y1 - 4, x0 + 4:x1 - 4].mean()) for x0, y0, x1, y1 in boxes]
        # Peak specular sheen is clearly legible (>= 4.5 sRGB on dark cavities) and non-milky (< 14.0).
        self.assertGreater(max(pane_lifts), 4.5)
        self.assertLess(max(pane_lifts), 14.0)
        # Upper row panes across the whole bank share a faint continuous Fresnel sheen (> 0.5 sRGB even off-peak).
        self.assertGreater(min(pane_lifts[:4]), 0.5)

    def test_contents_contact_tracks_each_shelf_with_a_clear_gap_between_items(self):
        glass_recess, _ = load_helper()
        src, mask, [(x0, y0, x1, y1)] = make_pane_bank(rows=1, cols=1, pw=140, ph=110)
        src[y0:y1, x0:x1, :3] = (65, 67, 71)
        # The shelves under the two items are at different heights. The
        # rounded bottom edges have higher sides than their bearing points.
        for x, y in ((x0 + 33, y0 + 66), (x0 + 108, y0 + 87)):
            src[y:y + 9, x - 21:x + 22, :3] = (114, 115, 117)
            src[y - 26:y - 5, x - 14:x + 15, :3] = (211, 147, 64)
            src[y - 5:y, x - 7:x + 8, :3] = (211, 147, 64)
        with_contact = glass_recess(src, mask, mode="contents", reflection_strength=0)
        without = glass_recess(src, mask, mode="contents", reflection_strength=0, contact_strength=0)
        darkening = luma(without["pixels"]) - luma(with_contact["pixels"])
        for x, y in ((x0 + 33, y0 + 66), (x0 + 108, y0 + 87)):
            self.assertGreater(darkening[y + 1, x], 18)
            self.assertGreater(darkening[y + 1, x], darkening[y - 5, x - 12] + 12)
            self.assertGreater(darkening[y + 1, x], darkening[y + 7, x] + 12)
        self.assertLess(darkening[y0 + 76, x0 + 71], 2)
        self.assertEqual(with_contact["measurements"]["contactPanes"], 1)

    def test_contents_does_not_project_a_hanging_item_onto_a_remote_shelf(self):
        glass_recess, _ = load_helper()
        src, mask, [(x0, y0, x1, y1)] = make_pane_bank(rows=1, cols=1, pw=74, ph=110)
        src[y0:y1, x0:x1, :3] = (65, 67, 71)
        src[y0 + 25:y0 + 62, x0 + 21:x0 + 50, :3] = (211, 147, 64)
        src[y0 + 88:y1, x0:x1, :3] = (96, 97, 99)
        result = glass_recess(src, mask, mode="contents", reflection_strength=0)
        self.assertEqual(result["measurements"]["contactPixels"], 0)

    def test_through_glass_grounds_item_base_on_floor_without_bright_rim(self):
        glass_recess, _ = load_helper()
        src, mask, [(x0, y0, x1, y1)] = make_pane_bank(rows=1, cols=1, pw=46, ph=92, margin=20)
        src[~mask, :3] = (72, 70, 66)
        src[y0:y1, x0:x1, :3] = (14, 14, 15)
        # Yellow hard-hat dome resting directly on the bottom and side bezels with a
        # 2 px desaturated white-matte rim along its outer edge.
        src[y0 + 44:y1, x0 + 2:x1 - 2, :3] = (199, 181, 57)
        src[y0 + 44:y1, x0:x0 + 2, :3] = (194, 177, 108)
        src[y0 + 44:y1, x1 - 2:x1, :3] = (194, 177, 108)
        src[y1 - 2:y1, x0:x1, :3] = (186, 172, 102)
        for mode in ("through-glass", "contents"):
            with self.subTest(mode=mode):
                out = glass_recess(src, mask, mode=mode, light_dir="top")["pixels"]
                no_contact = glass_recess(src, mask, mode=mode, light_dir="top", contact_strength=0.0)["pixels"]
                self.assertTrue(np.array_equal(out[~mask], src[~mask]))
                self.assertTrue(np.array_equal(out[..., 3], src[..., 3]))
                core_luma = float(luma(out)[y0 + 54:y0 + 72, x0 + 12:x1 - 12].mean())
                right_rim = float(luma(out)[y0 + 54:y0 + 72, x1 - 2:x1].mean())
                bottom_rim = float(luma(out)[y1 - 3:y1, x0 + 8:x1 - 8].mean())
                bottom_no_contact = float(luma(no_contact)[y1 - 3:y1, x0 + 8:x1 - 8].mean())
                # No bright unshaded bezel rim around the dome; resting bottom is grounded darker than core.
                self.assertLess(right_rim, core_luma - 4.0)
                self.assertLess(bottom_rim, core_luma - 15.0)
                self.assertLess(bottom_rim, bottom_no_contact - 8.0)

    def test_shelf_edge_occlusion_line_follows_perspective_pane_bottom(self):
        glass_recess, _ = load_helper()
        h, w = 136, 92
        src = np.full((h, w, 4), 255, dtype=np.uint8)
        src[..., :3] = (70, 68, 65)
        mask = np.zeros((h, w), dtype=bool)
        # Perspective-slanted pane whose bottom shelf rises 8 px from left to right.
        for c in range(22, 68):
            bot = 114 - int(round(8.0 * (c - 22) / 45.0))
            mask[20:bot, c] = True
            src[20:bot, c, :3] = (14, 15, 16)
            src[64:bot, c, :3] = (198, 92, 68)
        out = glass_recess(src, mask, mode="through-glass", light_dir="top", reflection_strength=0.0)["pixels"]
        self.assertTrue(np.array_equal(out[~mask], src[~mask]))
        ly = luma(out)
        sill_vals = []
        above_vals = []
        for c in range(28, 62):
            bot = 114 - int(round(8.0 * (c - 22) / 45.0))
            sill_vals.append(float(ly[bot - 1, c]))
            above_vals.append(float(ly[bot - 12, c]))
        # Shelf-edge occlusion line tracks the slanted bottom smoothly with no bright bottom gap.
        self.assertLess(float(np.mean(sill_vals)), float(np.mean(above_vals)) - 14.0)
        self.assertLess(float(np.abs(np.diff(sill_vals)).max()), 8.0)

    def test_through_glass_preserves_white_objects_next_to_keypads_and_dark_bases(self):
        glass_recess, _ = load_helper()
        src, mask, [(x0, y0, x1, y1)] = make_pane_bank(rows=1, cols=1, pw=42, ph=84, margin=22)
        src[~mask, :3] = (72, 70, 66)
        # High-contrast keypad immediately left of the pane.
        src[y0 + 18:y1 - 14, x0 - 9:x0 - 1, :3] = (36, 36, 38)
        for by in range(y0 + 21, y1 - 17, 5):
            src[by:by + 2, x0 - 7:x0 - 3, :3] = (205, 206, 210)
        # White cooler body above a dark neutral base inside the cubby.
        src[y0:y1, x0:x1, :3] = (12, 13, 14)
        src[y0 + 26:y1 - 16, x0 + 2:x1 - 2, :3] = (214, 216, 218)
        src[y1 - 16:y1, x0 + 2:x1 - 2, :3] = (72, 72, 72)
        out = glass_recess(src, mask, mode="through-glass", light_dir="top", reflection_strength=0.0)["pixels"]
        self.assertTrue(np.array_equal(out[~mask], src[~mask]))
        # Neither keypad-fringe erosion nor rail trimming carves a sharp cliff into the white body.
        mid_row = luma(out)[y0 + 44, x0 + 4:x1 - 4]
        self.assertLess(float(np.abs(np.diff(mid_row)).max()), 12.0)
        self.assertLess(float(mid_row.mean()), float(luma(src)[y0 + 44, x0 + 4:x1 - 4].mean()) - 20.0)

    def test_through_glass_reflections_align_smoothly_across_neighbouring_panes(self):
        glass_recess, _ = load_helper()
        src, mask, boxes = make_pane_bank(rows=2, cols=4, pw=52, ph=86, gap_x=16, gap_y=18)
        for x0, y0, x1, y1 in boxes:
            src[y0:y0 + 36, x0:x1, :3] = (18, 19, 21)
        with_refl = glass_recess(src, mask, mode="through-glass", light_dir="top", reflection_strength=0.20, seed=0)["pixels"]
        no_refl = glass_recess(src, mask, mode="through-glass", light_dir="top", reflection_strength=0.0, seed=0)["pixels"]
        lift = luma(with_refl) - luma(no_refl)
        # Reflection carries smoothly across adjacent mullions near pane edges without boxed-in cutouts.
        edge_lifts = []
        for a, b in zip(boxes[:3], boxes[1:4]):
            y_mid = (a[1] + a[1] + 32) // 2
            left_edge = float(lift[y_mid - 2:y_mid + 3, a[2] - 5:a[2] - 2].mean())
            right_edge = float(lift[y_mid - 2:y_mid + 3, b[0] + 2:b[0] + 5].mean())
            edge_lifts.extend([left_edge, right_edge])
            self.assertLessEqual(abs(right_edge - left_edge), 4.5)
        # Reflection reaches cleanly to 3..5 px inside the bezel rather than fading into a boxed patch.
        self.assertGreater(max(edge_lifts), 3.0)
        streak = measure_pane_streak_repetition(src, with_refl, mask)
        self.assertIsNotNone(streak)
        self.assertFalse(streak["repeated"])
        self.assertFalse(streak["uniformHaze"])

    def test_real_locker_crops_remove_hard_hat_rim_and_ground_objects_when_fixtures_present(self):
        glass_recess, _ = load_helper()
        try:
            from PIL import Image
        except ImportError:
            return
        runs_root = "/private/tmp/claude-501/-Users-josenunez--claude-spares-spare-HM34va/9338108a-b2be-4bf6-b52f-720f3f41bf21/scratchpad/codex/out/engbench18b.report/runs"
        src_path = os.path.join(runs_root, "T1-glass__r1", "source.png")
        mask_path = os.path.join(runs_root, "T1-glass__r1", "masks", "region_9.png")
        if not (os.path.exists(src_path) and os.path.exists(mask_path)):
            return
        src = np.array(Image.open(src_path).convert("RGBA"), dtype=np.uint8)
        mask = np.array(Image.open(mask_path))[..., 0] > 127
        out = glass_recess(src, mask, mode="through-glass", light_dir="top", reflection_strength=0.20)["pixels"]
        no_contact = glass_recess(src, mask, mode="through-glass", light_dir="top", reflection_strength=0.20, contact_strength=0.0)["pixels"]
        self.assertTrue(np.array_equal(out[~mask], src[~mask]))
        self.assertTrue(np.array_equal(out[..., 3], src[..., 3]))
        # Faces stay byte-identical.
        self.assertTrue(np.array_equal(out[125:260, 830:1095], src[125:260, 830:1095]))
        # Both yellow hard hats lose their bright rim and gain grounded bottom contact shading.
        lo, lnc = luma(out), luma(no_contact)
        for x0, y0, x1, y1 in ((81, 286, 127, 381), (735, 459, 768, 533)):
            m = mask[y0:y1, x0:x1]
            dist = ndi.distance_transform_edt(m)
            low = np.zeros_like(m)
            low[m.shape[0] // 2:, :] = True
            rim = m & low & (dist <= 3.0)
            core = m & low & (dist >= 6.0)
            self.assertLess(float(lo[y0:y1, x0:x1][rim].mean()), float(lo[y0:y1, x0:x1][core].mean()) - 4.0)
            bot = np.zeros_like(m)
            for c in range(m.shape[1]):
                ys = np.flatnonzero(m[:, c])
                if ys.size:
                    bot[max(0, ys[-1] - 2):ys[-1] + 1, c] = True
            bot &= m
            self.assertLess(float(lo[y0:y1, x0:x1][bot].mean()), float(lnc[y0:y1, x0:x1][bot].mean()) - 8.0)
        streak = measure_pane_streak_repetition(src, out, mask)
        self.assertIsNotNone(streak)
        self.assertFalse(streak["repeated"])
        self.assertFalse(streak["uniformHaze"])

if __name__ == "__main__":
    unittest.main()
