"""Prepare the registered development banks with the exact plant metadata."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import sys


def checked(path):
    path = Path(path)
    forbidden = re.compile(r"holdout|heldout|held[-_]out", re.I)
    for candidate in (path, path.absolute()):
        if forbidden.search(str(candidate)):
            raise ValueError("Expected a development path.")
    resolved = path.resolve()
    if forbidden.search(str(resolved)):
        raise ValueError("Expected a development path.")
    return resolved


HERE = checked(__file__).parent
sys.path.insert(0, str(HERE))

from PIL import Image, ImageOps
import numpy as np

from rehearseStructuredRemoval import (
    GROUPS, JPEG_GROUPS, PHOTO_FILES, STORES, jpeg_roundtrip, plant, prepare as prepare_v1, uniform_center,
)
from removalPhysicsV2 import (
    DARK_SCENES, SHADOW_SCENES, SHADOWS, TERRACOTTA, clean_photo, named_photo, planted_text,
    prepare as prepare_v2, registered_cases, write_case,
)
from replayMarkRemoval import make_mark


def capture(case, shadow, colour, opacity, model, opaque, single_cast):
    checked(case / "oracle-shadow.png").parent.mkdir(parents=True, exist_ok=True)
    shadow.save(checked(case / "oracle-shadow.png"), compress_level=1)
    checked(case / "oracle-parameters.json").write_text(json.dumps({
        "colour": colour, "opacity": opacity, "shadow": model,
        "opaque": opaque, "singleCast": single_cast, "hasCompanion": shadow.getbbox() is not None,
    }) + "\n")


def file_sha256(path):
    return hashlib.sha256(checked(path).read_bytes()).hexdigest()


def v1_sources(root):
    """The v1 bank's (group, photo, seed fraction) list, in the order prepare_v1 numbers its cases."""
    cases = [(group, checked(root / "smb" / folder / PHOTO_FILES[folder, number]), x, y)
             for group, specs in GROUPS.items() for folder, number, x, y in specs]
    return cases + [("native", checked(root / "stores" / p), .5, .52) for p in STORES]


def same_photo(path, base):
    if file_sha256(path) != base["sha256"]:
        raise ValueError(f"{base['id']}: the development photo changed since the bank was prepared.")
    return path


def inside(ink, size, case_id):
    box = ink.getbbox()
    if box is None or box[0] <= 0 or box[1] <= 0 or box[2] >= size[0] or box[3] >= size[1]:
        raise ValueError(f"{case_id}: the planted mark leaves the photo ({box}).")
    return list(box)


def plant_v1(root, base, variant, out):
    group, path, fx, fy = v1_sources(root)[int(base["id"].rsplit("-", 1)[1]) - 1]
    same_photo(path, base)
    with Image.open(path) as image:
        photo = ImageOps.exif_transpose(image).convert("RGBA")
    x, y = round(photo.width * fx), round(photo.height * fy)
    if group in ("uniform", "emboss-bevel"):
        x, y = uniform_center(photo, (x, y))
    x, y = x + variant["offset"][0], y + variant["offset"][1]
    box = ((0, 0, photo.width, photo.height) if group == "native" else
           (max(0, x - 740), max(0, y - 300), min(photo.width, x + 740), min(photo.height, y + 300)))
    tile = photo.crop(box)
    case = checked(out / variant["id"])
    case.mkdir()

    def capture(*metadata):
        oracle_capture(case, *metadata)

    marked, core, truth = plant(tile, group, x - box[0], y - box[1], variant["parameters"]["index"], capture)
    footprint = truth
    if group in JPEG_GROUPS:
        tile, marked = jpeg_roundtrip(tile), jpeg_roundtrip(marked)
        delta = np.max(np.abs(np.asarray(tile, dtype=np.int16) - np.asarray(marked, dtype=np.int16)), axis=2)
        truth = Image.fromarray(np.maximum(np.asarray(truth), delta.astype(np.uint8)))
    for name, pixels in (("clean", tile), ("marked", marked), ("ink", core), ("truth", truth), ("footprint", footprint)):
        pixels.save(checked(case / f"{name}.png"))
    return {**base, "seedBox": inside(core, tile.size, variant["id"]), "nativeBox": list(box),
            "erodedSam": base["grounding"] == "find"}


