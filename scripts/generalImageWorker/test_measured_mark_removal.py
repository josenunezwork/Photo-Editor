import unittest
from unittest.mock import patch

import numpy as np
from PIL import Image, ImageDraw, ImageFont

import measuredMarkRemoval as removal
from unmixOverlayText import refine_overlay_residue, unmix_overlay_text


class MeasuredMarkRemovalTest(unittest.TestCase):
    def setUp(self):
        self.source = np.full((184, 220, 4), 255, dtype=np.uint8)
        self.mask = np.zeros(self.source.shape[:2], dtype=bool)
        self.mask[64:120, 48:174] = True

    def run_edit(self, source, *, lama=None):
        permission = np.zeros_like(source)
        permission[self.mask, 3] = 255
        with patch.multiple(removal, create=True, unmix_overlay_text=unmix_overlay_text,
                            refine_overlay_residue=refine_overlay_residue, inpaint_local_region=lama,
                            _MEASURED_REMOVAL_INPAINT_QUALIFIED=lama is not None):
            result = removal.edit({"source": source, "mask": permission}, {"sourceAssetId": "source"})
        np.testing.assert_array_equal(result["pixels"][~self.mask], source[~self.mask])
        np.testing.assert_array_equal(result["pixels"][..., 3], source[..., 3])
        return result

    def test_flat_samples_restore_the_uniform_surface(self):
        self.source[..., :3] = 212
        marked = self.source.copy()
        marked[75:106, 60:156, :3] = (125, 15, 180)
        result = self.run_edit(marked)
        self.assertEqual(result["measurements"]["removalMethod"], 1)
        np.testing.assert_array_equal(result["pixels"], self.source)

    def test_distinct_printed_sticker_over_texture_uses_the_qualified_inpainter(self):
        self.source[:, ::4, :3] = (25, 32, 41)
        marked = self.source.copy()
        marked[69:110, 55:160, :3] = (210, 35, 40)
        marked[85:88, 75:140, :3] = (42, 230, 165)

        def inpaint(source, mask):
            np.testing.assert_array_equal(source, marked)
            np.testing.assert_array_equal(mask, self.mask)
            return {"pixels": self.source, "measurements": {}}

        self.assertEqual(self.run_edit(marked)["measurements"]["removalMethod"], 0)
        result = self.run_edit(marked, lama=inpaint)
        self.assertEqual(result["measurements"]["removalMethod"], 3)
        np.testing.assert_array_equal(result["pixels"], self.source)

    def test_translucent_text_over_a_visible_join_recovers_a_measured_opacity(self):
        self.source[:, :114, :3] = 210
        self.source[:, 114:, :3] = 157
        self.source[:, 110:117, :3] = 30
        overlay = Image.new("RGBA", (220, 184))
        draw = ImageDraw.Draw(overlay)
        ink = (196, 24, 80, 145)
        draw.text((112, 94), "EDIT", anchor="mm", font=ImageFont.load_default(size=44),
                  fill=ink, stroke_width=2, stroke_fill=ink)
        support = np.asarray(overlay)[..., 3] > 0
        marked = np.asarray(Image.alpha_composite(Image.fromarray(self.source), overlay))
        result = self.run_edit(marked)
        self.assertEqual(result["measurements"]["removalMethod"], 2)
        self.assertAlmostEqual(result["measurements"]["overlayAlpha"], 145 / 255, delta=0.04)
        diff = result["pixels"][support, :3].astype(float) - self.source[support, :3]
        self.assertLess(np.abs(diff).mean(), 10)

    def test_unmeasurable_region_returns_no_draft_pixels(self):
        self.source[..., :3] = np.random.default_rng(1).integers(60, 180, size=(184, 220, 1))
        result = self.run_edit(self.source, lama=lambda *_: self.fail("The texture has no covering mark"))
        self.assertEqual(result["measurements"]["removalMethod"], 0)
        np.testing.assert_array_equal(result["pixels"], self.source)


if __name__ == "__main__":
    unittest.main()
