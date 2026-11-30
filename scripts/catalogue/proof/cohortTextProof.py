"""Reproduce development-cohort truth, saved comparisons and contact sheets."""
import argparse
from collections import Counter
import hashlib
from html import escape
import json
from pathlib import Path
import sys
from time import monotonic

import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageOps

SCRIPTS = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(SCRIPTS / "catalogue"))
sys.path.insert(0, str(SCRIPTS / "engine-eval"))

from cohortText import (
    catalog_rows, child, distinct_rows, estimate_study, model_record, nominal_placement,
    read_photo, safe, write_json,
)
from cohortTextModel import (
    MIN_INK, MIN_SHADOW, PAD, Placement, TextModel, alignment_taps, chroma, evaluate_and_render,
    glyph_seed, model_planes, project, raster_coefficients, register,
)
from removalPhysicsV2 import shadow_composite, vendor_jpeg, write_case

PRIMARY = ("custom-diagonal", "custom-colors-available")
TASKS = {
    "T3-mailbox-text-02": ("02-", PRIMARY[1], "9f27abe403c5b9c99008b3336988ec27f1af91da7cee742bb798e09aa2861919"),
    "T4-mailbox-text-04": ("04-", PRIMARY[0], "2757239e7626147a59e583cea2c725c7f7e5b0c7406cfc8f7ce3ffb08119b34b"),
    "T5-mailbox-text-39": ("39-", PRIMARY[0], "3464e98023efbb9616ca53dff0abd5ad3ef3232ed7a196f0b886d23e96eb8446"),
}
SHADOW_KEYS = "dy", "dx", "sigma", "strength", "spread"


def rgba(path):
    with Image.open(safe(path)) as image:
        return np.asarray(ImageOps.exif_transpose(image).convert("RGBA"))


def rgba_digest(image):
    height, width = image.shape[:2]
    sha = hashlib.sha256(f"{width}x{height}:".encode())
    sha.update(image.tobytes())
    return sha.hexdigest()


def read_model(directory, record):
    with Image.open(child(safe(directory / "estimates"), record["coverage"])) as coverage:
        if hashlib.sha256(safe(directory / "estimates" / record["coverage"]).read_bytes()).hexdigest() != record["coverageSha256"]:
            raise ValueError("Estimate coverage digest mismatch")
        glyph = np.asarray(coverage, dtype=np.float32) / 65535
    return TextModel(glyph, np.array(record["inkRgb"]), record["opacity"],
                     np.array([record["shadow"][key] for key in SHADOW_KEYS]), record["uncertainty"])


def layers(shape, planes, placement, opacity):
    box, tint, cover = raster_coefficients(planes, placement, shape, opacity)
    x0, y0, x1, y1 = box
    ink, shadow = np.zeros(shape[:2], np.float32), np.zeros(shape[:2], np.float32)
    ink[y0:y1, x0:x1], shadow[y0:y1, x0:x1] = tint, cover
    return ink, shadow


def energy(field, mask):
    result = []
    for axis in (0, 1):
        difference = np.diff(field, axis=axis)
        first = (slice(None, -1), slice(None)) if axis == 0 else (slice(None), slice(None, -1))
        last = (slice(1, None), slice(None)) if axis == 0 else (slice(None), slice(1, None))
        result.append(difference[(mask[first] | mask[last])])
    values = np.concatenate(result)
    return float(np.mean(np.abs(values))) if values.size else None


def edge_metrics(before, after, ink, shadow):
    edge_ink = (ink > .04) & (ink < .48)
    shadow_edge = (ink < .04) & (shadow > .025) & (shadow < .20)
    original, output = chroma(before), chroma(after)
    y_before = before[..., :3].mean(axis=-1)
    y_after = after[..., :3].mean(axis=-1)
    return {
        "inkChromaEnergyBefore": energy(original, edge_ink),
        "inkChromaEnergyAfter": energy(output, edge_ink),
        "inkLumaEnergyBefore": energy(y_before, edge_ink),
        "inkLumaEnergyAfter": energy(y_after, edge_ink),
        "shadowLumaEnergyBefore": energy(y_before, shadow_edge),
        "shadowLumaEnergyAfter": energy(y_after, shadow_edge),
    }


