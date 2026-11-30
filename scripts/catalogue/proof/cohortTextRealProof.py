"""Local development proof for native text fitting and independently resized plants."""
import argparse
from collections import Counter
import hashlib
from html import escape
import json
from pathlib import Path
from time import monotonic

from cohortTextProof import (
    PRIMARY, TASKS, Placement, alignment_taps, catalog_rows, child, independent_fit, model_planes,
    nominal_placement, read_model, read_photo, register, rgba, rgba_digest, safe, study_rows, truth_metrics,
    write_json,
)
from cohortText import Row, distinct_rows
from cohortTextModel import evaluate_and_render, raster_coefficients
from cohortTextPhotoFit import (
    IDENTITY, PARAMETERS, assess_render, evaluate_photo, prepare_photo_prior, render_patch,
)
from removalPhysicsV2 import delta_mask, jpeg
import numpy as np
from PIL import Image, ImageDraw, JpegImagePlugin
from scipy import ndimage

GEOMETRY = PARAMETERS[:3]
LUMA = (*GEOMETRY, "lumaSpread")
OPACITY = (*LUMA, "opacityFactor")
SHADOW = (*OPACITY, "shadowFactor")
CHROMA = (*SHADOW, "chromaSpread", "chromaDx", "chromaDy")
ABLATIONS = {"geometry": GEOMETRY, "luma": LUMA, "opacity": OPACITY,
             "shadow": SHADOW, "chroma": CHROMA, "full": PARAMETERS}
ARTIFACTS = Path(__file__).resolve().parents[2] / "generalImageWorker" / "__fixtures__" / "overlay-structure"


def load(path):
    return json.loads(safe(path).read_text())


def sha(path):
    return hashlib.sha256(safe(path).read_bytes()).hexdigest()


def png(image, path):
    picture = Image.fromarray(image) if isinstance(image, np.ndarray) else image
    picture.save(safe(path, exists=False), compress_level=1)


def untouched(source, result, render):
    outside = np.ones(source.shape[:2], dtype=bool)
    if render is not None:
        (x0, y0, x1, y1), mask = render
        outside[y0:y1, x0:x1] = ~mask
    count = np.count_nonzero(np.any(source[outside] != result[outside], axis=-1))
    if count:
        raise ValueError(f"{count} changed pixels escaped the native footprint")
    return int(outside.sum())


def proof_fit(source, model, placement):
    planes = model_planes(model)
    prior = prepare_photo_prior(model, planes)
    before, _, old_stats = evaluate_and_render(source, model, planes, placement)
    old = source if before is None else before
    proposed, render, stats = evaluate_photo(source, model, prior, placement)
    final = source if proposed is None else proposed
    return old, final, {"old": old_stats, **stats,
                        "oldResidual": assess_render(source, old, prior, placement),
                        "finalResidual": assess_render(source, final, prior, placement),
                        "exteriorPixels": untouched(source, final, render)}


def crop_boxes(glyph, placement, image_shape, count=6):
    box, ink, _ = raster_coefficients((glyph, np.zeros_like(glyph)), placement, image_shape, 1)
    x0, y0, _, _ = box
    marked = (ink > .1) & (ink < .92)
    y, x = np.where(marked)
    if not y.size:
        return []
    # Split on the longer axis so small native crops cover every part of long artwork.
    axis = x if np.ptp(x) >= np.ptp(y) else y
    cross = y if axis is x else x
    selected = []
    for index, bound in enumerate(np.array_split(np.argsort(axis, kind="stable"), count)):
        xc, yc = int(np.median(x[bound])), int(np.median(y[bound]))
        # Keep repeated vertical or horizontal product detail in view on alternate crops.
        shift = int((np.percentile(cross[bound], (25, 75)[index % 2]) - np.median(cross[bound])) * .45)
        yc += shift if axis is x else 0
        xc += shift if axis is y else 0
        left = np.clip(x0 + xc - 82, 0, max(0, image_shape[1] - 164))
        top = np.clip(y0 + yc - 58, 0, max(0, image_shape[0] - 116))
        selected.append((int(left), int(top), int(left + 164), int(top + 116)))
    return selected


