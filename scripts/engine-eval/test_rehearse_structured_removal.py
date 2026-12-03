import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

import numpy as np
from scipy import ndimage

from rehearseStructuredRemoval import ghost_edge_residual, metrics, prepare, unsigned_ghost_outline


class RehearsalSourcesTest(unittest.TestCase):
    def test_prepares_named_development_paths_without_listing_fixtures(self):
        with TemporaryDirectory() as directory:
            root = Path(directory) / "tests" / "fixtures" / "photos"
            safe_path = Mock(side_effect=lambda path: path)
            with patch.object(Path, "glob", side_effect=AssertionError("fixture directory listed")), \
                    patch("rehearseStructuredRemoval.Image.open", side_effect=RuntimeError("before decoding")) as open_photo:
                with self.assertRaisesRegex(RuntimeError, "before decoding"):
                    prepare(root, Path(directory) / "out", safe_path=safe_path)
            open_photo.assert_called_once_with(root / "smb/mailboxes/03-surface-mounted-4c-horizontal-mailbox-unit-includes-3706d-cc.jpg")
            self.assertEqual(safe_path.call_count, 53)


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

    def test_separates_the_preview_projection_from_the_admitted_native_band(self):
        marked = np.dstack([self.marked.round().astype(np.uint8), np.full(self.ink.shape, 255, dtype=np.uint8)])
        clean = np.dstack([self.clean.astype(np.uint8), marked[..., 3]])
        edit = self.ink >= 128
        admitted = ndimage.binary_dilation(edit, iterations=2)
        output = np.where(admitted[..., None], clean, marked)
        score = metrics(clean, marked, output, self.ink, self.truth, edit, admitted)
        self.assertGreater(score["projectedPreviewOutsideMaxDelta"], 0)
        self.assertEqual(score["outsideMaxDelta"], 0)
        output[0, 0, 0] ^= 1
        self.assertEqual(metrics(clean, marked, output, self.ink, self.truth, edit, admitted)["outsideMaxDelta"], 1)

    def test_uses_native_scope_for_recall_precision_and_residue_split(self):
        marked = np.dstack([self.marked.round().astype(np.uint8), np.full(self.ink.shape, 255, dtype=np.uint8)])
        clean = np.dstack([self.clean.astype(np.uint8), marked[..., 3]])
        edit = self.ink >= 128
        admitted = edit.copy()
        admitted[19:31, 28:40] = True
        support = self.truth > 4
        output = marked.copy()
        output[admitted] = (marked[admitted].astype(np.uint16) + clean[admitted]) // 2
        score = metrics(clean, marked, output, self.ink, self.truth, edit, admitted)
        self.assertEqual(score["inkRecall"], admitted[self.ink > 4].mean())
        self.assertEqual(score["maskPrecision"], (admitted & support).sum() / admitted.sum())
        self.assertGreater(score["uncoveredGhostOutlineRatio"], 0)
        self.assertGreater(score["coveredGhostOutlineRatio"], 0)
        self.assertAlmostEqual(score["unsignedGhostOutlineRatio"],
                               score["uncoveredGhostOutlineRatio"] + score["coveredGhostOutlineRatio"])
        self.assertAlmostEqual(score["maskedRgbMae"], score["uncoveredMaskedRgbMae"] + score["coveredMaskedRgbMae"], places=5)

    def test_constant_template_has_no_measurable_ghost(self):
        self.assertIsNone(ghost_edge_residual(self.clean, self.clean, self.marked, self.ink, self.truth))

    def test_unsigned_outline_cannot_cancel_opposite_polarity_ghosts(self):
        # Two separated copies of the same stroke leave opposite-polarity residuals.
        ink = np.zeros((36, 54), dtype=np.uint8)
        ink[10:26, 9:15] = 180
        ink[10:26, 33:39] = 180
        clean = np.full((*ink.shape, 3), 128.0)
        template = np.repeat(ink[..., None], 3, axis=2) * 0.25
        recovered = clean + template * np.where(np.arange(54) < 24, 1, -1)[None, :, None]
        self.assertAlmostEqual(ghost_edge_residual(clean, clean + template, recovered, ink, ink), 0)
        self.assertAlmostEqual(unsigned_ghost_outline(clean, clean + template, recovered, ink, ink), 1)


if __name__ == "__main__":
    unittest.main()
