"""Run the native tile matcher and stitcher on known clean product surfaces."""
import unittest

import numpy as np
from scipy.ndimage import gaussian_filter

from siblingFill import artwork_planes
from siblingFillTests import plant
from siblingPatchFill import Patch, Tile, fill_tiles, model_family, stitch
from siblingPatchRegistration import Donor, product_box, search_grid
from siblingPatchStructure import continues_structure, structure_probes
from siblingRegistration import luma


def donor(name, photo):
    gray = search_grid(photo)
    return Donor(name, name, frozenset(('series:37S',)), gray, product_box(gray))


def prepared(photo, rectangles):
    packed = np.zeros_like(photo)
    packed[..., 3] = 255
    for top, bottom, left, right in rectangles:
        packed[top:bottom, left:right, 0] = 255
        packed[top:bottom, left:right, 2] = 150
    source = photo.copy()
    source[packed[..., 0] == 255, :3] = [170, 34, 18]
    return source, packed


def run_tiles(source, packed, fallback, photos):
    grays = {name: gaussian_filter(luma(image), .65) for name, image in photos.items()}
    return fill_tiles(source, packed, fallback, [donor(name, photo) for name, photo in photos.items()],
                      lambda name: (photos[name], grays[name]))


class SiblingPatchFillTests(unittest.TestCase):
    def test_different_donors_restore_two_independently_moved_regions(self):
        clean = plant()
        source, packed = prepared(clean, [(55, 63, 45, 105), (217, 224, 197, 257)])
        a, b = clean.copy(), clean.copy()
        a[165:, :, :3] = 30
        b[:160, :, :3] = 30
        a = np.roll(a, (1, -2), axis=(0, 1))
        b = np.roll(b, (-2, 1), axis=(0, 1))
        result, stats = run_tiles(source, packed, clean, {'a': a, 'b': b})
        self.assertIsNotNone(result, stats)
        self.assertEqual({'a', 'b'}, {p['donorSha256'] for p in stats['patches']}, stats)
        self.assertEqual(stats['counts']['tiles'], stats['counts']['donor-tiles'], stats)
        self.assertEqual(stats['counts']['donor-comparisons'], 2 * stats['counts']['tiles'], stats)
        self.assertGreater(stats['counts']['native-ring-check'], 0)
        self.assertGreater(stats['counts']['donor-seam-check'], 0)
        mask, _ = artwork_planes(packed, source)
        self.assertLess(np.mean(np.abs(result[mask].astype(float) - clean[mask])), 9)
        np.testing.assert_array_equal(result[~mask], source[~mask])

    def test_native_and_preview_keep_protected_adjacent_red_and_partial_alpha(self):
        for size in (241, 384):
            clean = plant(size)
            mid = size // 2
            source, packed = prepared(clean, [(mid - 3, mid + 3, mid - 18, mid + 18)])
            packed[mid-3:mid+3, mid-21:mid-17, 3] = 0
            source[mid-3:mid+3, mid-21:mid-17, :3] = [170, 34, 18]
            source[mid, mid, 3] = 178
            mask, _ = artwork_planes(packed, source)
            result, stats = run_tiles(source, packed, None, {'a': clean})
            self.assertIsNotNone(result, stats)
            self.assertGreater(stats['counts']['changed-pixels'], 100)
            np.testing.assert_array_equal(result[~mask], source[~mask])
            np.testing.assert_array_equal(result[..., 3], source[..., 3])

    def test_rejects_a_ring_match_with_a_broken_rail(self):
        clean = np.full((200, 200, 4), 255, np.uint8)
        clean[25:175, 25:175, :3] = 145
        clean[98:101, 32:168, :3] = 42
        source, packed = prepared(clean, [(95, 105, 90, 110)])
        mask, excluded = artwork_planes(packed, source)
        from scipy.ndimage import distance_transform_edt
        evidence, risk = structure_probes(gaussian_filter(luma(source), .65), mask, excluded, packed[..., 2],
                                          distance_transform_edt(mask), 35)
        self.assertGreater(len(evidence), 20)
        self.assertTrue(risk[99, 100])
        bad = clean.copy()
        bad[mask, :3] = 145
        self.assertFalse(continues_structure(gaussian_filter(luma(bad), .65), np.eye(3), evidence, mask.shape))
        result, stats = run_tiles(source, packed, clean, {'bad': bad})
        self.assertIsNone(result, stats)
        self.assertEqual(stats['reason'], 'fallback-crosses-structure', stats)
        self.assertGreater(stats['counts']['donor-changes-structure'], 0, stats)
        self.assertGreater(stats['counts']['fallback-structure-pixels'], 0)

    def test_feathers_safe_fallback_and_refuses_an_incompatible_donor_seam(self):
        shape = (16, 20)
        clean = np.full(shape + (4,), 200, np.uint8)
        clean[..., 3] = 255
        mask = np.zeros(shape, bool)
        mask[4:12, 4:16] = True
        source = clean.copy()
        source[mask, :3] = 28
        y, x = np.nonzero(mask)
        a = Patch(Tile(4, 4, 10, 12), donor('a', clean), np.eye(3), y, x,
                  np.full((len(x), 3), 194.), 0)
        b = Patch(Tile(10, 4, 16, 12), donor('b', clean), np.eye(3), y, x,
                  np.full((len(x), 3), 110.), 0)
        risk = np.zeros(shape, bool)
        from collections import Counter
        counts = Counter()
        result, why = stitch(source, mask, np.full(shape, 5.), risk, clean, [a], 3, 1, counts)
        self.assertIsNone(why)
        self.assertEqual(48, counts['fallback-pixels'])
        np.testing.assert_array_equal(result[:, 10:], clean[:, 10:])
        self.assertGreater(int(result[6, 9, 0]), int(result[6, 6, 0]))
        result, why = stitch(source, mask, np.full(shape, 5.), risk, clean, [a, b], 3, 1, counts)
        self.assertIsNone(result)
        self.assertEqual('incompatible-donor-seam', why)
        self.assertEqual(1, counts['donor-seam-check'])

    def test_family_matches_series_and_columns_without_using_door_or_finish(self):
        def family(stem, handle):
            return model_family({'url': f'https://example.test/{stem}.jpg', 'productHandles': [handle]})

        self.assertEqual({'series:37S'}, family('3716S-09CFU', 'one') & family('3706s-13JFX', 'two'))
        self.assertFalse(family('3716S-09CFU', 'one') & family('3716D-09CFU', 'two'))
        self.assertFalse(family('3716S-09CFU', 'one') & family('3916S-09CFU', 'two'))


if __name__ == '__main__':
    unittest.main()