def review_assets(out, key, source, old, final, model, placement, engine=None):
    images = [source, old, final] + ([engine] if engine is not None else [])
    labels = ["Input", "Previous", "Output"] + (["Saved engine"] if engine is not None else [])
    for label, image in zip(labels, images):
        name = label.lower().replace(" ", "-")
        png(image, out / f"{key}-{name}.png")
    boxes = crop_boxes(model.glyph, placement, source.shape)
    canvas = Image.new("RGB", (164 * len(images), 24 + 116 * len(boxes)), "#e5e8ed")
    draw = ImageDraw.Draw(canvas)
    for col, (label, image) in enumerate(zip(labels, images)):
        draw.text((col * 164 + 5, 5), label, fill="#161c28")
        picture = Image.fromarray(image)
        for row, box in enumerate(boxes):
            canvas.paste(picture.crop(box), (col * 164, 24 + row * 116))
    png(canvas, out / f"{key}-crops.png")
    return boxes


def review_html(out, cards):
    blocks = []
    for key, label, saved in cards:
        sides = ["input", "previous", "output"] + (["saved-engine"] if saved else [])
        images = "".join(f'<a href="{key}-{side}.png"><img loading="lazy" src="{key}-{side}.png" alt="{side}"></a>' for side in sides)
        blocks.append(f'<article id="{key}"><h2>{escape(label)}</h2>{images}'
                      f'<p><a href="{key}-crops.png">Six 1:1 crops</a></p></article>')
    safe(out / "index.html", exists=False).write_text(
        '<!doctype html><meta charset=utf-8><title>Catalogue text review</title>'
        '<style>body{font:16px system-ui;color:#171c27;background:#e8ebf1;margin:32px}'
        'article{background:white;padding:16px;margin:16px 0}h2{font-size:16px}'
        'img{width:240px;max-width:22vw}a{margin-right:8px}</style>'
        '<h1>Catalogue text review</h1>' + "".join(blocks))


