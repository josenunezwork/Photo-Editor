"""Build review assets at the input dimensions and compose six unscaled crops per photo."""
import argparse
import hashlib
from html import escape
from pathlib import Path
import sys

import numpy as np
from PIL import Image, ImageDraw

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from cohortTextProof import PRIMARY, Placement, rgba, safe, write_json
from cohortTextRealProof import crop_boxes, load
from cohortMaskBatch import model_from_record, png
from cohortMaskResults import census_groups


def candidate(path, source):
    location = safe(path, exists=False)
    return rgba(location) if location.is_file() else source


def asset(out, key, images, boxes):
    for label, image in images.items():
        png(out / f"{key}-{label}.png", image)
    width, height = 164, 116
    sheet = Image.new("RGB", (width * len(images), 24 + height * len(boxes)), "#e5e8ed")
    draw = ImageDraw.Draw(sheet)
    for column, (label, image) in enumerate(images.items()):
        draw.text((column * width + 5, 5), label, fill="#171c27")
        photo = Image.fromarray(image)
        for row, box in enumerate(boxes):
            sheet.paste(photo.crop(box), (column * width, 24 + row * height))
    png(out / f"{key}-crops.png", np.asarray(sheet))


def seed_crops(seed_box, shape):
    left, top, right, bottom = seed_box
    cols, lines = np.meshgrid(np.linspace(left, right, 5)[1:-1], np.linspace(top, bottom, 4)[1:-1])
    boxes = []
    for x, y in zip(cols.ravel(), lines.ravel()):
        x = max(0, min(round(x) - 82, shape[1] - 164))
        y = max(0, min(round(y) - 58, shape[0] - 116))
        boxes.append((x, y, x + 164, y + 116))
    return boxes


def review(out, release, census, historical, saved_bank, saved_results):
    receipt = load(release / "cohort-removal.json")
    before = load(historical)
    models = {key: model_from_record(release, model) for key, model in receipt["cohorts"].items()}
    groups = census_groups(load(census), receipt["rows"])
    sections, measurements = [], []
    sampled = []
    for artwork in PRIMARY:
        historical_names = set(before["reviewSets"][artwork]["repeat"])
        stable = sorted(groups[artwork], key=lambda row: (
            row["path"] not in historical_names,
            hashlib.sha256(("catalogue-cohort-review-" + row["sha"]).encode()).hexdigest(),
        ))
        sampled.extend(stable[:24])
    additional = [row for row in receipt["rows"] if row["selected"] and row not in sampled]
    for rec in (*sampled, *additional):
        case = safe(release / "cases" / rec["case"]["id"])
        source = rgba(case / "source.png")
        main = candidate(case / "main.png", source)
        cohort = candidate(case / "cohort.png", source)
        if rec["selected"] == "main" and not (case / "cohort.png").exists():
            cohort = main
        published = rgba(release / rec["output"]) if rec["selected"] else source
        images = {"input": source, "main": main, "cohort": cohort, "export": published}
        registration = rec.get("registration") or rec.get("nominalRegistration")
        model = models.get(rec["cohort"])
        boxes = crop_boxes(model.glyph, Placement(**registration), source.shape) if model and registration else []
        if len(boxes) != 6:
            boxes = seed_crops(rec["case"]["seedBox"], source.shape)
        key = rec["sha"][:12]
        asset(out, key, images, boxes)
        sections.append((key, f"{rec['artwork']} · {key}", tuple(images)))
        measurements.append({"id": key, "artwork": rec["artwork"], "boxes": boxes, "selected": rec["selected"],
                             "sampled": rec in sampled,
                             "sameRasterAsInput": {label: bool(np.array_equal(source, image))
                                                   for label, image in images.items()},
                             "sameRoutedRaster": bool(np.array_equal(main, cohort)),
                             "engine": rec["engine"], "validation": rec["validation"]})
    for row in load(saved_bank / "cases.json"):
        key = row["case"]["id"]
        case = safe(saved_bank / key)
        source = rgba(case / "source.png")
        archive = rgba(case / "saved.png")
        images = {"input": source, "main": candidate(saved_results / f"{key}-main.png", source),
                  "cohort": candidate(saved_results / f"{key}-cohort.png", source), "saved": archive}
        boxes = seed_crops(row["case"]["seedBox"], source.shape)
        asset(out, key, images, boxes)
        sections.append((key, row["task"], tuple(images)))
        measurements.append({"id": key, "artwork": row["artwork"], "boxes": boxes,
                             "sameRasterAsInput": {label: bool(np.array_equal(source, image))
                                                   for label, image in images.items()},
                             "sameRoutedRaster": bool(np.array_equal(images["main"], images["cohort"])),
                             "replay": load(saved_results / f"{key}.json")})
    html = ['<!doctype html><meta charset=utf-8><title>Catalogue removal review</title>',
            '<style>body{font:16px system-ui;margin:24px;background:#edf0f5;color:#181c28}'
            'section{background:white;margin:24px 0;padding:16px}img{width:180px;height:auto;display:block}'
            '.photos{display:flex;gap:12px}figure{margin:0}a:focus-visible{outline:3px solid #1457a8}</style>',
            '<h1>Catalogue removal review</h1>']
    for key, label, images in sections:
        html.append(f'<section id="{key}"><h2>{escape(label)}</h2><div class="photos">')
        for side in images:
            name = f"{key}-{side}.png"
            html.append(f'<figure><a href="{name}"><img loading="lazy" src="{name}" alt="{side} at full size"></a>'
                        f'<figcaption>{side}</figcaption></figure>')
        html.append(f'</div><p><a href="{key}-crops.png">Six 1:1 crops</a></p></section>')
    safe(out / "index.html", exists=False).write_text("\n".join(html))
    write_json(out / "review.json", measurements)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ("out", "release", "census", "historical", "saved-bank", "saved-results"):
        parser.add_argument("--" + arg, type=Path, required=True)
    args = parser.parse_args()
    out = safe(args.out, exists=False)
    out.mkdir()
    review(out, *(safe(path) for path in (args.release, args.census, args.historical, args.saved_bank, args.saved_results)))


if __name__ == "__main__":
    main()
