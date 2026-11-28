import unittest

import numpy as np
from scipy import ndimage

from rehearseStructuredRemoval import ghost_edge_residual, metrics


class GhostEdgeResidualTest(unittest.TestCase):
    def setUp(self):
        self.ink = np.zeros((48, 64), dtype=np.uint8)
        self.ink[13:30, 20:23] = 180
        self.ink[13:30, 28:31] = 180
        self.ink[19:22, 23:28] = 180
        self.ink[12:31, 19:20] = 28
        self.shadow = ndimage.gaussian_filter(self.ink.astype(float), 1) * 0.45
        self.shadow = np.roll(self.shadow, (5, 5), axis=(0, 1))
        self.truth = np.maximum(self.ink, self.shadow).astype(np.uint8)
        self.clean = np.full((48, 64, 3), 140, dtype=np.float32)
        self.clean[:, 27:, :] += 25
        self.marked = self.clean - self.shadow[..., None] + self.ink[..., None] * [0.3, -0.4, -0.2]

    def residual(self, recovered):
        return ghost_edge_residual(self.clean, self.marked, recovered, self.ink, self.truth)

    def test_normalizes_by_original_edge_contrast(self):
        self.assertEqual(self.residual(self.clean), 0)
        self.assertAlmostEqual(self.residual(self.marked), 1)
        self.assertAlmostEqual(self.residual(self.clean + (self.marked - self.clean) * 0.2), 0.2)

    def test_detects_a_shadow_after_the_letters_are_removed(self):
        shadow_only = self.clean - self.shadow[..., None]
        equally_large_uniform_error = self.clean - self.shadow.mean()
        self.assertGreater(self.residual(shadow_only), 0.02)
        self.assertAlmostEqual(self.residual(equally_large_uniform_error), 0)

    def test_measures_rim_outside_the_edit_mask(self):
        marked = np.dstack([self.marked.round().astype(np.uint8), np.full(self.ink.shape, 255, dtype=np.uint8)])
        clean = np.dstack([self.clean.astype(np.uint8), marked[..., 3]])
        edit = self.ink >= 128
        output = np.where(edit[..., None], clean, marked)
        score = metrics(clean, marked, output, self.ink, self.truth, edit)
        self.assertEqual(score["outsideMaxDelta"], 0)
        self.assertGreater(score["ghostEdgeResidual"], 0.02)

    def test_constant_template_has_no_measurable_ghost(self):
        self.assertIsNone(ghost_edge_residual(self.clean, self.clean, self.marked, self.ink, self.truth))


if __name__ == "__main__":
    unittest.main()
