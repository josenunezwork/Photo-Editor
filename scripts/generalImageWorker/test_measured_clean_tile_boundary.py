"""Boundary continuation: the opaque texture-synthesis route refuses a mask whose surround-rare structure runs on past its edge."""

import unittest
from unittest.mock import patch

import numpy as np

import measuredMarkRemoval as removal
import unmixOverlayText as overlay_recovery
from unmixOverlayText import recover_refused_overlay, refine_overlay_residue, unmix_overlay_text

SIZE = 200


def rgba(rgb):
    out = np.full((SIZE, SIZE, 4), 255, dtype=np.uint8)
    out[..., :3] = np.clip(np.rint(rgb), 0, 255)
    return out


def grey_noise(seed=7, level=128.0, sigma=9.0):
    return level + np.random.default_rng(seed).normal(0, sigma, (SIZE, SIZE, 3))


class BoundaryContinuationTest(unittest.TestCase):
    def setUp(self):
        self.y, self.x = np.indices((SIZE, SIZE))
        self.mask = (self.y >= 70) & (self.y < 130) & (self.x >= 50) & (self.x < 150)

    def run_edit(self, source, mask=None):
        mask = self.mask if mask is None else mask
        permission = np.zeros_like(source)
        permission[mask, 3] = 255
        with patch.multiple(removal, create=True, unmix_overlay_text=unmix_overlay_text,
                            refine_overlay_residue=refine_overlay_residue,
                            recover_refused_overlay=recover_refused_overlay,
                            _removal_has_mark=overlay_recovery._removal_has_mark,
                            _removal_surface_faithful_fill=overlay_recovery._removal_surface_faithful_fill,
                            _uot_robust_rgb_span=overlay_recovery._uot_robust_rgb_span,
                            _removal_opaque_ink=overlay_recovery._removal_opaque_ink,
                            _removal_flanking_colours=overlay_recovery._removal_flanking_colours), patch.object(
                                removal, "_removal_continues_past_mask",
                                wraps=removal._removal_continues_past_mask) as check:
            result = removal.edit({"source": source, "mask": permission}, {"sourceAssetId": "source"})
        np.testing.assert_array_equal(result["pixels"][~mask], source[~mask])
        return result, check.call_count

    def native_band(self):
        # A many-coloured product band crossing the whole tile: every colour is rare in the ring, so the
        # multicolour occluder test passes, yet the band runs on 25 px past both mask edges.
        rgb = grey_noise()
        band = (self.y >= 80) & (self.y < 120)
        colours = np.random.default_rng(3).integers(0, 256, (SIZE, SIZE, 3))
        rgb[band] = colours[band]
        return rgba(rgb)

    def logo(self, rgb):
        disc = (self.y - 100) ** 2 + (self.x - 100) ** 2 <= 24 ** 2
        rgb[disc] = (210, 30, 40)
        return disc

    def test_native_band_continuing_past_the_mask_is_refused(self):
        source = self.native_band()
        result, calls = self.run_edit(source)
        self.assertEqual(calls, 1)
        self.assertEqual(result["measurements"]["removalMethod"], 0)
        self.assertEqual(result["measurements"].get("boundaryContinues"), 1)
        self.assertEqual(result["summary"], "No mark found to remove.")
        np.testing.assert_array_equal(result["pixels"], source)

    def test_same_band_ending_inside_the_ring_still_synthesises(self):
        # The band stops 8 px past the mask edge: no structure reaches >12 px out, so the route is main's.
        source = self.native_band()
        stop = (self.x < 42) | (self.x >= 158)
        source[stop & (self.y >= 80) & (self.y < 120), :3] = np.clip(np.rint(grey_noise()), 0, 255)[
            stop & (self.y >= 80) & (self.y < 120)]
        result, calls = self.run_edit(source)
        self.assertEqual(calls, 1)
        self.assertEqual(result["measurements"]["removalMethod"], 4)
        self.assertNotIn("boundaryContinues", result["measurements"])

    def test_opaque_logo_on_a_textured_ring_is_synthesised(self):
        rgb = grey_noise()
        self.logo(rgb)
        result, calls = self.run_edit(rgba(rgb))
        self.assertEqual(calls, 1)
        self.assertEqual(result["measurements"]["removalMethod"], 4)
        self.assertNotIn("boundaryContinues", result["measurements"])
        self.assertFalse(removal._removal_continues_past_mask(rgba(rgb)[..., :3], self.mask,
                                                             removal.ndimage.distance_transform_edt(~self.mask)))

    def test_cast_shadow_running_off_the_mask_is_synthesised(self):
        # Shadow offset 30 px right and 10 px down: it leaves the mask by up to 4 px on the right and bottom.
        rgb = grey_noise()
        shadow = (self.y - 110) ** 2 + (self.x - 130) ** 2 <= 24 ** 2
        rgb[shadow] *= 0.35
        self.logo(rgb)
        source = rgba(rgb)
        self.assertTrue(np.any(shadow & ~self.mask))
        result, calls = self.run_edit(source)
        self.assertEqual(calls, 1)
        self.assertEqual(result["measurements"]["removalMethod"], 4)
        self.assertNotIn("boundaryContinues", result["measurements"])

    def test_opaque_logo_on_a_plain_ring_keeps_the_uniform_fill(self):
        rgb = np.full((SIZE, SIZE, 3), 200.0)
        self.logo(rgb)
        result, calls = self.run_edit(rgba(rgb))
        self.assertEqual(calls, 0)
        self.assertEqual(result["measurements"]["removalMethod"], 1)

    def test_uniform_patch_inside_a_uniform_field_is_refused(self):
        # Nothing inside the mask differs from the plain field: the uniform route refuses before any fill.
        source = rgba(np.full((SIZE, SIZE, 3), 200.0))
        result, calls = self.run_edit(source)
        self.assertEqual(calls, 0)
        self.assertEqual(result["measurements"]["removalMethod"], 0)
        np.testing.assert_array_equal(result["pixels"], source)


if __name__ == "__main__":
    unittest.main()
