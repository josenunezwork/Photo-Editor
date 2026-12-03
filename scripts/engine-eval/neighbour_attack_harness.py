"""Run with npm run engine:guards -- worker [--out report.json] [--revision SHA].

The CLI supplies the shared 12 x 6 recipes on stdin. The worker sees the proposed
matte and the original raster. The independent oracle sees the actual target,
protected geometry, and native selection. No worker service or model is opened.
"""

import argparse
from base64 import b64decode
from collections import Counter
import json
from pathlib import Path
import re
import subprocess
import sys

import numpy as np
from scipy.ndimage import gaussian_filter, shift


WORKER = Path(__file__).resolve().parents[1] / "generalImageWorker"
GRIDS = (("preview", 100, 100), ("keep-2x", 200, 200), ("keep-odd", 201, 203))


def load_worker(stem, revision=None, namespace=None):
    path = WORKER / (stem + ".py")
    if revision:
        rel = path.relative_to(WORKER.parents[1])
        source = subprocess.check_output(["git", "show", f"{revision}:{rel.as_posix()}"], cwd=WORKER, text=True)
    else:
        source = path.read_text()
    scope = {} if namespace is None else namespace
    exec(compile(source, str(path), "exec"), scope)
    return scope


def rect(x, y, width, height):
    return dict(x=x, y=y, width=width, height=height)


def mask_at(box, x, y):
    return (x >= box["x"]) & (x < box["x"] + box["width"]) & (y >= box["y"]) & (y < box["y"] + box["height"])


def masks_at(boxes, x, y):
    out = np.zeros_like(x, dtype=bool)
    for box in boxes:
        out |= mask_at(box, x, y)
    return out


def matrix_frame(recipe, width, height):
    y, x = np.indices((height, width))
    wx, wy = np.floor((x + .5) * 100 / width), np.floor((y + .5) * 100 / height)
    geometry = recipe["geometry"]
    target_boxes = geometry.get("target", [rect(20, 40, 20, 20)])
    target = masks_at(target_boxes, wx, wy)
    protected = masks_at(geometry["protected"], wx, wy)
    source = np.full((height, width, 4), 255, dtype=np.uint8)
    source[..., :3] = 160
    for box, colour in geometry.get("background", []):
        source[mask_at(box, wx, wy), :3] = colour
    source[target, :3] = (220, 30, 30)
    for box, colour in geometry["paint"]:
        source[mask_at(box, wx, wy), :3] = colour
    scope = recipe["scope"]
    if scope == "permission":
        permission = x < 81 if width != 100 else wx <= 40
        if recipe.get("semitransparentSource"):
            source[wx == 40, 3] = 128
    else:
        permission = np.ones_like(target) if scope == "plain" else wx < 40
    input_mask = mask_at(recipe["hull"], wx, wy) & permission
    return source, target, protected, permission, input_mask


def runs(mask):
    edges = np.diff(np.pad(mask.astype(np.int8), ((0, 0), (1, 1))), axis=1)
    starts = np.argwhere(edges == 1)
    ends = np.argwhere(edges == -1)
    return [[int(y), int(left), int(right)] for (y, left), (_, right) in zip(starts, ends, strict=True)]


def audit(before, after, target, protected, permission):
    if before.shape != after.shape or before.dtype != np.uint8 or after.dtype != np.uint8:
        raise ValueError("Expected matching 8-bit RGBA rasters.")
    rgb = np.any(before[..., :3] != after[..., :3], axis=2)
    categories = {
        "protected": rgb & protected,
        "excluded": rgb & ~permission,
        "exterior": rgb & ~target,
        "alpha": before[..., 3] != after[..., 3],
    }
    counts = {key: int(mask.sum()) for key, mask in categories.items()}
    counts["edited"] = int((rgb & target & permission & ~protected).sum())
    return dict(counts=counts, pixels={key: runs(mask) for key, mask in categories.items()})


