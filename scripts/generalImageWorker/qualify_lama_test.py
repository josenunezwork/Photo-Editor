import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import patch

from qualify_lama import development_photo_path, main


class QualificationSourcesTest(unittest.TestCase):
    def test_refuses_a_held_out_path_before_resolving_it(self):
        with patch.object(Path, "resolve", side_effect=AssertionError("held-out path inspected")):
            with self.assertRaisesRegex(ValueError, "requires development photos"):
                development_photo_path(Path("heldout/photo.jpg"))

    def test_reads_named_development_sources_without_listing(self):
        with TemporaryDirectory() as directory:
            root = Path(directory) / "photos"
            first = root / "lockers/59-High_School_3_Tier.jpg"
            first.parent.mkdir(parents=True)
            first.touch()
            args = SimpleNamespace(photo_root=root, out=Path(directory) / "out",
                                   docker_context="unused", docker_image="unused")
            with patch("argparse.ArgumentParser.parse_args", return_value=args), \
                    patch.object(Path, "glob", side_effect=AssertionError("fixture directory listed")), \
                    patch("qualify_lama.Image.open", side_effect=RuntimeError("before decoding")) as open_photo:
                with self.assertRaisesRegex(RuntimeError, "before decoding"):
                    main()
            open_photo.assert_called_once_with(first.resolve())


if __name__ == "__main__":
    unittest.main()
