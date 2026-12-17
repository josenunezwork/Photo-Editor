"""Tests for the opt-in gap families (--gaps) of the insertion/blend truth bank."""

from collections import Counter
from hashlib import sha256
import json

import numpy as np

import insertionBlendTruthBank as bank
from insertionBlendTruthBank import (
    GAP_DONORS, GAP_FAMILIES, GAPS_BANK, HEIGHT, LINEAR, LUMA, PHOTO_ROOT, PHOTOS, WIDTH,
    DevelopmentPaths, build, cases, crossscene_case, encode, gap_cases, relight_gain, score,
    softbase_case, softedge_case,
)

DEFAULT_MANIFEST_SHA256 = "1d2a1c014502bce50a9ae45c95e26a04ca4b3378bfd032bf569d2560db5e661d"


def synthetic_crop(level, tilt=0.0):
    """A smooth sRGB crop (no clipping headroom problems) standing in for a registered photo."""
    ramp = np.linspace(-1, 1, WIDTH, dtype=np.float32)[None, :] * tilt
    base = np.full((HEIGHT, WIDTH, 3), level, dtype=np.float32) + ramp[..., None] * [1, .5, -1]
    return np.clip(np.rint(base), 0, 255).astype(np.uint8)


def test_default_bank_is_byte_identical_to_main(tmp_path):
    manifest = build(PHOTO_ROOT, tmp_path / "bank")
    assert sha256((tmp_path / "bank/manifest.json").read_bytes()).hexdigest() == DEFAULT_MANIFEST_SHA256
    assert len(manifest["cases"]) == 160
    assert not {row["family"] for row in manifest["cases"]} & set(GAP_FAMILIES)
    assert "bank" not in manifest and manifest["schema"] == 1
    assert not {case.metadata["family"] for case in cases(PHOTO_ROOT, DevelopmentPaths())} & set(GAP_FAMILIES)


def test_gap_donors_stay_in_split_and_regime():
    assert set(GAP_DONORS) == set(range(len(PHOTOS)))
    for index, donor in GAP_DONORS.items():
        assert donor != index
        assert PHOTOS[donor].split == PHOTOS[index].split
        assert PHOTOS[donor].regime == PHOTOS[index].regime
        assert PHOTOS[donor].relative != PHOTOS[index].relative


def test_gap_bank_is_balanced_deterministic_and_self_scores(tmp_path):
    first = build(PHOTO_ROOT, tmp_path / "a", gaps=True)
    second = build(PHOTO_ROOT, tmp_path / "b", gaps=True)
    assert (tmp_path / "a/manifest.json").read_bytes() == (tmp_path / "b/manifest.json").read_bytes()
    assert first["bank"] == GAPS_BANK and first["schema"] == 3 and len(first["cases"]) == 120
    assert Counter((r["split"], r["regime"], r["family"]) for r in first["cases"]) == {
        (split, regime, family): 10 for split in ("fit", "test") for regime in ("vendor", "native")
        for family in GAP_FAMILIES}
    split_of = {r["sourceSha256"]: r["split"] for r in first["cases"]}
    for row in first["cases"]:
        assert row["selfScore"] == {"insideRgbMae": 0.0, "outsideAuthorizedMaxDelta": 0, "alphaMaxDelta": 0}
        assert sha256((tmp_path / "a" / row["file"]).read_bytes()).hexdigest() == row["sha256"]
        if row["family"] == "layer-paste-crossscene":
            donor = row["parameters"]["donorSha256"]
            assert donor != row["sourceSha256"] and split_of[donor] == row["split"]
    assert json.loads((tmp_path / "a/manifest.json").read_text()) == first
    assert second == first
    assert not {case.metadata["id"] for case in gap_cases(PHOTO_ROOT, DevelopmentPaths())} & {
        case.metadata["id"] for case in cases(PHOTO_ROOT, DevelopmentPaths())}


def test_crossscene_oracle_recovers_the_planted_shift():
    plate = synthetic_crop(150, tilt=20)
    layer = synthetic_crop(90, tilt=12)
    for variant in range(4):
        source, truth, _, masks, parameters, plates = crossscene_case(
            plate, layer, variant, np.random.default_rng(variant))
        inside = masks["inside"]
        assert parameters["shiftClipFraction"] == 0
        assert abs(parameters["exposureEv"]) == 1.2 and abs(parameters["cctOffsetK"]) == 1800
        alpha = plates["foreground"][..., 3].astype(np.float32) / 255
        shifted = LINEAR[plates["foreground"][..., :3]]
        # Oracle: the stated rule applied to the planted (shifted) paste, no knowledge of the shift.
        gain = relight_gain(shifted, alpha, LINEAR[plates["plate"][..., :3]])
        oracle = encode(np.clip(shifted * gain, 0, 1) * alpha[..., None]
                        + LINEAR[plates["plate"][..., :3]] * (1 - alpha[..., None]))
        oracle_error = np.abs(oracle.astype(int) - truth[..., :3])[inside].mean()
        input_error = np.abs(source[..., :3].astype(int) - truth[..., :3])[inside].mean()
        assert input_error > 10, input_error
        assert oracle_error < 3 and oracle_error < input_error / 5, (variant, oracle_error, input_error)