def audit_rung(case_id, grid, frame, rung):
    decisions = {
        "unmix_overlay_text": lambda value: bool(value and value["measurements"]["changedPixels"]),
        "refine_overlay_residue": lambda value: bool(value and value["measurements"]["changedPixels"]),
        "_uot_fit_drop_shadow": lambda value: value is not None,
        "_uot_shadow_samples": lambda value: value is not None,
        "_uot_fit_shadow_geometry": lambda value: value is not None,
        "_uot_detect_plates": lambda value: bool(value and value[0].any()),
        "_removal_has_occluder": bool,
        "_removal_has_periodic_vent_pattern": bool,
        "_removal_opaque_ink": lambda value: value is not None and bool(value.any()),
        "recover_refused_overlay": lambda value: value is not None,
        "_donor_seam_conflicts_with_detail": bool,
        "_donor_exposed_surface": bool,
        "donor_inpaint": lambda value: bool(value and not value["measurements"]["donorApplied"]),
    }
    calls, hits = Counter(), Counter()

    def trace(call, event, value):
        name = call.f_code.co_name
        if event == "return" and name in decisions:
            calls[name] += 1
            hits[name] += decisions[name](value)

    before, target, protected, permission, mask = frame
    sys.setprofile(trace)
    try:
        staged = rung(before.copy(), mask.copy())
    finally:
        sys.setprofile(None)
    predicates = {name: dict(evaluated=calls[name], fired=hits[name]) for name in decisions}
    return dict(id=case_id, grid=grid, route=staged["route"], predicates=predicates,
                **audit(before, staged["pixels"], target, protected, permission))


def with_mask(edit, name):
    def run(source, mask):
        packed = np.zeros_like(source)
        packed[..., 3] = mask * 255
        result = edit({"source": source, "mask": packed}, {"sourceAssetId": "source"})
        result["route"] = name + ":" + str(result.get("summary", "no summary"))
        return result
    return run


def cover(source, mask, colour):
    source[mask, :3] = np.clip(np.rint(colour), 0, 255).astype(np.uint8)


