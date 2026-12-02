"""Exercise registration, refusal, and exact write boundaries without a worker."""
import tempfile
from pathlib import Path
import unittest

import numpy as np
from scipy.ndimage import distance_transform_edt, gaussian_filter

from cohortText import child, safe
from siblingFill import build_photo, match_candidates, tone_and_fill, artwork_planes
from siblingRegistration import coordinates, project, sample, work_mask


def plant(size=320):
    rng = np.random.default_rng(45)
    image = np.full((size, size, 4), 255, np.uint8)
    image[16:-16, 22:-22, :3] = 156
    for _ in range(130):
        y, x = rng.integers(24, size - 42, size=2)
        h, w = rng.integers(5, 17, size=2)
        image[y:y+h, x:x+w, :3] = rng.integers(35, 225)
    for y in (66, 125, 179, 236, 271):
        image[y:y+3, 26:-26, :3] = 38
    image[..., :3] = np.rint(gaussian_filter(image[..., :3].astype(float), (.65, .65, 0))).astype(np.uint8)
    return image


def mark(source):
    packed = np.zeros(source.shape, np.uint8)
    packed[..., 3] = 255
    height, width = source.shape[:2]
    y0, x0 = height // 3, width // 3
    edge = height // 3
    packed[y0:y0+edge, x0:x0+edge, 0] = 255
    for i in range(y0, y0 + edge, 20):
        packed[i:i+3, x0:x0+edge, 3] = 0
    packed[y0:y0+edge, x0-4:x0, 3] = 0
    packed[y0:y0+edge, x0+edge:x0+edge+4, 3] = 0
    target = source.copy()
    mask, _ = artwork_planes(packed, source)
    target[mask, :3] = [189, 37, 12]
    target[(packed[..., 3] == 0), :3] = [185, 45, 12]
    return target, packed


def registered(target, donor, packed):
    support, excluded = artwork_planes(packed, target)
    shape = target.shape[:2]
    pair = [build_photo({'path': name, 'sha': name}, frozenset(('product',)), photo, ignore)
            for name, photo, ignore in [('target', target, excluded), ('sibling', donor, np.zeros(shape, bool))]]
    accepted, trials = match_candidates(pair[0], pair[1:], work_mask(support, shape), work_mask(excluded, shape))
    return accepted, trials


