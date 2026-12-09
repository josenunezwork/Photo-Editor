"""Behaviour of add_contact_shadow on synthetic pasted subjects.

Run with host python3 (NumPy/SciPy): python3 -I scripts/generalImageWorker/contactShadow_test.py
"""
import hashlib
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


def pair_scene(h=220, w=260):
    # Two units on one floor (s02-style multi-unit pedestals): the taller is the largest part.
    img = np.zeros((h, w, 4), np.uint8)
    img[..., :3] = (170, 165, 160)
    img[..., 3] = 255
    rng = np.random.default_rng(7)
    img[..., :3] = np.clip(img[..., :3].astype(int) + rng.integers(-12, 13, (h, w, 1)), 0, 255).astype(np.uint8)
    mask = np.zeros((h, w), bool)
    mask[40:171, 40:90] = True     # largest unit, base row 170
    mask[100:181, 150:220] = True  # second unit, base row 180
    img[mask, :3] = (60, 90, 160)
    return img, mask


def golden_cases():
    img, mask = pair_scene()
    soft = mask.astype(np.float32)
    soft[40:171, 39] = 0.4
    ground = np.ones(mask.shape, np.float32)
    ground[:120] = 0.0
    edit = np.ones(mask.shape, bool)
    edit[:, 230:] = False
    return [
        ("pair-default", img, mask, dict(contact_strength=0.45)),
        ("pair-cast", img, soft, dict(contact_strength=0.45, cast_strength=0.3, light_dir_deg=200.0)),
        ("pair-masks", img, mask, dict(contact_strength=0.6, cast_strength=0.4, ground_mask=ground, edit_mask=edit, softness_px=9)),
        ("pair-auto-light-cast", img, mask, dict(contact_strength=0.45, cast_strength=0.25, cast_length_px=50)),
    ]


# sha256(pixels bytes + float32 shadow bytes)[:24] of add-contact-shadow-v1 (largest part only) on golden_cases(),
# taken before the per-part edit with NumPy 1.26.4 / SciPy 1.13.1, plus its 15 v1 measurements. v1 defaulted
# contact_strength to 0.45, so the cases that relied on the default name it.
V1_GOLDEN = {
    "pair-default": ("cd80da4af940c69b39b6c2bb", {"shadowPixels": 639, "meanDarkening": 0.1565, "maxDarkening": 0.4362, "contactRowY": 170, "contactOffFrame": 0, "contactX0": 40, "contactX1": 90, "contactPixels": 639, "castPixels": 0, "lightDirDeg": 225.0, "castLengthPx": 0.0, "softnessPx": 4.0, "subjectHeightPx": 131, "maxChannelDelta": 41, "ringSharpness": 0.0}),
    "pair-cast": ("696157534772f80efc47df76", {"shadowPixels": 2925, "meanDarkening": 0.0659, "maxDarkening": 0.525, "contactRowY": 170, "contactOffFrame": 0, "contactX0": 40, "contactX1": 90, "contactPixels": 775, "castPixels": 2876, "lightDirDeg": 200.0, "castLengthPx": 52.4, "softnessPx": 4.0, "subjectHeightPx": 131, "maxChannelDelta": 51, "ringSharpness": -1.73}),
    "pair-masks": ("d1669ae9adfb7b5e5122603a", {"shadowPixels": 6864, "meanDarkening": 0.088, "maxDarkening": 0.6524, "contactRowY": 170, "contactOffFrame": 0, "contactX0": 40, "contactX1": 90, "contactPixels": 2722, "castPixels": 6864, "lightDirDeg": 225.0, "castLengthPx": 52.4, "softnessPx": 9.0, "subjectHeightPx": 131, "maxChannelDelta": 68, "ringSharpness": 3.37}),
    "pair-auto-light-cast": ("7f0bbb43542fc9a9b3a414b5", {"shadowPixels": 2719, "meanDarkening": 0.0742, "maxDarkening": 0.5202, "contactRowY": 170, "contactOffFrame": 0, "contactX0": 40, "contactX1": 90, "contactPixels": 780, "castPixels": 2717, "lightDirDeg": 225.0, "castLengthPx": 50.0, "softnessPx": 4.0, "subjectHeightPx": 131, "maxChannelDelta": 50, "ringSharpness": -0.4}),
}


