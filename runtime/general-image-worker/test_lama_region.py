from pathlib import Path
import re
import unittest
from unittest.mock import patch

import numpy as np

import lama_model
from lama_region import bind_inpaint_region, inpaint_region


class InpaintRegionTests(unittest.TestCase):
    def test_crops_at_native_scale_and_only_pastes_the_selected_rgb(self):
        rgba = np.random.default_rng(4).integers(0, 256, (870, 1001, 4), dtype=np.uint8)
        mask = np.zeros(rgba.shape[:2], dtype=bool)
        mask[7:12, 993:1000] = True
        mask[9, 994] = False
        rgba.setflags(write=False)

        def predict(rgb, unknown):
            self.assertEqual(rgb.shape, (128, 128, 3))
            np.testing.assert_array_equal(rgb, rgba[:128, -128:, :3])
            np.testing.assert_array_equal(unknown, mask[:128, -128:] | (rgba[:128, -128:, 3] == 0))
            return np.full_like(rgb, 217)

        result = inpaint_region(rgba, mask, predict)
        np.testing.assert_array_equal(result["pixels"][~mask], rgba[~mask])
        np.testing.assert_array_equal(result["pixels"][..., 3], rgba[..., 3])
        np.testing.assert_array_equal(result["pixels"][mask, :3], np.full((mask.sum(), 3), 217))
        self.assertEqual(result["measurements"]["inpaintPixels"], int(mask.sum()))

    def test_pads_image_and_mask_together_when_the_source_is_small(self):
        rgba = np.zeros((5, 6, 4), dtype=np.uint8)
        rgba[..., 3] = 255
        mask = np.zeros(rgba.shape[:2], dtype=bool)
        rgba[0, 0, :3] = 200
        mask[0, 0] = True

        def infer(rgb, unknown):
            self.assertEqual(unknown.shape, (128, 128))
            np.testing.assert_array_equal(rgb[..., 0] == 200, unknown)
            return np.full_like(rgb, 110)

        result = inpaint_region(rgba, mask, infer)["pixels"]
        np.testing.assert_array_equal(result[~mask], rgba[~mask])
        np.testing.assert_array_equal(result[0, 0], [110, 110, 110, 255])

    def test_declines_large_empty_or_context_free_masks_before_inference(self):
        rgba = np.full((610, 700, 4), 255, dtype=np.uint8)
        mask = np.zeros(rgba.shape[:2], dtype=bool)

        def forbidden(*_args):
            self.fail("invalid mask reached the model")

        with self.assertRaisesRegex(ValueError, "nonempty"):
            inpaint_region(rgba, mask, forbidden)
        mask[50:90, 85:540] = True
        with self.assertRaisesRegex(ValueError, "512-pixel"):
            inpaint_region(rgba, mask, forbidden)
        with self.assertRaisesRegex(ValueError, "visible context"):
            inpaint_region(rgba[:10, :10], np.ones((10, 10), dtype=bool), forbidden)

    def test_bound_tool_intersects_permission_and_runs_one_inference(self):
        rgba = np.full((128, 168, 4), 255, dtype=np.uint8)
        permission = np.zeros_like(rgba)
        permission[30:45, 60:75, 3] = 255
        with patch.object(lama_model, "predict", side_effect=lambda rgb, _: np.full_like(rgb, 113)) as predict:
            tool = bind_inpaint_region(rgba, permission)
            mask = np.zeros(rgba.shape[:2], dtype=bool)
            mask[33:55, 65:85] = True
            expected = mask & (permission[..., 3] > 0)
            result = tool(rgba, mask)["pixels"]
            np.testing.assert_array_equal(result[~expected], rgba[~expected])
            np.testing.assert_array_equal(result[expected, :3], np.full((expected.sum(), 3), 113))
            with self.assertRaisesRegex(ValueError, "One LaMa call"):
                tool(rgba)
            with self.assertRaisesRegex(ValueError, "explicit region"):
                bind_inpaint_region(rgba, None)(rgba)
            predict.assert_called_once()

    def test_transposed_convolution_matches_direct_kernel_placement(self):
        image = np.arange(1, 1 + 3 * 4 * 2, dtype=np.float32).reshape((3, 4, 2))
        weights = np.arange(1, 1 + 2 * 3 * 3 * 3, dtype=np.float32).reshape(2, 3, 3, 3)
        expected = np.zeros((6, 8, 3), dtype=np.float32)
        for y, x in np.ndindex(image.shape[:2]):
            for ky, kx in np.ndindex((3, 3)):
                oy, ox = y * 2 + ky - 1, x * 2 + kx - 1
                if 0 <= oy < 6 and 0 <= ox < 8:
                    expected[oy, ox] += image[y, x] @ weights[:, :, ky, kx]
        np.testing.assert_array_equal(lama_model.upsample(image, weights), expected)

    def test_only_opt_in_image_downloads_weights_and_checks_the_content_pin(self):
        root = Path(__file__).parent
        self.assertNotIn("big-lama.safetensors", root.joinpath("Dockerfile").read_text())
        opt_in = root.joinpath("Dockerfile.lama").read_text()
        source = re.search(r"^ADD https://huggingface.co/michaelgold/big-lama/resolve/([0-9a-f]{40})/big-lama.safetensors /opt/gimpshop/big-lama.safetensors$", opt_in, re.M)
        self.assertIsNotNone(source)
        self.assertEqual(source.group(1), "98ab7cface89a594b381f32fc7a9f2cae3f91ccc")
        verification = re.search(r"^RUN echo '([0-9a-f]{64})  /opt/gimpshop/big-lama.safetensors' \| sha256sum --check --strict -", opt_in, re.M)
        self.assertIsNotNone(verification)
        self.assertEqual(verification.group(1), "326ae1889b92d07c8819c35eaf561f8b290d057536eeb12524b72997f31005ec")



if __name__ == "__main__":
    unittest.main()
