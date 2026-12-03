"""Behaviour of harmonize_subject_to_scene on synthetic pasted subjects.

Run with host python3 (NumPy/SciPy): python3 -I scripts/generalImageWorker/harmonizeSubject_test.py
"""
import os
import unittest
from pathlib import Path

import numpy as np

HELPER = os.path.join(os.path.dirname(os.path.abspath(__file__)), "harmonizeSubject.py")
NS = {}
exec(compile(open(HELPER, encoding="utf-8").read(), HELPER, "exec"), NS)
harmonize = NS["harmonize_subject_to_scene"]
lab = NS["_hrm_lab"]

SIZE = 160


def scene(seed=0):
    """Textured neutral scene with a warm (+b) light; subject square is cool and too bright."""
    rng = np.random.default_rng(seed)
    img = np.zeros((SIZE, SIZE, 4), np.uint8)
    base = rng.normal(0, 18, (SIZE, SIZE))[..., None] + np.array([150.0, 147.0, 138.0])  # warm grey scene
    img[..., :3] = np.clip(base, 0, 255).astype(np.uint8)
    img[..., 3] = 255
    inside = np.zeros((SIZE, SIZE), bool)
    inside[40:120, 50:110] = True
    sub = rng.normal(0, 12, (SIZE, SIZE))[..., None] + np.array([200.0, 201.0, 210.0])  # cool, brighter subject
    img[inside, :3] = np.clip(sub[inside], 0, 255).astype(np.uint8)
    return img, inside


