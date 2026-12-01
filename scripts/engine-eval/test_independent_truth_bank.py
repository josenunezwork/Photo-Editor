import hashlib
from pathlib import Path
import tempfile
import unittest

from PIL import Image, ImageChops

from independentTruthBank import FAMILIES, PHOTOS, SEED, Scene, dev_path, plant, scenes


class TruthBankTests(unittest.TestCase):
    def scratch(self):
        Path(".tmp").mkdir(exist_ok=True)
        temporary = tempfile.TemporaryDirectory(dir=".tmp")
        self.addCleanup(temporary.cleanup)
        return Path(temporary.name)

    def test_split_is_by_source_with_every_surface_family_and_size_in_both_banks(self):
        root = self.scratch()
        for name in (name for names in PHOTOS.values() for name in names):
            path = root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.touch()
        rows = list(scenes(root, SEED))
        self.assertEqual(len(rows) * len(FAMILIES), 168)
        self.assertEqual(len({row.id for row in rows}), len(rows))
        files = [row.file for row in rows if row.file is not None]
        self.assertEqual(len(set(files)), len(files))
        self.assertEqual(len(files), 6)
        for split in ("fit", "test"):
            self.assertEqual(len([row for row in rows if row.split == split]), 12)
            for surface in ("white", "studio", "textured"):
                for native in (False, True):
                    self.assertEqual(sum(row.split == split and row.surface == surface and
                                         row.native == native for row in rows), 2)
        self.assertEqual(rows, list(scenes(root, SEED)))

    def test_matched_codec_truth_and_seed_determinism(self):
        scene = Scene("unit", "fit", "studio", False, 42, None)
        source = Image.effect_noise((1000, 1000), 30).convert("RGB")
        for family in FAMILIES:
            with self.subTest(family=family):
                pair = plant(source, scene, family)
                again = plant(source, scene, family)
                self.assertEqual(pair.parameters, again.parameters)
                for field in ("clean", "marked", "ink", "shadow", "permission", "protected"):
                    image = getattr(pair, field)
                    self.assertEqual(hashlib.sha256(image.tobytes()).digest(),
                                     hashlib.sha256(getattr(again, field).tobytes()).digest())
                self.assertEqual(ImageChops.difference(pair.clean, pair.marked).getbbox() is None,
                                 family == "sham")
                self.assertIsNotNone(ImageChops.difference(pair.clean, source).getbbox())

    def test_raw_and_resolved_holdout_paths_are_rejected(self):
        root = self.scratch()
        protected = root / "fixtures-heldout-do-not-open"
        protected.mkdir()
        alias = root / "alias"
        alias.symlink_to(protected.resolve(), target_is_directory=True)
        for path in (protected, protected / "..", alias, alias / "new.json"):
            with self.subTest(path=path), self.assertRaisesRegex(ValueError, "development"):
                dev_path(path, exists=False)


if __name__ == "__main__":
    unittest.main()
