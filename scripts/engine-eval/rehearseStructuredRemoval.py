"""Plant reproducible marks and score native-pixel recovery using development photos."""
import argparse
import hashlib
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
}
STORES = (
    "eatfishwife.com/albacore-tuna-with-soy-ginger-1-pack-1.jpg",
    "eatfishwife.com/fishwife-fish-knife-1.jpg",
    "www.studioneat.com/adapter-d1-1.jpg",
    "www.studioneat.com/adapter-d1-2.jpg",
)


def dev_path(path):
    def require_dev(candidate):
        if any(re.fullmatch(r"held[-_]?out|holdout(?:[-_]?fixtures)?", p, re.I) for p in candidate.parts):
            raise ValueError("The rehearsal requires a development photo path.")
        return candidate

    require_dev(path.absolute())
    return require_dev(path.resolve(strict=True))


def plant(photo, group, x, y, index):
    ink = Image.new("L", photo.size)
    draw = ImageDraw.Draw(ink)
    opaque = group in ("badge", "periodic") or group == "native" and index % 2 == 1
    opacity = 255 if opaque else 144 + index % 4 * 12
    if opaque:
        draw.rounded_rectangle((x - 44, y - 23, x + 44, y + 23), radius=7, fill=opacity)
    else:
        message = "NEW STOCK  •  SHOP COLLECTION" if group == "wide" else "NEW STOCK"
        font = ImageFont.load_default(size=48 if group == "wide" else (18 if group == "uniform" else 34))
        draw.text((x, y), message, font=font, anchor="mm", fill=opacity)
    foreground = Image.new("RGBA", photo.size, (223, 29, 44))
    foreground.putalpha(ink)
    if opaque:
        ImageDraw.Draw(foreground).text((x, y), "SALE", font=ImageFont.load_default(size=18),
                                        anchor="mm", fill=(255, 249, 245, 255))
    if group in ("shadow", "wide"):
        offset = 5 + index % 4
        shadow_alpha = ndimage.shift(np.asarray(ink), (offset, offset), order=0) * (0.55 if group == "shadow" else .35)
        shadow = Image.new("RGBA", photo.size, (15, 11, 12))
        shadow.putalpha(Image.fromarray(np.rint(ndimage.gaussian_filter(shadow_alpha, 1.25)).astype(np.uint8)))
        foreground = Image.alpha_composite(shadow, foreground)
    marked = Image.alpha_composite(photo, foreground)
    return marked, ink, foreground.getchannel("A")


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


def prepare(root, out):
    root = dev_path(root)
    cases = []
    for group, specs in GROUPS.items():
        for folder, number, x, y in specs:
            path, = sorted(dev_path(root / "smb" / folder).glob(f"{number:02d}-*"))
            cases.append((group, dev_path(path), x, y))
    cases.extend(("native", dev_path(root / "stores" / p), .5, .52) for p in STORES)
    receipts = []
    for index, (group, path, fx, fy) in enumerate(cases):
        with Image.open(path) as image:
            photo = ImageOps.exif_transpose(image).convert("RGBA")
        x, y = round(photo.width * fx), round(photo.height * fy)
        if group == "uniform":
            x, y = uniform_center(photo, (x, y))
        if group == "native" and photo.width * photo.height < 12_000_000:
            raise ValueError(f"{path.name} is smaller than 12 MP")
        # Native pixels stay 1:1. Large inputs use a bounded central work window.
        box = (max(0, x - 740), max(0, y - 300), min(photo.width, x + 740), min(photo.height, y + 300))
        tile = photo.crop(box)
        marked, core, truth = plant(tile, group, x - box[0], y - box[1], index)
        case_id = f"{group}-{index + 1:02}"
        case = out / case_id
        case.mkdir()
        for name, pixels in (("clean", tile), ("marked", marked), ("ink", core), ("truth", truth)):
            pixels.save(case / f"{name}.png")
        receipts.append({"id": case_id, "group": group, "photo": path.name,
                         "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
                         "nativeSize": list(photo.size), "nativeBox": list(box),
                         "opaque": group in ("badge", "periodic") or group == "native" and index % 2 == 1})
    (out / "cases.json").write_text(json.dumps(receipts, indent=2) + "\n")


def raster(path):
    with Image.open(path) as image:
        return np.array(image)


