"""Replay the measured overlay route on photos with words laid over them, where the picture underneath is known."""

from pathlib import Path
import unittest
from unittest.mock import patch

import numpy as np
from PIL import Image

import measuredMarkRemoval as removal
import unmixOverlayText as overlay_recovery
from unmixOverlayText import recover_refused_overlay, refine_overlay_residue, unmix_overlay_text


FIXTURES = Path(__file__).parent / "__fixtures__" / "overlay-structure"
RECOVERY = FIXTURES / "measured-recovery"
LUMA = np.array([0.2126, 0.7152, 0.0722])


def load_rgba(path):
    with Image.open(path) as image:
        return np.array(image.convert("RGBA"))


class MeasuredOverlayFixtureTests(unittest.TestCase):
    def replay(self, source_path, mask_path, *, fallback):
        source = load_rgba(source_path)
        with Image.open(mask_path) as image:
            mask = np.array(image, dtype=bool)
        permission = np.zeros_like(source)
        permission[mask, 3] = 255
        with patch.multiple(removal, create=True, unmix_overlay_text=unmix_overlay_text,
                            _removal_has_mark=overlay_recovery._removal_has_mark,
                            _removal_surface_faithful_fill=overlay_recovery._removal_surface_faithful_fill,
                            _uot_robust_rgb_span=overlay_recovery._uot_robust_rgb_span,
                            _removal_opaque_ink=overlay_recovery._removal_opaque_ink,
                            refine_overlay_residue=refine_overlay_residue), patch.object(
                                removal, "recover_refused_overlay", wraps=recover_refused_overlay, create=True) as recover:
            result = removal.edit({"source": source, "mask": permission}, {"sourceAssetId": "source"})
        self.assertEqual(recover.call_count, int(fallback))
        self.assertEqual(result["measurements"]["removalMethod"], 2)
        output = result["pixels"]
        np.testing.assert_array_equal(output[~mask], source[~mask])
        np.testing.assert_array_equal(output[..., 3], source[..., 3])
        rgb = output[mask, :3].astype(np.int16)
        strong_red = int(np.count_nonzero(rgb[:, 0] - rgb[:, 1:].max(axis=1) >= 40))
        return output, strong_red

    def test_slanted_overlay_with_and_without_a_tight_mask(self):
        source = FIXTURES / "slanted-word-pale" / "source.png"
        _, wide_red = self.replay(source, RECOVERY / "slanted-word-pale-wide-mask.png", fallback=False)
        _, tight_red = self.replay(source, RECOVERY / "slanted-word-pale-tight-mask.png", fallback=False)
        self.assertEqual(wide_red, 0)
        # The tighter mask still leaves a little red at the edge of the strokes.
        self.assertEqual(tight_red, 103)

    def test_three_line_overlay_gives_the_picture_under_it_back(self):
        source = FIXTURES / "three-words" / "source.png"
        clean = load_rgba(FIXTURES / "three-words" / "clean.png")
        # Measured mean errors: 10.08, 5.05 and 6.69 levels; the untouched words are 43 to 71 levels off.
        for word, ceiling in (("hand", 10.5), ("made", 5.5), ("every", 7.1)):
            with self.subTest(word=word):
                mask_path = RECOVERY / f"three-words-{word}-mask.png"
                output, strong_red = self.replay(source, mask_path, fallback=word != "hand")
                self.assertEqual(strong_red, 0)
                with Image.open(mask_path) as image:
                    mask = np.array(image, dtype=bool)
                error = np.abs(output[mask, :3].astype(np.int16) - clean[mask, :3]).mean()
                self.assertLessEqual(error, ceiling)
                if word == "made":
                    # The printed label under the word stays legible: 229.9 measured, 229.9 in the clean picture.
                    label = output[395:471, 440:577, :3] @ LUMA
                    self.assertGreaterEqual(np.ptp(np.percentile(label, (5, 95))), 227)

    def test_slanted_overlay_over_dark_cloth(self):
        source = FIXTURES / "slanted-word-dark" / "source.png"
        _, strong_red = self.replay(source, RECOVERY / "slanted-word-dark-tight-mask.png", fallback=False)
        self.assertEqual(strong_red, 0)

    def test_blue_caption_recovers_underlying_pixels(self):
        output, _ = self.replay(RECOVERY / "blue-word-source.png", RECOVERY / "blue-word-mask.png", fallback=True)
        reference = load_rgba(RECOVERY / "blue-word-before.png")
        y, x = 445, 337
        h, w = reference.shape[:2]
        ink = reference[..., 3] > 0
        recovered = output[y:y + h, x:x + w, :3][ink].astype(np.int16)
        self.assertLessEqual(np.abs(recovered - reference[ink, :3]).mean(), 5)


if __name__ == "__main__":
    unittest.main()