def truth_metrics(clean, marked, rendered, ink, shadow):
    inside_ink = ink >= MIN_INK
    inside_shadow = (shadow >= MIN_SHADOW) & ~inside_ink
    exterior = (ink == 0) & (shadow == 0)
    error = rendered[..., :3].astype(np.float32) - clean[..., :3]
    original_error = marked[..., :3].astype(np.float32) - clean[..., :3]
    ghost_edges = ((ink >= MIN_INK) & (ink < .45)) | inside_shadow
    residual = energy(error.mean(axis=-1), ghost_edges)
    initial = energy(original_error.mean(axis=-1), ghost_edges)
    return {
        "inkMae": float(np.abs(error[inside_ink]).mean()) if inside_ink.any() else None,
        "shadowMae": float(np.abs(error[inside_shadow]).mean()) if inside_shadow.any() else None,
        "ghost": residual / initial if initial else None,
        "outsideChanged": int(np.count_nonzero(np.any(rendered[exterior] != marked[exterior], axis=-1))),
        "exteriorPixels": int(exterior.sum()),
    }


def study_rows(rows_by_name, groups, cohort):
    matched = [(rows_by_name[r["path"]], Placement(**r["registration"])) for r in groups[cohort["id"]]]
    unique = {row.path for row in distinct_rows(row for row, _ in matched)}
    return [(row, placement) for row, placement in matched if row.path in unique]


def independent_fit(root, study, cohort, shape):
    artwork, anchor = cohort["artwork"], cohort["canonicalBox"]
    ordered = sorted((row for row, _ in study), key=lambda row: row.sha)
    nominal = [(row, nominal_placement(row, artwork, anchor)) for row in ordered]
    seed = glyph_seed(np.stack([
        chroma(project(read_photo(root, row)[1][..., :3], initial, shape))
        for row, initial in nominal[:16]
    ]).astype(np.int16))
    taps = alignment_taps(seed)
    placements = []
    for row, initial in nominal:
        found, score = register(read_photo(root, row)[1], initial, taps)
        if score >= .68:
            placements.append((row, found))
    fit = estimate_study(root, placements, shape)
    return fit


def summary(image, row, model, result):
    placement = Placement(**row["registration"])
    ink, shadow = layers(image.shape, model_planes(model), placement, model.opacity)
    exterior = (ink == 0) & (shadow == 0)
    return {
        **edge_metrics(image, result, ink, shadow),
        "outsideChanged": int(np.count_nonzero(np.any(image[exterior] != result[exterior], axis=-1))),
        "exteriorPixels": int(exterior.sum()),
    }


