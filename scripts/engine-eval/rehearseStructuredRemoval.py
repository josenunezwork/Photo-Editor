"""Plant reproducible marks and score native-pixel recovery using development photos."""
import argparse
import hashlib
from io import BytesIO
import json
from pathlib import Path
import re

import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageOps
from scipy import ndimage

# The placement belongs to the rehearsal corpus. The solvers only get marked pixels.
GROUPS = {
    "shadow": [("mailboxes", n, x, y) for n, x, y in [
        (3, .51, .52), (5, .50, .55), (13, .51, .52), (15, .53, .53),
        (18, .52, .55), (2, .51, .72),
    ]] + [("lockers-1000", 1, .50, .52), ("lockers-1000", 5, .50, .52)],
    "uniform": [("mailboxes", n, .5, .51) for n in (15, 16, 18)]
    + [("lockers-1000", n, .5, .51) for n in (2, 6, 20)],
    "wide": [("mailboxes", n, .50, .53) for n in (3, 15, 16, 17)]
    + [("lockers-1000", 1, .50, .58), ("lockers-1000", 5, .50, .58)],
    "badge": [("lockers", 59, .67, .52), ("lockers", 60, .36, .41), ("lockers", 72, .42, .62),
              ("mailboxes", 3, .50, .50), ("mailboxes", 18, .52, .55), ("mailboxes", 24, .53, .58)],
    "periodic": [("lockers", 92, .52, .34), ("lockers", 97, .52, .34),
                 ("mailboxes", 6, .51, .57), ("mailboxes", 23, .53, .58),
                 ("lockers-1000", 29, .50, .38), ("lockers-1000", 31, .50, .38)],
    "tight-shadow-stack": [("mailboxes", n, .51, .52) for n in (2, 3, 5, 13)]
    + [("lockers-1000", n, .50, .52) for n in (1, 5)],
    "emboss-bevel": [("mailboxes", n, .50, .51) for n in (13, 15, 18)]
    + [("lockers-1000", n, .50, .51) for n in (2, 6, 20)],
    "diagonal-multi-surface": [("mailboxes", n, .50, .53) for n in (3, 17)]
    + [("lockers-1000", n, .50, .52) for n in (1, 5)],
}
# The task numbers refer to these recorded development files. New files in the bank cannot change a case.
PHOTO_FILES = {
    ("lockers", 59): "59-High_School_3_Tier.jpg",
    ("lockers", 60): "60-Business_Lockers2.jpg",
    ("lockers", 72): "72-Country_Club_2.jpg",
    ("lockers", 92): "92-vented-single-tier-3wide-71368gy-u_f.jpg",
    ("lockers", 97): "97-vented-triple-tier-3wide-73355tn-u_f.jpg",
    ("lockers-1000", 1): "01-61362GY-A_f1.jpg",
    ("lockers-1000", 2): "02-62362TN-A_f.jpg",
    ("lockers-1000", 5): "05-66362GY-A_f.jpg",
    ("lockers-1000", 6): "06-66016TN-A_f.jpg",
    ("lockers-1000", 20): "20-S-61362GY-A_f3.jpg",
    ("lockers-1000", 29): "29-41361SW_f.jpg",
    ("lockers-1000", 31): "31-47361ST-BE_ff.jpg",
    ("mailboxes", 2): "02-recessed-mounted-4c-horizontal-mailbox-6-door-high-unit-23-7.jpg",
    ("mailboxes", 3): "03-surface-mounted-4c-horizontal-mailbox-unit-includes-3706d-cc.jpg",
    ("mailboxes", 5): "05-vertical-mailbox-3-doors-surface-mounted-usps-access.jpg",
    ("mailboxes", 6): "06-traditional-mailbox-decorative-vertical-style.jpg",
    ("mailboxes", 13): "13-vertical-mailbox-6-doors-recessed-mounted-usps-access.jpg",
    ("mailboxes", 15): "15-4b-horizontal-mailbox-5-door-high-unit-15-a-doors-14-usable-.jpg",
    ("mailboxes", 16): "16-4b-horizontal-mailbox-7-door-high-unit-21-a-doors-rear-loadi.jpg",
    ("mailboxes", 17): "17-4b-horizontal-mailbox-6-door-high-unit-30-a-doors-rear-loadi.jpg",
    ("mailboxes", 18): "18-aluminum-mailbox-6-doors-standard-system.jpg",
    ("mailboxes", 23): "23-aluminum-mailbox-1-door-rack-ladder-system.jpg",
    ("mailboxes", 24): "24-tenant-parcel-lock-cylinder-for-outdoor-parcel-locker-door-w.jpg",
}
JPEG_GROUPS = ("shadow", "wide", "tight-shadow-stack", "diagonal-multi-surface")
STORES = (
    "eatfishwife.com/albacore-tuna-with-soy-ginger-1-pack-1.jpg",
    "eatfishwife.com/fishwife-fish-knife-1.jpg",
    "www.studioneat.com/adapter-d1-1.jpg",
    "www.studioneat.com/adapter-d1-2.jpg",
)