def ghost_edge_residual(reference, marked, recovered, ink, truth):
    """Measure the fraction of planted edge contrast still present in the residual."""
    band = np.zeros(truth.shape, dtype=bool)
    for opacity in (ink, truth):
        support = opacity > 4
        band |= (ndimage.binary_dilation(support, iterations=2)
                 ^ ndimage.binary_erosion(support, iterations=2))
    template = np.gradient(marked - reference, axis=(0, 1))
    residual = np.gradient(recovered - reference, axis=(0, 1))
    template_edges = np.stack([axis[band] for axis in template]).astype(np.float64)
    residual_edges = np.stack([axis[band] for axis in residual]).astype(np.float64)
    energy = np.sum(template_edges ** 2)
    if not energy:
        return None
    # Normalize by planted contrast so a faint copy scores lower than the intact mark.
    return float(abs(np.sum(template_edges * residual_edges)) / energy)


def metrics(clean, marked, output, ink, truth, edit):
    truth_bbox = Image.fromarray(truth).getbbox()
    x0, y0, x1, y1 = truth_bbox
    near = np.s_[max(0, y0-16):y1+16, max(0, x0-16):x1+16]
    support = truth[near] > 4
    reference = clean[near][..., :3].astype(np.float32)
    recovered = output[near][..., :3].astype(np.float32)
    error = np.abs(recovered - reference)
    grad = lambda rgb: np.stack([ndimage.sobel(rgb.mean(axis=-1), axis=a) / 4 for a in (0, 1)], axis=-1)
    expected_grad, actual_grad = grad(reference), grad(recovered)
    expected_mag, actual_mag = np.linalg.norm(expected_grad, axis=-1), np.linalg.norm(actual_grad, axis=-1)
    edges = support & (expected_mag >= 18)
    orientation = np.sum(expected_grad * actual_grad, axis=-1) / (expected_mag * actual_mag + 1e-4)
    outside = np.max(np.abs(output[~edit].astype(np.int16) - marked[~edit]), initial=0)
    alpha = np.max(np.abs(output[..., 3].astype(np.int16) - marked[..., 3]))
    return {"maskedRgbMae": float(error[support].mean()), "maskedRgbP95": float(np.percentile(error[support], 95)),
            "ghostEdgeResidual": ghost_edge_residual(reference, marked[near][..., :3].astype(np.float32),
                                                      recovered, ink[near], truth[near]),
            "edgeMagnitudeMae": float(np.abs(expected_mag - actual_mag)[edges].mean()) if edges.any() else None,
            "edgeOrientationError": float((1 - np.clip(orientation[edges], 0, 1)).mean()) if edges.any() else None,
            "edgePixels": int(edges.sum()), "maskBloatRatio": float(edit.sum() / support.sum()),
            "coverage": float(edit[near][support].mean()),
            "collateralCleanMae": float(error[~support].mean()),
            "outsideMaxDelta": int(max(outside, alpha)), "zeroChange": bool(np.array_equal(output, marked))}


def score(out):
    manifest = json.loads((out / "cases.json").read_text())
    methods = json.loads((out / "attempts.json").read_text())
    for case in manifest:
        work = out / case["id"]
        clean, marked, ink, truth = (raster(work / f"{name}.png") for name in ("clean", "marked", "ink", "truth"))
        edit = raster(work / "edit.png")[..., 0] > 0
        case["methods"] = methods[case["id"]]
        for method, entry in case["methods"].items():
            rendered = raster(work / f"{method}.png") if entry["delivered"] else marked
            entry.update(metrics(clean, marked, rendered, ink, truth, edit))
            if not entry["delivered"]:
                entry["zeroChange"] = False  # Record an explicit refusal separately from a silent no-op.
        if (work / "routed.png").exists():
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
    names = manifest[0]["methods"]
    print("Group | Method | Delivered | RGB MAE | Edge magnitude MAE | Ghost edge residual | Outside violations")
    for group in ("all", *GROUPS, "native"):
        for name in names:
            rows = [r["methods"][name] for r in manifest if group == "all" or group == r["group"]]
            edges = [r["edgeMagnitudeMae"] for r in rows if r["edgeMagnitudeMae"] is not None]
            ghosts = [r["ghostEdgeResidual"] for r in rows if r["ghostEdgeResidual"] is not None]
            mae = np.mean([r["maskedRgbMae"] for r in rows])
            print(f"{group} | {name} | {sum(r['delivered'] for r in rows)}/{len(rows)} | {mae:.3f} | "
                  f"{np.mean(edges) if edges else float('nan'):.3f} | {np.mean(ghosts) if ghosts else float('nan'):.4f} | "
                  f"{sum(r['outsideMaxDelta'] != 0 for r in rows)}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("phase", choices=("prepare", "score"))
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--photo-root", type=Path)
    args = parser.parse_args()
    if args.phase == "prepare":
        prepare(args.photo_root, args.out)
    else:
        score(args.out)
