"""Prepare catalogue cohort supports and check the engine's native candidates."""
import argparse
from collections import Counter
from io import BytesIO
import json
from pathlib import Path
import re
from time import monotonic

import numpy as np
from PIL import Image

from cohortMask import accept_raster, register_mask, ring_fill_has_uniform_surround
from cohortText import (
    FORBIDDEN, catalog_rows, child, digest, discover, estimate_study, native_box,
    nominal_placement, read_photo, safe, save_model, write_json,
)
from cohortTextModel import MIN_SCENES, Placement, TextModel, alignment_taps, model_planes
from cohortTextPhotoFit import prepare_photo_prior


def load(path):
    return json.loads(safe(path).read_text())


def model_from_record(out, record):
    path = child(safe(out / "estimates"), record["coverage"])
    if digest(path.read_bytes()) != record["coverageSha256"]:
        raise ValueError("Cohort coverage digest mismatch")
    with Image.open(path) as image:
        coverage = np.asarray(image, np.float32) / 65535
    shadow = [record["shadow"][key] for key in ("dy", "dx", "sigma", "strength", "spread")]
    return TextModel(coverage, np.array(record["inkRgb"]), record["opacity"], np.array(shadow), record["uncertainty"])


def packed_mask(mask, shape):
    result = np.zeros(shape, np.uint8)
    result[..., 3] = 255
    x0, y0, x1, y1 = mask.box
    result[y0:y1, x0:x1] = np.stack((mask.ink.astype(np.uint8) * 255,
                                    mask.shadow.astype(np.uint8) * 255,
                                    np.rint(mask.matte * 255).astype(np.uint8),
                                    (~mask.protected).astype(np.uint8) * 255), axis=-1)
    return result


def png(path, rgba):
    with safe(path, exists=False).open("xb") as stream:
        Image.fromarray(rgba).save(stream, format="PNG", compress_level=1)


def make_priors(root, out, rows, artworks, minimum_scenes=MIN_SCENES):
    cohorts, matches, ambiguous = {}, {}, set()
    for artwork in artworks:
        labelled = [row for row in rows if artwork in row.labels]
        for anchor, shape, fits, supported in discover(root, labelled, artwork):
            if len(supported) < minimum_scenes:
                continue
            try:
                model = estimate_study(root, [(row, p) for row, p, _ in fits if row.path in supported], shape)
            except ValueError:
                continue
            key = f"{artwork}--{len(cohorts) + 1}"
            cohorts[key] = {**save_model(model, out / "estimates", key, anchor, artwork),
                            "matches": len(fits), "distinctScenes": len(supported)}
            for row, _, _ in fits:
                if row.path in matches:
                    ambiguous.add(row.path)
                matches[row.path] = key
    for name in ambiguous:
        del matches[name]
    return cohorts, matches, ambiguous


def case_row(index, row, artwork):
    key = f"v2-catalogue-mask-{index:04d}"
    return {"path": row.path, "sha": row.sha, "width": row.width, "height": row.height,
            "case": {"id": key, "group": "native" if max(row.width, row.height) > 1024 else "cohort-text",
                     "seedBox": native_box(row, artwork), "grounding": "mark-stroke", "erodedSam": False}}


def prepare(root, out, census, artworks, minimum_scenes=MIN_SCENES):
    start = monotonic()
    if root == out or out.is_relative_to(root) or root.is_relative_to(out):
        raise ValueError("Output must be separate from input")
    rows = catalog_rows(root, census, artworks)
    out.mkdir()
    for name in ("cases", "estimates", "images"):
        safe(out / name, exists=False).mkdir()
    cohorts, matches, ambiguous = make_priors(root, out, rows, artworks, minimum_scenes)
    models = {key: model_from_record(out, record) for key, record in cohorts.items()}
    priors = {key: prepare_photo_prior(model, model_planes(model)) for key, model in models.items()}
    taps = {key: alignment_taps(model.glyph) for key, model in models.items()}
    manifest = []
    for index, row in enumerate(rows):
        if not row.labels:
            manifest.append({"path": row.path, "sha": row.sha, "labelled": False, "reason": "unlabelled"})
            continue
        key = matches.get(row.path)
        artwork = cohorts[key]["artwork"] if key else next(iter(row.labels))
        entry = {**case_row(index, row, artwork), "labelled": True, "artwork": artwork, "cohort": key}
        directory = safe(out / "cases" / entry["case"]["id"], exists=False)
        directory.mkdir()
        raw, image = read_photo(root, row)
        png(directory / "source.png", image)
        with Image.open(BytesIO(raw)) as original:
            entry["sourceProfile"] = bool(original.info.get("icc_profile"))
            supported_profile = not entry["sourceProfile"] or original.mode in ("RGB", "RGBA")
        if not supported_profile:
            entry["reason"] = "unsupported-colour-profile"
        elif key is None:
            entry["reason"] = "multiple-cohort-matches" if row.path in ambiguous else "no-supported-text-cohort"
        else:
            model = models[key]
            nominal = nominal_placement(row, artwork, cohorts[key]["canonicalBox"])
            entry["nominalRegistration"] = vars(nominal)
            fit_start = monotonic()
            mask, _, stats = register_mask(image, model, priors[key], nominal, taps[key])
            entry.update(stats, maskSeconds=monotonic() - fit_start)
            if mask is not None:
                png(directory / "cohort-mask.png", packed_mask(mask, image.shape))
        manifest.append(entry)
    write_json(out / "mask-plan.json", {"cohorts": cohorts, "rows": manifest,
                                       "preparationSeconds": monotonic() - start})