class HarmonizeTest(unittest.TestCase):
    def test_spatial_fit_on_an_unclipped_scene_ring(self):
        side = 120
        level = np.linspace(70, 185, side, dtype=np.uint8)
        img = np.full((side, side, 4), 255, np.uint8)
        img[..., :3] = level[None, :, None]
        inside = np.zeros((side, side), bool)
        inside[30:90, 35:85] = True
        img[inside, :3] = (128, 130, 136)
        writable = inside.copy()
        writable[56:63, 79:85] = False
        result = harmonize(img, inside, edit_mask=writable, fill_holes=False)
        self.assertEqual(result["counters"]["reached"], 1)
        self.assertEqual(result["counters"]["spatialTriggered"], 1)
        np.testing.assert_array_equal(result["pixels"][~writable], img[~writable])
        np.testing.assert_array_equal(result["pixels"][..., 3], img[..., 3])

    def test_a_moves_subject_toward_scene_and_keeps_everything_else(self):
        img, inside = scene()
        img[..., 3] = np.arange(SIZE, dtype=np.uint8)[:, None] | 1  # uneven alpha must survive byte for byte
        r = harmonize(img, inside)
        out, m = r["pixels"], r["measurements"]
        self.assertTrue((out[..., 3] == img[..., 3]).all(), "alpha bytes preserved")
        self.assertTrue((out[~inside] == img[~inside]).all(), "scene pixels never change")
        self.assertLess(m["deltaEAfter"], m["deltaEBefore"] - 4)
        self.assertEqual(m["colorFromNeutrals"], 1)
        self.assertLess(m["castDeltaEAfter"], m["castDeltaEBefore"])
        self.assertLess(lab(out[inside, :3]).mean(0)[0], lab(img[inside, :3]).mean(0)[0])  # darker
        self.assertGreater(lab(out[inside, :3]).mean(0)[2], lab(img[inside, :3]).mean(0)[2])  # warmer (+b)

    def test_b_edit_mask_and_strength_bound_the_change(self):
        img, inside = scene(1)
        allowed = np.zeros_like(inside)
        allowed[:, :80] = True
        out = harmonize(img, inside, edit_mask=allowed)["pixels"]
        self.assertTrue((out[~(inside & allowed)] == img[~(inside & allowed)]).all())
        self.assertTrue((out[inside & allowed] != img[inside & allowed]).any())
        self.assertTrue((harmonize(img, inside, strength=0.0)["pixels"] == img).all(), "strength 0 is a no-op")

    def test_c_corrections_are_clamped(self):
        img, inside = scene(2)
        img[inside, :3] = (250, 250, 255)  # very bright, flat, blue subject
        img[inside & (np.arange(SIZE)[None, :] % 2 == 0), :3] = (240, 240, 250)
        m = harmonize(img, inside)["measurements"]
        self.assertGreaterEqual(m["lShift"], -12.0)
        self.assertLessEqual(m["lGain"], 1.25)
        self.assertLessEqual(abs(m["aShift"]), 6.0)
        self.assertLessEqual(abs(m["bShift"]), 6.0)
        self.assertLessEqual(m["chromaGain"], 1.1)
        self.assertGreaterEqual(m["clampedGains"], 1)

    def test_d_rim_is_excluded_from_subject_statistics(self):
        img, inside = scene(3)
        from scipy import ndimage as ndi
        rim = inside & (ndi.distance_transform_edt(inside) <= 2)
        bright = img.copy()
        bright[rim, :3] = 255
        a = harmonize(img, inside)["measurements"]
        b = harmonize(bright, inside)["measurements"]
        self.assertEqual(a["subjectLBefore"], b["subjectLBefore"])
        self.assertEqual(a["lShift"], b["lShift"])

    def test_e_match_selects_the_corrections(self):
        img, inside = scene(4)
        m = harmonize(img, inside, match=("tone",))["measurements"]
        self.assertNotEqual(m["lShift"], 0.0)
        self.assertEqual((m["lGain"], m["aShift"], m["bShift"], m["chromaGain"]), (1.0, 0.0, 0.0, 1.0))
        with self.assertRaises(ValueError):
            harmonize(img, inside, match=("relight",))

    def test_f_measurements_fit_the_flat_budget(self):
        img, inside = scene(5)
        m = harmonize(img, inside)["measurements"]
        self.assertLessEqual(len(m), 20)
        self.assertTrue(all(isinstance(v, (int, float)) and np.isfinite(v) for v in m.values()))

    def test_g_protects_skin_chroma_and_hue_while_matching_luminance_and_clothing(self):
        # Cool grey warehouse scene with a bright warm-lit person (warm skin face + khaki shirt).
        img = np.zeros((SIZE, SIZE, 4), np.uint8)
        img[..., :3] = (155, 165, 178)  # cool desaturated warehouse
        img[..., 3] = 255
        inside = np.zeros((SIZE, SIZE), bool)
        inside[20:140, 50:110] = True
        skin = np.zeros((SIZE, SIZE), bool)
        skin[28:70, 60:100] = True
        shirt = inside & ~skin
        img[skin, :3] = (224, 178, 146)   # warm light skin
        img[shirt, :3] = (205, 194, 140)  # warm khaki shirt
        r = harmonize(img, inside)
        out = r["pixels"]
        # Luminance still shifts toward the darker warehouse on both skin and shirt.
        skin_before = lab(img[skin, :3])
        skin_after = lab(out[skin, :3])
        self.assertLess(skin_after[:, 0].mean(), skin_before[:, 0].mean() - 2.0, "skin luminance should still harmonize")
        # Skin a*/b* shift and chroma loss stay tightly bounded (no ashen grey skin).
        ab_shift = np.hypot(skin_after[:, 1] - skin_before[:, 1], skin_after[:, 2] - skin_before[:, 2]).mean()
        c_before = np.hypot(skin_before[:, 1], skin_before[:, 2]).mean()
        c_after = np.hypot(skin_after[:, 1], skin_after[:, 2]).mean()
        chroma_loss = max(0.0, (c_before - c_after) / c_before)
        self.assertLessEqual(ab_shift, 2.5, f"skin ab shift too large: {ab_shift:.2f}")
        self.assertLessEqual(chroma_loss, 0.12, f"skin lost too much chroma (greyed): {chroma_loss:.3f}")
        # Clothing still cools noticeably more than skin.
        shirt_before = lab(img[shirt, :3])
        shirt_after = lab(out[shirt, :3])
        shirt_ab_shift = np.hypot(shirt_after[:, 1] - shirt_before[:, 1], shirt_after[:, 2] - shirt_before[:, 2]).mean()
        self.assertGreater(shirt_ab_shift, ab_shift + 1.0, "clothing should still receive color harmonization")

    def test_h_fills_tiny_pinholes_only_and_preserves_arm_body_background_gap(self):
        # Tiny SAM mask pinhole (4x4 = 16 px) is filled and reported; a real 20x35 (700 px) arm-body gap is never filled.
        img, inside = scene(6)
        pinhole = np.zeros((SIZE, SIZE), bool)
        pinhole[75:79, 75:79] = True  # 16 px pinhole inside 4800 px subject
        r_pin = harmonize(img, inside & ~pinhole)
        self.assertEqual(r_pin["filledHolePixels"], 16)
        self.assertEqual(r_pin["filledHoleCount"], 1)
        pin_delta = np.abs(r_pin["pixels"][pinhole, :3].astype(int) - img[pinhole, :3].astype(int)).mean()
        self.assertGreater(pin_delta, 8.0, "tiny pinhole must be harmonized with surrounding subject")

        # Real 20x35 enclosed arm/body background gap (700 px) with distinct background colour (150, 160, 175).
        img2, inside2 = scene(7)
        gap = np.zeros((SIZE, SIZE), bool)
        gap[55:90, 70:90] = True  # 35x20 = 700 px enclosed gap
        img2[gap, :3] = (150, 160, 175)
        r_gap = harmonize(img2, inside2 & ~gap)
        self.assertEqual(r_gap["filledHolePixels"], 0, "real 20x35 background gap must not be filled")
        self.assertEqual(r_gap["filledHoleCount"], 0)
        self.assertTrue((r_gap["pixels"][gap] == img2[gap]).all(), "background pixels inside arm-body gap must be untouched")

    def test_i_feathers_outer_edge_inward_on_hard_mask_without_touching_scene(self):
        # Dark cabinet on a bright warehouse wall: default 2 px inward feather softens the outer mask edge
        # relative to the interior so SAM boundary edges do not show a hard step halo, without touching scene pixels.
        from scipy import ndimage as ndi
        img, inside = scene(8)
        default_out = harmonize(img, inside)["pixels"]
        hard_out = harmonize(img, inside, feather_px=0.0)["pixels"]
        self.assertTrue((default_out[~inside] == img[~inside]).all(), "scene pixels never change with feather")
        self.assertTrue((hard_out[~inside] == img[~inside]).all(), "scene pixels never change without feather")
        dist = ndi.distance_transform_edt(inside)
        outer_rim = inside & (dist <= 1.1)
        deep_interior = inside & (dist >= 6.0)
        rim_delta_default = np.abs(default_out[outer_rim, :3].astype(float) - img[outer_rim, :3].astype(float)).mean()
        rim_delta_hard = np.abs(hard_out[outer_rim, :3].astype(float) - img[outer_rim, :3].astype(float)).mean()
        interior_delta_default = np.abs(default_out[deep_interior, :3].astype(float) - img[deep_interior, :3].astype(float)).mean()
        self.assertGreater(interior_delta_default, 8.0)
        self.assertLess(rim_delta_default, interior_delta_default * 0.45, "outer 1 px rim should ramp smoothly inward")
        self.assertGreater(rim_delta_hard, interior_delta_default * 0.85, "feather_px=0 applies full shift at outer edge")
        with self.assertRaises(ValueError):
            harmonize(img, inside, feather_px=-1.0)

    def test_repaired_mask_matches_solid_metal_without_writing_people_or_unapproved_pixels(self):
        img, inside = scene(9)
        img[inside, :3] = (79, 76, 72)
        cover = inside.astype(float)
        cover[64:82, 66:82] = 0.05  # An enclosed dropout larger than a pinhole.
        cover[48:88, 95:98] = 0.0
        cover[40:50, 96] = 0.0  # A hairline opening to the outer edge.
        cover[92:108, 69:84] = 0.55  # Low SAM confidence inside the same sheet metal.
        people = np.zeros_like(inside)
        people[52:110, 103:118] = True  # Partially overlaps the proposed subject mask.
        img[people, :3] = (60, 83, 114)  # Clothing is protected even without detectable skin.
        allowed = inside.copy()
        allowed[73:77, 68:72] = False

        repaired = harmonize(img, cover, edit_mask=allowed, protect_mask=people)
        solid = harmonize(img, inside, edit_mask=allowed, protect_mask=people)
        out = repaired["pixels"]
        core = inside & allowed & ~people
        core[:44] = False
        core[116:] = False
        core[:, :54] = False
        core[:, 106:] = False
        self.assertGreater(repaired["filledHolePixels"], 200)
        self.assertTrue(repaired["subjectMask"][52:86, 96].all(), "the open hairline must close")
        self.assertTrue((out[~allowed | people] == img[~allowed | people]).all())
        self.assertTrue((out[core] == solid["pixels"][core]).all())
        self.assertTrue((out[core] != img[core]).any())

    def test_recovers_a_notch_in_a_flat_panel_at_a_visible_scene_edge(self):
        img, panel = scene(10)
        img[panel, :3] = (63, 61, 58)
        mask = panel.copy()
        mask[72:92, 92:] = False
        floor = ~panel
        floor[72:92, 99:] = True
        protected = np.zeros_like(panel)
        protected[74:80, 98:100] = True
        allowed = np.ones_like(panel)
        allowed[85:89, 95:97] = False
        result = harmonize(img, mask, scene_mask=floor, protect_mask=protected, edit_mask=allowed,
                           close_px=12, feather_px=0)
        out = result["pixels"]
        self.assertTrue(result["subjectMask"][81, 102])
        np.testing.assert_array_equal(out[81, 101], out[81, 87])
        np.testing.assert_array_equal(out[~panel | protected | ~allowed], img[~panel | protected | ~allowed])
        np.testing.assert_array_equal(out[..., 3], img[..., 3])

    def test_leaves_an_ambiguous_transition_unchanged(self):
        img, panel = scene(11)
        mask = panel.copy()
        mask[64:100, 92:] = False
        img[68:96, 84:132, :3] = (70, 70, 70)
        result = harmonize(img, mask, scene_mask=~panel, close_px=2)
        self.assertFalse(result["subjectMask"][82, 101])
        np.testing.assert_array_equal(result["pixels"][82, 101], img[82, 101])

    def test_sloped_plinth_relights_its_matte_and_matches_the_floor_contact(self):
        # A serrated segmentation stops above the sloped base and misses a pale strip of floor.
        y, x = np.ogrid[:120, :176]
        edge = 91.7 - 0.23 * x
        footprint = (x >= 12) & (x < 164)
        alpha = np.clip((edge - y + 1.25) / 2.5, 0.0, 1.0) * (y >= 20) * footprint
        linear = lambda s: ((np.asarray(s) / 255 + 0.055) / 1.055) ** 2.4
        fg = linear([63, 59, 54])
        bg = linear([148, 158, 168])
        pale = (x >= 74) & (x < 102) & (y > edge + 1) & (y < edge + 5)
        local_floor = np.where(pale[..., None], linear([172, 182, 192]), bg)
        pixels = alpha[..., None] * fg + (1.0 - alpha[..., None]) * local_floor
        img = np.full((120, 176, 4), 255, np.uint8)
        img[..., :3] = np.rint(255 * (1.055 * pixels ** (1 / 2.4) - 0.055))
        coarse = (alpha >= 0.5) & (y <= edge - (x % 15 + 2))
        floor = (y >= edge + 2) & (~pale | (x % 5 == 0))
        allowed = np.broadcast_to((x >= 8) & (x < 149), alpha.shape)
        protected = (x >= 114) & (x < 121) & (abs(edge - y) < 9)
        lit = harmonize(img, coarse, edit_mask=allowed, protect_mask=protected,
                        scene_mask=floor, strength=0.8, close_px=8)
        solid_base = (x >= 25) & (x < 140) & (edge - y >= 4) & (edge - y <= 8) & ~protected
        self.assertTrue(lit["subjectMask"][solid_base].all(), "recolour must reach the visible plinth")
        matte = lit["subjectMatte"]
        self.assertIsNotNone(matte)
        mixed = (alpha > 0.15) & (alpha < 0.85) & footprint & (y > 30) & allowed & ~protected
        self.assertGreater(np.mean((matte[mixed] > 0) & (matte[mixed] < 1)), 0.9)
        shift = lit["pixels"][solid_base, 0].astype(int) - img[solid_base, 0]
        self.assertGreater(np.percentile(shift, 5), 8)

        shadow_helper = Path(HELPER).with_name("contactShadow.py")
        namespace = {}
        exec(compile(shadow_helper.read_text(), str(shadow_helper), "exec"), namespace)
        shadow = namespace["add_contact_shadow"]
        args = dict(ground_mask=floor, edit_mask=allowed, protect_mask=protected,
                    cast_strength=0, contact_strength=0.5, bridge_gap_px=12)
        grounded = shadow(lit["pixels"], lit["subjectMask"], subject_matte=matte, **args)["pixels"]
        np.testing.assert_array_equal(grounded[..., 3], img[..., 3])
        np.testing.assert_array_equal(grounded[~allowed | protected], img[~allowed | protected])
        np.testing.assert_array_equal(grounded[solid_base], lit["pixels"][solid_base])
        self.assertTrue((grounded[..., :3] <= lit["pixels"][..., :3]).all())
        inner_rim = mixed & (matte > 0.5) & (matte < 0.85) & (x >= 25) & (x < 108)
        self.assertGreater(np.mean(grounded[inner_rim, 1] < lit["pixels"][inner_rim, 1]), 0.85)
        plain = shadow(lit["pixels"], lit["subjectMask"], **args)["pixels"]
        wet_floor = pale & (alpha == 0) & (x >= 80) & (x < 95)
        nearby_floor = (x >= 45) & (x < 64) & (y > edge + 1.25) & (y < edge + 5)
        level = np.median(grounded[nearby_floor, 1])
        before = np.median(plain[wet_floor, 1]) - level
        after = np.median(grounded[wet_floor, 1]) - level
        self.assertGreater(before, 10)
        self.assertLess(after, 0.65 * before)


if __name__ == "__main__":
    unittest.main()
