"""Catalogue-only entry point for explicitly labelled repeated text artwork."""
import argparse
from collections import Counter
from dataclasses import dataclass
import hashlib
from io import BytesIO
import json
from pathlib import Path
import re
import resource
import sys
from time import monotonic

import numpy as np
from PIL import Image, ImageOps

from cohortTextModel import (
    MIN_SCENES, PAD, Placement, alignment_taps, chroma, fit_model,
    glyph_seed, model_planes, project, register,
)

from cohortTextPhotoFit import evaluate_photo, prepare_photo_prior

FORBIDDEN = re.compile(r"holdout|heldout|held[-_]out", re.I)


@dataclass(frozen=True)
class Row:
    path: str
    sha: str
    width: int
    height: int
    labels: dict
    products: tuple


def safe(path, *, exists=True):
    candidate = Path(path)
    if FORBIDDEN.search(str(candidate)) or FORBIDDEN.search(str(candidate.absolute())):
        raise ValueError("Text cohort processing refuses reserved evaluation paths")
    resolved = candidate.resolve(strict=exists)
    if FORBIDDEN.search(str(resolved)):
        raise ValueError("Text cohort processing refuses reserved evaluation paths")
    return resolved


def child(root, name, *, exists=True):
    if Path(name).name != name or FORBIDDEN.search(name):
        raise ValueError("Expected a development filename")
    path = root / name
    resolved = safe(path, exists=exists)
    if path != resolved or (exists and not path.is_file()):
        raise ValueError("Text cohort inputs must be regular files without aliases")
    return path


def digest(data):
    return hashlib.sha256(data).hexdigest()


def read_photo(root, row):
    raw = child(root, row.path).read_bytes()
    if digest(raw) != row.sha:
        raise ValueError(f"Census source digest mismatch: {row.path}")
    with Image.open(BytesIO(raw)) as photo:
        rgba = np.asarray(ImageOps.exif_transpose(photo).convert("RGBA"))
    if rgba.shape[:2] != (row.height, row.width):
        raise ValueError(f"Census raster dimensions mismatch: {row.path}")
    return raw, rgba


def catalog_rows(root, census, artworks, *, allow_missing=False, census_only=False):
    data = json.loads(safe(census).read_text())
    if not isinstance(data, list):
        raise ValueError("Text census must be an array of image records")
    names = set()
    extensions = (".jpg", ".jpeg", ".png", ".webp")
    if not census_only:
        for file in root.iterdir():
            if FORBIDDEN.search(file.name) or file.is_symlink():
                raise ValueError("Text cohort processing refuses reserved paths and input symlinks")
            if file.is_file() and file.suffix.lower() in extensions:
                names.add(file.name)
    rows = {}
    for item in data:
        name = item["sourceName"]
        if census_only:
            if child(root, name).suffix.lower() not in extensions:
                raise ValueError("Expected a census photo filename")
        elif name not in names:
            continue
        sha = item["sha256"]
        width, height = item["pixelSize"]
        labels = {k: item["marks"][k]["box"] for k in artworks if k in item["marks"]}
        if not re.fullmatch(r"[a-f0-9]{64}", sha) or not (0 < width <= 20000 and 0 < height <= 20000):
            raise ValueError("Invalid census raster identity")
        for box in labels.values():
            if len(box) != 4 or not (0 <= box[0] < box[2] <= 1 and 0 <= box[1] < box[3] <= 1):
                raise ValueError("Census text bounds must be normalized and nonempty")
        row = Row(name, sha, width, height, labels, tuple(item.get("productHandles", ())))
        if name in rows and rows[name] != row:
            raise ValueError(f"Conflicting census rows for {name}")
        rows[name] = row
    if not allow_missing and names - rows.keys():
        raise ValueError(f"Census missing {len(names - rows.keys())} inputs")
    return sorted(rows.values(), key=lambda row: row.path)


def native_box(row, artwork):
    return tuple(round(unit * size) for unit, size in zip(row.labels[artwork],
                                                          (row.width, row.height) * 2))


