from collections import Counter
from dataclasses import replace
from hashlib import sha256
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from time import perf_counter
import zlib

import numpy as np
import pytest
from scipy import ndimage as ndi

from damageRepairTruthBank import (
    DEFAULT_PHOTO_ROOT, EDGE, FAMILIES, _ink_shape, cases, development_path, full_frame, manifest, plant, scenes, verify,
)


PHOTO_ROOT = Path(os.environ.get("DAMAGE_REPAIR_PHOTO_ROOT", DEFAULT_PHOTO_ROOT))
WORKTREE = Path(__file__).resolve().parents[2]


def test_real_photo_bank_is_balanced_byte_deterministic_and_non_vacuous():
    started = perf_counter()
    expected = Counter((split, scale, family) for split in ("fit", "test")
                       for scale in ("vendor", "native") for family in FAMILIES for _ in range(6))
    first = manifest(PHOTO_ROOT)
    assert first == manifest(PHOTO_ROOT)
    rows = first["cases"]
    assert len(rows) == len({row["id"] for row in rows}) == 168
    assert Counter((row["scene"]["split"], row["scene"]["scale"], row["family"])
                   for row in rows) == expected

    by_split = {split: {row["scene"]["photo_sha256"] for row in rows if row["scene"]["split"] == split}
                for split in ("fit", "test")}
    assert len(by_split["fit"]) == len(by_split["test"]) == 10
    assert by_split["fit"].isdisjoint(by_split["test"])
    defects = [row for row in rows if row["family"] != "clean-sham"]
    shams = [row for row in rows if row["family"] == "clean-sham"]
    assert len(defects) == 144 and len(shams) == 24
    assert Counter(row["parameters"]["coherentSensorNoise"] for row in shams) == {False: 12, True: 12}
    assert all(row["insideRgbMae"] == row["defectPixels"] == 0 for row in shams)
    min_mae = min(row["insideRgbMae"] for row in defects)
    assert min_mae >= 6.0
    assert len({row["sha256"] for row in rows}) == 168
    for row in rows:
        width, height = row["scene"]["photo_size"]
        left, top = row["scene"]["origin"]
        assert 0 < left < left + EDGE <= width and 0 < top < top + EDGE <= height
        assert row["protectedPixels"] > 0
        if row["scene"]["scale"] == "native":
            assert 12_000_000 <= width * height <= 16_000_000
        else:
            assert (width, height) == (1000, 1000)

    elapsed = perf_counter() - started
    print(f"Damage truth verified twice: reached={len(rows)}, triggered={len(defects)}, "
          f"cleanShamFalseDefects=0/{len(shams)}, minInsideRgbMae={min_mae:.6f}, "
          f"seconds={elapsed:.3f}, sha256={first['bankSha256']}")
    assert elapsed < 45


def test_scope_and_labels_reject_real_pixel_corruptions():
    case = next(cases(PHOTO_ROOT))
    assert case.family == "chroma-sliver-ghost"
    assert np.any(ndi.binary_dilation(case.overlay) & case.protected)
    assert np.any(case.protected & (case.source[..., 0] == case.parameters["inkRgb"][0]))
    assert np.array_equal(case.source[case.protected], case.draft[case.protected])
    assert verify(case)["defectPixels"] > 0

    with pytest.raises(ValueError, match="labelled defect"):
        verify(replace(case, defect=np.zeros_like(case.defect)))
    with pytest.raises(ValueError, match="weak planted damage"):
        verify(replace(case, draft=case.truth, defect=np.zeros_like(case.defect)))

    # An attack with a self-consistent label must still fail the write-scope check.
    for candidates in (~case.authorized & ~case.protected, case.protected):
        y, x = np.argwhere(candidates)[0]
        attack = case.draft.copy()
        attack[y, x, 0] ^= 1
        label = case.defect.copy()
        label[y, x] = True
        with pytest.raises(ValueError, match="escaped its RGB write scope"):
            verify(replace(case, draft=attack, defect=label))
    alpha = case.draft.copy()
    alpha[0, 0, 3] = 254
    with pytest.raises(ValueError, match="escaped its RGB write scope"):
        verify(replace(case, draft=alpha))
    print("Ground-truth verifier adversarialRejected=5")