def digest(r):
    return hashlib.sha256(r["pixels"].tobytes() + r["shadow"].astype(np.float32).tobytes()).hexdigest()[:24]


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
        self.assertLessEqual(len(m), 18)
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
        # 200 px base: darkening stays at most the default contact_strength (0.5), luminance rises monotonically away
        # from the contact row (no ring), and ringSharpness sits under the 8.9 measured on soft winners.
        img = np.zeros((400, 400, 4), np.uint8)
        img[..., :3] = (170, 165, 160)
        img[..., 3] = 255
        inside = np.zeros((400, 400), bool)
        inside[100:301, 100:300] = True
        img[inside, :3] = (60, 90, 160)
        r = shadow(img, inside)
        m = r["measurements"]
        self.assertLessEqual(m["maxDarkening"], 0.5)
        self.assertLessEqual(float(r["shadow"].max()), 0.5)
        luma = r["pixels"][..., :3].astype(int).sum(-1)
        for x in (100, 150, 200, 250, 299):
            self.assertTrue((np.diff(luma[301:, x]) >= 0).all(), f"no local minimum below the base at x={x}")
        for row in range(285, 330):
            self.assertTrue((np.diff(luma[row, 300:]) >= 0).all() and (np.diff(luma[row, :100][::-1]) >= 0).all(), f"no ring beside the base at y={row}")
        self.assertIn("ringSharpness", m)
        # Measured, not the empty-footprint 0.0; its sign swings with which pixels cross the 10 L* floor (-5.5 at 0.5).
        self.assertNotEqual(m["ringSharpness"], 0.0)
        self.assertLess(m["ringSharpness"], 8.9)
        self.assertLessEqual(len(m), 18)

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

    def test_j_every_part_of_a_union_mask_is_grounded(self):
        img, mask = pair_scene()
        r = shadow(img, mask)
        m, dark = r["measurements"], img[..., 0].astype(int) - r["pixels"][..., 0].astype(int)
        self.assertEqual((m["components"], m["componentsGrounded"], m["componentsOffFrame"]), (2, 2, 0))
        self.assertGreater(dark[171:176, 45:85].mean(), 10, "dark under the largest unit's base")
        self.assertGreater(dark[181:186, 155:215].mean(), 10, "dark under the second unit's base")
        self.assertTrue((r["pixels"][mask] == img[mask]).all(), "subject pixels never change")
        self.assertTrue((r["pixels"][..., 3] == img[..., 3]).all())
        self.assertLessEqual(m["ringSharpness"], 3.5)
        one = shadow(img, mask, components="largest")
        self.assertEqual((one["measurements"]["components"], one["measurements"]["componentsGrounded"]), (2, 1))
        self.assertTrue((one["pixels"][181:186, 155:215] == img[181:186, 155:215]).all(), "largest-only leaves the second base bare")
        with self.assertRaises(ValueError):
            shadow(img, mask, components="some")

    def test_k_largest_is_byte_identical_to_v1(self):
        for name, img, mask, args in golden_cases():
            r = shadow(img, mask, components="largest", **args)
            want_digest, want = V1_GOLDEN[name]
            self.assertEqual(digest(r), want_digest, name)
            self.assertEqual({k: r["measurements"][k] for k in want}, want, name)

    def test_l_overlapping_parts_never_stack_darker_than_one(self):
        # Two bases side by side whose contact ellipses overlap: max-combined, the overlap is no darker than one part alone.
        img = np.zeros((160, 200, 4), np.uint8)
        img[..., :3] = (170, 165, 160)
        img[..., 3] = 255
        a = np.zeros((160, 200), bool)
        a[40:121, 60:96] = True
        b = np.zeros_like(a)
        b[40:121, 104:140] = True
        alone = shadow(img, a, contact_strength=0.6, softness_px=10)["shadow"].max()
        both = shadow(img, a | b, contact_strength=0.6, softness_px=10)
        self.assertEqual(both["measurements"]["componentsGrounded"], 2)
        self.assertLessEqual(float(both["shadow"].max()), float(alone) + 1e-6)
        self.assertLessEqual(float(both["shadow"].max()), 0.6)
        gap = both["shadow"][121:126, 96:104]
        self.assertGreater(float(gap.max()), 0.0)
        self.assertLessEqual(float(gap.max()), float(alone) + 1e-6)

    def test_m_off_frame_part_is_counted_and_skipped_and_specks_are_ignored(self):
        img, mask = pair_scene()
        mask = mask.copy()
        mask[150:220, 235:255] = True   # a third part cut by the bottom edge
        img[mask, :3] = (60, 90, 160)
        r = shadow(img, mask)
        m = r["measurements"]
        self.assertEqual((m["components"], m["componentsGrounded"], m["componentsOffFrame"]), (3, 2, 1))
        self.assertTrue((r["pixels"][:, 232:] == img[:, 232:]).all(), "no contact shadow for an off-frame base")
        speck = mask.copy()
        speck[20:25, 200:205] = True     # 25 px < 2% of the largest part (6550 px)
        img2 = img.copy()
        img2[speck, :3] = (60, 90, 160)
        r2 = shadow(img2, speck)
        self.assertEqual(r2["measurements"]["components"], 3, "the speck is not a component")
        self.assertTrue((r2["pixels"][24:40, 190:215] == img2[24:40, 190:215]).all(), "nothing under the speck")

    def test_n_defaults_stay_soft_and_never_touch_people(self):
        img, mask = pair_scene()
        for args in ({}, dict(cast_strength=0.3)):
            r = shadow(img, mask, **args)
            self.assertLessEqual(r["measurements"]["ringSharpness"], 3.5, args)
            self.assertTrue((r["pixels"][mask] == img[mask]).all(), args)
            self.assertEqual(float(r["shadow"][mask].max()), 0.0)

    def test_o_overlapping_cast_fields_never_stack_darker_than_one(self):
        # Two adjacent parts (2 px apart) with cast only: their sheared casts overlap and must max-combine, not sum.
        img = np.zeros((160, 200, 4), np.uint8)
        img[..., :3] = (170, 165, 160)
        img[..., 3] = 255
        a = np.zeros((160, 200), bool)
        a[40:121, 60:80] = True
        b = np.zeros_like(a)
        b[40:121, 82:102] = True
        kw = dict(contact_strength=0.0, cast_strength=0.4, light_dir_deg=0.0)
        alone = max(float(shadow(img, part, components="largest", **kw)["shadow"].max()) for part in (a, b))
        both = shadow(img, a | b, **kw)
        self.assertEqual(both["measurements"]["components"], 2)
        self.assertGreater(float(both["shadow"].max()), 0.0)
        self.assertLessEqual(float(both["shadow"].max()), alone + 1e-6)
        self.assertLessEqual(float(both["shadow"].max()), 0.4)


    def test_p_the_default_contact_is_visible_on_a_white_ground(self):
        # A white product shot: the darkest point under the base lies 12-35% below the ground in L* at the default
        # strength, softly (no ring), and the old 0.45 default stays inside the same range.
        img = np.full((400, 400, 4), 255, np.uint8)
        inside = np.zeros((400, 400), bool)
        inside[60:321, 120:280] = True
        img[inside, :3] = (60, 90, 160)

        def lightness(rgb):
            v = rgb.astype(np.float64) / 255.0
            lin = np.where(v <= 0.04045, v / 12.92, ((v + 0.055) / 1.055) ** 2.4) @ np.array([0.2126, 0.7152, 0.0722])
            return 116.0 * np.cbrt(lin) - 16.0

        for args in ({}, dict(contact_strength=0.45)):
            r = shadow(img, inside, **args)
            ground = lightness(img[~inside, :3]).min()
            drop = 1.0 - lightness(r["pixels"][~inside, :3]).min() / ground
            self.assertGreaterEqual(drop, 0.12, args)
            self.assertLessEqual(drop, 0.35, args)
            self.assertLess(r["measurements"]["ringSharpness"], 8.9, args)
        default = shadow(img, inside)["measurements"]
        self.assertAlmostEqual(default["maxDarkening"], 0.5, delta=0.02)
        self.assertGreater(default["maxDarkening"], shadow(img, inside, contact_strength=0.45)["measurements"]["maxDarkening"])
        self.assertEqual(NS["CONTACT_SHADOW_REVISION"], "add-contact-shadow-v11")

    def test_q_grounds_diagonal_edge_touching_base_and_staggered_feet_and_reports_ungrounded(self):
        # Perspective locker bank whose left corner touches the bottom edge while its diagonal base sits on the floor,
        # plus a standing person with staggered feet (rear boot 24 px higher than front boot), plus an off-frame bar.
        h, w = 260, 360
        img = np.zeros((h, w, 4), np.uint8)
        img[..., :3] = (175, 180, 185)
        img[..., 3] = 255
        # Subject 1: diagonal locker bank from x=0..150; bottom slopes from y=259 (off-frame at x=0..5) up to y=185 at x=150.
        lockers = np.zeros((h, w), bool)
        for x in range(0, 151):
            by = min(h - 1, int(round(260 - 0.5 * x)))
            lockers[40:by + 1, x] = True
        # Subject 2: standing person (x=200..260, top=40) with left boot ending at y=210 and right boot at y=234.
        person = np.zeros((h, w), bool)
        person[40:160, 200:260] = True   # torso + outstretched arms
        person[160:211, 204:222] = True  # rear leg / boot (higher in frame)
        person[160:235, 236:254] = True  # front leg / boot (lower in frame)
        # Subject 3: completely off-frame pillar (every column reaches bottom edge).
        off_pillar = np.zeros((h, w), bool)
        off_pillar[120:h, 310:340] = True
        img[lockers | person | off_pillar, :3] = (60, 75, 95)

        # Pass list of subjects (and also verify union mask).
        r = shadow(img, [lockers, person, off_pillar], contact_strength=0.5)
        dark = img[..., 0].astype(int) - r["pixels"][..., 0].astype(int)
        # Locker bank's interior diagonal base (e.g. x=100, base y=210) MUST be grounded!
        self.assertGreater(dark[211:218, 90:120].mean(), 8, "diagonal locker base must receive contact shadow")
        # Both staggered feet of the person MUST be grounded, while mid-air gap between legs stays unshadowed!
        self.assertGreater(dark[212:218, 206:220].mean(), 8, "higher rear boot must receive contact shadow")
        self.assertGreater(dark[236:242, 238:252].mean(), 8, "lower front boot must receive contact shadow")
        self.assertEqual(int(dark[165:175, 224:234].max()), 0, "mid-air gap between thighs must not get ground shadow")
        # Off-frame pillar is reported in ungrounded.
        self.assertIn("subjects", r)
        self.assertIn("ungrounded", r)
        self.assertEqual(len(r["subjects"]), 3)
        self.assertEqual(len(r["ungrounded"]), 1)
        self.assertEqual(r["ungrounded"][0]["reason"], "off-frame")
        self.assertEqual(r["measurements"]["componentsGrounded"], 2)
        self.assertEqual(r["measurements"]["componentsOffFrame"], 1)

    def test_r_mixed_contact_and_cast_shadows_across_subjects_never_stack_beyond_darkest_single(self):
        # Two subjects whose contact and cast shadows overlap: where subject A's contact meets subject B's cast,
        # combining across subjects by maximum ensures the overlap never darkens past the darkest single shadow.
        img = np.zeros((180, 220, 4), np.uint8)
        img[..., :3] = (175, 170, 165)
        img[..., 3] = 255
        a = np.zeros((180, 220), bool)
        a[40:121, 50:80] = True
        b = np.zeros_like(a)
        b[40:121, 86:116] = True
        img[a | b, :3] = (60, 90, 160)
        kw = dict(contact_strength=0.20, cast_strength=0.20, light_dir_deg=0.0, cast_length_px=45, softness_px=8)
        alone_a = shadow(img, a, **kw)["shadow"]
        alone_b = shadow(img, b, **kw)["shadow"]
        both = shadow(img, [a, b], **kw)
        # Exclude subject pixels from alone checks (each subject masks itself, so union excludes both).
        scene_both = ~(a | b)
        max_single = np.maximum(alone_a, alone_b)
        overlap = scene_both & (alone_a > 0.05) & (alone_b > 0.05)
        self.assertTrue(overlap.any(), "test setup must produce an overlapping contact/cast region")
        self.assertLessEqual(float(both["shadow"][overlap].max()), float(max_single[overlap].max()) + 1e-6)
        self.assertTrue((both["shadow"][scene_both] <= max_single[scene_both] + 1e-6).all(), "multi-subject shadows must combine by max, not sum")

    def test_s_bridges_sam_gap_along_diagonal_seam_and_reports_full_width_seam_boxes(self):
        # Diagonal locker bank with a 5 px SAM gap between subject_mask and floor ground_mask.
        h, w = 260, 320
        img = np.zeros((h, w, 4), np.uint8)
        img[..., :3] = (175, 180, 185)
        img[..., 3] = 255
        lockers = np.zeros((h, w), bool)
        floor = np.zeros((h, w), bool)
        for x in range(0, 201):
            by = min(h - 1, int(round(240 - 0.35 * x)))
            lockers[40:by + 1, x] = True
            # Floor mask starts 5 px below locker base (simulating SAM boundary gap), only where x >= 40.
            if x >= 40 and by + 6 < h:
                floor[by + 6:, x] = True
        floor[175:, 201:260] = True
        img[lockers, :3] = (55, 65, 80)

        # Default bridge_gap_px=0 keeps strict ground_mask boundary (gap stays unshadowed).
        strict = shadow(img, lockers, ground_mask=floor, contact_strength=0.5)
        strict_dark = img[..., 0].astype(int) - strict["pixels"][..., 0].astype(int)
        # Check immediate 1..4 px below base at x=100 (by=205): gap is y=206..210.
        self.assertEqual(int(strict_dark[206:211, 100].max()), 0)

        # bridge_gap_px=10 bridges the 5 px SAM gap cleanly along the full floor-adjacent seam.
        bridged = shadow(img, lockers, ground_mask=floor, contact_strength=0.5, bridge_gap_px=10)
        bridged_dark = img[..., 0].astype(int) - bridged["pixels"][..., 0].astype(int)
        for x in (60, 100, 140, 180):
            by = int(round(240 - 0.35 * x))
            self.assertGreater(bridged_dark[by + 1:by + 6, x].mean(), 12.0, f"gap at x={x} should be shadowed")
        # Columns without floor below (x=10..30) and subject pixels stay strictly untouched.
        self.assertEqual(int(bridged_dark[230:, 10:30].max()), 0)
        self.assertTrue((bridged["pixels"][lockers] == img[lockers]).all())
        self.assertLess(bridged["measurements"]["ringSharpness"], 8.9)
        self.assertLessEqual(len(bridged["measurements"]), 18)

        # Full-width seamBoxes span the grounded base across x=0..200.
        self.assertIn("seamBoxes", bridged)
        boxes = bridged["seamBoxes"]
        self.assertGreaterEqual(len(boxes), 1)
        self.assertLessEqual(len(boxes), 3)
        self.assertEqual(min(b[0] for b in boxes), 0)
        self.assertGreaterEqual(max(b[0] + b[2] for b in boxes), 201)
        for bx, by0, bw, bh in boxes:
            self.assertTrue(0 <= bx < w and 0 <= by0 < h and bw > 0 and bh > 0 and bx + bw <= w and by0 + bh <= h)
        with self.assertRaises(ValueError):
            shadow(img, lockers, ground_mask=floor, bridge_gap_px=-1)

    def test_matted_footprint_keeps_the_soft_shadow_below_the_cabinet_end(self):
        y, x = np.ogrid[:180, :260]
        base = 136 - x // 5
        span = (x >= 22) & (x < 191)
        subject = span & (y > 30) & (y <= base)
        matte = np.where(subject & (y == base), 0.74, subject).astype(np.float32)
        matte[(y == base + 1) & span] = 0.26
        img = np.full((*subject.shape, 4), 255, np.uint8)
        img[..., :3] = (154, 162, 170)
        img[subject, :3] = (57, 59, 63)
        allowed = np.broadcast_to((x >= 12) & (x < 232), subject.shape)
        protected = (x > 192) & (x < 207) & (y > 111) & (y < 130)
        # A floor prediction that extends above the actual footprint also covers the false end lobe.
        grounded = shadow(img, subject, subject_matte=matte, ground_mask=~subject,
                          edit_mask=allowed, protect_mask=protected, softness_px=22,
                          bridge_gap_px=8, cast_strength=0)
        opacity = grounded["shadow"]
        self.assertEqual(opacity[83, 194], 0.0)
        cols = np.arange(42, 167)
        rows = base[0, cols]
        self.assertTrue((opacity[rows + 3, cols] >= 0.36).all())
        self.assertTrue((opacity[rows + 25, cols] < 0.20).all())
        falloff = opacity[rows + np.arange(2, 29)[:, None], cols]
        self.assertTrue((np.diff(falloff, axis=0) <= 0.004).all())
        out = grounded["pixels"]
        locked = ~allowed | protected | (matte == 1)
        np.testing.assert_array_equal(out[locked], img[locked])
        np.testing.assert_array_equal(out[..., 3], img[..., 3])

    def test_wide_sloped_subject_spreads_contact_and_cast_across_floor(self):
        h, w = 300, 500
        y, x = np.ogrid[:h, :w]
        base = np.clip(305 - x // 3, 214, h - 1)
        lockers = (y >= 55) & (y <= base) & (x < 290)
        floor = (y > base) | ((x >= 290) & (y > 190))
        people = (285 <= x) & (x < 303) & (195 <= y) & (y < 265)
        approved = floor & (x < 351)
        img = np.full((h, w, 4), 179, np.uint8)
        img[..., 3] = 255
        img[lockers, :3] = (76, 75, 72)
        img[people, :3] = (55, 64, 78)

        args = dict(ground_mask=floor, edit_mask=approved, protect_mask=people, light_dir_deg=90)
        result = shadow(img, lockers, **args)
        contact_only = shadow(img, lockers, cast_strength=0, **args)
        out, m = result["pixels"], result["measurements"]
        self.assertTrue((out[~approved | lockers | people] == img[~approved | lockers | people]).all())
        unprotected = shadow(img, lockers, **{**args, "protect_mask": None})["pixels"]
        self.assertTrue((unprotected[people & ~lockers] < img[people & ~lockers]).any())
        self.assertTrue((out[..., :3] <= img[..., :3]).all())
        self.assertTrue((out[..., 3] == img[..., 3]).all())
        self.assertGreater(m["softnessPx"], 1.6 * 0.03 * m["subjectHeightPx"])
        self.assertEqual(contact_only["measurements"]["castPixels"], 0)
        self.assertGreater(m["castPixels"], 4000)
        for col in (135, 185, 235, 275):
            row = int(base[0, col]) + 23
            self.assertLess(int(out[row, col, 0]), int(contact_only["pixels"][row, col, 0]) - 5)

    def test_floor_luminance_rises_away_from_the_base_even_with_a_pale_paste_fringe(self):
        h, w = 240, 360
        y, x = np.ogrid[:h, :w]
        for slope in (3, 60):
            base = 195 - x // slope
            below = y - base
            subject = (y >= 40) & (below <= 0) & (40 <= x) & (x < 250)
            ground = (below >= 6).astype(np.float32)
            ground[below == 2] = 0.15
            allowed = np.broadcast_to(x >= 65, (h, w))
            protected = (x == 151) & (below >= 1) & (below <= 5)
            img = np.full((h, w, 4), 166, np.uint8)
            img[..., 3] = 255
            img[subject, :3] = 52
            img[below == 1, :3] = 52
            img[(below >= 3) & (below <= 5), :3] = 204
            with self.subTest(slope=slope):
                r = shadow(img, subject, ground_mask=ground, edit_mask=allowed, protect_mask=protected,
                           bridge_gap_px=12, cast_strength=0.28, light_dir_deg=90)
                out = r["pixels"]
                luminance = NS["_shd_linear"](out[..., :3] / 255.0) @ [0.2126, 0.7152, 0.0722]
                for col in (75, 112, 150, 152, 188, 227, 249):
                    row = base[0, col]
                    profile = luminance[row + 1:row + 17, col]
                    self.assertTrue((np.diff(profile) >= 0).all(), f"x={col}: {profile}")
                    self.assertLess(profile[0], luminance[row + 35, col])
                    np.testing.assert_array_equal(out[row + 1, col], img[row + 1, col])
                np.testing.assert_array_equal(out[~allowed | protected | subject], img[~allowed | protected | subject])
                np.testing.assert_array_equal(out[..., 3], img[..., 3])
                self.assertTrue((out[..., :3] <= img[..., :3]).all())

    def test_diagonal_contact_spans_a_floor_dropout_without_crossing_an_occluder(self):
        h, w = 230, 300
        y, x = np.ogrid[:h, :w]
        below = y - (170 - x // 5)
        subject = (y >= 40) & (below <= 0) & (x >= 28) & (x < 266)
        floor = below >= np.where((100 <= x) & (x < 170), 24, 5)
        occlusion = (132 <= x) & (x < 144) & (below >= 1) & (below < 24)
        img = np.full((h, w, 4), 164, np.uint8)
        img[..., 3] = 255
        img[subject | occlusion, :3] = 45
        allowed = x < 212
        allowed = np.broadcast_to(allowed, subject.shape)
        out = shadow(img, subject, ground_mask=floor, protect_mask=occlusion, edit_mask=allowed,
                     bridge_gap_px=10, cast_strength=0)["pixels"]
        drop = img[..., 0].astype(int) - out[..., 0].astype(int)
        near = (below == 3) & (80 <= x) & (x < 194) & ((x < 124) | (x >= 152))
        self.assertGreater(drop[near].min(), 18)
        self.assertLess(np.ptp(drop[near]), 6)
        self.assertGreater(drop[below == 3][131], 0)
        np.testing.assert_array_equal(out[subject | occlusion | ~allowed], img[subject | occlusion | ~allowed])

    def test_recovers_shade_beyond_a_truncated_floor_mask(self):
        h, w = 230, 300
        y, x = np.ogrid[:h, :w]
        below = y - (155 - x // 5)
        subject = (y >= 35) & (below <= 0) & (x >= 25) & (x < 275)
        floor = (below >= 5) & ((below <= 12) | (x < 125))
        floor[:, 155:165] = False
        img = np.full((h, w, 4), 165, np.uint8)
        img[..., 3] = 255
        img[subject, :3] = 45
        out = shadow(img, subject, ground_mask=floor, bridge_gap_px=10, softness_px=14, cast_strength=0)["pixels"]
        drop = (img[..., 0].astype(int) - out[..., 0].astype(int))[below == 16]
        self.assertGreater(drop[180], 4)
        self.assertLessEqual(abs(int(drop[180]) - int(drop[90])), 2)
        self.assertLessEqual(abs(int(drop[160]) - int(drop[90])), 2)

    def test_keeps_contact_attached_when_floor_mask_starts_after_a_cropped_diagonal(self):
        h, w = 210, 300
        y, x = np.ogrid[:h, :w]
        below = y - (212 - x // 3)
        subject = (y >= 35) & (below <= 0) & (x < 250)
        floor = (below >= 4) & (x >= 46)
        img = np.full((h, w, 4), 164, np.uint8)
        img[..., 3] = 255
        img[subject, :3] = 45
        out = shadow(img, subject, ground_mask=floor, bridge_gap_px=12, cast_strength=0)["pixels"]
        self.assertLess(out[203, 40, 0], 145)
        np.testing.assert_array_equal(out[subject], img[subject])

    def test_dark_floor_detail_does_not_pull_a_column_of_shadow_down_to_its_level(self):
        h, w = 220, 320
        img = np.full((h, w, 4), 165, np.uint8)
        img[..., 3] = 255
        subject = np.zeros((h, w), bool)
        subject[35:149, 30:280] = True
        img[subject, :3] = 55
        img[155, 153, :3] = 76
        floor = np.broadcast_to(np.arange(h)[:, None] >= 153, (h, w))
        out = shadow(img, subject, ground_mask=floor, bridge_gap_px=10, cast_strength=0)["pixels"]
        self.assertLessEqual(abs(int(out[152, 153, 0]) - int(out[152, 150, 0])), 2)
        self.assertLess(out[155, 153, 0], out[155, 150, 0])

    def test_fills_only_small_enclosed_floor_dropouts_without_protected_pixels(self):
        h, w = 205, 300
        subject = np.zeros((h, w), bool)
        subject[35:131, 40:255] = True
        floor = np.zeros_like(subject)
        floor[131:] = True
        confirmed = np.s_[145:149, 75:80]
        protected_hole = np.s_[145:149, 115:120]
        unapproved_hole = np.s_[145:149, 155:160]
        large_hole = np.s_[145:157, 190:199]
        open_gap = np.s_[131:149, 230:231]
        for hole in (confirmed, protected_hole, unapproved_hole, large_hole, open_gap):
            floor[hole] = False
        protected = np.zeros_like(subject)
        protected[146, 117] = True
        approved = np.ones_like(subject)
        approved[146, 157] = False
        img = np.full((h, w, 4), 170, np.uint8)
        img[..., 3] = 255
        img[subject, :3] = 55

        args = dict(ground_mask=floor, edit_mask=approved, protect_mask=protected, cast_strength=0.28, light_dir_deg=90)
        filled = shadow(img, subject, **args, fill_floor_holes_px=20)["pixels"]
        strict = shadow(img, subject, **args, fill_floor_holes_px=0)["pixels"]
        np.testing.assert_array_equal(strict[confirmed], img[confirmed])
        self.assertTrue((filled[confirmed][..., :3] < img[confirmed][..., :3]).all())
        for hole in (protected_hole, unapproved_hole, large_hole, open_gap):
            np.testing.assert_array_equal(filled[hole], img[hole])
        np.testing.assert_array_equal(filled[..., 3], img[..., 3])

    def test_default_repairs_floor_cavity_with_a_narrow_opening(self):
        h, w = 205, 300
        subject = np.zeros((h, w), bool)
        subject[35:131, 40:255] = True
        floor = np.zeros_like(subject)
        floor[135:] = True
        cavity = np.s_[145:159, 110:130]
        floor[cavity] = False
        floor[135:145, 119:121] = False
        img = np.full((h, w, 4), 170, np.uint8)
        img[..., 3] = 255
        img[subject, :3] = 55
        options = dict(ground_mask=floor, bridge_gap_px=12, cast_strength=0.28, light_dir_deg=90)

        strict = shadow(img, subject, **options, fill_floor_holes_px=0)["pixels"]
        automatic = shadow(img, subject, **options)["pixels"]
        np.testing.assert_array_equal(strict[cavity], img[cavity])
        self.assertTrue((automatic[cavity][..., :3] < img[cavity][..., :3]).all())
        np.testing.assert_array_equal(automatic[subject], img[subject])
        np.testing.assert_array_equal(automatic[..., 3], img[..., 3])
        self.assertLess(int(automatic[135, 155, 0]), int(img[135, 155, 0]))

        protected = np.zeros_like(floor)
        protected[149, 119] = True
        rejected = shadow(img, subject, **options, protect_mask=protected)["pixels"]
        np.testing.assert_array_equal(rejected[cavity], img[cavity])

    def test_default_repairs_shallow_dropouts_where_the_crop_cuts_the_floor(self):
        h, w = 205, 300
        subject = np.zeros((h, w), bool)
        subject[35:164, 40:255] = True
        floor = np.zeros_like(subject)
        floor[165:, 35:270] = True
        shallow = np.s_[-4:, 110:120]
        deep = np.s_[-12:, 150:160]
        wide = np.s_[-4:, 180:220]
        for gap in (shallow, deep, wide):
            floor[gap] = False
        img = np.full((h, w, 4), 170, np.uint8)
        img[..., 3] = 255
        img[subject, :3] = 55
        options = dict(ground_mask=floor, cast_strength=0.3, cast_length_px=47, softness_px=24, light_dir_deg=270)
        strict = shadow(img, subject, **options, fill_floor_holes_px=0)["pixels"]
        filled = shadow(img, subject, **options)["pixels"]
        np.testing.assert_array_equal(strict[shallow], img[shallow])
        self.assertTrue((filled[shallow][..., :3] < img[shallow][..., :3]).all())
        for gap in (deep, wide, np.s_[165:, :35], np.s_[165:, 270:]):
            np.testing.assert_array_equal(filled[gap], img[gap])

    def test_estimates_light_from_a_floor_shadow_beside_a_protected_person(self):
        h, w = 240, 360
        y, x = np.ogrid[:h, :w]
        lockers = (45 <= y) & (y < 170) & (40 <= x) & (x < 185)
        person = (95 <= y) & (y <= 180) & (249 <= x) & (x <= 274)
        floor = np.broadcast_to(y >= 145, (h, w))
        reference_shadow = ((x - 271) / 7) ** 2 + ((y - 184) / 3) ** 2 < 1
        img = np.full((h, w, 4), 180, np.uint8)
        img[..., 3] = 255
        img[lockers | person, :3] = 75
        neutral = shadow(img, lockers, ground_mask=floor, protect_mask=person)
        self.assertEqual(neutral["measurements"]["lightDirDeg"], 90.0)
        img[reference_shadow & ~person, :3] = 125
        fitted = shadow(img, lockers, ground_mask=floor, protect_mask=person)
        self.assertTrue(120 < fitted["measurements"]["lightDirDeg"] < 180)
        explicit = shadow(img, lockers, ground_mask=floor, protect_mask=person, light_dir_deg=25)
        self.assertEqual(explicit["measurements"]["lightDirDeg"], 25.0)

    @staticmethod
    def _sweep(clip, strength, h=200, w=200):
        # A white sweep where `clip` of the floor is blown out (min channel 255) and the rest sits just below 253.
        img = np.full((h, w, 4), 255, np.uint8)
        floor = np.zeros((h, w), np.float32)
        floor[110:] = 1.0
        img[np.random.default_rng(3).random((h, w)) >= clip, :3] = 248
        subject = np.zeros((h, w), bool)
        subject[30:151, 70:130] = True
        img[subject, :3] = (60, 90, 160)
        return shadow(img, subject, ground_mask=floor, edit_mask=floor > 0, contact_strength=strength)

    def test_clipped_white_sweep_keeps_a_visible_strength_proportional_contact(self):
        # The high-key ramp trims the penumbra tails but the peak keeps half its unclipped depth, continuously in clip.
        for strength in (0.5, 0.1):
            base = self._sweep(0.0, strength)["measurements"]
            self.assertNotIn("headroomClipped", base)
            runs = [self._sweep(float(clip), strength) for clip in np.arange(0.6, 0.9001, 0.025)]
            peaks = [r["measurements"]["maxDarkening"] for r in runs]
            for r in runs:
                m = r["measurements"]
                self.assertGreaterEqual(m["maxDarkening"], 0.5 * base["maxDarkening"] - 1e-3, (strength, peaks))
                self.assertLessEqual(m["maxDarkening"], base["maxDarkening"], (strength, peaks))
                self.assertGreater(m["shadowPixels"], 0, (strength, peaks))
                self.assertEqual(r["ungrounded"], [], (strength, peaks))
            self.assertEqual([r["measurements"].get("headroomClipped") for r in runs], [1] * len(runs))
            self.assertLessEqual(max(abs(a - b) for a, b in zip(peaks, peaks[1:])), 0.03, (strength, peaks))
        full = [self._sweep(1.0, s)["measurements"]["maxDarkening"] for s in (0.1, 0.5)]
        self.assertGreater(full[1], 2.0 * full[0])

    def test_reports_headroom_clipped_when_the_ramp_still_erases_a_faint_shadow(self):
        clipped = self._sweep(1.0, 0.0025)
        self.assertEqual(clipped["measurements"]["shadowPixels"], 0)
        self.assertEqual([u["reason"] for u in clipped["ungrounded"]], ["headroom-clipped"])
        # The same faint shadow on an unclipped floor rounds away without the ramp and keeps its old label.
        plain = self._sweep(0.0, 0.0025)
        self.assertEqual([u["reason"] for u in plain["ungrounded"]], ["blocked-by-ground-or-edit-mask"])

if __name__ == "__main__":
    unittest.main()
