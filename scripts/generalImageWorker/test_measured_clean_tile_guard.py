"""Clean-tile guard: on a non-uniform surround, measured removal needs mark evidence inside the mask."""

import unittest
from unittest.mock import patch

import numpy as np

import measuredMarkRemoval as removal
import unmixOverlayText as overlay_recovery
from unmixOverlayText import recover_refused_overlay, refine_overlay_residue, unmix_overlay_text

SIZE = 200


def textures():
    rng = np.random.default_rng(7)
    y, x = np.indices((SIZE, SIZE))
    grain = rng.normal(0, 9, (SIZE, SIZE, 3))
    yield "noise", 128 + grain
    yield "stripes", np.where((x // 6) % 2, 70, 170)[..., None] + grain * 0.3 + np.array([0, 10, 20])
    yield "gradient", (60 + 0.8 * y + 0.3 * x)[..., None] + grain * 0.5
    yield "waves", (130 + 50 * np.sin(x / 7.0 + y / 11.0))[..., None] * np.array([1.0, 0.8, 0.6]) + grain * 0.4


def rgba(rgb):
    out = np.full((SIZE, SIZE, 4), 255, dtype=np.uint8)
    out[..., :3] = np.clip(np.rint(rgb), 0, 255)
    return out


class CleanTileGuardTest(unittest.TestCase):
    def setUp(self):
        y, x = np.indices((SIZE, SIZE))
        self.mask = (y >= 70) & (y < 130) & (x >= 50) & (x < 150)
        self.ink = (y >= 85) & (y < 115) & (((x - 60) % 16) < 5) & (x >= 60) & (x < 140)

    def run_edit(self, source):
        permission = np.zeros_like(source)
        permission[self.mask, 3] = 255
        with patch.multiple(removal, create=True, unmix_overlay_text=unmix_overlay_text,
                            refine_overlay_residue=refine_overlay_residue,
                            recover_refused_overlay=recover_refused_overlay,
                            _removal_has_mark=overlay_recovery._removal_has_mark,
                            _removal_surface_faithful_fill=overlay_recovery._removal_surface_faithful_fill,
                            _uot_robust_rgb_span=overlay_recovery._uot_robust_rgb_span,
                            _removal_opaque_ink=overlay_recovery._removal_opaque_ink), patch.object(
                                removal, "_removal_has_novel_colour", wraps=removal._removal_has_novel_colour) as guard:
            result = removal.edit({"source": source, "mask": permission}, {"sourceAssetId": "source"})
        np.testing.assert_array_equal(result["pixels"][~self.mask], source[~self.mask])
        return result, guard.call_count

    def test_clean_textured_tiles_are_refused(self):
        for name, rgb in textures():
            with self.subTest(texture=name):
                source = rgba(rgb)
                result, calls = self.run_edit(source)
                self.assertEqual(calls, 1)
                self.assertEqual(result["measurements"], {"removalMethod": 0, "backdropSpan": result["measurements"]["backdropSpan"],
                                                          "cleanTileGuard": 1})
                self.assertEqual(result["summary"], "No mark found to remove.")
                np.testing.assert_array_equal(result["pixels"], source)

    def test_planted_translucent_marks_pass_the_guard(self):
        marks = {
            "white text": lambda rgb: 0.45 * rgb + 0.55 * 255,
            "red text": lambda rgb: 0.4 * rgb + 0.6 * np.array([220, 30, 30]),
            "dark shadow": lambda rgb: 0.35 * rgb,
        }
        for name, rgb in textures():
            clean = rgba(rgb)[..., :3]
            self.assertFalse(removal._removal_has_novel_colour(clean, self.mask), name)
            for kind, plant in marks.items():
                if (name, kind) == ("gradient", "white text"):
                    continue  # known limit, pinned below
                with self.subTest(texture=name, mark=kind):
                    marked = rgba(np.where(self.ink[..., None], plant(rgb), rgb))[..., :3]
                    self.assertTrue(removal._removal_has_novel_colour(marked, self.mask))

    def test_native_print_that_continues_past_the_mask_is_not_unmixed(self):
        # Red print covering the whole tile: inside the mask it is no different from the ring, so the unmix
        # routes (which fit it as a translucent red overlay without this guard) never run.
        y, x = np.indices((SIZE, SIZE))
        pattern = ((y % 30) >= 15) & ((y % 30) < 25) & (((x + 3 * (y // 30)) % 16) < 5)
        rgb = dict(textures())["gradient"]
        source = rgba(np.where(pattern[..., None], 0.4 * rgb + 0.6 * np.array([220, 30, 30]), rgb))
        result, calls = self.run_edit(source)
        self.assertEqual(calls, 1)
        self.assertEqual(result["measurements"].get("cleanTileGuard"), 1)
        self.assertEqual(result["summary"], "No mark found to remove.")
        np.testing.assert_array_equal(result["pixels"], source)

    def test_known_limit_ink_whose_blend_the_surround_already_shows(self):
        # Light ink on a gradient that reaches the same light tones 20 px away carries no colour evidence:
        # the translucent routes are skipped there, as they are on a clean tile.
        rgb = dict(textures())["gradient"]
        marked = rgba(np.where(self.ink[..., None], 0.45 * rgb + 0.55 * 255, rgb))[..., :3]
        self.assertFalse(removal._removal_has_novel_colour(marked, self.mask))

    def test_opaque_sticker_on_texture_is_still_removed(self):
        _, rgb = next(textures())
        sticker = np.zeros((SIZE, SIZE), bool)
        sticker[80:120, 60:140] = True
        source = rgba(np.where(sticker[..., None], np.array([30, 140, 230]), rgb))
        result, calls = self.run_edit(source)
        self.assertEqual(calls, 0)  # the occluder route never asks for colour evidence
        self.assertEqual(result["measurements"]["removalMethod"], 4)

    def test_uniform_surround_does_not_reach_the_guard(self):
        source = rgba(np.full((SIZE, SIZE, 3), 212.0))
        source[self.ink, :3] = (125, 15, 180)
        result, calls = self.run_edit(source)
        self.assertEqual(calls, 0)
        self.assertEqual(result["measurements"]["removalMethod"], 1)


if __name__ == "__main__":
    unittest.main()