def save_contact(rows, destination, root, batch, references):
    destination.mkdir()
    html_rows = []
    for page_start in range(0, len(rows), 12):
        page = rows[page_start:page_start + 12]
        tile = 135
        sheet = Image.new("RGB", (3 * 2 * tile, 4 * (tile + 23)), "#e8e9ed")
        draw = ImageDraw.Draw(sheet)
        font = ImageFont.load_default(size=12)
        for index, row in enumerate(page):
            x, y = (index % 3) * 2 * tile, (index // 3) * (tile + 23)
            short = row["sourceSha256"][:10]
            source = child(root, row["path"])
            result = safe(batch / row["output"])
            images = (source, result, *([references[row["path"]]] if row["path"] in references else []))
            assets = []
            for side, path in zip(("before", "after", "reference"), images):
                with Image.open(path) as photo:
                    picture = ImageOps.exif_transpose(photo).convert("RGB")
                    picture.thumbnail((tile - 2, tile - 2), Image.Resampling.LANCZOS)
                    name = f"{short}-{side}.jpg"
                    picture.save(safe(destination / name, exists=False), quality=90)
                    assets.append(name)
                    if side != "reference":
                        sheet.paste(picture, (x + (tile if side == "after" else 0), y + 20))
            draw.text((x + 4, y + 4), f"{short}   before / {row['status']}", fill="#192033", font=font)
            html_rows.append((short, row["status"], assets))
        sheet.save(safe(destination / f"sheet-{page_start // 12 + 1:02}.jpg", exists=False), quality=92)

    body = "\n".join(
        f"<article><h2>{escape(identifier)} · {escape(status)}</h2>"
        + "".join(f'<figure><img src="{asset}" alt="{asset.split("-")[-1][:-4]}"><figcaption>{asset.split("-")[-1][:-4].title()}</figcaption></figure>'
                  for asset in assets) + "</article>"
        for identifier, status, assets in html_rows
    )
    (destination / "index.html").write_text(
        "<!doctype html><meta charset=utf-8><title>Catalogue text review</title><style>"
        "body{font:16px system-ui;background:#e8e9ed;color:#192033;margin:24px}main{display:grid;"
        "grid-template-columns:repeat(3,minmax(0,1fr));gap:20px}article{background:white;padding:12px}"
        "h2{font-size:14px;margin:0 0 8px}figure{display:inline-block;margin:0 10px 0 0}img{display:block}"
        "</style><h1>Catalogue text review</h1><main>" + body + "</main>"
    )


def crop_difficult(rows, out, root, batch, models):
    for row in rows:
        before, after = rgba(root / row["path"]), rgba(batch / row["output"])
        model = models[row["cohort"]]
        ink, shadow = layers(before.shape, model_planes(model), Placement(**row["registration"]), model.opacity)
        edges = (ink > .03) & (ink < .54)
        result = chroma(after)
        luma = after[..., :3].mean(axis=-1)
        contrast = (np.abs(np.diff(result, axis=1, append=result[:, -1:]))
                    + np.abs(np.diff(luma, axis=1, append=luma[:, -1:]))) * edges
        best = (0., 0, 0)
        for y in range(0, before.shape[0] - 230, 48):
            for x in range(0, before.shape[1] - 300, 48):
                best = max(best, (float(contrast[y:y + 230, x:x + 300].sum()), y, x))
        _, y, x = best
        pair = Image.new("RGB", (600, 252), "#e8e9ed")
        draw = ImageDraw.Draw(pair)
        draw.text((5, 4), f"{row['sourceSha256'][:12]} · {x},{y} · before / {row['status']} · 1:1", fill="#192033")
        for offset, image in ((0, before), (300, after)):
            pair.paste(Image.fromarray(image[y:y + 230, x:x + 300]), (offset, 22))
        pair.save(safe(out / (row["sourceSha256"][:12] + "-native.png"), exists=False))


def review(args, receipt, root, rows, batch, out):
    models = {c["id"]: read_model(batch, c) for c in receipt["cohorts"]}
    counts = Counter()
    measurements, groups = [], {c["id"]: [] for c in receipt["cohorts"]}
    source_rows = {row.path: row for row in rows}
    for row in receipt["rows"]:
        original = source_rows[row["path"]]
        if not original.labels:
            if row["sourceSha256"] != row["outputSha256"]:
                raise ValueError(f"Unlabelled bytes were written: {row['path']}")
            counts["unlabelled"] += 1
            continue
        counts["labelled"] += 1
        counts[row["reason"] or "removed"] += 1
        if row.get("enteredInversion"):
            counts["enteredInversion"] += 1
        if not row["cohort"]:
            continue
        groups[row["cohort"]].append(row)
        image = read_photo(root, original)[1]
        result = rgba(batch / row["output"])
        measured = summary(image, row, models[row["cohort"]], result)
        measurements.append({**row, **measured})

    references = {}
    by_product = {}
    for row in rows:
        if not row.labels:
            for product in row.products:
                by_product.setdefault(product, []).append(row)
    loo = []
    for item in measurements:
        row = source_rows[item["path"]]
        candidates = {ref.path: ref for p in row.products for ref in by_product.get(p, [])}
        if not candidates:
            continue
        cohort = next(c for c in receipt["cohorts"] if c["id"] == item["cohort"])
        base = models[cohort["id"]]
        study = [(other, p) for other, p in study_rows(source_rows, groups, cohort)
                 if other.sha != row.sha and not set(other.products).intersection(row.products)]
        clean_source = read_photo(root, row)[1]
        ink, shadow = layers(clean_source.shape, model_planes(base), Placement(**item["registration"]), base.opacity)
        exterior = (ink == 0) & (shadow == 0)
        choices = []
        for other in candidates.values():
            image = read_photo(root, other)[1]
            if image.shape == clean_source.shape:
                rmse = np.mean((image[exterior].astype(np.float32) - clean_source[exterior]) ** 2) ** .5
                choices.append((float(rmse), other.path, image))
        if not choices:
            loo.append({"path": row.path, "reason": "no-reference-on-same-grid"})
            continue
        rmse, reference_name, clean = min(choices, key=lambda c: c[0])
        if rmse > 2:
            loo.append({"path": row.path, "reference": reference_name, "exteriorRmse": rmse, "reason": "reference-does-not-align"})
            continue
        refit = independent_fit(root, study, cohort, base.glyph.shape)
        placement, score = register(clean_source, Placement(**item["registration"]), alignment_taps(refit.glyph))
        result, _, stats = evaluate_and_render(clean_source, refit, model_planes(refit), placement)
        if result is None:
            loo.append({"path": row.path, "reference": reference_name, "exteriorRmse": rmse, **stats})
            continue
        references[row.path] = child(root, reference_name)
        loo.append({"path": row.path, "reference": reference_name, "exteriorRmse": rmse,
                    "alignmentScore": score, **truth_metrics(clean, clean_source, result, ink, shadow)})

    def difficulty(row):
        return (row["status"] != "removed", row.get("flatCoreLumaP75", 0.),
                row["inkChromaEnergyAfter"] / max(1., row["inkChromaEnergyBefore"]))

    sheets, worst = {}, []
    for artwork in PRIMARY:
        family = [row for row in measurements if row["cohort"].rsplit("--", 1)[0] == artwork]
        ordered = sorted(family, key=difficulty, reverse=True)
        watch = [row for row in ordered if row["status"] == "removed"][:9]
        hardest = ([row for row in ordered if row["status"] != "removed"][:1] + watch[:2])
        if len(hardest) < 3:
            hardest = ordered[:3]
        worst.extend(hardest)
        selected = hardest + [row for row in watch if row not in hardest]
        random_sample = sorted(family, key=lambda row: hashlib.sha256(row["path"].encode()).hexdigest())
        selected += [row for row in random_sample if row not in selected][:24 - len(selected)]
        save_contact(selected, out / artwork, root, batch, references)
        sheets[artwork] = [row["path"] for row in selected]
    crop_difficult(worst, out, root, batch, models)

    saved = []
    if args.saved and args.legacy:
        legacy_root = safe(args.legacy)
        known = catalog_rows(legacy_root, args.census, list(PRIMARY), allow_missing=True)
        for task, (prefix, artwork, expected_digest) in TASKS.items():
            row = next(row for row in known if row.path.startswith(prefix))
            fixture_root = safe(SCRIPTS / "generalImageWorker" / "__fixtures__" / "overlay-structure" / task)
            source = rgba(fixture_root / "source.png")
            if rgba_digest(source) != expected_digest:
                raise ValueError(f"Retained source digest mismatch for {task}")
            cohort = next(c for c in receipt["cohorts"] if c["artwork"] == artwork)
            base = models[cohort["id"]]
            products = {other.products for other in rows if other.sha == row.sha}
            study = [(other, p) for other, p in study_rows(source_rows, groups, cohort)
                     if other.sha != row.sha and other.products not in products]
            fit = independent_fit(root, study, cohort, base.glyph.shape)
            placement, score = register(source, nominal_placement(row, artwork, cohort["canonicalBox"]), alignment_taps(fit.glyph))
            ink, shadow = layers(source.shape, model_planes(fit), placement, fit.opacity)
            output, _, stats = evaluate_and_render(source, fit, model_planes(fit), placement)
            source_folder = safe(args.saved / (task + "__r1"))
            saved_source = rgba(source_folder / "source.png")
            if rgba_digest(saved_source) != expected_digest:
                raise ValueError(f"Saved engine draft source digest mismatch for {task}")
            baseline = rgba(source_folder / "result.png")
            result = output if output is not None else source
            record = {"task": task, "sourceRgbaSha256": expected_digest, "alignmentScore": score,
                      "fit": stats, "shared": edge_metrics(source, result, ink, shadow),
                      "savedEngine": edge_metrics(source, baseline, ink, shadow)}
            canvas = Image.new("RGB", (1500, 518), "#e8e9ed")
            draw = ImageDraw.Draw(canvas)
            for index, (image, label) in enumerate(((source, "Before"), (result, "Cohort"), (baseline, "Saved engine"))):
                draw.text((index * 500 + 6, 4), label, fill="#192033")
                canvas.paste(Image.fromarray(image).resize((500, 500), Image.Resampling.LANCZOS), (index * 500, 18))
            canvas.save(safe(out / (task + ".jpg"), exists=False), quality=94)
            saved.append(record)
    write_json(out / "review.json", {"counts": counts, "records": measurements, "sheets": sheets,
                                    "hardest": [r["path"] for r in worst], "leaveOneOut": loo, "saved": saved})
    return groups


def plant_with_v2(clean, model, placement):
    glyph = np.zeros((clean.height, clean.width), np.uint8)
    x, y = round(placement.x), round(placement.y)
    h, w = model.glyph.shape
    glyph[y:y + h, x:x + w] = np.rint(model.glyph * 255).astype(np.uint8)
    return shadow_composite(clean, glyph, np.rint(model.colour).astype(int), model.opacity, model.shadow)


def convergence_and_plant(receipt, root, rows, out, groups, frozen):
    width, height = 1000, 1000
    source_rows = {row.path: row for row in rows}
    clean = [r for r in rows if not r.labels and r.width == width and r.height == height]
    clean = sorted(clean, key=lambda row: hashlib.sha256(("cohort-truth-" + row.sha).encode()).hexdigest())
    held_products = {product for row in clean[:4] for product in row.products}
    convergence, comparisons, cases = {}, [], []
    bank = frozen if frozen else safe(out / "planted", exists=False)
    if not frozen:
        bank.mkdir()
    candidates = safe(out / "planted-candidates", exists=False) if frozen else bank
    if frozen:
        candidates.mkdir()
    for cohort in receipt["cohorts"]:
        study = [(row, placement) for row, placement in study_rows(source_rows, groups, cohort)
                 if not set(row.products).intersection(held_products)]
        shape = (cohort["canonicalBox"][3] - cohort["canonicalBox"][1] + 2 * PAD,
                 cohort["canonicalBox"][2] - cohort["canonicalBox"][0] + 2 * PAD)
        samples = sorted(study, key=lambda cell: hashlib.sha256(("convergence-" + cell[0].sha).encode()).hexdigest())
        runs = []
        full = None
        for n in dict.fromkeys([4, 8, 16, 32, len(samples)]):
            if n > len(samples):
                continue
            for arm, subset in enumerate([samples[:n], samples[-n:]] if len(samples) >= 2 * n else [samples[:n]]):
                started = monotonic()
                try:
                    model = independent_fit(root, subset, cohort, shape)
                    if n == len(samples):
                        full = model
                    runs.append({"k": n, "sample": arm, "elapsedSeconds": monotonic() - started,
                                 "subjects": [r.sha for r, _ in subset], **model_record(model),
                                 "_glyph": model.glyph})
                except ValueError as error:
                    runs.append({"k": n, "sample": arm, "reason": str(error)})
        for fit in runs:
            glyph = fit.pop("_glyph", None)
            if glyph is not None and full is not None:
                union = (glyph > .03) | (full.glyph > .03)
                fit["coverageMaeAgainstAll"] = float(np.abs(glyph[union] - full.glyph[union]).mean())
        convergence[cohort["id"]] = runs
        if cohort["artwork"] not in PRIMARY:
            continue

        n = min(32, len(samples) // 2)
        planted_model = None if frozen else independent_fit(root, samples[:n], cohort, shape)
        removal_model = independent_fit(root, samples[-n:], cohort, shape)
        placement = Placement((width - shape[1]) // 2, (height - shape[0]) // 2)
        for index, photo_row in enumerate(clean[:4]):
            photo = Image.fromarray(read_photo(root, photo_row)[1])
            case_id = f"v2-{cohort['artwork']}-{index + 1}"
            case_dir = safe(bank / case_id, exists=frozen is not None)
            if frozen:
                if not np.array_equal(rgba(case_dir / "clean-original.png"), np.asarray(photo)):
                    raise ValueError("Frozen plant clean source does not match the selected development original")
                marked = Image.fromarray(rgba(case_dir / "lossless.png"))
                ink, shadow = (Image.fromarray(rgba(case_dir / name)[..., 0]) for name in ("ink.png", "shadow.png"))
                artifact_shas = {name: hashlib.sha256(child(case_dir, name + ".png").read_bytes()).hexdigest()
                                 for name in ("clean-original", "clean", "marked", "ink", "shadow", "truth")}
            else:
                marked, ink, shadow = plant_with_v2(photo, planted_model, placement)
                artifact_shas = write_case(case_dir, photo, marked, ink, shadow)
                marked.save(safe(case_dir / "lossless.png", exists=False))
                cases.append({"id": case_id, "group": "cohort-text", "seedBox": list(ink.getbbox()),
                              "grounding": "mark-stroke", "erodedSam": False, "noun": "red overlay text"})
            i, s = np.asarray(ink, dtype=np.float32) / 255, np.asarray(shadow, dtype=np.float32) / 255
            for encoding, clean_array, mark_array in (
                ("lossless", np.asarray(photo), np.asarray(marked)),
                ("vendor-jpeg", rgba(case_dir / "clean.png"), rgba(case_dir / "marked.png")),
            ):
                for arm, model, registered, shadow_on, opacity in (
                    ("self-model-ceiling", planted_model, False, True, False),
                    ("independent-fixed", removal_model, False, True, False),
                    ("independent-registered", removal_model, True, True, False),
                    ("independent-no-shadow", removal_model, True, False, True),
                    ("independent-complete", removal_model, True, True, True),
                ):
                    if frozen and arm == "self-model-ceiling":
                        continue
                    p, score = register(mark_array, placement, alignment_taps(model.glyph)) if registered else (placement, None)
                    result, rendered, fit = evaluate_and_render(mark_array, model, model_planes(model), p,
                                                                apply_shadow=shadow_on, correct_opacity=opacity)
                    written = np.zeros(mark_array.shape[:2], bool)
                    if rendered is not None:
                        (x0, y0, x1, y1), tint, cover = rendered
                        written[y0:y1, x0:x1] = (tint > 0) | (cover > 0)
                    selected = result if result is not None else mark_array
                    metrics = truth_metrics(clean_array, mark_array, selected, i, s)
                    if np.any(selected[~written] != mark_array[~written]):
                        raise ValueError("Pixels escaped the admitted native footprint")
                    if arm == "independent-complete" and encoding == "vendor-jpeg":
                        destination = candidates / (case_id + ".png") if frozen else case_dir / "cohort.png"
                        Image.fromarray(selected).save(safe(destination, exists=False))
                    comparisons.append({"id": case_id, "artwork": cohort["artwork"], "encoding": encoding,
                                        "arm": arm, "sourceSha256": photo_row.sha, "artifactSha256": artifact_shas,
                                        "fit": fit, "registrationScore": score, **metrics})
    if not frozen:
        write_json(bank / "cases.json", cases)
    write_json(out / "convergence.json", convergence)
    write_json(out / "planted.json", comparisons)


def secondary_controls(root, rows, batch, out, receipt):
    known = {row.path: row for row in rows}
    controls = sorted((row for row in rows if not row.labels and row.width == row.height == 1000),
                      key=lambda row: hashlib.sha256(("cohort-truth-" + row.sha).encode()).hexdigest())[:2]
    records = []
    for cohort in receipt["cohorts"]:
        artwork = cohort["artwork"]
        if artwork in PRIMARY:
            continue
        model = read_model(batch, cohort)
        shape = model.glyph.shape
        placement = Placement((1000 - shape[1]) // 2, (1000 - shape[0]) // 2)
        matches = {cohort["id"]: [item for item in receipt["rows"] if item["cohort"] == cohort["id"]]}
        study = study_rows(known, matches, cohort)
        n = len(study) // 2
        basis = "same-model-ceiling"
        planted_model = recovered_model = model
        if n >= 4:
            try:
                first = independent_fit(root, study[:n], cohort, shape)
                second = independent_fit(root, study[-n:], cohort, shape)
                planted_model, recovered_model = first, second
                basis = "independent-estimates"
            except ValueError:
                pass
        for source in controls:
            photo = Image.fromarray(read_photo(root, source)[1])
            image, ink, shadow = plant_with_v2(photo, planted_model, placement)
            i, s = (np.asarray(plane, dtype=np.float32) / 255 for plane in (ink, shadow))
            for encoding, clean, marked in (
                ("lossless", np.asarray(photo), np.asarray(image)),
                ("vendor-jpeg", np.asarray(vendor_jpeg(photo)), np.asarray(vendor_jpeg(image))),
            ):
                p, score = register(marked, placement, alignment_taps(recovered_model.glyph))
                result, _, fit = evaluate_and_render(marked, recovered_model, model_planes(recovered_model), p)
                candidate = marked if result is None else result
                records.append({"artwork": artwork, "sourceSha256": source.sha, "basis": basis, "encoding": encoding,
                                "alignmentScore": score, "fit": fit, **truth_metrics(clean, marked, candidate, i, s)})
    write_json(out / "secondary-plants.json", records)


def search_references(root, rows, batch, out, receipt):
    sources = {row.path: row for row in rows}
    unmarked = [row for row in rows if not row.labels]
    size = 32

    def thumb(image):
        return np.asarray(Image.fromarray(image[..., :3]).resize((size, size), Image.Resampling.BOX),
                          dtype=np.float32)

    thumbnails = np.stack([thumb(read_photo(root, row)[1]) for row in unmarked])
    models = {c["id"]: read_model(batch, c) for c in receipt["cohorts"]}
    planes = {key: model_planes(model) for key, model in models.items()}
    records = []
    cohorts = {c["id"]: c for c in receipt["cohorts"]}
    for item in receipt["rows"]:
        key = item["cohort"]
        if not key:
            continue
        row = sources[item["path"]]
        original = read_photo(root, row)[1]
        model = models[key]
        ink, shadow = layers(original.shape, planes[key], Placement(**item["registration"]), model.opacity)
        exterior = (ink == 0) & (shadow == 0)
        thumbnail_exterior = np.asarray(Image.fromarray(exterior.astype(np.uint8) * 255)
                                        .resize((size, size), Image.Resampling.BOX)) == 255
        sample = thumb(original)
        usable = thumbnail_exterior & (sample.min(axis=-1) < 242)
        if usable.sum() < 16:
            continue
        lowres = np.mean((thumbnails[:, usable] - sample[usable]) ** 2, axis=(1, 2)) ** .5
        closest = np.argsort(lowres)[:3]
        for index in closest:
            reference_row = unmarked[index]
            if lowres[index] > 5 or (reference_row.width, reference_row.height) != (row.width, row.height):
                continue
            comparison = read_photo(root, reference_row)[1]
            valid = exterior & ((original[..., :3].min(axis=-1) < 245)
                                | (comparison[..., :3].min(axis=-1) < 245))
            difference = comparison[valid].astype(np.float32) - original[valid]
            exterior_rmse = np.mean(difference ** 2) ** .5
            best = {"artwork": cohorts[key]["artwork"], "marked": row.path, "reference": reference_row.path,
                    "thumbnailExteriorRmse": float(lowres[index]), "nativeExteriorRmse": float(exterior_rmse)}
            if exterior_rmse <= 2:
                matched = [r for r in receipt["rows"] if r["cohort"] == key and r["path"] != row.path
                           and not set(sources[r["path"]].products).intersection(row.products)]
                matched_rows = {r.path for r in distinct_rows(sources[d["path"]] for d in matched)}
                study = [(sources[d["path"]], Placement(**d["registration"]))
                         for d in matched if d["path"] in matched_rows]
                fit = independent_fit(root, study, cohorts[key], model.glyph.shape)
                placement, score = register(original, Placement(**item["registration"]), alignment_taps(fit.glyph))
                output, _, stats = evaluate_and_render(original, fit, model_planes(fit), placement)
                best.update(fit=stats, alignmentScore=score)
                if output is not None:
                    best["metrics"] = truth_metrics(comparison, original, output, ink, shadow)
                    contact = Image.new("RGB", (1200, 418), "#e8e9ed")
                    draw = ImageDraw.Draw(contact)
                    for index, (image, caption) in enumerate(((original, "Before"), (output, "Leave one out"), (comparison, "Reference"))):
                        draw.text((index * 400 + 6, 4), caption, fill="#192033")
                        contact.paste(Image.fromarray(image).resize((400, 400), Image.Resampling.LANCZOS), (index * 400, 18))
                    contact.save(safe(out / (row.sha[:12] + "-" + reference_row.sha[:8] + "-reference.jpg"), exists=False))
            records.append(best)
    write_json(out / "reference-search.json", {"candidateCataloguePhotos": len(unmarked),
                                                "maximumThumbnailExteriorRmse": 5, "maximumNativeExteriorRmse": 2,
                                                "matches": records})


def native_controls(root, batch, out, receipt):
    source = rgba(root)
    height, width = source.shape[:2]
    if height * width < 12_000_000:
        raise ValueError("Native visual proof needs a photo of at least 12 MP")
    rows = []
    for cohort in receipt["cohorts"]:
        if cohort["artwork"] not in PRIMARY:
            continue
        model = read_model(batch, cohort)
        scale = min(height, width) / 1000
        h, w = (round(n * scale) for n in model.glyph.shape)
        y, x = (height - h) // 2, (width - w) // 2
        placement = Placement(x, y, scale)
        clean = source[y:y + h, x:x + w].copy()
        expanded = Image.fromarray(model.glyph).resize((w, h), Image.Resampling.BILINEAR)
        glyph = np.rint(np.asarray(expanded) * 255).astype(np.uint8)
        painted, ink, shadow = shadow_composite(Image.fromarray(clean), glyph, np.rint(model.colour),
                                                 model.opacity, model.shadow, scale)
        marked = source.copy()
        marked[y:y + h, x:x + w] = np.asarray(painted)
        fitted, score = register(marked, placement, alignment_taps(model.glyph))
        restored, support, stats = evaluate_and_render(marked, model, model_planes(model), fitted)
        result = marked if restored is None else restored
        changed_exterior = 0
        exterior_count = 0
        for y0 in range(0, height, 64):
            y1 = min(height, y0 + 64)
            allowed = np.zeros((y1 - y0, width), dtype=bool)
            if support:
                (ax0, ay0, ax1, ay1), tint, cover = support
                top, bottom = max(y0, ay0), min(y1, ay1)
                if top < bottom:
                    allowed[top - y0:bottom - y0, ax0:ax1] = (
                        (tint > 0) | (cover > 0)
                    )[top - ay0:bottom - ay0]
            outside = ~allowed
            changed_exterior += np.count_nonzero(np.any(result[y0:y1][outside] != marked[y0:y1][outside], axis=-1))
            exterior_count += outside.sum()
        if changed_exterior:
            raise ValueError("A native control changed pixels outside its recovered footprint")
        i, s = (np.asarray(plane, dtype=np.float32) / 255 for plane in (ink, shadow))
        local = result[y:y + h, x:x + w]
        metrics = truth_metrics(clean, np.asarray(painted), local, i, s)
        rows.append({"artwork": cohort["artwork"], "size": [width, height], "registrationScore": score,
                     "fit": stats, "estimatedExteriorChanged": int(changed_exterior),
                     "estimatedExteriorPixels": int(exterior_count), **metrics})
        yy, xx = np.where((i > .2) & (i < .4))
        cy, cx = int(np.median(yy)), int(np.median(xx))
        contact = Image.new("RGB", (750, 268), "#e8e9ed")
        draw = ImageDraw.Draw(contact)
        for index, (label, image) in enumerate((("Planted", np.asarray(painted)), ("Cohort", local), ("Clean", clean))):
            draw.text((index * 250 + 6, 4), label + " · 1:1", fill="#192033")
            contact.paste(Image.fromarray(image[cy - 125:cy + 125, cx - 125:cx + 125]),
                          (index * 250, 18))
        contact.save(safe(out / (cohort["artwork"] + "-native-photo.png"), exists=False))
    write_json(out / "native-photo.json", rows)


def merge_main(out):
    bank = safe(out / "planted")
    attempts = json.loads(safe(bank / "main-attempts.json").read_text())
    rows = []
    for case in json.loads(safe(bank / "cases.json").read_text()):
        case_id = case["id"]
        folder = safe(bank / case_id)
        clean, marked = rgba(folder / "clean.png"), rgba(folder / "marked.png")
        i, s = (rgba(folder / filename)[..., 0].astype(np.float32) / 255 for filename in ("ink.png", "shadow.png"))
        attempt = attempts[case_id]["routed"]
        output = rgba(folder / "routed.png") if attempt.get("delivered") else marked
        rows.append({"id": case_id, "attempt": attempt, **truth_metrics(clean, marked, output, i, s)})
    write_json(out / "main.json", rows)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--input", type=Path)
    parser.add_argument("--batch", type=Path)
    parser.add_argument("--census", type=Path)
    parser.add_argument("--legacy", type=Path)
    parser.add_argument("--saved", type=Path)
    parser.add_argument("--frozen", type=Path)
    parser.add_argument("--native-photo", type=Path)
    parser.add_argument("--phase", choices=("review", "plant", "merge-main", "native", "references", "secondary"), required=True)
    args = parser.parse_args()
    for key, path in vars(args).items():
        if isinstance(path, Path):
            setattr(args, key, safe(path, exists=key != "out"))
    if args.phase == "merge-main":
        return merge_main(safe(args.out))
    receipt = json.loads(safe(args.batch / "shared-overlay.json").read_text())
    if args.phase == "native":
        return native_controls(args.native_photo, args.batch, args.out, receipt)
    rows = catalog_rows(args.input, args.census, [c["artwork"] for c in receipt["cohorts"]])
    if args.phase == "secondary":
        return secondary_controls(args.input, rows, args.batch, args.out, receipt)
    if args.phase == "references":
        return search_references(args.input, rows, args.batch, args.out, receipt)
    if args.phase == "review":
        args.out.mkdir()
        review(args, receipt, args.input, rows, args.batch, args.out)
    else:
        groups = {c["id"]: [r for r in receipt["rows"] if r["cohort"] == c["id"]] for c in receipt["cohorts"]}
        convergence_and_plant(receipt, args.input, rows, args.out, groups, args.frozen)


if __name__ == "__main__":
    main()
