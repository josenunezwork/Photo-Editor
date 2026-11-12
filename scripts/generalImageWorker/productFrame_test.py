"""Behaviour of measure_product_frame and fit_product_to_frame on synthetic product shots.

Run with host python3 (NumPy/SciPy): python3 -I scripts/generalImageWorker/productFrame_test.py
"""
import os
import unittest

import numpy as np

HELPER = os.path.join(os.path.dirname(os.path.abspath(__file__)), "productFrame.py")
NS = {}
exec(compile(open(HELPER, encoding="utf-8").read(), HELPER, "exec"), NS)
measure, fit = NS["measure_product_frame"], NS["fit_product_to_frame"]

H, W = 400, 400


def shot(x0=40, y0=60, x1=140, y1=260, background=(238, 236, 230)):
    image = np.zeros((H, W, 4), np.uint8)
    image[..., :3] = background
    image[..., 3] = 255
    mask = np.zeros((H, W), bool)
    mask[y0:y1, x0:x1] = True
    image[mask, :3] = (40, 90, 170)
    return image, mask


class ProductFrame(unittest.TestCase):
    def test_measures_box_fill_centre_and_background(self):
        image, mask = shot()
        m = measure(image, mask)["measurements"]
        self.assertEqual((m["bboxX0"], m["bboxY0"], m["bboxX1"], m["bboxY1"]), (40, 60, 140, 260))
        self.assertAlmostEqual(m["fillLongest"], 0.5)
        self.assertAlmostEqual(m["centreOffsetX"], (90 - 200) / 400)
        self.assertAlmostEqual(m["centreOffsetY"], (160 - 200) / 400)
        self.assertEqual(m["backgroundWhiteFraction"], 0.0)
        self.assertEqual(m["backgroundDarkestChannel"], 230)
        self.assertEqual(m["touchesFrame"], 0)
        self.assertEqual(measure(image, mask, white_tolerance=32)["measurements"]["backgroundWhiteFraction"], 1.0)

    def test_fit_reaches_the_fill_centres_and_whitens(self):
        image, mask = shot()
        result = fit(image, mask)
        m = result["measurements"]
        self.assertAlmostEqual(m["fillLongest"], 0.875, delta=0.01)
        self.assertLess(abs(m["centreOffsetX"]), 0.005)
        self.assertLess(abs(m["centreOffsetY"]), 0.005)
        self.assertEqual(m["backgroundWhiteFraction"], 1.0)
        self.assertEqual(m["backgroundDarkestChannel"], 255)
        # The default one-pixel inset makes the placed subject two pixels shorter, so the scale is a touch above 1.75.
        self.assertAlmostEqual(m["scale"], 0.875 / (198 / 400), places=4)
        self.assertEqual(m["fillLongestBefore"], 0.5)
        pixels = result["pixels"]
        self.assertEqual(pixels.shape, image.shape)
        self.assertTrue((pixels[..., 3] == image[..., 3]).all())
        self.assertEqual(tuple(pixels[200, 200, :3]), (40, 90, 170))
        self.assertEqual(tuple(pixels[5, 5, :3]), (255, 255, 255))

    def test_fit_shrinks_an_oversized_subject_without_touching_the_frame(self):
        image, mask = shot(0, 0, 400, 300)
        m = fit(image, mask, fill=0.85)["measurements"]
        self.assertAlmostEqual(m["fillLongest"], 0.85, delta=0.01)
        self.assertEqual(m["touchesFrame"], 0)
        self.assertLess(m["scale"], 1.0)

    def test_keeps_source_alpha_and_accepts_float_and_uint8_masks(self):
        image, mask = shot()
        image[0:10, :, 3] = 0
        for form in (mask.astype(np.float32), mask.astype(np.uint8) * 255):
            result = fit(image, form)
            self.assertTrue((result["pixels"][..., 3] == image[..., 3]).all())
            self.assertAlmostEqual(result["measurements"]["fillLongest"], 0.875, delta=0.01)

    def test_the_default_inset_drops_a_contaminated_rim(self):
        image, mask = shot()
        # A segmentation mask one pixel too generous: its rim is the old backdrop colour.
        loose = np.zeros((H, W), bool)
        loose[59:261, 39:141] = True
        kept = fit(image, loose, feather_px=0.0, edge_inset_px=0)["pixels"]
        clean = fit(image, loose, feather_px=0.0)["pixels"]
        # The backdrop is warmer than white and the product is blue: a non-white pixel with red at or above blue is backdrop.
        backdrop = lambda pixels: int(((pixels[..., :3].min(axis=-1) < 250) & (pixels[..., 0].astype(int) >= pixels[..., 2].astype(int))).sum())
        self.assertGreater(backdrop(kept), 500)
        self.assertEqual(backdrop(clean), 0)
        self.assertEqual(fit(image, loose)["measurements"]["edgeInsetPx"], 1)
        self.assertAlmostEqual(fit(image, loose)["measurements"]["fillLongest"], 0.875, delta=0.01)

    def test_refuses_bad_inputs(self):
        image, mask = shot()
        for call in (
            lambda: measure(image[..., :3], mask),
            lambda: measure(image, mask[:10]),
            lambda: measure(image, np.zeros((H, W), bool)),
            lambda: measure(image, mask, white_tolerance=99),
            lambda: fit(image, mask, fill=1.2),
            lambda: fit(image, mask, background=(300, 0, 0)),
            lambda: fit(image, mask, edge_inset_px=9),
            lambda: fit(*shot(10, 10, 30, 30)),
        ):
            self.assertRaises(ValueError, call)


if __name__ == "__main__":
    unittest.main()
