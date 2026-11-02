"""Container-only regression and cold-process resource evidence for matting."""
import json
import resource
from pathlib import Path
import time
import unittest
import numpy as np
from matting import matte_foreground


def fixture(edge=32):
    alpha = np.tile(np.clip((np.arange(edge) - edge//3) / (edge//3), 0, 1), (edge, 1))
    foreground = np.array([0.15, 0.35, 0.8])
    background = np.array([0.8, 0.7, 0.5])
    image = alpha[..., None] * foreground + (1-alpha[..., None]) * background
    tri = np.full((edge, edge), 0.5)
    tri[:, :edge//3] = 0
    tri[:, 2*edge//3:] = 1
    return image, tri


class MattingTests(unittest.TestCase):
    def test_finite_detached_output_and_exact_anchors(self):
        image, tri = fixture()
        before, tri_before = image.copy(), tri.copy()
        result = matte_foreground(image, tri)
        np.testing.assert_array_equal(image, before)
        np.testing.assert_array_equal(tri, tri_before)
        np.testing.assert_array_equal(result['alpha'][tri == 0], 0)
        np.testing.assert_array_equal(result['alpha'][tri == 1], 1)
        np.testing.assert_array_equal(result['foreground'][tri == 1], image[tri == 1])
        self.assertTrue(np.isfinite(result['foreground']).all())
        self.assertFalse(np.shares_memory(result['foreground'], image))

    def test_foreground_estimation_reduces_synthetic_background_contamination(self):
        image, tri = fixture()
        result = matte_foreground(image, tri)
        unknown = tri == 0.5
        true_foreground = np.array([0.15, 0.35, 0.8])
        original_error = np.mean(np.abs(image[unknown] - true_foreground))
        estimated_error = np.mean(np.abs(result['foreground'][unknown] - true_foreground))
        self.assertLess(estimated_error, original_error)

    def test_invalid_shapes_values_and_anchor_counts(self):
        image, tri = fixture()
        for bad in [np.full_like(tri, 0.5), np.full_like(tri, 0), np.full_like(tri, np.nan), np.full_like(tri, 0.25)]:
            with self.assertRaises(ValueError): matte_foreground(image, bad)
        for bad in [image.astype(np.uint8), image[..., :2], image*float('nan'), image+2]:
            with self.assertRaises(ValueError): matte_foreground(bad, tri)
        with self.assertRaises(ValueError): matte_foreground(np.zeros((257, 3, 3)), np.zeros((257, 3)))
        large = np.full((256,256),0.5); large[0,0]=0;large[0,1]=1
        with self.assertRaises(ValueError): matte_foreground(np.zeros((256,256,3)),large)

    def test_maximal_crop_and_unknown_count(self):
        image = np.zeros((256,256,3)); image[:,128:]=1
        tri=np.zeros((256,256));tri[:,112:144]=0.5;tri[:,144:]=1
        result=matte_foreground(image,tri)
        self.assertEqual(result['unknownPixels'],8192)


if __name__ == '__main__':
    start=time.monotonic()
    result=unittest.TextTestRunner().run(unittest.defaultTestLoader.loadTestsFromTestCase(MattingTests))
    print(json.dumps({'passed':result.wasSuccessful(),'elapsedSeconds':time.monotonic()-start,'peakRssKiB':resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,'cacheSeedBytes':sum(p.stat().st_size for p in Path('/opt/gimpshop/numba-cache-seed').rglob('*') if p.is_file()),'scratchCacheBytes':sum(p.stat().st_size for p in Path('/tmp/gimpshop-numba-cache').rglob('*') if p.is_file())}))
    raise SystemExit(0 if result.wasSuccessful() else 1)
