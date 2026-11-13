"""Behaviour of refine_mask_edges on synthetic edges, thin parts and a 4-megapixel frame.

Run with host python3 (NumPy/SciPy): python3 -I scripts/generalImageWorker/refineMaskEdges_test.py
"""
import os
import time
import tracemalloc
import unittest

import numpy as np
from scipy import ndimage

HELPER = os.path.join(os.path.dirname(os.path.abspath(__file__)), "refineMaskEdges.py")
NS = {}
exec(compile(open(HELPER, encoding="utf-8").read(), HELPER, "exec"), NS)
refine = NS["refine_mask_edges"]


def photo(h, w, dark):
    image = np.full((h, w, 4), 220, np.uint8)
    image[..., 3] = 255
    image[dark, :3] = 40
    return image


def contour(row):
    """Sub-pixel position, in pixel-index coordinates, where a falling row crosses alpha 0.5."""
    i = int(np.nonzero((row[:-1] >= 0.5) & (row[1:] < 0.5))[0][0])
    return i + (row[i] - 0.5) / (row[i] - row[i + 1])


def band(mask, radius):
    edge = mask ^ ndimage.binary_erosion(mask, border_value=1)
    edge |= ~mask & ndimage.binary_dilation(mask)
    return ndimage.distance_transform_edt(~edge) <= radius - 0.5


class RefineMaskEdges(unittest.TestCase):
    def test_pulls_a_displaced_boundary_onto_the_photo_edge(self):
        dark = np.zeros((40, 100), bool)
        dark[:, :52] = True  # the photo's edge lies between columns 51 and 52 (index 51.5)
        image = photo(40, 100, dark)
        for shift in (2, -2, 1, 0):
            mask = np.zeros((40, 100), bool)
            mask[:, :52 - shift] = True
            alpha = refine(image, mask)
            for y in (5, 20, 34):
                self.assertLess(abs(contour(alpha[y]) - 51.5), 0.5, (shift, y))

    def test_equals_the_mask_outside_the_band_and_stays_in_range(self):
        rng = np.random.default_rng(3)
        image = rng.integers(0, 256, (90, 120, 4), dtype=np.uint8)
        mask = np.zeros((90, 120), bool)
        mask[20:70, 30:95] = True
        mask[40:50, 95:110] = True
        for radius in (1, 3, 8):
            alpha = refine(image, mask, radius_px=radius)
            self.assertEqual(alpha.dtype, np.float32)
            self.assertEqual(alpha.shape, mask.shape)
            self.assertTrue(((alpha >= 0.0) & (alpha <= 1.0)).all())
            outside = ~band(mask, radius)
            self.assertTrue((alpha[outside] == mask[outside]).all(), radius)
        soft = mask.astype(np.float32) * 0.8 + 0.1
        alpha = refine(image, soft)
        outside = ~band(mask, 3)
        self.assertTrue((alpha[outside] == soft[outside]).all(), "a float mask keeps its own values outside the band")
        as_uint8 = refine(image, (mask * 255).astype(np.uint8))
        self.assertTrue(np.array_equal(as_uint8, refine(image, mask)))

    def test_a_flat_photo_leaves_the_mask_where_it_was(self):
        image = np.full((80, 120, 4), 128, np.uint8)
        mask = np.zeros((80, 120), bool)
        mask[10:70, 10:60] = True
        mask[39:42, 60:115] = True  # a 3 px bar attached to the blob
        alpha = refine(image, mask)
        self.assertTrue(np.array_equal(alpha, mask.astype(np.float32)))

    def test_a_three_pixel_bar_attached_to_a_blob_keeps_its_area(self):
        mask = np.zeros((80, 120), bool)
        mask[10:70, 10:60] = True
        mask[39:42, 60:115] = True
        bar = np.zeros_like(mask)
        bar[39:42, 60:115] = True
        for image in (photo(80, 120, mask), np.full((80, 120, 4), 230, np.uint8)):
            alpha = refine(image, mask)
            self.assertGreaterEqual(float(alpha[bar].sum()) / bar.sum(), 0.9)
            self.assertGreaterEqual(float((alpha[bar] >= 0.5).mean()), 0.9)
        # A faint bar (10 of 255 levels) is the known limit: the edge-evidence gate keeps about 70% of it, where a plain
        # guided filter keeps under half.
        faint = np.full((80, 120, 4), 230, np.uint8)
        faint[mask, :3] = 220
        kept = float(refine(faint, mask)[bar].sum()) / bar.sum()
        self.assertGreater(kept, 0.65)
        self.assertLess(kept, 0.8)

    def test_never_grows_coverage_beyond_the_band(self):
        image = photo(60, 80, np.ones((60, 80), bool))  # the whole frame is "subject coloured"
        mask = np.zeros((60, 80), bool)
        mask[20:40, 20:40] = True
        alpha = refine(image, mask, radius_px=2)
        self.assertTrue((alpha[~ndimage.binary_dilation(mask, iterations=2)] == 0).all())

    def test_is_deterministic_and_refuses_bad_inputs(self):
        rng = np.random.default_rng(5)
        image = rng.integers(0, 256, (50, 60, 4), dtype=np.uint8)
        mask = rng.random((50, 60)) > 0.5
        self.assertTrue(np.array_equal(refine(image, mask), refine(image, mask)))
        empty = np.zeros((50, 60), bool)
        self.assertTrue(np.array_equal(refine(image, empty), empty.astype(np.float32)))
        for call in (
            lambda: refine(image[..., :3], mask),
            lambda: refine(image.astype(np.float32), mask),
            lambda: refine(image, mask[:5]),
            lambda: refine(image, mask, radius_px=0),
            lambda: refine(image, mask, radius_px=9),
            lambda: refine(image, mask, radius_px=2.0),
            lambda: refine(image, np.full((50, 60), np.nan)),
        ):
            self.assertRaises(ValueError, call)

    def test_a_four_megapixel_frame_fits_the_sandbox(self):
        n = 2048
        yy, xx = np.mgrid[:n, :n]
        subject = (yy - 1024) ** 2 + (xx - 1024) ** 2 < 900 ** 2
        image = photo(n, n, subject)
        mask = (yy - 1024) ** 2 + (xx - 1026) ** 2 < 900 ** 2
        del yy, xx
        tracemalloc.start()
        started = time.perf_counter()
        try:
            alpha = refine(image, mask)
            peak = tracemalloc.get_traced_memory()[1]
        finally:
            tracemalloc.stop()
        self.assertLess(time.perf_counter() - started, 10.0)
        self.assertLess(peak, 256 * 1024 * 1024, f"traced peak {peak / 1e6:.0f} MB")
        self.assertLess(abs(float(alpha.sum()) - float(mask.sum())) / mask.sum(), 0.02)


if __name__ == "__main__":
    unittest.main()