def nominal_placement(row, artwork, anchor):
    x0, y0, x1, y1 = native_box(row, artwork)
    width, height = anchor[2] - anchor[0], anchor[3] - anchor[1]
    scale = np.median([(x1 - x0) / width, (y1 - y0) / height])
    return Placement((x0 + x1) / 2 - (width / 2 + PAD) * scale,
                     (y0 + y1) / 2 - (height / 2 + PAD) * scale, float(scale))


def distinct_rows(rows):
    # A re-encoded copy with the same known product handles contributes at most one vote.
    seen_sha, seen_products = set(), set()
    for row in rows:
        if row.sha in seen_sha or seen_products.intersection(row.products):
            continue
        seen_sha.add(row.sha)
        seen_products.update(row.products)
        yield row


def discover(root, rows, artwork):
    remaining = sorted(rows, key=lambda row: row.sha)
    while len(remaining) >= MIN_SCENES:
        boxes = Counter(native_box(row, artwork) for row in distinct_rows(remaining))
        if not boxes:
            break
        native_anchor = min(boxes, key=lambda box: (-boxes[box], box))
        x0, y0, x1, y1 = native_anchor
        # Keep the fitting grid bounded without limiting the native raster used for the inversion.
        reduction = max(1., max(x1 - x0, y1 - y0) / 1100)
        anchor = tuple(round(value / reduction) for value in native_anchor)
        ax0, ay0, ax1, ay1 = anchor
        if ax1 <= ax0 or ay1 <= ay0:
            remaining = [row for row in remaining if native_box(row, artwork) != native_anchor]
            continue
        shape = (ay1 - ay0 + 2 * PAD, ax1 - ax0 + 2 * PAD)
        anchor_rows = list(distinct_rows(row for row in remaining if native_box(row, artwork) == native_anchor))
        if len(anchor_rows) < MIN_SCENES:
            anchor_rows = list(distinct_rows(remaining))[:MIN_SCENES]
        if len(anchor_rows) < MIN_SCENES:
            break
        try:
            seed = glyph_seed(np.stack([
                chroma(project(read_photo(root, row)[1], nominal_placement(row, artwork, anchor), shape))
                for row in anchor_rows[:16]
            ]).astype(np.int16))
        except ValueError:
            remaining = [row for row in remaining if row not in anchor_rows]
            continue
        taps = alignment_taps(seed)
        fits = []
        for row in remaining:
            image = read_photo(root, row)[1]
            nominal = nominal_placement(row, artwork, anchor)
            placement, score = register(image, nominal, taps)
            if score >= .68:
                fits.append((row, placement, score))
        supported = {row.path for row in distinct_rows(row for row, _, _ in fits)}
        if len(supported) < MIN_SCENES:
            remaining = [row for row in remaining if row not in anchor_rows]
            continue
        yield anchor, shape, fits, supported
        matched = {row.path for row, _, _ in fits}
        remaining = [row for row in remaining if row.path not in matched]


def estimate_study(root, study, shape):
    projected = np.empty((len(study), *shape, 3), dtype=np.uint8)
    for index, (row, placement) in enumerate(study):
        projected[index] = project(read_photo(root, row)[1][..., :3], placement, shape)
    return fit_model(projected)


def write_json(path, value):
    safe(path, exists=False).write_text(json.dumps(value, indent=2, allow_nan=False) + "\n")


def model_record(model):
    return {
        "inkRgb": model.colour.tolist(), "opacity": model.opacity,
        "shadow": dict(zip(("dy", "dx", "sigma", "strength", "spread"), model.shadow.tolist())),
        "uncertainty": model.uncertainty,
    }


def save_model(model, out, name, anchor, artwork):
    coverage = np.rint(model.glyph * 65535).astype(np.uint16)
    path = safe(out / (name + ".png"), exists=False)
    Image.fromarray(coverage).save(path)
    return {
        "schema": "catalogue-text-overlay-estimate-v1", "encoding": "gamma-sRGB",
        "artwork": artwork, "canonicalBox": anchor, "paddingPx": PAD,
        "coverage": path.name, "coverageSha256": digest(path.read_bytes()),
        **model_record(model),
    }


