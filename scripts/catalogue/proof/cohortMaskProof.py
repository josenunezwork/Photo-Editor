"""Prepare independent resized JPEG plants and native red-print control cells."""
import argparse
import hashlib
from pathlib import Path
import sys
from time import monotonic

import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from cohortTextProof import (
    PRIMARY, TASKS, Placement, catalog_rows, child, independent_fit, read_photo, rgba, rgba_digest,
    safe, study_rows, write_json,
)
from cohortTextRealProof import independent_plant, load
from cohortMask import register_mask
from cohortMaskBatch import packed_mask, model_from_record, png
from cohortText import Row, distinct_rows, native_box, nominal_placement
from cohortTextModel import PAD, model_planes, raster_coefficients
from cohortTextPhotoFit import prepare_photo_prior
from cohortTextTests import fixture
from cohortTextModel import TextModel


def write_case(out, item, source, model, nominal, *, truth=None, protected=None):
    directory = safe(out / item["id"], exists=False)
    directory.mkdir()
    png(directory / "source.png", source)
    prior = prepare_photo_prior(model, model_planes(model))
    started = monotonic()
    mask, registered, stats = register_mask(source, model, prior, nominal)
    stats["maskSeconds"] = monotonic() - started
    if mask is not None:
        png(directory / "cohort-mask.png", packed_mask(mask, source.shape))
        png(directory / "registered-mask.png", packed_mask(registered, source.shape))
    if truth is not None:
        for key, data in truth.items():
            png(directory / f"{key}.png", np.asarray(data))
    if protected is not None:
        if mask is None:
            raise ValueError(f"Red-print cell did not reach the support solver: {stats}")
        packed = packed_mask(mask, source.shape)
        if not protected.any() or np.any(packed[protected, :2]) or np.any(packed[protected, 3]):
            raise ValueError("The cohort lost a touching red-print protection")
        png(directory / "protected.png", protected.astype(np.uint8) * 255)
    return {"case": item, "mask": stats, "protectedPixels": int(protected.sum()) if protected is not None else 0}


def red_neighbours(out):
    glyph, colour, opacity, shadow = fixture()
    model = TextModel(glyph, colour, opacity, shadow, {})
    cases = []
    for index, scale in enumerate((1., 14.1, 1.21), 1):
        placement = Placement(15.2, 13.7, scale)
        h, w = (int(n * scale + 40) for n in glyph.shape)
        yy, xx = np.ogrid[:h, :w]
        # Vary the substrate under the same ink so the engine cannot satisfy this guard with a flat ring fill.
        tone = 35 * np.sin(xx / (23 * scale)) + 14 * np.cos(yy / (21 * scale))
        background = np.rint(tone[..., None] + [177, 166, 174]).clip(0, 255).astype(np.uint8)
        box, ink, cover = raster_coefficients(model_planes(model), placement, background.shape, opacity)
        x0, y0, x1, y1 = box
        x = round(placement.x + 60 * scale) - x0
        y = np.flatnonzero((ink[:, x] > 0) | (cover[:, x] > 0))[0]
        protected = np.zeros((h, w), bool)
        if index == 3:
            ys, xs = np.where((ink > .025) & (ink < .065))
            for py, px in list(zip(ys, xs))[:8]:
                protected[y0 + py, x0 + px] = True
            ink[ys[:8], xs[:8]] = cover[ys[:8], xs[:8]] = 0
        else:
            protected[y0 + y - 4:y0 + y, x0 + x] = True
        background[protected] = colour
        source = np.dstack((background, np.full((h, w), 255, np.uint8)))
        substrate = background[y0:y1, x0:x1]
        source[y0:y1, x0:x1, :3] = np.rint(substrate * ((1 - ink) * (1 - cover))[..., None]
                                          + colour * ink[..., None]).clip(0, 255).astype(np.uint8)
        item = {"id": f"v2-red-print-{index}", "group": "native" if max(h, w) > 1024 else "cohort-text",
                "seedBox": [round(shift + value * scale) for shift, value in
                            zip((placement.x, placement.y) * 2, (42, 47, 222, 177))],
                "grounding": "mark-stroke", "erodedSam": False}
        jitter = Placement(placement.x + 1.2, placement.y - .5, scale)
        cases.append(write_case(out, item, source, model, jitter, protected=protected))
    return cases