def plant_v2(root, base, variant, out):
    family, parameters, (dx, dy) = variant["family"], variant["parameters"], variant["offset"]
    path = same_photo(named_photo(root, base["photo"]), base)
    full = clean_photo(path)
    colour = tuple(parameters["colour"])
    model = None if parameters.get("shadow") is None else SHADOWS[parameters["shadow"]]
    if family == "v2-text":
        kind, number = base["group"], int(base["id"].split("-")[2])
        relative, (fx, fy) = (SHADOW_SCENES if kind == "shadow" else DARK_SCENES)[number - 1]
        if named_photo(root, relative) != path:
            raise ValueError(f"{base['id']}: the registered scene moved.")
        crop = tuple(base["nativeBox"])
        photo = full.crop(crop)
        x, y = round(full.width * fx) - crop[0], round(full.height * fy) - crop[1]
        opacity = parameters["opacity"]
        layers = planted_text(photo, (x + dx, y + dy), kind, colour, opacity, model, parameters["scale"])
    elif family == "v2-native":
        photo = full
        opacity = .65 if model else 1
        center = round(photo.width * .50) + dx, round(photo.height * .52) + dy
        layers = planted_text(photo, center, "native", colour, opacity, model,
                              max(photo.size) / 1024 * parameters["scale"])
    else:
        spec = next(item for item in registered_cases() if f"v2-{item['id'].lower()}" == base["id"])
        photo = full
        x, y = (round(q * n) + d for q, n, d in zip(spec["center"], photo.size, (dx, dy)))
        marked, ink = make_mark(photo, {**spec, "center": [x / photo.width, y / photo.height], "color": list(colour)})
        layers = marked, ink, Image.new("L", photo.size)
        opacity = 150 / 255 if spec["mark"] == "overlay-text" else 1
    seed_box = inside(layers[1], photo.size, variant["id"])
    artifacts = write_case(out / variant["id"], photo, *layers)
    oracle_capture(out / variant["id"], layers[2], list(colour), opacity,
                   (*model, 0) if model else None, opacity == 1, True)
    return {**base, "seedBox": seed_box, "shadowModel": list(model) if model else None, "artifactSha256": artifacts,
            "erodedSam": base["grounding"] == "find"}


def plant_variants(root, banks, plan_path, out):
    """Plants a variant plan from oracleBudgetVariants.ts with the registered planters; never lists a folder."""
    plan = json.loads(checked(plan_path).read_text())
    if plan.get("version") != 1:
        raise ValueError("Unsupported variant plan.")
    bases = {row["id"]: row for name in ("v1", "v2")
             for row in json.loads(checked(banks / name / "cases.json").read_text())}
    out.mkdir(parents=True, exist_ok=False)
    rows = []
    for variant in plan["variants"]:
        checked(Path(variant["photo"]))
        base = bases[variant["baseId"]]
        if variant["sourceSha256"] != base["sha256"]:
            raise ValueError(f"{variant['id']}: the plan names a different photo than its base case.")
        planter = plant_v1 if variant["family"] == "v1" else plant_v2
        row = planter(root, base, variant, out)
        rows.append({**row, "id": variant["id"], "variantOf": base["id"], "variant": {
            "k": variant["k"], "seed": variant["seed"], "offset": variant["offset"],
            "parameters": variant["parameters"]}})
        print(variant["id"], flush=True)
    checked(out / "cases.json").write_text(json.dumps(rows, indent=2) + "\n")


FRESH_FOLDERS = ("lockers", "lockers-1000", "mailboxes")


def fresh_photo(root, mark):
    """The named photo of a fresh mark: directly in a named development folder, with the planned bytes."""
    path = checked(Path(mark["photo"]))
    if path.parent not in {checked(root / "smb" / folder) for folder in FRESH_FOLDERS}:
        raise ValueError(f"{mark['id']}: fresh photos come from the named development folders only.")
    if file_sha256(path) != mark["sourceSha256"]:
        raise ValueError(f"{mark['id']}: the development photo changed since the plan was made.")
    with Image.open(path) as image:
        return ImageOps.exif_transpose(image).convert("RGBA")


def plant_fresh_v1(full, group, mark, case):
    """One v1 group on a v1-sized tile, planted exactly as prepare_v1 plants a registered case."""
    parameters, (fx, fy) = mark["parameters"], mark["centre"]
    x, y = round(full.width * fx), round(full.height * fy)
    if group in ("uniform", "emboss-bevel"):
        x, y = uniform_center(full, (x, y))
    box = (max(0, x - 740), max(0, y - 300), min(full.width, x + 740), min(full.height, y + 300))
    tile = full.crop(box)
    metadata = []
    marked, core, truth = plant(tile, group, x - box[0], y - box[1], parameters["index"], lambda *m: metadata.append(m))
    seed_box = inside(core, tile.size, mark["id"])
    footprint = truth
    if group in JPEG_GROUPS:
        tile, marked = jpeg_roundtrip(tile), jpeg_roundtrip(marked)
        delta = np.max(np.abs(np.asarray(tile, dtype=np.int16) - np.asarray(marked, dtype=np.int16)), axis=2)
        truth = Image.fromarray(np.maximum(np.asarray(truth), delta.astype(np.uint8)))
    case.mkdir()
    oracle_capture(case, *metadata[0])
    for name, pixels in (("clean", tile), ("marked", marked), ("ink", core), ("truth", truth), ("footprint", footprint)):
        pixels.save(checked(case / f"{name}.png"))
    grounding = "mark-stroke" if group in ("badge", "periodic", "emboss-bevel") else "find"
    return {"seedBox": seed_box, "nativeSize": list(full.size), "nativeBox": list(box), "grounding": grounding}


