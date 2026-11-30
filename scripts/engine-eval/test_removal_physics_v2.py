import tempfile
from pathlib import Path
import unittest

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

from removalPhysicsV2 import (
    SHADOWS, TERRACOTTA, delta_mask, dev_path, jpeg, shadow_alpha, shadow_composite, vendor_jpeg, write_case,
)


class RemovalPhysicsTest(unittest.TestCase):
    def test_knockout_removes_shadow_under_translucent_glyph_cores(self):
        image = Image.new("RGBA", (96, 96), (228, 228, 228))
        glyph = np.zeros((96, 96), dtype=np.uint8)
        glyph[36:60, 40:56] = 255
        glyph[40:56, 39] = 128
        result, ink, shadow = shadow_composite(image, glyph, TERRACOTTA, .65, SHADOWS[0])
        cast = shadow_alpha(glyph, SHADOWS[0])
        self.assertGreater(cast[glyph == 255].max(), .6)
        self.assertFalse(np.asarray(shadow)[glyph == 255].any())
        core, tint = np.asarray(result)[44, 47, :3], np.asarray(ink)[44, 47] / 255
        np.testing.assert_array_equal(core, np.rint(228 * (1 - tint) + np.array(TERRACOTTA) * tint))
        y, x = 48, 39
        cover, tint = np.asarray(shadow)[y, x] / 255, np.asarray(ink)[y, x] / 255
        expected = np.rint(228 * (1 - tint) * (1 - cover) + np.array(TERRACOTTA) * tint)
        np.testing.assert_array_equal(np.asarray(result)[y, x, :3], expected)
        self.assertGreater(np.abs(expected - (228 * (1 - tint - cover) + np.array(TERRACOTTA) * tint)).max(), 5)

    def test_directional_tail_reaches_beyond_the_two_pixel_collar(self):
        glyph = np.zeros((128, 128), dtype=np.uint8)
        glyph[35:95, 57:66] = 255
        for model in SHADOWS:
            _, _, shadow = shadow_composite(Image.new("RGBA", (128, 128), "white"), glyph, TERRACOTTA, .65, model)
            support = (np.asarray(shadow) > 4) & (glyph == 0)
            collar = ndimage.binary_dilation(glyph > 0, iterations=2)
            self.assertGreater(support.sum(), 500)
            self.assertLess(collar[support].mean(), .35)
            self.assertTrue((ndimage.distance_transform_edt(glyph == 0)[support] > 10).any())

    def test_exact_encoded_truth_captures_codec_spill_and_keeps_pristine_neighbours(self):
        image = Image.new("RGBA", (96, 96), (161, 144, 152))
        marked = image.copy()
        ImageDraw.Draw(marked).rectangle((35, 35, 59, 59), fill=(*TERRACOTTA, 255))
        ink = delta_mask(image, marked).point(lambda value: 255 if value else 0)
        shadow = Image.new("L", image.size)
        with tempfile.TemporaryDirectory() as root:
            directory = Path(root) / "case"
            write_case(directory, image, marked, ink, shadow)
            def read(name):
                with Image.open(directory / f"{name}.png") as pixels:
                    return np.array(pixels)
            np.testing.assert_array_equal(read("clean-original"), np.asarray(image))
            np.testing.assert_array_equal(read("truth"), np.asarray(delta_mask(vendor_jpeg(image), vendor_jpeg(marked))))
            self.assertTrue(np.any((read("truth") > 0) & (read("ink") == 0)))
            self.assertFalse(read("truth")[:16, :16].any())
            self.assertFalse(read("shadow").any())
            self.assertFalse(np.array_equal(read("marked"), np.asarray(jpeg(marked, 88, 0))))

    def test_refuses_raw_alias_and_resolved_holdout_paths(self):
        with tempfile.TemporaryDirectory() as root:
            root = Path(root)
            with self.assertRaises(ValueError):
                dev_path(root / "keep-holdout-copy" / ".." / "photo", exists=False)
            target = root / "heldout-fixtures"
            alias = root / "alias"
            alias.symlink_to(target)
            with self.assertRaises(ValueError):
                dev_path(alias / "photo", exists=False)


if __name__ == "__main__":
    unittest.main()