def prepare_plants(root, census, batch, old_bank, out):
    receipt = load(batch / "shared-overlay.json")
    all_rows = catalog_rows(root, census, [c["artwork"] for c in receipt["cohorts"]])
    sources = {row.path: row for row in all_rows}
    pool = sorted((r for r in all_rows if not r.labels and (r.height, r.width) == (1000, 1000)),
                  key=lambda r: hashlib.sha256(("real-text-plant-" + r.sha).encode()).hexdigest())
    clean = list(distinct_rows(pool))[:12]
    product_ids = {product for row in clean[:4] for product in row.products}
    groups = {c["id"]: [r for r in receipt["rows"] if r["cohort"] == c["id"]] for c in receipt["cohorts"]}
    prior_scores = {row["id"]: row for row in load(old_bank / "planted.json") if row["arm"] == "full"}
    rng = np.random.default_rng(2041)
    cases = []
    for cohort in receipt["cohorts"]:
        artwork = cohort["artwork"]
        if artwork not in PRIMARY:
            continue
        model = model_from_record(batch, cohort)
        study = [(r, p) for r, p in study_rows(sources, groups, cohort) if not product_ids.intersection(r.products)]
        study.sort(key=lambda cell: hashlib.sha256(("real-text-split-" + cell[0].sha).encode()).hexdigest())
        count = min(32, len(study) // 2)
        donor, estimated = study[:count], study[-count:]
        planted = independent_fit(root, donor, cohort, model.glyph.shape)
        remover = independent_fit(root, estimated, cohort, model.glyph.shape)
        study_products = {product for row, _ in (*donor, *estimated) for product in row.products}
        additional = [row for row in distinct_rows(pool) if row not in clean[:4]
                      and not study_products.intersection(row.products)][:8]
        if len(additional) != 8:
            raise ValueError("Expected eight additional independent development products")
        ky, kx = model.glyph.shape
        nominal = Placement((1000 - kx) // 2, (1000 - ky) // 2)
        for i, row in enumerate([*clean[:4], *additional], 1):
            key = f"v2-{artwork}-perturbed-{i}"
            if i <= 4:
                old = prior_scores[key]
                if old["sourceSha256"] != row.sha or old["estimateScenes"] != [r.sha for r, _ in estimated]:
                    raise ValueError("Frozen plant source or estimator differs")
                truth = {}
                for part in ("clean", "marked", "ink", "shadow"):
                    path = child(safe(old_bank / key), part + ".png")
                    if hashlib.sha256(path.read_bytes()).hexdigest() != old["artifactSha256"][part]:
                        raise ValueError("Frozen plant bytes differ")
                    with Image.open(path) as img:
                        truth[part] = np.asarray(img)
                perturbation = old["perturbation"]
            else:
                dx, dy = rng.uniform(-.8, .8, size=2)
                scale = float(rng.uniform(.97, 1.03))
                perturbation = {"dx": float(dx), "dy": float(dy), "scale": scale,
                                "blurPx": float(rng.uniform(.2, .95)), "masterScale": float(rng.uniform(1.15, 1.6)),
                                "opacityFactor": float(rng.uniform(.86, 1.15)), "jpegQuality": int(rng.integers(77, 94))}
                placement = Placement(nominal.x + dx + (1 - scale) * kx / 2,
                                      nominal.y + dy + (1 - scale) * ky / 2, scale)
                truth = dict(zip(("clean", "marked", "ink", "shadow"),
                                 independent_plant(read_photo(root, row)[1], planted, placement, perturbation)))
            marked = np.asarray(Image.fromarray(np.asarray(truth.pop("marked"))).convert("RGBA"))
            item = {"id": key, "group": "cohort-text", "grounding": "mark-stroke", "erodedSam": False,
                    "seedBox": [nominal.x + PAD, nominal.y + PAD, nominal.x + kx - PAD, nominal.y + ky - PAD]}
            result = write_case(out, item, marked, remover, nominal, truth=truth)
            cases.append({**result, "artwork": artwork, "sourceSha256": row.sha, "perturbation": perturbation,
                          "plantScenes": [r.sha for r, _ in donor], "estimateScenes": [r.sha for r, _ in estimated]})
    if len(cases) != 24:
        raise ValueError("Expected twelve plants per artwork")
    return cases


def prepare_saved(root, census, batch, archive, out):
    receipt = load(batch / "shared-overlay.json")
    sources = {row.path: row for row in catalog_rows(root, census, list(PRIMARY))}
    census_rows = load(census)
    groups = {c["id"]: [r for r in receipt["rows"] if r["cohort"] == c["id"]] for c in receipt["cohorts"]}
    cases = []
    for task, (prefix, artwork, source_digest) in TASKS.items():
        folder = safe(archive / (task + "__r1"))
        photo = rgba(child(folder, "source.png"))
        draft = rgba(child(folder, "result.png"))
        if rgba_digest(photo) != source_digest or photo.shape != draft.shape:
            raise ValueError(f"Saved raster identity mismatch: {task}")
        originals = [item for item in census_rows
                     if item["sourceName"].startswith(prefix) and artwork in item["marks"]]
        if len(originals) != 1:
            raise ValueError(f"Expected the registered catalogue source for {task}")
        original, = originals
        row = Row(original["sourceName"], original["sha256"], photo.shape[1], photo.shape[0],
                  {artwork: original["marks"][artwork]["box"]}, tuple(original["productHandles"]))
        cohort = next(item for item in receipt["cohorts"] if item["artwork"] == artwork)
        model = model_from_record(batch, cohort)
        study = [(other, p) for other, p in study_rows(sources, groups, cohort)
                 if other.sha != row.sha and not set(other.products).intersection(row.products)]
        remover = independent_fit(root, study, cohort, model.glyph.shape)
        nominal = nominal_placement(row, artwork, cohort["canonicalBox"])
        item = {"id": "v2-" + task.lower(), "group": "native" if max(photo.shape[:2]) > 1024 else "cohort-text",
                "seedBox": native_box(row, artwork), "grounding": "mark-stroke", "erodedSam": False}
        record = write_case(out, item, photo, remover, nominal, truth={"saved": draft})
        cases.append({**record, "artwork": artwork, "task": task, "sourceSha256": row.sha,
                      "sourceRgbaSha256": source_digest, "estimateScenes": [r.sha for r, _ in study]})
    return cases


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("phase", choices=("plants", "neighbours", "saved"))
    for arg in ("input", "census", "batch", "old-bank", "saved-archive", "out"):
        parser.add_argument("--" + arg, type=Path, required=arg == "out")
    args = parser.parse_args()
    for key, value in vars(args).items():
        if isinstance(value, Path):
            setattr(args, key, safe(value, exists=key != "out"))
    out = safe(args.out, exists=False)
    out.mkdir()
    if args.phase == "plants":
        paths = (args.input, args.census, args.batch, args.old_bank)
        if not all(paths):
            parser.error("Plants need explicit development originals, census, estimates and frozen bank")
        cases = prepare_plants(*(safe(path) for path in paths), out)
    elif args.phase == "saved":
        paths = (args.input, args.census, args.batch, args.saved_archive)
        if not all(paths):
            parser.error("Saved replay needs explicit development originals, census, estimates and saved drafts")
        cases = prepare_saved(*(safe(path) for path in paths), out)
    else:
        cases = red_neighbours(out)
    write_json(out / "cases.json", cases)


if __name__ == "__main__":
    main()
