from collections import Counter, defaultdict
from dataclasses import replace
from hashlib import sha256
import json
import os
from pathlib import Path
from time import perf_counter

import numpy as np
import pytest
from scipy.ndimage import binary_dilation

from insertionBlendTruthBank import (
    ART_HEIGHT, ART_WIDTH, DEFAULT_ROUTE_BANK, DEFAULT_ROUTE_FAMILIES, DEFAULT_ROUTE_SCHEMA,
    FAMILIES, HEIGHT, PERSPECTIVE, PHOTOS, PHOTO_ROOT, WIDTH,
    DevelopmentPaths, build, cases, encode, flat_placement_corners, plane_mask, projective_warp, score,
)


def test_bank_repeats_exact_bytes_and_self_scores(tmp_path):
    started = perf_counter()
    manifest = build(PHOTO_ROOT, tmp_path / "bank")
    elapsed = perf_counter() - started
    assert elapsed < 45, f"Generating the native-ROI bank took {elapsed:.3f} seconds."
    assert len(manifest["cases"]) == 160
    assert json.loads((tmp_path / "bank/manifest.json").read_bytes()) == manifest
    by_split = defaultdict(set)
    count = Counter()
    live_change_cases = 0
    halo_cases = 0
    shadow_cases = 0
    adversarial_exterior = 0
    adversarial_neighbour = 0
    adversarial_alpha = 0
    for row, case in zip(manifest["cases"], cases(PHOTO_ROOT, DevelopmentPaths()), strict=True):
        assert all(row[key] == value for key, value in case.metadata.items())
        digest = row["sourceSha256"]
        by_split[row["split"]].add(digest)
        count[row["split"], row["regime"], row["family"]] += 1
        width, height = row["sourceSize"]
        assert (width * height == 1_000_000 if row["regime"] == "vendor"
                else 12_000_000 <= width * height <= 16_000_000)
        x, y = row["nativeCropOrigin"]
        assert 0 <= x <= width - WIDTH and 0 <= y <= height - HEIGHT
        layout, second_packet = case.packet()
        first_packet = (tmp_path / "bank" / row["file"]).read_bytes()
        assert row["layout"] == layout
        assert first_packet == second_packet
        assert row["sha256"] == sha256(first_packet).hexdigest()
        assert row["selfScore"] == score(case, case.truth) == {
            "insideRgbMae": 0.0, "outsideAuthorizedMaxDelta": 0, "alphaMaxDelta": 0,
        }
        assert case.masks["authorized"].any() and (~case.masks["authorized"]).any()
        assert case.masks["inside"].any() and not (case.masks["inside"] & ~case.masks["authorized"]).any()
        source_score = score(case, case.source)
        assert source_score["insideRgbMae"] > 0
        live_change_cases += 1

        adjacent = binary_dilation(case.masks["authorized"]) & ~case.masks["authorized"]
        exterior = np.flatnonzero(adjacent)[0]
        candidate = case.truth.copy().reshape(-1, 4)
        candidate[exterior, 0] ^= 1
        assert score(case, candidate.reshape(case.truth.shape))["outsideAuthorizedMaxDelta"] == 1
        adversarial_exterior += 1
        candidate[exterior, 0] ^= 1
        candidate[exterior, 3] = 254
        attacked = score(case, candidate.reshape(case.truth.shape))
        assert attacked["outsideAuthorizedMaxDelta"] == attacked["alphaMaxDelta"] == 1
        adversarial_alpha += 1
        protected = case.masks.get("protected")
        if protected is not None:
            assert protected.any() and not (protected & case.masks["authorized"]).any()
            candidate = case.truth.copy()
            candidate[..., 1][protected] ^= 3
            assert score(case, candidate)["outsideAuthorizedMaxDelta"] == 3
            adversarial_neighbour += 1

        if row["family"] == "cutout-composite-blend":
            assert row["parameters"]["decompositionMaxRgbError"] == 0
            assert case.masks["halo"].any()
            assert np.any((case.masks["subject"] > 0) & (case.masks["subject"] < 1))
            halo_cases += 1
            shadow_cases += bool(case.masks["shadow"].any())
        elif row["family"] == "layer-paste-harmonize":
            assert abs(row["parameters"]["exposureEv"]) == 1.2
            assert abs(row["parameters"]["cctOffsetK"]) == 1800
        else:
            transform = np.array(row["parameters"]["homography"])
            points = np.array([(0, 0, 1), (ART_WIDTH, 0, 1), (ART_WIDTH, ART_HEIGHT, 1), (0, ART_HEIGHT, 1)])
            mapped = points @ transform.T
            assert np.allclose(mapped[:, :2] / mapped[:, 2:], row["parameters"]["corners"], atol=1e-9)
            if row["family"] == "mark-replace":
                assert row["parameters"]["oldHomography"] is not None

    assert count == Counter({(split, regime, family): 10
                             for split in ("fit", "test") for regime in ("vendor", "native") for family in FAMILIES})
    assert len(by_split["fit"]) == len(by_split["test"]) == 6
    assert by_split["fit"].isdisjoint(by_split["test"])
    assert live_change_cases == adversarial_exterior == adversarial_alpha == 160
    assert adversarial_neighbour == 120
    assert halo_cases == 40 and shadow_cases > 0
    print(f"scorer reached={live_change_cases} triggered={adversarial_exterior} "
          f"adversarialRejected={adversarial_neighbour} alphaAttacks={adversarial_alpha} "
          f"haloCases={halo_cases} observedShadowCases={shadow_cases} generationSeconds={elapsed:.3f}")