def thumbnail_sheets(out, cards, review_sets):
    selected = []
    for artwork, groups in review_sets.items():
        for phase, names in groups.items():
            selected.append((artwork + "-" + phase, [name[:12] for name in names]))
    selected.append(("accepted", [key for key, label, saved in cards if not saved and label.endswith(" · accepted")]))
    selected.append(("saved", [key for key, _, saved in cards if saved]))
    for group, keys in selected:
        for start in range(0, len(keys), 12):
            page = keys[start:start + 12]
            canvas = Image.new("RGB", (1024, ((len(page) + 1) // 2) * 145), "#e5e8ed")
            text = ImageDraw.Draw(canvas)
            for index, key in enumerate(page):
                x, y = (index % 2) * 512, (index // 2) * 145
                sides = ["input", "previous", "output"] if group != "saved" else [
                    "input", "previous", "output", "saved-engine"]
                text.text((x + 4, y + 3), key, fill="#161c28")
                for column, side in enumerate(sides):
                    with Image.open(safe(out / f"{key}-{side}.png")) as image:
                        image.thumbnail((120, 120), Image.Resampling.LANCZOS)
                        canvas.paste(image, (x + column * 126, y + 21))
            png(canvas, out / f"sheet-{group}-{start // 12 + 1:02}.png")


def jpeg_metadata(root, name):
    with Image.open(child(root, name)) as image:
        if image.format != "JPEG":
            return {"format": image.format}
        return {"format": "JPEG", "sampling": JpegImagePlugin.get_sampling(image),
                "lumaQuantizationMean": float(np.mean(image.quantization[0])),
                "chromaQuantizationMean": float(np.mean(image.quantization.get(1, image.quantization[0])))}


def review(args, receipt, sources):
    prior_review = load(args.previous_review)
    released = load(args.release / "shared-overlay.json")
    released_rows = {row["path"]: row for row in released["rows"]}
    def canonical_boxes(batch):
        return {c["id"]: c["canonicalBox"] for c in batch["cohorts"]}

    if canonical_boxes(receipt) != canonical_boxes(released):
        raise ValueError("Cohort coordinate systems differ across CLI outputs")
    models = {item["id"]: read_model(args.release, item) for item in released["cohorts"]}
    prior_digests = {item["id"]: item["coverageSha256"] for item in receipt["cohorts"]}
    changed_estimates = {}
    for item in released["cohorts"]:
        key = item["id"]
        if item["coverageSha256"] == prior_digests[key]:
            continue
        old = next(record for record in receipt["cohorts"] if record["id"] == key)
        diff = np.abs(read_model(args.batch, old).glyph - models[key].glyph)
        changed_estimates[key] = {"changedSamples": int(np.count_nonzero(diff)),
                                  "maximumCoverageChange": float(diff.max())}
    rows = {row["path"]: row for row in receipt["rows"] if row.get("cohort")}
    priors = {key: prepare_photo_prior(model, model_planes(model)) for key, model in models.items()}
    cohorts = {item["id"]: item for item in receipt["cohorts"]}
    groups = {key: [row for row in rows.values() if row["cohort"] == key] for key in cohorts}
    cards, records, saved = [], [], []
    review_sets = {}
    started = monotonic()
    census_lookup = load(args.census)
    saved_sources = {}
    for task, (prefix, artwork, expected) in TASKS.items():
        case = safe(args.saved / (task + "__r1"))
        source = rgba(case / "source.png")
        if rgba_digest(source) != expected or rgba_digest(rgba(ARTIFACTS / task / "source.png")) != expected:
            raise ValueError(f"Saved source digest mismatch for {task}")
        item, = (item for item in census_lookup if item["sourceName"].startswith(prefix) and artwork in item["marks"])
        saved_sources[item["sha256"]] = (task, item, source, rgba(case / "result.png"), expected)

    for artwork in PRIMARY:
        family = [row for row in rows.values() if cohorts[row["cohort"]]["artwork"] == artwork]
        old = prior_review["sheets"][artwork]
        fresh = [r["path"] for r in sorted(family, key=lambda r: hashlib.sha256(
            ("real-text-new-" + r["sourceSha256"]).encode()).hexdigest()) if r["path"] not in old][:24]
        if len(fresh) != 24 or len(old) != 24:
            raise ValueError("Expected 24 repeat and 24 fresh development originals per artwork")
        review_sets[artwork] = {"repeat": old, "new": fresh}

    review_names = {name for group in review_sets.values() for names in group.values() for name in names}
    accepted_names = set()
    statuses = Counter()
    for row in released_rows.values():
        item = safe(args.release / row["output"])
        if sha(item) != row["outputSha256"]:
            raise ValueError(f"CLI output digest mismatch for {row['path']}")
        if row["status"] == "abstained" and row["sourceSha256"] != row["outputSha256"]:
            raise ValueError(f"Abstention changed source bytes for {row['path']}")
    for name, row in rows.items():
        source = read_photo(args.input, sources[name])[1]
        model = models[row["cohort"]]
        placement = Placement(**released_rows[name]["registration"])
        prior = priors[row["cohort"]]
        previous = rgba(args.batch / row["output"])
        record = dict(released_rows[name])
        final = rgba(args.release / record["output"])
        render = None
        if record["status"] == "removed":
            chosen = (IDENTITY if record["fitSelection"] == "cohort" else
                      [record["fitParameters"][key] for key in PARAMETERS])
            patch, render, _ = render_patch(source, model, prior, Placement(**record["fittedRegistration"]), chosen)
            (x0, y0, x1, y1), _ = render
            if not np.array_equal(patch, final[y0:y1, x0:x1]):
                raise ValueError(f"Retained fit does not reproduce CLI output for {name}")
        record.update(oldResidual=assess_render(source, previous, prior, placement),
                      finalResidual=assess_render(source, final, prior, placement),
                      exteriorPixels=untouched(source, final, render), jpeg=jpeg_metadata(args.input, name))
        if record["reason"] is None:
            accepted_names.add(name)
        statuses[record["reason"] or "accepted"] += 1
        if (name in review_names) or record["reason"] is None:
            key = row["sourceSha256"][:12]
            coords = review_assets(args.out, key, source, previous, final, model, placement)
            label = f"{cohorts[row['cohort']]['artwork']} · {key} · {record['reason'] or 'accepted'}"
            cards.append((key, label, False))
            record["crops"] = coords
        records.append({"path": name, "sourceSha256": row["sourceSha256"],
                        "artwork": cohorts[row["cohort"]]["artwork"], **record})
    for sha256, (task, item, source, engine, expected) in saved_sources.items():
        artwork = TASKS[task][1]
        cohort = next(c for c in cohorts.values() if c["artwork"] == artwork)
        studies = [(other, p) for other, p in study_rows(sources, groups, cohort)
                   if other.sha != sha256 and not set(other.products).intersection(item["productHandles"])]
        model = independent_fit(args.input, studies, cohort, models[cohort["id"]].glyph.shape)
        row = Row(item["sourceName"], sha256, source.shape[1], source.shape[0],
                  {artwork: item["marks"][artwork]["box"]}, tuple(item["productHandles"]))
        placement, score = register(source, nominal_placement(row, artwork, cohort["canonicalBox"]), alignment_taps(model.glyph))
        previous, final, record = proof_fit(source, model, placement)
        prior = prepare_photo_prior(model, model_planes(model))
        coords = review_assets(args.out, task, source, previous, final, model, placement, engine)
        saved.append({"task": task, "sourceRgbaSha256": expected, "registrationScore": score, "crops": coords,
                      "engineResidual": assess_render(source, engine, prior, placement), **record})
        cards.append((task, f"{task} · {record['reason'] or 'accepted'}", True))
    review_html(args.out, cards)
    thumbnail_sheets(args.out, cards, review_sets)
    write_json(args.out / "real.json", {"previousBatchSha256": sha(args.batch / "shared-overlay.json"),
               "releaseBatchSha256": sha(args.release / "shared-overlay.json"),
               "unlabelledUnchanged": sum(row["reason"] == "unlabelled" for row in released_rows.values()),
               "changedEstimates": changed_estimates,
               "elapsedSeconds": monotonic() - started, "statuses": dict(statuses), "reviewSets": review_sets,
               "accepted": sorted(accepted_names), "saved": saved, "photos": records})


def resized(array, size):
    return Image.fromarray(array).resize(size, Image.Resampling.LANCZOS)


def independent_plant(clean, model, placement, perturbation):
    """Composite at vendor-master size, then downsample and encode both arms independently."""
    height, width = clean.shape[:2]
    factor = perturbation["masterScale"]
    larger = (round(width * factor), round(height * factor))
    master = np.array(resized(clean[..., :3], larger))
    p = Placement(placement.x * factor, placement.y * factor, placement.scale * factor)
    glyph, cast = model_planes(model)
    if perturbation["blurPx"] > 0:
        glyph = ndimage.gaussian_filter(glyph, perturbation["blurPx"], mode="constant")
        cast = ndimage.gaussian_filter(cast, perturbation["blurPx"], mode="constant")
    box, ink, shadow = raster_coefficients((glyph, cast), p, master.shape,
                                           model.opacity * perturbation["opacityFactor"])
    x0, y0, x1, y1 = box
    marked = master.copy()
    marked[y0:y1, x0:x1] = np.rint(master[y0:y1, x0:x1] * ((1 - ink) * (1 - shadow))[..., None]
                                    + ink[..., None] * model.colour).clip(0, 255).astype(np.uint8)
    masks = []
    for plane in (ink, shadow):
        layer = np.zeros(master.shape[:2], np.float32)
        layer[y0:y1, x0:x1] = plane
        masks.append(resized(np.rint(layer * 255).astype(np.uint8), (width, height)))
    quality = perturbation["jpegQuality"]
    clean, marked = (jpeg(resized(image, (width, height)), quality, subsampling=2) for image in (master, marked))
    return clean, marked, *masks


def plant(args, receipt, sources):
    rng = np.random.default_rng(75)
    pool = sorted((r for r in sources.values() if not r.labels and (r.height, r.width) == (1000, 1000)),
                  key=lambda r: hashlib.sha256(("real-text-plant-" + r.sha).encode()).hexdigest())
    clean = list(distinct_rows(pool))[:4]
    product_ids = {product for row in clean for product in row.products}
    groups = {c["id"]: [r for r in receipt["rows"] if r["cohort"] == c["id"]] for c in receipt["cohorts"]}
    cases, metrics = [], []
    for cohort in receipt["cohorts"]:
        artwork = cohort["artwork"]
        if artwork not in PRIMARY:
            continue
        model = read_model(args.batch, cohort)
        study = [(r, p) for r, p in study_rows(sources, groups, cohort) if not product_ids.intersection(r.products)]
        study = sorted(study, key=lambda cell: hashlib.sha256(("real-text-split-" + cell[0].sha).encode()).hexdigest())
        count = min(32, len(study) // 2)
        planted = independent_fit(args.input, study[:count], cohort, model.glyph.shape)
        remover = independent_fit(args.input, study[-count:], cohort, model.glyph.shape)
        prior = prepare_photo_prior(remover, model_planes(remover))
        ky, kx = model.glyph.shape
        anchor = Placement((1000 - kx) // 2, (1000 - ky) // 2)
        for i, row in enumerate(clean, 1):
            dx, dy = rng.uniform(-.8, .8, size=2)
            scale = float(rng.uniform(.97, 1.03))
            perturbation = {"dx": float(dx), "dy": float(dy), "scale": scale,
                            "blurPx": float(rng.uniform(.2, .95)), "masterScale": float(rng.uniform(1.15, 1.6)),
                            "opacityFactor": float(rng.uniform(.86, 1.15)), "jpegQuality": int(rng.integers(77, 94))}
            placement = Placement(anchor.x + dx + (1 - scale) * kx / 2,
                                  anchor.y + dy + (1 - scale) * ky / 2, scale)
            source = read_photo(args.input, row)[1]
            clean_image, marked_image, ink, shadow = independent_plant(source, planted, placement, perturbation)
            case_id = f"v2-{artwork}-perturbed-{i}"
            case_dir = safe(args.out / case_id, exists=False)
            case_dir.mkdir()
            footprint = Image.fromarray(np.maximum(np.asarray(ink), np.asarray(shadow)))
            artifacts = {"clean": clean_image, "marked": marked_image, "ink": ink, "shadow": shadow,
                         "footprint": footprint, "truth": delta_mask(clean_image, marked_image)}
            for key, picture in artifacts.items():
                png(picture, case_dir / (key + ".png"))
            cases.append({"id": case_id, "group": "cohort-text", "seedBox": list(ink.getbbox()),
                          "grounding": "mark-stroke", "erodedSam": False, "noun": "red overlay text"})
            clean_array, marked = np.asarray(clean_image), np.asarray(marked_image)
            i_mask, s_mask = (np.asarray(mask, dtype=np.float32) / 255 for mask in (ink, shadow))
            codec_exterior = (i_mask == 0) & (s_mask == 0) & np.all(clean_array == marked, axis=-1)
            registration, score = register(marked, anchor, alignment_taps(remover.glyph))
            legacy, _, old_stats = evaluate_and_render(marked, remover, model_planes(remover), registration)
            metrics.append({"id": case_id, "arm": "previous", "fit": old_stats,
                            **truth_metrics(clean_array, marked, marked if legacy is None else legacy, i_mask, s_mask)})
            for arm, parameters in ABLATIONS.items():
                candidate, render, stats = evaluate_photo(marked, remover, prior, registration, active=parameters)
                final = marked if candidate is None else candidate
                exterior = untouched(marked, final, render)
                codec_outside = np.count_nonzero(np.any(final[codec_exterior] != marked[codec_exterior], axis=-1))
                if arm == "full":
                    png(final, case_dir / "cohort.png")
                metrics.append({"id": case_id, "arm": arm, "registration": vars(registration), "score": score,
                                "sourceSha256": row.sha, "perturbation": perturbation,
                                "plantScenes": [r.sha for r, _ in study[:count]],
                                "estimateScenes": [r.sha for r, _ in study[-count:]],
                                "artifactSha256": {key: sha(case_dir / (key + ".png")) for key in artifacts},
                                "fit": stats, "fittedExteriorPixels": exterior, "codecExteriorChanged": int(codec_outside),
                                **truth_metrics(clean_array, marked, final, i_mask, s_mask)})
    write_json(args.out / "cases.json", cases)
    write_json(args.out / "planted.json", metrics)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("phase", choices=("review", "plant"))
    for name in ("input", "out", "census", "batch"):
        parser.add_argument("--" + name, type=Path, required=True)
    parser.add_argument("--saved", type=Path)
    parser.add_argument("--previous-review", type=Path)
    parser.add_argument("--release", type=Path)
    args = parser.parse_args()
    for key, path in vars(args).items():
        if isinstance(path, Path):
            setattr(args, key, safe(path, exists=key != "out"))
    receipt = load(args.batch / "shared-overlay.json")
    sources = {r.path: r for r in catalog_rows(args.input, args.census, [c["artwork"] for c in receipt["cohorts"]])}
    if args.phase == "review" and not (args.saved and args.previous_review and args.release):
        parser.error("Review needs --saved, --previous-review and --release")
    args.out.mkdir()
    if args.phase == "review":
        review(args, receipt, sources)
    else:
        plant(args, receipt, sources)


if __name__ == "__main__":
    main()