def dev_path(path):
    def require_dev(candidate):
        if re.search(r"hold[-_]?out|held[-_]?out", str(candidate), re.I):
            raise ValueError("The rehearsal requires a development photo path.")
        return candidate

    require_dev(path.absolute())
    return require_dev(path.resolve(strict=True))


def overlay(colour, alpha):
    layer = Image.new("RGBA", alpha.size, colour)
    layer.putalpha(alpha)
    return layer


def shifted_alpha(ink, offset, opacity, sigma):
    shifted = ndimage.shift(np.asarray(ink, dtype=np.float32), offset, order=1)
    return Image.fromarray(np.rint(ndimage.gaussian_filter(shifted * opacity, sigma)).astype(np.uint8))


def plant(photo, group, x, y, index, capture=None):
    scale = max(1.0, max(photo.size) / 1024) if group == "native" else 1.0
    ink = Image.new("L", tuple(round(n / scale) for n in photo.size))
    x, y = round(x / scale), round(y / scale)
    draw = ImageDraw.Draw(ink)
    opaque = group in ("badge", "periodic") or group == "native" and index % 2 == 1
    opacity = 255 if opaque else 144 + index % 4 * 12
    if opaque:
        draw.rounded_rectangle((x - 44, y - 23, x + 44, y + 23), radius=7, fill=opacity)
    elif group == "tight-shadow-stack":
        for line, message in enumerate(("STUDIO MADE", "SPRING DROP", "IN STOCK NOW")):
            draw.text((x + 3 * line, y + (line - 1) * 35), message,
                      font=ImageFont.load_default(size=32), anchor="mm", fill=166, spacing=0)
    elif group == "emboss-bevel":
        draw.text((x, y), ("208", "BAN", "M3V")[index % 3],
                  font=ImageFont.load_default(size=42), anchor="mm", fill=110)
    elif group == "diagonal-multi-surface":
        draw.text((x, y), "STUDIO SELECTION   •   SHOP COLLECTION",
                  font=ImageFont.load_default(size=46), anchor="mm", fill=opacity)
        ink = ink.rotate(24 * (-1 if index % 2 else 1), Image.Resampling.BICUBIC, center=(x, y))
    else:
        message = "NEW STOCK  •  SHOP COLLECTION" if group == "wide" else "NEW STOCK"
        font = ImageFont.load_default(size=48 if group == "wide" else (18 if group == "uniform" else 34))
        draw.text((x, y), message, font=font, anchor="mm", fill=opacity)
    colour = (39, 39, 39) if group == "emboss-bevel" else (223, 29, 44)
    foreground = overlay(colour, ink)
    shadow = Image.new("L", photo.size)
    model = None
    if opaque:
        ImageDraw.Draw(foreground).text((x, y), "SALE", font=ImageFont.load_default(size=18),
                                        anchor="mm", fill=(255, 249, 245, 255))
    if scale > 1:
        ink = ink.resize(photo.size, Image.Resampling.BICUBIC)
        foreground = foreground.resize(photo.size, Image.Resampling.BICUBIC)
    if group in ("shadow", "wide", "tight-shadow-stack"):
        offset = 5 + index % 4
        dy, dx, sigma, strength = ((6 + index % 5, (-1 if index % 2 else 1) * offset, 2, .75)
                                   if group == "tight-shadow-stack"
                                   else (offset, offset, 1.25, .55 if group == "shadow" else .35))
        peak = 166 if group == "tight-shadow-stack" else opacity
        model = (dy, dx, sigma, strength * peak / 255, 1, 15 * .299 + 11 * .587 + 12 * .114)
        shadow = shifted_alpha(ink, (dy, dx), strength, sigma)
        foreground = Image.alpha_composite(overlay((15, 11, 12), shadow), foreground)
    if group == "emboss-bevel":
        depth = 2 + index % 3
        light = overlay((255, 255, 255), shifted_alpha(ink, (-depth, depth), 1.0, 1.25))
        dark = overlay((11, 11, 11), shifted_alpha(ink, (depth, -depth), .65, 1.25))
        companion = Image.alpha_composite(dark, light)
        shadow = companion.getchannel("A")
        foreground = Image.alpha_composite(companion, foreground)
    marked = Image.alpha_composite(photo, foreground)
    if capture is not None:
        peak = {"tight-shadow-stack": 166, "emboss-bevel": 110}.get(group, opacity)
        capture(shadow, colour, peak / 255, model, opaque, group != "emboss-bevel")
    return marked, ink, foreground.getchannel("A")