def test_path_firewall_rejects_before_following_link(tmp_path, monkeypatch):
    paths = DevelopmentPaths()
    admitted = tmp_path / "development"
    admitted.mkdir()
    redirect = admitted / "alias"
    # The inaccessible targets are only link text. The test never creates them.
    redirect.symlink_to(tmp_path / "fake-heldout")
    safe_link = tmp_path / "safe-link"
    safe_link.symlink_to(admitted)

    realpath = os.path.realpath
    resolved = []

    def traced(path, *args, **kwargs):
        resolved.append(str(path))
        return realpath(path, *args, **kwargs)

    monkeypatch.setattr(os.path, "realpath", traced)
    assert paths.resolve(safe_link) == admitted
    for forbidden in ("holdout", "HELDOUT", "held-out", "engine-baselines"):
        with pytest.raises(ValueError, match="development paths only"):
            paths.resolve(admitted / forbidden / "photo.jpg")
    with pytest.raises(ValueError, match="development paths only"):
        paths.resolve(redirect / "unread.jpg")
    assert resolved == [str(admitted)]
    assert (paths.reached, paths.admitted, paths.rejected) == (6, 1, 5)
    print(f"path firewall reached={paths.reached} triggered={paths.rejected} adversarialRejected={paths.rejected}")


def test_perspective_extension_has_geometry_replacement_and_disjoint_witnesses(tmp_path):
    manifest = build(PHOTO_ROOT, tmp_path / "perspective", perspective=True)
    replay = cases(PHOTO_ROOT, DevelopmentPaths(), perspective=True)
    splits = defaultdict(set)
    balance = Counter()
    for row, case in zip(manifest["cases"], replay, strict=True):
        assert row["family"] == PERSPECTIVE
        params = row["parameters"]
        panel = np.array(params["panelCorners"])
        matte = case.masks["authorized"]
        assert np.array_equal(matte, plane_mask(panel))
        assert abs(panel[0, 1] - panel[1, 1]) >= 12.9
        assert not (case.masks["inside"] & ~matte).any()
        assert (case.masks["protected"] & binary_dilation(matte)).any()
        points = np.array([(0, 0, 1), (ART_WIDTH, 0, 1), (ART_WIDTH, ART_HEIGHT, 1), (0, ART_HEIGHT, 1)])
        mapped = points @ np.array(params["homography"]).T
        assert np.allclose(mapped[:, :2] / mapped[:, 2:], params["corners"], atol=1e-9)
        assert case.asset.shape == (ART_HEIGHT, ART_WIDTH, 4)
        assert (case.asset[..., 3] == 0).any() and (case.asset[..., 3] == 255).any()
        if params["edit"] == "mark-replace":
            old = case.masks["oldMark"]
            old_only = old & (case.masks["subject"] == 0)
            assert old_only.any() and np.any(case.source[old_only] != case.truth[old_only])
            assert (case.masks["inside"] & ~old).any()
        else:
            assert "oldMark" not in case.masks
        assert row["selfScore"] == {"insideRgbMae": 0.0, "outsideAuthorizedMaxDelta": 0, "alphaMaxDelta": 0}
        assert score(case, case.source)["insideRgbMae"] > 0
        layout, packet = case.packet()
        assert row["layout"] == layout and row["sha256"] == sha256(packet).hexdigest()
        assert packet == (tmp_path / "perspective" / row["file"]).read_bytes()
        witness = case.truth.copy()
        witness[..., 0][case.masks["protected"]] ^= 1
        assert score(case, witness)["outsideAuthorizedMaxDelta"] == 1
        splits[row["split"]].add(row["sourceSha256"])
        balance[row["split"], row["regime"], params["edit"]] += 1
    assert len(splits["fit"]) == len(splits["test"]) == 6
    assert splits["fit"].isdisjoint(splits["test"])
    assert balance == Counter({(split, regime, edit): 10
                               for split in ("fit", "test") for regime in ("vendor", "native")
                               for edit in ("surface-graphic-add", "mark-replace")})
    print("perspective reference reached=80 protected attacks caught=80 replacement cases=40")