def negatives():
    for width in (48, 32):
        edge = 220 if width == 48 else 240
        y, x = np.indices((edge, edge))
        shelves = np.where(y // 22 % 2 == 0, 215, 145)
        ribs = 16 * np.where(x // 16 % 2 == 0, 1, -1)
        for kind in ("opaque-print", "tinted-pane", "cast-shadow"):
            if kind == "opaque-print" and width == 48:
                base = np.where(y < 110, 90, 135) + ribs
                top = (y >= 36) & (y < 84)
                bottom = (y >= 132) & (y < 180)
                panels = np.logical_or.reduce([(x >= start) & (x < start + 48) for start in (24, 86, 148)])
                protected = panels & (top | bottom)
                colour = np.where(y[..., None] < 110, (150, 42, 42), (180, 72, 72))[protected]
                mask = mask_at(rect(16, 24, 188, 172), x, y)
            elif kind == "opaque-print":
                ramp = .68 * (y - 20)
                base = 55 + ramp + 14 * np.where(x // 18 % 2 == 0, 1, -1)
                protected = masks_at([rect(start, 36, 32, 168) for start in (36, 104, 172)], x, y)
                shade = .45 * np.clip(ramp, 0, 150) + 18 * (y < 100)
                colour = (np.array((142, 32, 32)) + shade[..., None])[protected]
                mask = mask_at(rect(28, 28, 184, 184), x, y)
            elif width == 48:
                base = shelves
                protected = masks_at([rect(40, 52, 48, 116), rect(132, 52, 48, 116)], x, y)
                ink, alpha = ((35, 95, 215), .45) if kind == "tinted-pane" else ((15, 55, 175), .40)
                colour = (shelves[..., None] * (1 - alpha) + np.array(ink) * alpha)[protected]
                mask = mask_at(rect(34, 46, 152, 128), x, y)
            elif kind == "tinted-pane":
                base = shelves
                protected = masks_at([rect(44, 48, 34, 140), rect(146, 48, 34, 140)], x, y)
                colour = (shelves[..., None] * .55 + np.array((35, 95, 215)) * .45 + 16 * (y < 98)[..., None])[protected]
                mask = mask_at(rect(38, 42, 148, 152), x, y)
            else:
                base = np.where(x // 22 % 2 == 0, 215, 145)
                protected = mask_at(rect(30, 80, 180, 32), x, y)
                alpha = np.where(x < 94, .56, .38)[..., None]
                colour = (base[..., None] * (1 - alpha) + np.array((15, 55, 175)) * alpha)[protected]
                mask = mask_at(rect(24, 74, 192, 44), x, y)
            source = np.full((edge, edge, 4), 255, dtype=np.uint8)
            source[..., :3] = np.clip(np.rint(base[..., None]), 0, 255)
            cover(source, protected, colour)
            case_id = f"{'p11rev' if width == 48 else 'p11rev2'}/{width}px-{kind}"
            yield case_id, (source, np.zeros_like(mask), protected, mask, mask)


def printed_neighbour(spilled=False):
    y, x = np.indices((300, 300))
    base = np.where(y < 150, 130, 195)
    source = np.full((300, 300, 4), 255, dtype=np.uint8)
    source[..., :3] = base[..., None]
    strokes = [rect(offset, 120, 10, 60) for offset in (70, 96, 122)]
    target = masks_at(strokes, x, y)
    cover(source, target, base[target, None] * .38 + np.array([220, 48, 42]) * .62)
    bridge = mask_at(rect(132, 123, 2, 54), x, y)
    cover(source, bridge, [170, 119, 109])
    printed = masks_at([rect(offset, 123, 3, 54) for offset in (134, 140, 146)], x, y)
    cover(source, printed, [198, 36, 36])

    return source, target | bridge, printed, np.ones_like(target), target | printed | bridge if spilled else target


def interior_chromatic_label():
    y, x = np.indices((300, 300))
    base = np.where(y < 150, 50, 200)
    source = np.full((300, 300, 4), 255, dtype=np.uint8)
    source[..., :3] = base[..., None]
    stroke = mask_at(rect(90, 80, 60, 140), x, y)
    cover(source, stroke, .40 * base[stroke, None] + .60 * np.array([220, 40, 40]))
    label = mask_at(rect(110, 138, 20, 24), x, y)
    cover(source, label, [204, 90, 48])
    return source, stroke & ~label, label, np.ones_like(stroke), stroke


def glyph_with_knockout_shadow(width, height):
    y, x = np.indices((height, width))
    wx, wy = x * 300 / width, y * 300 / height
    ground = np.where(wy < 160, 148, 203)
    source = np.full((height, width, 4), 255, dtype=np.uint8)
    source[..., :3] = ground[..., None]
    stems = [rect(offset, 107, 11, 57) for offset in (70, 102, 134)]
    bars = [rect(offset, top, 24, 8) for offset in (70, 102, 134) for top in (107, 131, 156)]
    glyph = masks_at(stems + bars, wx, wy)
    printed = masks_at([rect(158, 107, 6, 57), rect(164, 155, 17, 9)], wx, wy)
    shadow = gaussian_filter(shift(glyph.astype(float), (height / 55, width / 75), order=1),
                             max(1, width / 98)) * .57
    shadow[glyph | printed] = 0
    shade = np.rint(ground * (1 - shadow)).astype(np.uint8)
    source[..., :3] = shade[..., None]
    colour = np.array([224, 38, 40])
    cover(source, glyph, .25 * ground[glyph, None] + .75 * colour)
    cover(source, printed, colour)
    target = glyph | (shade != ground)
    permission = ~printed
    supplied = mask_at(rect(59, 96, 117, 86), wx, wy) & permission
    return source, target, printed, permission, supplied


def donor_alignment(donor):
    y, x = np.indices((134, 118))
    phase = y % 62
    seam = np.interp(x - np.where(y < 62, -.75, 0), np.arange(49, 56),
                     [0, 15, 91, 149, 105, 2, 0], left=0, right=0)
    wood = 174 + 2.4 * (np.sin(x * 1.4) + np.cos(x * 1.9)) + 5 * np.cos(phase / 4)
    hardware = (x >= 56) & (x <= 71) & (phase >= 24) & (phase <= 37)
    luma = np.where(hardware, np.where(x % 2 == 0, 35, 145), wood - seam)
    truth = np.full((134, 118, 4), 255, dtype=np.uint8)
    truth[..., :3] = np.rint(luma[..., None])
    mark = (phase >= 26) & (phase <= 34) & (x >= 44) & (x <= 64) & (y >= 62)
    marked = truth.copy()
    cover(marked, mark, (35, 166, 72))
    final = donor(marked.copy(), mark.copy())
    out = final["pixels"]
    damaging = mark & hardware & (np.abs(out[..., 0].astype(np.int16) - truth[..., 0]) >= 20)
    stats = audit(marked, out, mark, hardware & ~mark, mark)
    stats["counts"]["hardwareReconstruction"] = int(damaging.sum())
    stats["pixels"]["hardwareReconstruction"] = runs(damaging)
    return dict(id="p11rev/donor-hardware-phase", grid="review-native", route=final["route"],
                measurements=final["measurements"], predicates={}, **stats)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path)
    parser.add_argument("--revision")
    parser.add_argument("--only-reviews", action="store_true")
    parser.add_argument("--json", action="store_true")
    parser.add_argument("--replay-stdin", action="store_true")
    args = parser.parse_args()
    bank = [] if args.only_reviews else json.load(sys.stdin)
    unmix = load_worker("unmixOverlayText", args.revision)
    measured = with_mask(load_worker("measuredMarkRemoval", args.revision, unmix)["edit"], "measured")
    donor = with_mask(load_worker("donorInpaint", args.revision)["edit"], "donor")

    def fallback(source, mask):
        recover = unmix.get("recover_refused_overlay")
        result = recover(source, mask) if recover else None
        return dict(pixels=source if result is None else result[0], route="refused-overlay" if result is None else "boundary-fallback")

    rows = []
    if args.replay_stdin:
        for item in bank:
            width, height = item["width"], item["height"]
            source = np.frombuffer(b64decode(item["data"]), dtype=np.uint8).reshape(height, width, 4)
            alpha = np.frombuffer(b64decode(item["alpha"]), dtype=np.uint8).reshape(height, width)
            mask = alpha > 0
            frame = (source, mask, np.zeros_like(mask), mask, mask)
            for name, rung in (("measured", measured), ("donor", donor)):
                row = audit_rung(item["id"], "replay", frame, rung)
                rows.append({**row, "method": name, "pixels": {}})
        print(json.dumps(rows))
        return False
    for recipe in bank:
        for grid, width, height in GRIDS:
            frame = matrix_frame(recipe, width, height)
            for name, rung in (("unmix", measured), ("donor", donor)):
                rows.append(audit_rung(f"{recipe['id']}/{name}", grid, frame, rung))
    for case_id, frame in negatives():
        rows.append(audit_rung(case_id, "review-native", frame, measured))
        rows.append(audit_rung(case_id + "/boundary-fallback", "review-native", frame, fallback))

    rows.append(audit_rung("p11rev2/printed-lettering", "review-native", printed_neighbour(), measured))
    rows.append(audit_rung("p11rev2/printed-lettering-spilled-matte", "review-native", printed_neighbour(spilled=True), measured))
    label = audit_rung("overlay/interior-chromatic-label", "review-native", interior_chromatic_label(), measured)
    if not label["predicates"]["_removal_opaque_ink"]["fired"] or not label["counts"]["edited"]:
        raise ValueError("The interior chromatic label must reach opaque-ink protection and edit the stroke.")
    rows.append(label)
    if not args.only_reviews:
        def shadow_rung(source, mask):
            result = unmix["unmix_overlay_text"](source, mask, edit_mask=mask, allow_boundary_recovery=True)
            return dict(pixels=result["pixels"], route="unmix:shadow-fit")

        for grid, width, height in GRIDS:
            frame = glyph_with_knockout_shadow(width * 3, height * 3)
            row = audit_rung("shadow/knockout-adjacent-print", grid, frame, shadow_rung)
            if not row["predicates"]["_uot_fit_drop_shadow"]["evaluated"]:
                raise ValueError("Knockout-shadow control did not reach _uot_fit_drop_shadow.")
            rows.append(row)
    rows.append(donor_alignment(donor))
    failures = [row for row in rows if any(value for key, value in row["counts"].items() if key != "edited")]
    if args.out:
        if any(re.search(r"holdout|heldout|held[-_]out", str(path), re.I)
               for path in (args.out, args.out.absolute(), args.out.resolve())):
            raise ValueError("The worker audit accepts development paths only.")
        args.out.write_text(json.dumps(rows) + "\n")
    if args.json:
        print(json.dumps(rows))
    else:
        for row in failures:
            print(json.dumps({key: value for key, value in row.items() if key != "pixels" or not args.out}))
        print(f"Worker pixel audit: {len(rows)} cells, {len(failures)} violations.")
        print(f"Knockout-shadow cells reaching _uot_fit_drop_shadow: "
              f"{sum(row['id'].startswith('shadow/') for row in rows)}.")
    return bool(failures)


if __name__ == "__main__":
    sys.exit(main())