def jpeg_roundtrip(image):
    buffer = BytesIO()
    image.convert("RGB").save(buffer, "JPEG", quality=85, subsampling=2)
    with Image.open(buffer) as encoded:
        return encoded.convert("RGBA")


def uniform_center(photo, center):
    """Find a low-spread, non-white panel near the centre of the product."""
    rgb = np.asarray(photo)[..., :3]
    h, w = rgb.shape[:2]
    cx, cy = center
    candidates = []
    for y in range(max(24, cy - h // 6), min(h - 24, cy + h // 6), 12):
        for x in range(max(62, cx - w // 5), min(w - 62, cx + w // 5), 12):
            patch = rgb[y - 21:y + 21, x - 57:x + 57]
            low, med, high = np.percentile(patch, [5, 50, 95], axis=(0, 1))
            if med.max() < 237 and med.min() > 20:
                candidates.append((float((high - low).max()), abs(x - cx) + abs(y - cy), x, y))
    if not candidates:
        raise ValueError("The uniform case has no opaque non-white panel near its seed.")
    return min(candidates)[2:]


def prepare(root, out, *, oracle_capture=None, safe_path=dev_path):
    root = safe_path(root)
    cases = []
    for group, specs in GROUPS.items():
        for folder, number, x, y in specs:
            path = safe_path(root / "smb" / folder / PHOTO_FILES[folder, number])
            cases.append((group, path, x, y))
    cases.extend(("native", safe_path(root / "stores" / p), .5, .52) for p in STORES)
    receipts = []
    for index, (group, path, fx, fy) in enumerate(cases):
        with Image.open(path) as image:
            photo = ImageOps.exif_transpose(image).convert("RGBA")
        x, y = round(photo.width * fx), round(photo.height * fy)
        if group in ("uniform", "emboss-bevel"):
            x, y = uniform_center(photo, (x, y))
        if group == "native" and photo.width * photo.height < 12_000_000:
            raise ValueError(f"{path.name} is smaller than 12 MP")
        box = ((0, 0, photo.width, photo.height) if group == "native" else
               (max(0, x - 740), max(0, y - 300), min(photo.width, x + 740), min(photo.height, y + 300)))
        tile = photo.crop(box)
        case_id = f"{group}-{index + 1:02}"
        case = out / case_id
        case.mkdir()
        def capture(*metadata):
            oracle_capture(case, *metadata)
        marked, core, truth = plant(tile, group, x - box[0], y - box[1], index,
                                    capture if oracle_capture else None)
        footprint = truth
        if group in JPEG_GROUPS:
            tile, marked = jpeg_roundtrip(tile), jpeg_roundtrip(marked)
            delta = np.max(np.abs(np.asarray(tile, dtype=np.int16) - np.asarray(marked, dtype=np.int16)), axis=2)
            truth = Image.fromarray(np.maximum(np.asarray(truth), delta.astype(np.uint8)))
        for name, pixels in (("clean", tile), ("marked", marked), ("ink", core), ("truth", truth), ("footprint", footprint)):
            pixels.save(case / f"{name}.png")
        receipts.append({"id": case_id, "group": group, "photo": path.name,
                         "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
                         "seedBox": list(core.getbbox()),
                         "nativeSize": list(photo.size), "nativeBox": list(box),
                         "grounding": ("mark-stroke" if group in ("badge", "periodic", "emboss-bevel")
                                       or group == "native" and index % 2 == 1 else "find"),
                         "erodedSam": group != "native" and index % 2 == 1})
    (out / "cases.json").write_text(json.dumps(receipts, indent=2) + "\n")


def raster(path):
    with Image.open(path) as image:
        return np.array(image)


def edge_band(ink, truth):
    band = np.zeros(truth.shape, dtype=bool)
    for opacity in (ink, truth):
        support = opacity > 4
        band |= (ndimage.binary_dilation(support, iterations=2)
                 ^ ndimage.binary_erosion(support, iterations=2))
    return band


def mark_edges(reference, marked, recovered, ink, truth):
    band = edge_band(ink, truth)
    return tuple(np.stack([axis[band] for axis in np.gradient(image - reference, axis=(0, 1))])
                 .astype(np.float64) for image in (marked, recovered))


def ghost_edge_residual(reference, marked, recovered, ink, truth):
    """Measure the fraction of planted edge contrast still present in the residual."""
    template_edges, residual_edges = mark_edges(reference, marked, recovered, ink, truth)
    energy = np.sum(template_edges ** 2)
    if not energy:
        return None
    # Normalize by planted contrast so a faint copy scores lower than the intact mark.
    return float(abs(np.sum(template_edges * residual_edges)) / energy)


def unsigned_ghost_outline(reference, marked, recovered, ink, truth):
    """Project residual RGB gradients onto the planted normals before taking absolute values."""
    template, residual = mark_edges(reference, marked, recovered, ink, truth)
    contributions, weight = unsigned_ghost_contributions(template, residual)
    return float(contributions.sum() / weight) if weight else None


def unsigned_ghost_contributions(template, residual):
    magnitude = np.linalg.norm(template, axis=0)
    projected = np.divide(np.sum(template * residual, axis=0), magnitude,
                          out=np.zeros_like(magnitude), where=magnitude > 0)
    return np.abs(projected), float(magnitude.sum())


def coverage(edit, support):
    return float(edit[support].mean()) if support.any() else None


def metrics(clean, marked, output, ink, truth, edit, admitted=None, envelope=None):
    truth_bbox = Image.fromarray(truth).getbbox()
    x0, y0, x1, y1 = truth_bbox
    near = np.s_[max(0, y0-16):y1+16, max(0, x0-16):x1+16]
    support = truth[near] > 4
    reference = clean[near][..., :3].astype(np.float32)
    recovered = output[near][..., :3].astype(np.float32)
    before = marked[near][..., :3].astype(np.float32)
    error = np.abs(recovered - reference)
    grad = lambda rgb: np.stack([ndimage.sobel(rgb.mean(axis=-1), axis=a) / 4 for a in (0, 1)], axis=-1)
    expected_grad, actual_grad = grad(reference), grad(recovered)
    expected_mag, actual_mag = np.linalg.norm(expected_grad, axis=-1), np.linalg.norm(actual_grad, axis=-1)
    edges = support & (expected_mag >= 18)
    orientation = np.sum(expected_grad * actual_grad, axis=-1) / (expected_mag * actual_mag + 1e-4)
    def outside_max(mask):
        return max(np.max(np.abs(a[~m].astype(np.int16) - b[~m]), initial=0)
                   for a, b, m in zip(np.array_split(output[..., :3], 32), np.array_split(marked[..., :3], 32), np.array_split(mask, 32)))
    outside = outside_max(edit)
    audit_mask = admitted if admitted is not None else envelope
    outside_admitted = outside_max(audit_mask) if audit_mask is not None else outside
    applied = admitted if admitted is not None else edit
    alpha = np.max(np.abs(output[..., 3].astype(np.int16) - marked[..., 3]))
    ink_support = ink[near] > 4
    rim = ndimage.binary_dilation(ink_support, iterations=2) ^ ndimage.binary_erosion(ink_support, iterations=2)
    covered = applied[near]
    ghost, ghost_weight = unsigned_ghost_contributions(*mark_edges(reference, before, recovered, ink[near], truth[near]))
    covered_edge = covered[edge_band(ink[near], truth[near])]
    oracle = np.where(covered[..., None], reference, before)
    marked_pixels = int(applied.sum())
    return {"maskedRgbMae": float(error[support].mean()), "maskedRgbP95": float(np.percentile(error[support], 95)),
            "ghostEdgeResidual": ghost_edge_residual(reference, before, recovered, ink[near], truth[near]),
            "unsignedGhostOutlineRatio": float(ghost.sum() / ghost_weight) if ghost_weight else None,
            "uncoveredGhostOutlineRatio": float(ghost[~covered_edge].sum() / ghost_weight) if ghost_weight else None,
            "coveredGhostOutlineRatio": float(ghost[covered_edge].sum() / ghost_weight) if ghost_weight else None,
            "oracleGhostOutlineRatio": unsigned_ghost_outline(reference, before, oracle, ink[near], truth[near]),
            "uncoveredMaskedRgbMae": float(error[support & ~covered].sum() / (3 * support.sum())),
            "coveredMaskedRgbMae": float(error[support & covered].sum() / (3 * support.sum())),
            "edgeMagnitudeMae": float(np.abs(expected_mag - actual_mag)[edges].mean()) if edges.any() else None,
            "edgeOrientationError": float((1 - np.clip(orientation[edges], 0, 1)).mean()) if edges.any() else None,
            "edgePixels": int(edges.sum()), "maskBloatRatio": float(marked_pixels / support.sum()),
            "coverage": coverage(covered, support),
            "inkRecall": coverage(covered, ink_support),
            "maskPrecision": float((support & covered).sum() / marked_pixels) if marked_pixels else None,
            "shadowCoverage": coverage(covered, support & (ink[near] == 0)),
            "rimCoverage": coverage(covered, rim),
            "collateralCleanMae": float(error[~support].mean()),
            "exteriorAudit": "native-admission" if admitted is not None else "native-envelope" if envelope is not None else "preview",
            "projectedPreviewOutsideMaxDelta": int(max(outside, alpha)),
            "outsideRgbMaxDelta": int(outside_admitted), "alphaMaxDelta": int(alpha),
            "outsideMaxDelta": int(max(outside_admitted, alpha)), "zeroChange": bool(np.array_equal(output, marked))}


def score(out):
    manifest = json.loads((out / "cases.json").read_text())
    methods = json.loads((out / "attempts.json").read_text())
    for case in manifest:
        work = out / case["id"]
        clean, marked, ink, truth = (raster(work / f"{name}.png") for name in ("clean", "marked", "ink", "truth"))
        ground_path = work / "edit.png"
        grounded = raster(ground_path)[..., 0] > 0 if ground_path.exists() else np.zeros(ink.shape, dtype=bool)
        case["methods"] = methods[case["id"]]
        for method, entry in case["methods"].items():
            rendered = raster(work / f"{method}.png") if entry["delivered"] else marked
            mask_path = work / f"{method}-edit.png"
            edit = raster(mask_path)[..., 0] > 0 if entry["delivered"] and mask_path.exists() else grounded
            admitted_path = work / f"{method}-admitted.png"
            admitted = raster(admitted_path)[..., 0] > 0 if entry["delivered"] and admitted_path.exists() else None
            envelope_path = work / f"{method}-envelope.png"
            envelope = raster(envelope_path)[..., 0] > 0 if entry["delivered"] and envelope_path.exists() else None
            entry.update(metrics(clean, marked, rendered, ink, truth, edit, admitted, envelope))
            if not entry["delivered"]:
                entry["zeroChange"] = False  # Record an explicit refusal separately from a silent no-op.
        if case["methods"]["routed"]["delivered"]:
            x0, y0, x1, y1 = Image.fromarray(truth).getbbox()
            near = (max(0, x0-16), max(0, y0-16), min(clean.shape[1], x1+16), min(clean.shape[0], y1+16))
            panels = [Image.open(work / f"{name}.png").crop(near) for name in ("clean", "marked", "routed")]
            w, h = panels[0].size
            sheet = Image.new("RGB", (w, 3 * (h + 18)), "white")
            draw = ImageDraw.Draw(sheet)
            for i, (name, panel) in enumerate(zip(("Clean", "Marked", "Routed"), panels)):
                draw.text((4, i * (h + 18) + 2), name, fill="black")
                sheet.paste(panel, (0, i * (h + 18) + 18))
            sheet.save(work / "native-crops.png")
    (out / "scores.json").write_text(json.dumps(manifest, indent=2) + "\n")
    names = sorted({name for case in manifest for name in case["methods"] if name != "routed"}) + ["routed"]
    print("Group | Method | Delivered | RGB MAE | Edge MAE | Signed ghost | Unsigned ghost | P95 unsigned | Outside violations | "
          "Ink recall | Shadow/bevel recall | Mask precision | Uncovered ghost | Covered ghost | Oracle ghost | Uncovered RGB | Covered RGB")
    def mean_metric(rows, key):
        values = [row[key] for row in rows if row[key] is not None]
        return f"{np.mean(values):.4f}" if values else "—"

    routed_group_ghosts = []
    for group in ("all", *GROUPS, "native"):
        for name in names:
            rows = [r["methods"][name] for r in manifest
                    if name in r["methods"] and (group == "all" or group == r["group"])]
            if not rows:
                continue
            edges = [r["edgeMagnitudeMae"] for r in rows if r["edgeMagnitudeMae"] is not None]
            ghosts = [r["ghostEdgeResidual"] for r in rows if r["ghostEdgeResidual"] is not None]
            unsigned = [r["unsignedGhostOutlineRatio"] for r in rows if r["unsignedGhostOutlineRatio"] is not None]
            if group != "all" and name == "routed" and unsigned:
                routed_group_ghosts.append((float(np.mean(unsigned)), group))
            mae = np.mean([r["maskedRgbMae"] for r in rows])
            coverage_columns = " | ".join(mean_metric(rows, key) for key in (
                "inkRecall", "shadowCoverage", "maskPrecision", "uncoveredGhostOutlineRatio", "coveredGhostOutlineRatio",
                "oracleGhostOutlineRatio", "uncoveredMaskedRgbMae", "coveredMaskedRgbMae"))
            print(f"{group} | {name} | {sum(r['delivered'] for r in rows)}/{len(rows)} | {mae:.3f} | "
                  f"{np.mean(edges) if edges else float('nan'):.3f} | {np.mean(ghosts) if ghosts else float('nan'):.4f} | "
                  f"{np.mean(unsigned) if unsigned else float('nan'):.4f} | "
                  f"{np.percentile(unsigned, 95) if unsigned else float('nan'):.4f} | "
                  f"{sum(r['outsideMaxDelta'] != 0 for r in rows)} | {coverage_columns}")
    if routed_group_ghosts:
        worst, group = max(routed_group_ghosts)
        print(f"Worst routed group unsigned ghost: {worst:.4f} ({group})")


def summarize_sam(out):
    cases = json.loads((out / "sam-metrics.json").read_text())["measurements"]

    def ratios(masks):
        def ratio(numerator, denominator):
            n = sum(m[numerator] for m in masks)
            d = sum(m[denominator] for m in masks)
            return f"{100 * n / d:.1f}%" if d else "—"
        return " | ".join((ratio("inkHit", "ink"), ratio("companionHit", "companion"),
                           ratio("footprintHit", "mask")))

    print("Group | Cases | SAM ink | Shadow/bevel | Precision | Eroded ink | Shadow/bevel | Precision | "
          "SAM empty | SAM 1–239 px | Eroded empty | Eroded 1–239 px | Erosion used in prior run")
    for group in (*GROUPS, "native", "all"):
        rows = [case for case in cases if group == "all" or case["group"] == group]
        real = [case["union"] for case in rows]
        simulated = [case["simulated"] for case in rows]
        empty = lambda masks: sum(mask["mask"] == 0 for mask in masks)
        sparse = lambda masks: sum(0 < mask["mask"] <= 239 for mask in masks)
        print(f"{group} | {len(rows)} | {ratios(real)} | {ratios(simulated)} | "
              f"{empty(real)} | {sparse(real)} | {empty(simulated)} | {sparse(simulated)} | "
              f"{sum(row['simulatedEnabled'] for row in rows)}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("phase", choices=("prepare", "score", "sam-summary"))
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--photo-root", type=Path)
    parser.add_argument("--physics-v2", action="store_true", help="Use the separate vendor-JPEG physics bank.")
    args = parser.parse_args()
    if args.physics_v2 and args.phase == "prepare":
        from removalPhysicsV2 import prepare as prepare_v2
        prepare_v2(args.photo_root, args.out, STORES)
    elif args.physics_v2 and args.phase == "score":
        from scoreRemovalPhysicsV2 import score as score_v2
        score_v2(args.out)
    elif args.phase == "prepare":
        prepare(args.photo_root, args.out)
    elif args.phase == "score":
        score(args.out)
    else:
        summarize_sam(args.out)