def plant_fresh_v2(full, kind, mark, case):
    """Physics-v2 text on a crop the size prepare_v2 uses, with its vendor JPEG and cast models."""
    parameters, (fx, fy) = mark["parameters"], mark["centre"]
    x, y = round(full.width * fx), round(full.height * fy)
    box = (max(0, x - 560), max(0, y - 380), min(full.width, x + 560), min(full.height, y + 380))
    photo = full.crop(box)
    model = SHADOWS[parameters["shadow"]] if kind == "shadow" else None
    colour, opacity = tuple(parameters["colour"]), parameters["opacity"]
    layers = planted_text(photo, (x - box[0], y - box[1]), kind, colour, opacity, model, parameters["scale"])
    seed_box = inside(layers[1], photo.size, mark["id"])
    artifacts = write_case(case, photo, *layers)
    oracle_capture(case, layers[2], list(colour), opacity, (*model, 0) if model else None, opacity == 1, True)
    return {"seedBox": seed_box, "nativeSize": list(photo.size), "nativeBox": list(box),
            "grounding": parameters["grounding"], "shadowModel": list(model) if model else None,
            "artifactSha256": artifacts, "noun": "red overlay text"}


def plant_fresh(root, plan_path, out):
    """Plants a fresh-photo plan from oracleBudgetFreshPhotos.ts; opens only the photos the plan names."""
    plan = json.loads(checked(plan_path).read_text())
    if plan.get("version") != 1:
        raise ValueError("Unsupported fresh plan.")
    out.mkdir(parents=True, exist_ok=False)
    rows, photos = [], {}
    for mark in plan["fresh"]:
        if mark["sourceSha256"] not in photos:
            photos.clear()
            photos[mark["sourceSha256"]] = fresh_photo(root, mark)
        full = photos[mark["sourceSha256"]]
        case = checked(out / mark["id"])
        tried = []
        for family in mark["families"]:
            planter, group = (plant_fresh_v1, family[3:]) if family.startswith("v1-") else (plant_fresh_v2, family[3:])
            try:
                row = planter(full, group, mark, case)
            except ValueError as error:
                # Only a mark that leaves the photo or a photo with no panel moves on to the next family.
                if case.exists() or not re.search(r"leaves the photo|no opaque non-white panel", str(error)):
                    raise
                tried.append(family)
                continue
            break
        else:
            raise ValueError(f"{mark['id']}: no family fits inside the photo ({', '.join(tried)}).")
        rows.append({"id": mark["id"], "group": group, "family": family, "fresh": True, "sha256": mark["sourceSha256"],
                     "photo": str(Path(mark["photo"]).relative_to(root)), **row,
                     "erodedSam": row["grounding"] == "find",
                     "freshMark": {"k": mark["k"], "seed": mark["seed"], "centre": mark["centre"],
                                   "parameters": mark["parameters"], "skippedFamilies": tried}})
        print(mark["id"], family, flush=True)
    checked(out / "cases.json").write_text(json.dumps(rows, indent=2) + "\n")


def oracle_capture(case, shadow, colour, opacity, model, opaque, single_cast):
    capture(case, shadow, colour, opacity, model, opaque, single_cast)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=checked, required=True)
    parser.add_argument("--photos", type=checked, required=True)
    parser.add_argument("--variants-plan", type=checked)
    parser.add_argument("--banks", type=checked)
    parser.add_argument("--fresh-plan", type=checked)
    args = parser.parse_args()
    if args.fresh_plan:
        plant_fresh(args.photos, args.fresh_plan, args.out)
        return
    if args.variants_plan:
        plant_variants(args.photos, args.banks, args.variants_plan, args.out)
        return
    args.out.mkdir(parents=True, exist_ok=False)
    v1 = checked(args.out / "v1")
    v1.mkdir()
    prepare_v1(args.photos, v1, oracle_capture=capture, safe_path=checked)
    prepare_v2(args.photos, checked(args.out / "v2"), STORES, oracle_capture=capture)


if __name__ == "__main__":
    main()