def test_case_registration_checks_collection_before_resolving_photo(tmp_path, monkeypatch):
    paths = DevelopmentPaths()
    realpath = os.path.realpath
    resolved = []

    def traced(path, *args, **kwargs):
        resolved.append(Path(path))
        return realpath(path, *args, **kwargs)

    monkeypatch.setattr(os.path, "realpath", traced)
    rejected = (
        "smb/unregistered/photo.jpg",
        "smb/mailboxes/nested/photo.jpg",
        "smb/mailboxes/../unregistered/photo.jpg",
        "smb/mailboxes/HELDOUT-photo.jpg",
        str(tmp_path / "smb/mailboxes/absolute.jpg"),
    )
    for relative in rejected:
        with pytest.raises(ValueError, match="named development collections"):
            next(cases(tmp_path, paths, (replace(PHOTOS[0], relative=relative),)))
    assert resolved == [tmp_path] * len(rejected)
    assert paths.reached == paths.admitted == len(rejected)
    print(f"collection firewall reached={len(rejected)} rejected={len(rejected)} photoLookups=0")


def test_bank_refuses_to_overwrite_existing_output(tmp_path):
    fixture_root = tmp_path / "development"
    fixture_root.mkdir()
    destination = tmp_path / "bank"
    destination.mkdir()
    prior_manifest = destination / "manifest.json"
    prior_manifest.write_bytes(b"prior receipt")
    with pytest.raises(FileExistsError):
        build(fixture_root, destination)
    assert prior_manifest.read_bytes() == b"prior receipt"


def test_graphic_warp_keeps_linear_alpha_and_gamma_baked_overlay_separate():
    asset = np.empty((ART_HEIGHT, ART_WIDTH, 4), dtype=np.uint8)
    asset[...] = [255, 128, 0, 128]
    quad = [(40, 40), (40 + ART_WIDTH, 40), (40 + ART_WIDTH, 40 + ART_HEIGHT), (40, 40 + ART_HEIGHT)]
    linear, alpha, _ = projective_warp(asset, quad)
    baked, baked_alpha, _ = projective_warp(asset, quad, baked=True)
    assert np.array_equal(alpha, baked_alpha)
    assert alpha[48, 48] == pytest.approx(128 / 255)
    assert encode(linear[48, 48]).tolist() == [188, 93, 0]
    assert np.rint(baked[48, 48] * 255).tolist() == [128, 64, 0]
    assert alpha[12, 12] == 0


def test_v1_bank_manifest_digest_stays_frozen(tmp_path):
    build(PHOTO_ROOT, tmp_path / "v1")
    digest = sha256((tmp_path / "v1/manifest.json").read_bytes()).hexdigest()
    assert digest == "1d2a1c014502bce50a9ae45c95e26a04ca4b3378bfd032bf569d2560db5e661d"