def validate(out, arm):
    plan = load(out / "mask-plan.json")
    engine = load(out / f"{arm}-engine.json")
    models = {key: model_from_record(out, item) for key, item in plan["cohorts"].items()}
    priors = {key: prepare_photo_prior(model, model_planes(model)) for key, model in models.items()}
    results = {}
    for row in plan["rows"]:
        key = row.get("cohort")
        if not key:
            continue
        case = row["case"]["id"]
        stats = engine.get(case)
        if not stats or row["reason"] or not stats["hardChecks"]:
            results[case] = {"accepted": False, "reason": row["reason"] or (stats or {}).get("refusal")
                             or "no-passing-engine-candidate"}
            continue
        directory = safe(out / "cases" / case)
        with Image.open(child(directory, "source.png")) as img:
            source = np.asarray(img)
        with Image.open(child(directory, f"{arm}.png")) as img:
            candidate = np.asarray(img)
        with Image.open(child(directory, "cohort-mask.png")) as img:
            mask = np.asarray(img)
        if candidate.shape != source.shape or mask.shape != source.shape:
            raise ValueError("Candidate or mask used a different native grid")
        rubric = stats.get("shopReady")
        exterior = ~np.any(mask[..., :2], axis=-1)
        if rubric is not None:
            exterior |= (mask[..., 3] != 255) | (source[..., 3] != 255)
        changed = np.any(source != candidate, axis=-1)
        outside = int(np.count_nonzero(changed & exterior))
        if outside or np.any(source[..., 3] != candidate[..., 3]):
            results[case] = {"accepted": False, "reason": "native-exterior-changed", "outsideWrites": outside}
            continue
        if rubric is not None:
            approved = all(rubric[grid]["final"]["shopReady"] is True for grid in ("preview", "native"))
            results[case] = {"accepted": approved, "reason": None if approved else "shop-ready-review",
                             "outsideWrites": outside}
            continue
        accepted, review = accept_raster(source, candidate, priors[key], Placement(**row["registration"]))
        if accepted and stats.get("route") == "fill:match-ring":
            accepted = ring_fill_has_uniform_surround(source, ~exterior)
            review["ringSurfaceAccepted"] = accepted
            if not accepted:
                review["reason"] = "ring-fill-crosses-surface"
        if accepted and stats.get("route") == "inpaint:donor":
            # Residual checks cannot tell whether the donor imported unrelated detail.
            accepted = False
            review["reason"] = "donor-content-needs-review"
        results[case] = {**review, "accepted": accepted, "outsideWrites": outside}
    write_json(out / f"{arm}-validation.json", results)


def publish(root, out):
    plan = load(out / "mask-plan.json")
    arms = ("main", "cohort")
    review = {arm: load(out / f"{arm}-validation.json") for arm in arms}
    engine = {arm: load(out / f"{arm}-engine.json") for arm in arms}
    image_dir = safe(out / "images")
    names = {row["path"].lower() for row in plan["rows"]}
    counts = Counter(Path(row["path"]).stem.lower() for row in plan["rows"])
    rows = []
    for row in plan["rows"]:
        name = row["path"]
        source = child(root, name).read_bytes()
        if digest(source) != row["sha"]:
            raise ValueError(f"Original changed during removal: {name}")
        case = row.get("case", {}).get("id")
        chosen = next((arm for arm in arms if review[arm].get(case, {}).get("accepted")), None)
        output = name
        if chosen:
            raster = child(safe(out / "cases" / case), f"{chosen}.png")
            if row.get("sourceProfile"):
                with Image.open(BytesIO(source)) as original, Image.open(raster) as candidate:
                    buffer = BytesIO()
                    candidate.save(buffer, format="PNG", icc_profile=original.info["icc_profile"])
                    source = buffer.getvalue()
            else:
                source = raster.read_bytes()
            stem = Path(name).stem
            if counts[stem.lower()] > 1:
                stem += "--" + digest(name.encode())[:12]
            output = stem + ".png"
            if output.lower() in names and output != name:
                raise ValueError("Catalogue output name collides with an original")
        with child(image_dir, output, exists=False).open("xb") as stream:
            stream.write(source)
        rows.append({**row, "output": f"images/{output}", "outputSha256": digest(source), "selected": chosen,
                     "validation": {arm: review[arm].get(case) for arm in arms},
                     "engine": {arm: engine[arm].get(case) for arm in arms}})
    totals = Counter(row["selected"] or "abstained" for row in rows)
    write_json(out / "cohort-removal.json", {**plan, "rows": rows, "totals": dict(totals),
                                           "localOnly": True, "providerRequests": 0})
    print(json.dumps(dict(totals)))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("phase", choices=("prepare", "validate", "publish"))
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--census", type=Path)
    parser.add_argument("--artworks")
    parser.add_argument("--minimum-scenes", type=int, default=MIN_SCENES)
    parser.add_argument("--arm", choices=("main", "cohort", "cohort-before"))
    args = parser.parse_args()
    for key, value in vars(args).items():
        if isinstance(value, Path):
            setattr(args, key, safe(value, exists=key != "out" or args.phase != "prepare"))
    root, out = args.input, args.out
    if args.phase == "prepare":
        artworks = args.artworks.split(",") if args.artworks else []
        if not args.census or not artworks or len(set(artworks)) != len(artworks) or not all(
            re.fullmatch(r"[a-z0-9][a-z0-9-]{0,63}", name) and not FORBIDDEN.search(name) for name in artworks
        ):
            parser.error("Supply a census and distinct lower-case artwork labels")
        if args.minimum_scenes < MIN_SCENES:
            parser.error(f"At least {MIN_SCENES} distinct scenes are required")
        prepare(root, out, args.census, artworks, args.minimum_scenes)
    elif args.phase == "validate":
        if not args.arm:
            parser.error("Choose an engine arm")
        validate(out, args.arm)
    else:
        publish(root, out)


if __name__ == "__main__":
    main()
