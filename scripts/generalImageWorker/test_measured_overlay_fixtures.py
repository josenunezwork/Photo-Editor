"""Replay the measured overlay route on retained development photos."""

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

    def test_diagonal_overlay_with_and_without_a_tight_mask(self):
        source = FIXTURES / "T5-mailbox-text-39" / "source.png"
        _, grounded_red = self.replay(source, RECOVERY / "T5-grounded-mask.png", fallback=False)
        _, tight_red = self.replay(source, RECOVERY / "T5-live-change-mask.png", fallback=False)
        self.assertEqual(grounded_red, 0)
        # The tighter matte still leaves red stroke residue after neutral plates are admitted.
        self.assertEqual(tight_red, 996)

    def test_three_line_overlay_preserves_nameplate_contrast(self):
        source = FIXTURES / "T3-mailbox-text-02" / "source.png"
        for word in ("custom", "colors", "available"):
            with self.subTest(word=word):
                output, strong_red = self.replay(source, RECOVERY / f"T3-{word}-mask.png", fallback=word != "custom")
                self.assertEqual(strong_red, 0)
                if word == "colors":
                    plate = output[420:461, 480:595, :3] @ LUMA
                    # 5b0ee52bb2 (Porter-Duff knockout shadow unmixing) moved p95 249.85 -> 247.85 (ptp 168.79 -> 166.76);
                    # the nameplate lettering is as legible side by side, so the bar follows that intended change.
                    self.assertGreaterEqual(np.ptp(np.percentile(plate, (5, 95))), 166)

    def test_diagonal_overlay_over_dark_metal(self):
        _, strong_red = self.replay(
            FIXTURES / "T4-mailbox-text-04" / "source.png", RECOVERY / "T4-main-change-mask.png", fallback=False,
        )
        # Interior neutral plates can be unmixed; red residue at the matte edge still counts.
        self.assertEqual(strong_red, 1176)

    def test_blue_caption_recovers_underlying_pixels(self):
        output, _ = self.replay(RECOVERY / "R12-source.png", RECOVERY / "R12-main-change-mask.png", fallback=True)
        reference = load_rgba(RECOVERY / "R12-ink-reference.png")
        y, x = 541, 411
        h, w = reference.shape[:2]
        ink = reference[..., 3] > 0
        recovered = output[y:y + h, x:x + w, :3][ink].astype(np.int16)
        self.assertLessEqual(np.abs(recovered - reference[ink, :3]).mean(), 9)


if __name__ == "__main__":
    unittest.main()