def run(root, out, census, artwork_names):
    started = monotonic()
    root, census, out = safe(root), safe(census), safe(out, exists=False)
    if root == out or out.is_relative_to(root) or root.is_relative_to(out):
        raise ValueError("Output must be separate from input")
    rows = catalog_rows(root, census, artwork_names)
    out.mkdir()
    image_dir = safe(out / "images", exists=False)
    image_dir.mkdir()
    estimates = safe(out / "estimates", exists=False)
    estimates.mkdir()
    cohort_records, assignments, attempted = [], {}, {}
    for artwork in artwork_names:
        labelled = [row for row in rows if artwork in row.labels]
        for anchor, shape, fits, supported in discover(root, labelled, artwork):
            study = [(row, placement) for row, placement, _ in fits if row.path in supported]
            try:
                model = estimate_study(root, study, shape)
            except ValueError as error:
                for row, _, _ in fits:
                    attempted[row.path] = str(error)
                continue
            name = f"{artwork}--{len(cohort_records) + 1}"
            prior = prepare_photo_prior(model, model_planes(model))
            cohort_records.append({
                "id": name, "matches": len(fits), "distinctScenes": len(supported),
                **save_model(model, estimates, name, anchor, artwork),
            })
            for row, placement, score in fits:
                if row.path in assignments:
                    attempted[row.path] = "multiple-cohort-matches"
                    continue
                assignments[row.path] = (name, model, prior, placement, score)
    records = []
    target_counts = Counter(Path(row.path).stem.lower() for row in rows)
    for row in rows:
        assignment = assignments.get(row.path)
        name = None
        current, image = read_photo(root, row)
        result = None
        stats = {"reason": attempted.get(row.path, "no-supported-text-cohort" if row.labels else "unlabelled")}
        if assignment and stats["reason"] != "multiple-cohort-matches":
            name, model, prior, placement, score = assignment
            result, _, stats = evaluate_photo(image, model, prior, placement)
            stats.update(registration=vars(placement), alignmentScore=score)
        if result is None:
            output = row.path
            payload = current
        else:
            stem = Path(row.path).stem
            output = stem + (("" if target_counts[stem.lower()] == 1 else "--" + digest(row.path.encode())[:12])) + ".png"
            stream = BytesIO()
            Image.fromarray(result).save(stream, format="PNG")
            payload = stream.getvalue()
        with child(image_dir, output, exists=False).open("xb") as stream:
            stream.write(payload)
        records.append({
            "path": row.path, "sourceSha256": row.sha, "output": f"images/{output}",
            "outputSha256": digest(payload), "cohort": name, "status": "removed" if result is not None else "abstained",
            **stats,
        })
    runtime = {"elapsedMs": round((monotonic() - started) * 1000),
               "peakRssMiB": resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / (2 ** (20 if sys.platform == "darwin" else 10))}
    write_json(out / "shared-overlay.json", {
        "schema": "catalogue-shared-text-overlay-v1", "localOnly": True, "providerRequests": 0,
        "cohorts": cohort_records, "rows": records, "runtime": runtime,
    })
    removed = sum(row["status"] == "removed" for row in records)
    return {"removed": removed, "abstained": len(rows) - removed, "cohorts": len(cohort_records), **runtime}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("input", "out", "census"):
        parser.add_argument("--" + key, type=Path, required=True)
    parser.add_argument("--artworks", required=True)
    args = parser.parse_args()
    artworks = args.artworks.split(",")
    if len(set(artworks)) != len(artworks) or not all(
        re.fullmatch(r"[a-z0-9][a-z0-9-]{0,63}", name) and not FORBIDDEN.search(name) for name in artworks
    ):
        parser.error("Provide distinct, lower-case census artwork labels")
    print(json.dumps(run(args.input, args.out, args.census, artworks)))


if __name__ == "__main__":
    main()