def test_crossscene_truth_is_the_other_photo_relit_not_the_adjacent_scene():
    plate = synthetic_crop(190, tilt=10)
    layer = synthetic_crop(110, tilt=40)
    _, truth, _, masks, parameters, plates = crossscene_case(plate, layer, 0, np.random.default_rng(5))
    core = masks["subject"] >= .999
    relit = LINEAR[truth[..., :3]][core].mean(axis=0)
    ring = ((masks["subject"] == 0))
    from scipy import ndimage
    ring &= ndimage.distance_transform_edt(masks["subject"] == 0) <= bank.RELIGHT_RING
    assert np.allclose(relit, LINEAR[plate][ring].mean(axis=0), rtol=.03)
    # The paste keeps the donor's own structure: it is not a copy of the plate under it.
    assert np.abs(truth[..., :3].astype(int)[core] - plate.astype(int)[core]).mean() > 3
    assert len(parameters["relightGain"]) == 3


def edge_row_profile(alpha, row, side="left"):
    line = alpha[row]
    return line[(line > 0) & (line < 1)]


def test_softedge_matte_is_three_to_four_pixels_and_edge_share_shading_is_bounded():
    contact = synthetic_crop(235)
    seen = set()
    for variant in range(4):
        studio, truth, _, masks, parameters, plates = softedge_case(contact, variant, np.random.default_rng(variant))
        alpha, floor = masks["subject"], masks["floor"]
        assert parameters["product"] == ("dark" if variant % 2 else "light")
        width = parameters["matteWidthPx"]
        seen.add((parameters["product"], width))
        mid = parameters["contactRow"] - 20
        partial = int(((alpha[mid] > 0) & (alpha[mid] < 1)).sum())
        # Two side edges, each an anti-aliased ramp of the stated width (2..width+1 partial pixels).
        assert 2 * 2 <= partial <= 2 * (int(width) + 1), (width, partial)
        band = (alpha > 0) & (alpha < 1) & (np.arange(HEIGHT)[:, None] > parameters["contactRow"] - 12)
        assert band.any() and (floor[band]).all(), "soft band must be inside the measured floor"
        input_lin, truth_lin = LINEAR[studio[..., :3]], LINEAR[truth[..., :3]]
        drop = ((input_lin - truth_lin) @ LUMA)
        plate_luma = float(np.median((input_lin @ LUMA)[(alpha == 0) & floor & ~masks["shadow"]]))
        # Edge-share shading: a pixel with coverage a loses at most its backdrop share of the shadow.
        allowed = (1 - alpha) * plate_luma * 1.05 * parameters["shadowAmplitude"] + 5e-3
        assert (drop[band] <= allowed[band]).all()
        assert (drop[band] > 1e-3).any()
        assert (drop[alpha >= 1] == 0).all()
        assert np.array_equal(studio[alpha >= 1][:, :3], encode(input_lin)[alpha >= 1])
        assert masks["shadow"].any()
    assert {p for p, _ in seen} == {"light", "dark"} and {w for _, w in seen} == {3.0, 4.0}


def test_softbase_contact_row_is_known_independent_of_the_blurred_edge():
    contact = synthetic_crop(235)
    for variant, sigma in enumerate(bank.SOFT_BASE_SIGMAS):
        _, truth, _, masks, parameters, plates = softbase_case(contact, variant, np.random.default_rng(10 + variant))
        alpha = masks["subject"]
        base = parameters["contactRow"]
        assert parameters["blurSigmaY"] == sigma
        column = alpha[:, WIDTH // 2]
        crossing = int(np.argmin(np.abs(column[base - 8:base + 8] - .5))) + base - 8
        assert abs(crossing - base) <= 1, (crossing, base)
        soft = int(((column > .05) & (column < .95)).sum())
        assert soft >= 2 * sigma, (sigma, soft)
        # The shadow is defined by the sharp geometry, so it starts at the known contact row.
        drop = (np.abs(truth[..., :3].astype(int) - plates["studio"][..., :3]).sum(axis=-1) * masks["floor"]).sum(axis=1)
        assert int(np.argmax(drop)) >= base - 2 and drop[base - 40] == 0