def test_default_route_v2_bank_has_visible_tilted_panels_old_marks_and_flat_controls(tmp_path):
    started = perf_counter()
    manifest = build(PHOTO_ROOT, tmp_path / "default-route", default_route=True)
    elapsed = perf_counter() - started
    assert elapsed < 45
    assert manifest["schema"] == DEFAULT_ROUTE_SCHEMA
    assert manifest["bank"] == DEFAULT_ROUTE_BANK
    assert len(manifest["cases"]) == 92
    assert json.loads((tmp_path / "default-route/manifest.json").read_bytes()) == manifest
    replay = cases(PHOTO_ROOT, DevelopmentPaths(), default_route=True)
    splits = defaultdict(set)
    balance = Counter()
    control_kinds = Counter()
    protected_caught = 0
    alpha_caught = 0
    for row, case in zip(manifest["cases"], replay, strict=True):
        family = row["family"]
        assert family in DEFAULT_ROUTE_FAMILIES
        params = row["parameters"]
        fit_box = params["assetFitBox"]
        matte = case.masks["authorized"]
        assert not (case.masks["inside"] & ~matte).any()
        assert case.masks["protected"].any() and not (case.masks["protected"] & matte).any()
        points = np.array([(0, 0, 1), (ART_WIDTH, 0, 1), (ART_WIDTH, ART_HEIGHT, 1), (0, ART_HEIGHT, 1)])
        mapped = points @ np.array(params["homography"]).T
        assert np.allclose(mapped[:, :2] / mapped[:, 2:], params["corners"], atol=1e-9)
        if family == "flat-control":
            assert "oldMark" not in case.masks
            control_kinds[(row["split"], params["controlKind"])] += 1
            assert np.allclose(params["corners"], flat_placement_corners(fit_box), atol=1e-9)
            if params["controlKind"] == "framed-flat":
                panel = np.array(params["panelCorners"])
                assert panel[0, 1] == panel[1, 1] and panel[2, 1] == panel[3, 1]
                assert panel[0, 0] == panel[3, 0] and panel[1, 0] == panel[2, 0]
            else:
                assert params["panelCorners"] is None
        else:
            panel = np.array(params["panelCorners"])
            # Selection is an axis-aligned box (with protected corner notch), strictly larger than the tilted panel.
            pm = plane_mask(panel)
            assert not (pm & ~matte).any()
            assert (matte & ~pm).sum() > 10_000
            assert abs(panel[0, 1] - panel[1, 1]) >= 10.0
            # Verify the tilted panel is genuinely visible in the source pixels via edge contrast.
            src_luma = (0.2126 * case.source[..., 0] + 0.7152 * case.source[..., 1] + 0.0722 * case.source[..., 2])
            inner_band = pm & ~binary_dilation(~pm, iterations=3)
            outer_band = binary_dilation(pm, iterations=4) & ~binary_dilation(pm, iterations=1)
            contrast = abs(float(np.median(src_luma[inner_band])) - float(np.median(src_luma[outer_band])))
            assert contrast >= 40.0, f"Low panel boundary contrast {contrast:.1f} on {row['id']}"
            if family == "mark-replace":
                old = case.masks["oldMark"]
                old_only = old & (case.masks["subject"] == 0)
                assert old.any() and old_only.any()
                assert not (old & ~pm).any()
                assert np.any(case.source[old_only] != case.truth[old_only])
            else:
                assert "oldMark" not in case.masks
        assert row["selfScore"] == {"insideRgbMae": 0.0, "outsideAuthorizedMaxDelta": 0, "alphaMaxDelta": 0}
        assert score(case, case.source)["insideRgbMae"] > 0
        layout, packet = case.packet()
        assert row["layout"] == layout and row["sha256"] == sha256(packet).hexdigest()
        assert packet == (tmp_path / "default-route" / row["file"]).read_bytes()
        witness = case.truth.copy()
        witness[..., 0][case.masks["protected"]] ^= 1
        assert score(case, witness)["outsideAuthorizedMaxDelta"] == 1
        protected_caught += 1
        alpha_witness = case.truth.copy()
        alpha_witness[0, 0, 3] = 254
        assert score(case, alpha_witness)["alphaMaxDelta"] == 1
        alpha_caught += 1
        splits[row["split"]].add(row["sourceSha256"])
        balance[row["split"], row["regime"], family] += 1
    assert len(splits["fit"]) == len(splits["test"]) == 6
    assert splits["fit"].isdisjoint(splits["test"])
    for split in ("fit", "test"):
        for regime in ("vendor", "native"):
            assert balance[split, regime, "surface-graphic-add"] == 10
            assert balance[split, regime, "mark-replace"] == 10
            assert balance[split, regime, "flat-control"] == 3
        assert control_kinds[(split, "framed-flat")] == 3
        assert control_kinds[(split, "plain-flat")] == 3
    assert protected_caught == alpha_caught == 92
    print(f"default-route-v2 reached=92 protectedCaught={protected_caught} alphaCaught={alpha_caught} seconds={elapsed:.3f}")