def test_vendor_overlay_knocks_out_shadow_inside_opaque_glyph_coverage():
    case = next(cases(PHOTO_ROOT))
    coverage = ndi.gaussian_filter(_ink_shape(0).astype(np.float32), .65)
    shadow = ndi.shift(ndi.gaussian_filter(coverage, 2), (2, 6), order=0)
    overlap = (coverage == 1) & (shadow > .2) & case.overlay
    assert overlap.sum() > 0
    rgb = np.array(case.parameters["inkRgb"], dtype=np.float32)
    expected = np.rint(case.truth[overlap, :3] * .42 + rgb * .58)
    uncut = (shadow[overlap] * .38)[:, None]
    without_knockout = np.rint((case.truth[overlap, :3] * (1 - uncut) + 11 * uncut) * .42 + rgb * .58)
    assert np.max(np.abs(case.source[overlap, :3] - expected)) <= 1
    assert np.max(np.abs(case.source[overlap, :3] - without_knockout)) >= 6


def test_packed_payload_and_symlink_firewall(monkeypatch):
    (WORKTREE / ".tmp").mkdir(exist_ok=True)
    with TemporaryDirectory(prefix="damage-path-", dir=WORKTREE / ".tmp") as directory:
        root = Path(directory)
        alias = root / "alias"
        alias.symlink_to(root / "sealed-heldout", target_is_directory=True)
        indirect = root / "indirect"
        indirect.symlink_to("alias", target_is_directory=True)
        original_lstat = Path.lstat

        def lstat(self):
            # Resolution may inspect the neutral alias, but must never stat its forbidden target.
            assert not any(part in str(self).lower() for part in ("heldout", "holdout", "engine-baselines"))
            return original_lstat(self)

        monkeypatch.setattr(Path, "lstat", lstat)
        blocked = [root / "direct-holdout" / "..", root / "ENGINE-BASELINES", alias,
                   alias / "out.json", indirect / "nested", root / "test-HELD_OUT"]
        for path in blocked:
            with pytest.raises(ValueError, match="development paths only"):
                development_path(path, new_leaf=True)
        print(f"Development path firewall adversarialRejected={len(blocked)}")

        output = root / "bank"
        assert development_path(output, new_leaf=True) == output
        case = next(cases(PHOTO_ROOT))
        monkeypatch.setattr("damageRepairTruthBank.cases", lambda _: iter((case,)))
        result = manifest(PHOTO_ROOT, output)
        payload = zlib.decompress((output / f"{case.id}.bin.z").read_bytes())
        assert payload == case.packed()
        assert result["cases"][0]["sha256"] == sha256(payload).hexdigest()
        assert len(payload) == EDGE * EDGE * (16 + len(case.components))
        with pytest.raises(FileExistsError):
            manifest(PHOTO_ROOT, output)


def test_native_triplet_reconstructs_without_resampling_or_exterior_drift():
    scene, base = next((scene, base) for scene, base in scenes(PHOTO_ROOT) if scene.scale == "native")
    case = plant(scene, base, "broken-rail-and-junction")
    truth = full_frame(PHOTO_ROOT, scene, case.truth)
    draft = full_frame(PHOTO_ROOT, scene, case.draft)
    assert truth.size == draft.size == scene.photo_size
    left, top = scene.origin
    bbox = (left, top, left + EDGE, top + EDGE)
    assert np.array_equal(np.asarray(truth.crop(bbox)), case.truth)
    assert np.array_equal(np.asarray(draft.crop(bbox)), case.draft)
    draft.paste(truth.crop(bbox), (left, top))
    assert np.array_equal(np.asarray(draft), np.asarray(truth))
