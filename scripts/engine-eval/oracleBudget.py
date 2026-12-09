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


def oracle_capture(case, shadow, colour, opacity, model, opaque, single_cast):
    capture(case, shadow, colour, opacity, model, opaque, single_cast)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=checked, required=True)
    parser.add_argument("--photos", type=checked, required=True)
    parser.add_argument("--variants-plan", type=checked)
    parser.add_argument("--banks", type=checked)
    args = parser.parse_args()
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
