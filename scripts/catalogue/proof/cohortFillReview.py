"""Reproduce source-bound native reviews of the paired catalogue fills."""
import argparse
from collections import Counter
import hashlib
from html import escape
import json
from pathlib import Path
import re

import numpy as np
from PIL import Image, ImageDraw

from cohortTextProof import Placement, child, rgba, safe, write_json
from cohortMaskBatch import model_from_record
from cohortMaskReview import asset, seed_crops
from cohortTextRealProof import crop_boxes, load


def optional(path):
    location = safe(path, exists=False)
    return load(location) if location.is_file() else {}


def overview(out, page, rows):
    size = 240
    sheet = Image.new("RGB", (3 * size, len(rows) * (size + 20)), "#edf0f5")
    draw = ImageDraw.Draw(sheet)
    for i, (case, images) in enumerate(rows):
        top = i * (size + 20)
        for j, (label, raster) in enumerate(images.items()):
            draw.text((j * size + 6, top + 4), f"{case[-4:]}  {label}", fill="#181c28")
            thumb = Image.fromarray(raster).convert("RGB")
            thumb.thumbnail((size, size), Image.Resampling.LANCZOS)
            sheet.paste(thumb, (j * size, top + 20))
    sheet.save(safe(out / f"overview-{page:03}.jpg", exists=False), quality=92)


def review(batch, out, fixed_path, catalogue_path):
    plan_path = child(batch, "mask-plan.json")
    plan = load(plan_path)
    fixed = load(fixed_path)
    if hashlib.sha256(plan_path.read_bytes()).hexdigest() != fixed["maskPlanSha256"]:
        raise ValueError("Review requires the frozen 275-photo mask plan")
    fixed_rows = [entry for group in fixed["reviewCases"].values() for entry in group]
    cases = {row["case"]["id"]: row for row in plan["rows"] if row.get("case")}
    if len(cases) != 275 or len(fixed_rows) != 48 or any(
        cases.get(entry["id"], {}).get("sha") != entry["sourceSha256"] for entry in fixed_rows
    ):
        raise ValueError("The catalogue and fixed review bindings differ")
    fixed_boxes = {
        row["id"]: [tuple(box) for box in row["boxCoordinates"]]
        for row in load(fixed_path.parent / "cohortMaskNativeReview.json")["review"]
    }
    group_cases = {
        name: set(group["cases"])
        for name, group in load(catalogue_path)["catalogue"]["alignedPlacements"].items()
    }
    models = {key: model_from_record(batch, record) for key, record in plan["cohorts"].items()}
    before, after = (optional(batch / f"{name}-validation.json") for name in ("cohort-before", "cohort"))
    ordinary = optional(batch / "main-validation.json")
    ids = [row["id"] for row in fixed_rows]
    ids.extend(case for case in cases if case not in ids)
    records = []
    sections = []
    page = []
    page_number = 1
    out.mkdir()
    for case in ids:
        if not re.fullmatch(r"v2-catalogue-mask-\d+", case):
            raise ValueError("Invalid catalogue development case id")
        row = cases[case]
        folder = safe(batch / "cases" / case)
        engine = optional(folder / "cohort-result.json")
        record = {
            "id": case, "sourceSha256": row["sha"], "artwork": row["artwork"], "fixed": case in fixed_boxes,
            "engine": engine or None, "acceptedBefore": before.get(case, {}).get("accepted"),
            "acceptedAfter": after.get(case, {}).get("accepted"),
            "ordinaryAccepted": ordinary.get(case, {}).get("accepted"),
        }
        records.append(record)
        if not engine or not (record["fixed"] or record["acceptedBefore"] or record["acceptedAfter"]):
            continue
        source = rgba(child(folder, "source.png"))
        if engine.get("route"):
            left = rgba(child(folder, "cohort-before.png"))
            right = rgba(child(folder, "cohort.png"))
        else:
            left = right = source
        rail = engine.get("railExtrusion")
        changed = rail["nativeChanged"] if rail else (engine.get("edgeContinuation") or {}).get("native", {}).get("changed", 0)
        if np.count_nonzero(np.any(left != right, axis=-1)) != changed:
            raise ValueError(f"Paired draft changes do not match the structural fill receipt for {case}")
        boxes = fixed_boxes.get(case)
        if not boxes:
            boxes = crop_boxes(models[row["cohort"]].glyph, Placement(**row["registration"]), source.shape)
        if len(boxes) != 6:
            boxes = seed_crops(row["case"]["seedBox"], source.shape)
        images = {"input": source, "before": left, "after": right}
        asset(out, case, images, boxes)
        record["cropBoxes"] = boxes
        record["identicalDrafts"] = bool(np.array_equal(left, right))
        record["overview"] = f"overview-{page_number:03}.jpg"
        page.append((case, images))
        if len(page) == 4:
            overview(out, page_number, page)
            page.clear()
            page_number += 1
        title = escape(f"{case[-4:]} · {row['artwork']}")
        links = "".join(
            f'<figure><a href="{case}-{side}.png"><img alt="{side} at native size" '
            f'loading="lazy" src="{case}-{side}.png"></a><figcaption>{side}</figcaption></figure>'
            for side in images
        )
        sections.append(
            f'<section id="{case}"><h2>{title}</h2><div class="photos">{links}</div>'
            f'<a href="{case}-crops.png">Six 1:1 crops</a></section>'
        )
    if page:
        overview(out, page_number, page)
    write_json(out / "paired.json", {
        "planSha256": fixed["maskPlanSha256"],
        "groups": {key: sorted(value) for key, value in group_cases.items()}, "rows": records,
    })
    safe(out / "index.html", exists=False).write_text("\n".join([
        '<!doctype html><meta charset="utf-8"><title>Catalogue fill review</title>',
        '<style>body{font:16px system-ui;margin:24px;background:#edf0f5;color:#181c28}'
        'section{background:white;margin:24px 0;padding:16px}img{width:180px;height:auto;display:block}'
        '.photos{display:flex;gap:12px}figure{margin:0}a:focus-visible{outline:3px solid #1457a8}</style>',
        '<h1>Catalogue fill review</h1>', *sections,
    ]))
    totals = Counter(
        key for row in records for key in ("engine", "acceptedBefore", "acceptedAfter") if row[key]
    )
    print(json.dumps({**totals, "nativePairs": len(sections), "planned": len(ids)}))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("batch", "out", "fixed", "catalogue"):
        parser.add_argument(f"--{name}", type=Path, required=True)
    args = parser.parse_args()
    review(safe(args.batch), safe(args.out, exists=False), safe(args.fixed), safe(args.catalogue))


if __name__ == "__main__":
    main()