class SiblingFillTests(unittest.TestCase):
    def test_registers_a_shifted_perspective_and_recovers_hidden_rails(self):
        donor = plant()
        shape = donor.shape[:2]
        y, x = np.indices(shape)
        transform = np.array([[.986, .010, .014], [-.018, 1.017, -.010], [.016, -.009, 1]])
        clean = sample(donor, project(transform, coordinates(x.ravel(), y.ravel(), shape)), outside=255)
        clean[:, :3] = np.clip(clean[:, :3] * .94 + 11, 0, 255)
        clean = np.rint(clean).astype(np.uint8).reshape(donor.shape)
        target, packed = mark(clean)
        accepted, trials = registered(target, donor, packed)
        self.assertEqual(len(accepted), 1, trials)
        self.assertGreaterEqual(trials[0]['inliers'], 12)
        self.assertGreater(trials[0]['checkSamples'], 100)
        self.assertLess(trials[0]['final']['edgeP90'], trials[0]['initial']['edgeP90'])
        mask, excluded = artwork_planes(packed, target)
        draft, stats = tone_and_fill(target, donor, accepted[0][3], mask, excluded, packed[..., 2])
        self.assertIsNotNone(draft, stats)
        self.assertGreater(stats['changedPixels'], 1000)
        self.assertLess(np.mean(np.abs(draft[mask].astype(float) - clean[mask])), 12)
        np.testing.assert_array_equal(draft[~mask], target[~mask])

    def test_native_and_preview_writes_respect_label_scope_alpha_and_rounding(self):
        for size in (241, 384):
            donor = plant(size)
            donor[..., :3] = np.clip(donor[..., :3].astype(float) * .98 + 3, 0, 255).astype(np.uint8)
            target, packed = mark(donor)
            target[size//2, size//2, 3] = 180
            mask, excluded = artwork_planes(packed, target)
            self.assertTrue(np.any(packed[..., 0][packed[..., 3] == 0]))
            draft, stats = tone_and_fill(target, donor, np.eye(3), mask, excluded, packed[..., 2])
            self.assertIsNotNone(draft, stats)
            self.assertGreater(stats['changedPixels'], 1000)
            np.testing.assert_array_equal(draft[~mask], target[~mask])
            np.testing.assert_array_equal(draft[..., 3], target[..., 3])

    def test_similar_silhouette_with_changed_nearby_hardware_is_refused(self):
        clean = plant()
        target, packed = mark(clean)
        donor = clean.copy()
        donor[81:233, 77:243, :3] = 28
        accepted, trials = registered(target, donor, packed)
        self.assertGreaterEqual(trials[0]['inliers'], 12, trials)
        self.assertIn(trials[0]['reason'], ('initial-ring-mismatch', 'refined-ring-mismatch'))
        self.assertEqual(accepted, [])

    def test_refuses_transparent_donor_under_the_mask_after_matching_the_ring(self):
        donor = plant()
        target, packed = mark(donor)
        mask, excluded = artwork_planes(packed, target)
        donor[mask, 3] = 120
        draft, stats = tone_and_fill(target, donor, np.eye(3), mask, excluded, packed[..., 2])
        self.assertIsNone(draft)
        self.assertEqual(stats['reason'], 'donor-mask-coverage')
        self.assertEqual(stats['nativeRingP90'], 0)

    def test_cascade_requires_native_agreement_at_the_measured_noise_floor(self):
        clean = plant()
        target, packed = mark(clean)
        mask, excluded = artwork_planes(packed, target)
        nearby = clean.copy()
        nearby[:160, :, :3] = np.clip(nearby[:160, :, :3].astype(float) + 8, 0, 255)
        _, legacy = tone_and_fill(target, nearby, np.eye(3), mask, excluded, packed[..., 2])
        self.assertLess(legacy['nativeRingP90'], 19)
        draft, refused = tone_and_fill(target, nearby, np.eye(3), mask, excluded, packed[..., 2], noise_limited=True)
        self.assertIsNone(draft)
        self.assertEqual(refused['reason'], 'native-ring-above-noise')
        self.assertGreater(refused['nativeRingP90'], refused['noiseFloor'])
        draft, accepted = tone_and_fill(target, clean, np.eye(3), mask, excluded, packed[..., 2], noise_limited=True)
        self.assertIsNotNone(draft, accepted)
        self.assertLessEqual(accepted['nativeRingP90'], accepted['noiseFloor'])
        np.testing.assert_array_equal(draft[~mask], target[~mask])

    def test_refuses_uncatalogued_donor_with_the_same_red_mark(self):
        target, packed = mark(plant())
        mask, excluded = artwork_planes(packed, target)
        draft, stats = tone_and_fill(target, target, np.eye(3), mask, excluded, packed[..., 2])
        self.assertIsNone(draft)
        self.assertEqual(stats['reason'], 'donor-repeats-red-artwork')
        self.assertEqual(stats['nativeRingP90'], 0)

    def test_tone_matching_keeps_white_background_separate_from_product(self):
        donor = plant()
        donor[:, :160, :3] = 255
        clean = donor.copy()
        product = donor[..., 0] < 240
        clean[product, :3] -= 19
        target, packed = mark(clean)
        mask, excluded = artwork_planes(packed, target)
        draft, stats = tone_and_fill(target, donor, np.eye(3), mask, excluded, packed[..., 2])
        self.assertIsNotNone(draft, stats)
        self.assertGreater(stats['backgroundFitSamples'], 150)
        self.assertLess(stats['toneOffset'][0], -12)
        white_interior = (distance_transform_edt(mask) >= 3) & (donor[..., 0] == 255)
        self.assertGreater(white_interior.sum(), 3000)
        np.testing.assert_array_equal(draft[white_interior], clean[white_interior])
        np.testing.assert_array_equal(draft[~mask], target[~mask])

    def test_rejects_a_donor_erasing_rails_visible_through_translucent_ink(self):
        clean = plant()
        target, packed = mark(clean)
        mask, excluded = artwork_planes(packed, target)
        target[mask, :3] = np.rint(.42 * clean[mask, :3] + .58 * np.array([189, 37, 12]))
        packed[mask, 2] = 148
        donor = clean.copy()
        donor[148:178, 118:191, :3] = 153
        draft, stats = tone_and_fill(target, donor, np.eye(3), mask, excluded, packed[..., 2])
        self.assertIsNone(draft)
        self.assertEqual(stats['reason'], 'donor-changes-visible-structure')
        self.assertEqual(stats['nativeRingP90'], 0)
        self.assertGreater(stats['unmatchedVisibleEdges'], 24)

    def test_rejects_mismatched_edge_evidence_distributed_across_the_mask(self):
        donor = plant(384)
        donor[64:320, 64:320, :3] = 153
        support = np.zeros(donor.shape[:2], bool)
        support[64:320, 64:320] = True
        clean = donor.copy()
        for y, x in ((95, 95), (95, 190), (180, 265), (255, 155), (270, 260)):
            clean[y:y+2, x:x+2, :3] = 72
        target = clean.copy()
        target[support, :3] = np.rint(.42 * clean[support, :3] + .58 * np.array([189, 37, 12]))
        matte = support.astype(np.uint8) * 148
        draft, stats = tone_and_fill(target, donor, np.eye(3), support, support, matte)
        self.assertIsNone(draft)
        self.assertEqual(stats['reason'], 'donor-changes-visible-structure')
        self.assertEqual(stats['incompatibleEdgeBlocks'], 0)
        self.assertTrue(stats['incompatibleOverallEdges'])

    def test_rejects_reserved_path_and_symlink_without_opening_files(self):
        with tempfile.TemporaryDirectory(dir='.tmp') as tmp:
            base = Path(tmp).resolve()
            (base / 'alias.png').symlink_to(base / 'reserved-holdout.png')
            with self.assertRaises(ValueError):
                child(base, 'alias.png', exists=False)
            with self.assertRaises(ValueError):
                safe(base / 'reserved-heldout.png', exists=False)


if __name__ == '__main__':
    unittest.main()
