"""Run with python3 -IB scripts/generalImageWorker/colorMath_test.py."""

from pathlib import Path
import runpy
import unittest

import numpy as np


HERE = Path(__file__).resolve().parent
COLOR = runpy.run_path(str(HERE / "colorMath.py"))


class ColorMathTest(unittest.TestCase):
    def test_published_ciede2000_vectors_in_both_orders(self):
        # Sharma, Wu and Dalal (2005), supplemental test data:
        # https://hajim.rochester.edu/ece/sites/gsharma/ciede2000/dataNprograms/ciede2000testdata.txt
        pairs = np.loadtxt(HERE / "ciede2000-sharma-testdata.txt")
        self.assertEqual(pairs.shape, (34, 7))
        delta_e = COLOR["delta_e2000_lab"]
        np.testing.assert_allclose(delta_e(pairs[:, :3], pairs[:, 3:6]), pairs[:, 6], atol=0.00005, rtol=0)
        np.testing.assert_allclose(delta_e(pairs[:, 3:6], pairs[:, :3]), pairs[:, 6], atol=0.00005, rtol=0)
        np.testing.assert_array_equal(delta_e(pairs[:, :3], pairs[0, :3]),
                                      delta_e(pairs[:, :3], np.broadcast_to(pairs[0, :3], (34, 3))))

    def test_transfer_knees_and_all_byte_codes(self):
        decode, encode = COLOR["srgb_to_linear"], COLOR["linear_to_srgb"]
        self.assertEqual(decode(0.04045), 0.04045 / 12.92)
        self.assertEqual(encode(0.0031308), 0.0031308 * 12.92)
        self.assertAlmostEqual(decode(0.5), 0.21404114048223255, places=14)
        self.assertAlmostEqual(encode(0.5), 0.7353569830524495, places=14)
        np.testing.assert_array_equal(np.rint(encode(COLOR["SRGB8_TO_LINEAR"]) * 255), np.arange(256))

    def test_d65_red_and_exact_cie_knee(self):
        np.testing.assert_allclose(COLOR["srgb8_to_lab"](np.array([255, 0, 0], np.uint8)),
                                   [53.240794, 80.092460, 67.203197], atol=5e-7, rtol=0)
        self.assertAlmostEqual(COLOR["lab_curve"](216 / 24389), 6 / 29, places=15)
        self.assertAlmostEqual(COLOR["lab_curve"](0.0088562), (24389 / 27 * 0.0088562 + 16) / 116, places=15)

    def test_oklab_blue_and_achromatic_hue(self):
        np.testing.assert_allclose(COLOR["linear_rgb_to_oklab"]([0, 0, 1]), [0.452, -0.032, -0.312],
                                   atol=5e-4, rtol=0)
        np.testing.assert_array_equal(COLOR["oklab_to_oklch"]([0.5, 0, 0]), [0.5, 0, 0])

    def test_round_trips_unclipped_rgb(self):
        rgb = np.array([[0, 0.01, 0.5], [1, 0, 0], [1.1, -0.02, 0.7]])
        lab = COLOR["linear_rgb_to_lab"](rgb)
        oklab = COLOR["linear_rgb_to_oklab"](rgb)
        oklch = COLOR["oklab_to_oklch"](oklab)
        np.testing.assert_allclose(COLOR["lab_to_linear_rgb"](lab), rgb, atol=5e-7, rtol=0)
        np.testing.assert_allclose(COLOR["oklab_to_linear_rgb"](COLOR["oklch_to_oklab"](oklch)), rgb, atol=5e-7, rtol=0)

    def test_encoded_and_linear_luma(self):
        self.assertEqual(COLOR["srgb_luma601"](0.5, 0, 0), 0.1495)
        self.assertEqual(COLOR["srgb_luma709"](0.5, 0, 0), 0.1063)
        self.assertAlmostEqual(COLOR["linear_luma709"](COLOR["srgb_to_linear"](0.5), 0, 0), 0.04550514646652264, places=14)


if __name__ == "__main__":
    unittest.main()
