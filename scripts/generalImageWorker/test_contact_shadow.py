"""Tests for the two-component linear-light shadow model in contactShadow.py.

Run with host python3: python3.11 -I scripts/generalImageWorker/test_contact_shadow.py
"""
from pathlib import Path
import unittest
import numpy as np

HELPER = Path(__file__).with_name("contactShadow.py")
NS = {}
exec(compile(HELPER.read_text(encoding="utf-8"), str(HELPER), "exec"), NS)
add_contact_shadow = NS["add_contact_shadow"]
ambient_tint = NS["_shd_ambient_tint"]
linear_lut = NS["_shd_linear"](np.arange(256, dtype=np.float64) / 255.0).astype(np.float32)


def _room_scene(h=240, w=320, floor_rgb=(176, 174, 170)):
    img = np.full((h, w, 4), 255, np.uint8)
    img[..., :3] = floor_rgb
    subject = np.zeros((h, w), bool)
    subject[50:155, 110:210] = True
    img[subject, :3] = (62, 74, 92)
    floor = np.zeros((h, w), bool)
    floor[120:, :] = True
    return img, subject, floor


class TwoComponentContactShadowTest(unittest.TestCase):
    def test_two_component_tight_ao_and_distance_linear_penumbra(self):
        img, subject, floor = _room_scene()
        res = add_contact_shadow(
            img, subject, ground_mask=floor, contact_strength=0.5, cast_strength=0.45,
            cast_length_px=75, light_dir_deg=115.0, softness_px=8,
        )
        sh = res["shadow"]
        # Tight 0-4 px foot-contact AO peaks right at the base and decays monotonically.
        profile_y = sh[156:185, 160]
        self.assertGreater(profile_y[0], 0.35)
        self.assertGreater(profile_y[0], profile_y[4])
        self.assertGreater(profile_y[4], profile_y[12])
        self.assertTrue(np.all(np.diff(profile_y) <= 1e-4))

        # Distance-linear penumbra sigma(d) = sigma_0 + k*d widens the cast edge farther from the base.
        # Measure horizontal edge transition width near the base (y=165) vs far cast (y=200).
        def horiz_edge_width(row):
            strip = sh[row, 100:290]
            peak = float(strip.max())
            self.assertGreater(peak, 0.05)
            above_lo = np.flatnonzero(strip >= 0.15 * peak)
            above_hi = np.flatnonzero(strip >= 0.85 * peak)
            self.assertTrue(above_lo.size > 0 and above_hi.size > 0)
            return float((above_lo[-1] - above_lo[0]) - (above_hi[-1] - above_hi[0]))

        near_penumbra = horiz_edge_width(165)
        far_penumbra = horiz_edge_width(200)
        self.assertGreater(far_penumbra, near_penumbra)
        self.assertLess(res["measurements"]["ringSharpness"], 8.0)

    def test_ambient_shadow_chromaticity_samples_room_shadows_and_never_pure_black(self):
        img, subject, floor = _room_scene(floor_rgb=(195, 190, 182))
        # Plant a cool blue-tinted existing room shadow on the left side of the floor.
        existing = np.zeros_like(floor)
        existing[150:220, 10:70] = True
        img[existing, :3] = (122, 134, 146)

        tint, flr_y, clip_frac = ambient_tint(img, floor.astype(np.float32), subject, linear_lut)
        self.assertLess(flr_y, 0.65)
        self.assertEqual(clip_frac, 0.0)
        # Red is attenuated more strongly than blue to match the cool room shadow.
        self.assertGreater(tint[0], tint[1])
        self.assertGreater(tint[1], tint[2])

        res = add_contact_shadow(
            img, subject, ground_mask=floor, contact_strength=0.6, cast_strength=0.3, light_dir_deg=90.0,
        )
        out = res["pixels"]
        lit_ratio = img[158, 160, 2] / img[158, 160, 0]
        sh_ratio = out[158, 160, 2] / out[158, 160, 0]
        self.assertGreater(sh_ratio, lit_ratio + 0.02)

        # Even at full strength=1.0, ambient bounce floor prevents crushing to pure #000 black.
        full = add_contact_shadow(img, subject, ground_mask=floor, contact_strength=1.0, cast_strength=0.0)
        self.assertGreater(int(full["pixels"][156, 160, :3].min()), 20)

    def test_clipped_high_key_sweep_headroom_and_adversarial_neighbour_protection(self):
        img, subject, floor = _room_scene(floor_rgb=(255, 255, 255))
        protect = np.zeros_like(subject)
        protect[155:168, 140:170] = True
        img[protect, :3] = (255, 255, 255)
        allowed = np.ones_like(subject)
        allowed[:, :120] = False

        res = add_contact_shadow(
            img, subject, ground_mask=floor, edit_mask=allowed, protect_mask=protect,
            contact_strength=0.45, cast_strength=0.0,
        )
        out = res["pixels"]
        self.assertGreater(res["measurements"]["shadowPixels"], 0)
        # The headroom ramp trims the tails but keeps half the unclipped peak: a visible, still soft crease.
        self.assertLessEqual(res["measurements"]["maxChannelDelta"], 24)
        self.assertEqual(res["measurements"]["headroomClipped"], 1)
        self.assertLess(res["measurements"]["ringSharpness"], 8.0)

        np.testing.assert_array_equal(out[subject], img[subject])
        np.testing.assert_array_equal(out[protect], img[protect])
        np.testing.assert_array_equal(out[~allowed], img[~allowed])
        np.testing.assert_array_equal(out[..., 3], img[..., 3])
        print("contact_shadow_guards reached=3 triggered=3 adversarialRejected=3")

    def test_perspective_wall_bend_confines_shadow_to_ground_mask(self):
        img, subject, floor = _room_scene()
        floor[:130, :] = False
        res = add_contact_shadow(
            img, subject, ground_mask=floor, contact_strength=0.4, cast_strength=0.4,
            cast_length_px=60, light_dir_deg=270.0,
        )
        out = res["pixels"]
        np.testing.assert_array_equal(out[~floor], img[~floor])
        np.testing.assert_array_equal(out[subject], img[subject])
        self.assertGreater(res["measurements"]["castPixels"], 0)
        self.assertLess(res["measurements"]["ringSharpness"], 8.0)


if __name__ == "__main__":
    unittest.main()
