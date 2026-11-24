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

    def test_shaded_grained_uniform_surface_preserves_gradient_and_grain(self):
        rng = np.random.default_rng(7)
        h, w = self.source.shape[:2]
        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
        plane = np.stack([
            54.0 + 0.05 * xx + 0.04 * yy,
            92.0 + 0.04 * xx + 0.05 * yy,
            68.0 + 0.03 * xx + 0.03 * yy,
        ], axis=-1)
        grain = rng.normal(0.0, 1.4, size=(h, w, 3))
        self.source[..., :3] = np.clip(np.rint(plane + grain), 0, 255).astype(np.uint8)
        marked = self.source.copy()
        marked[76:108, 62:158, :3] = (232, 232, 232)
        result = self.run_edit(marked)
        self.assertEqual(result["measurements"]["removalMethod"], 1)
        patch = result["pixels"][self.mask, :3].astype(np.float32)
        plane_truth = plane[self.mask]
        flat_med = np.median(self.source[~self.mask, :3].reshape(-1, 3), axis=0)
        # Underlying shaded surface matches the true plane far better than a flat constant fill,
        # while high-frequency grain std stays close to the surrounding painted metal instead of zero.
        mae_vs_plane = float(np.abs(patch - plane_truth).mean())
        mae_flat_vs_plane = float(np.abs(flat_med - plane_truth).mean())
        self.assertGreater(float(patch.std()), 0.8)
        self.assertLess(mae_vs_plane, mae_flat_vs_plane)
        self.assertLess(mae_vs_plane, 2.2)

    def test_translucent_text_with_drop_shadow_runs_residue_refinement(self):
        self.source[:, :114, :3] = 255
        self.source[:, 114:, :3] = 172
        self.source[:, 114:118, :3] = 52
        overlay = Image.new("RGBA", (220, 184))
        draw = ImageDraw.Draw(overlay)
        font = ImageFont.load_default(size=42)
        # Drop shadow behind translucent crimson lettering (matches promotional overlays with dark shadow).
        draw.text((115, 97), "SALE", anchor="mm", font=font, fill=(24, 18, 20, 130), stroke_width=2, stroke_fill=(24, 18, 20, 130))
        draw.text((112, 94), "SALE", anchor="mm", font=font, fill=(198, 24, 48, 165), stroke_width=2, stroke_fill=(198, 24, 48, 165))
        marked = np.asarray(Image.alpha_composite(Image.fromarray(self.source), overlay))
        refine_calls = []
        def spy_refine(*args, **kwargs):
            refine_calls.append(kwargs)
            return refine_overlay_residue(*args, **kwargs)
        permission = np.zeros_like(marked)
        permission[self.mask, 3] = 255
        with patch.multiple(removal, create=True, unmix_overlay_text=unmix_overlay_text,
                            refine_overlay_residue=spy_refine, inpaint_local_region=None,
                            _MEASURED_REMOVAL_INPAINT_QUALIFIED=False):
            result = removal.edit({"source": marked, "mask": permission}, {"sourceAssetId": "source"})
        self.assertEqual(result["measurements"]["removalMethod"], 2)
        self.assertEqual(len(refine_calls), 1)
        self.assertTrue(refine_calls[0].get("clean_white_backdrop"))
        diff = np.abs(result["pixels"][self.mask, :3].astype(float) - self.source[self.mask, :3])
        self.assertLess(float(diff.mean()), 8.0)

    def test_unmeasurable_region_returns_no_draft_pixels(self):
        self.source[..., :3] = np.random.default_rng(1).integers(60, 180, size=(184, 220, 1))
        result = self.run_edit(self.source, lama=lambda *_: self.fail("The texture has no covering mark"))
        self.assertEqual(result["measurements"]["removalMethod"], 0)
        np.testing.assert_array_equal(result["pixels"], self.source)


if __name__ == "__main__":
    unittest.main()
