"""Score the v2 bank against exact counterfactual clean and encoded mark support."""
import json

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

from removalPhysicsV2 import dev_path, sha256

LUMA = np.array([.299, .587, .114], dtype=np.float32)


def raster(path):
    with Image.open(dev_path(path)) as image:
        return np.array(image)


def mean(array):
    return float(np.mean(array)) if array.size else None


def exactness(marked, output, truth, admitted):
    outside_mark = outside_admitted = outside_alpha = total = 0
    for y in range(0, len(truth), 128):
        band = slice(y, y + 128)
        different = np.any(marked[band] != output[band], axis=2)
        no_effect = truth[band] == 0
        outside_mark += int(np.count_nonzero(different & no_effect))
        total += int(np.count_nonzero(no_effect))
        if admitted is not None:
            outside_admitted += int(np.count_nonzero(different & ~admitted[band]))
        outside_alpha += int(np.count_nonzero(marked[band, :, 3] != output[band, :, 3]))
    return {"outsideMarkPixelsChanged": outside_mark, "outsideMarkPixels": total,
            "outsideMarkExact": 1 - outside_mark / total, "outsideAuthorizedPixelsChanged": outside_admitted,
            "alphaPixelsChanged": outside_alpha}


def pixels_metrics(clean, original, marked, output, ink, shadow, truth, admitted):
    from rehearseStructuredRemoval import unsigned_ghost_outline

    exterior = exactness(marked, output, truth, admitted)
    x0, y0, x1, y1 = Image.fromarray(np.maximum(truth, np.maximum(ink, shadow))).getbbox()
    region = np.s_[max(0, y0 - 20):y1 + 20, max(0, x0 - 20):x1 + 20]
    clean, original, marked, output = (im[region][..., :3].astype(np.float32) for im in (clean, original, marked, output))
    placed_ink, placed_shadow = ink[region] > 0, shadow[region] > 0
    shadow_only = placed_shadow & ~placed_ink
    shadow_visible = (shadow[region] > 4) & ~placed_ink
    error = np.abs(output - clean)
    resistant_ink = np.max(np.abs(marked - clean), axis=2) >= 8
    dark_ink = (clean @ LUMA < 95) & placed_ink & resistant_ink
    unchanged = np.all(marked == output, axis=2)
    distance = ndimage.distance_transform_edt(~placed_ink)
    misses = ~admitted[region] if admitted is not None else unchanged
    core_neighbours = ndimage.binary_dilation(dark_ink & misses, iterations=2)
    residual = (output - clean) @ LUMA
    tail = shadow_visible & (distance >= 5) & (distance <= 15)
    tail_residue = -residual[tail]
    rim = (distance <= 3) & ~ndimage.binary_erosion(placed_ink, iterations=3) & (truth[region] > 4)
    luma_energy = np.sum(residual[placed_ink | placed_shadow] ** 2)
    rb_energy = np.sum(((output - clean)[placed_ink | placed_shadow] - residual[placed_ink | placed_shadow, None]) ** 2)
    return {**exterior, "inkRgbMae": mean(error[placed_ink]), "shadowRgbMae": mean(error[shadow_only]),
            "inkOriginalRgbMae": mean(np.abs(output - original)[placed_ink]),
            "shadowOriginalRgbMae": mean(np.abs(output - original)[shadow_only]),
            "inkCodecFloorRgbMae": mean(np.abs(clean - original)[placed_ink]),
            "shadowCodecFloorRgbMae": mean(np.abs(clean - original)[shadow_only]),
            "originalInkRgbMae": mean(np.abs(marked - clean)[placed_ink]),
            "shadowCoverage": mean(admitted[region][shadow_visible]) if admitted is not None else None,
            "unsignedGhostOutlineRatio": unsigned_ghost_outline(clean, marked, output, ink[region],
                                                               np.maximum(truth[region], shadow[region])),
            "darkInkPixels": int(dark_ink.sum()), "darkInkUnchangedFraction": mean(unchanged[dark_ink]),
            "darkInkUnadmittedFraction": mean(misses[dark_ink]) if admitted is not None else None,
            "darkHoleEdgePixels": int(np.count_nonzero(core_neighbours & dark_ink & ~misses)),
            "shadowTailPixels": int(tail.sum()), "shadowTailDarkResidue": mean(tail_residue),
            "brightRimP95": float(np.percentile(residual[rim], 95)) if rim.any() else None,
            "residualLumaFraction": float(luma_energy / (luma_energy + rb_energy / 3)) if luma_energy + rb_energy else None}


def read_mask(path, name):
    return raster(path / f"{name}.png")[..., 0] > 0


def score_case(path, case, attempt):
    for name, expected in case["artifactSha256"].items():
        if sha256(path / f"{name}.png") != expected:
            raise ValueError(f"{case['id']} {name} differs from its prepared digest.")
    clean, original, marked, ink, shadow, truth = (
        raster(path / f"{name}.png") for name in ("clean", "clean-original", "marked", "ink", "shadow", "truth"))
    admitted = np.zeros(truth.shape, dtype=bool)
    audit = "no-draft"
    output = marked
    if attempt["delivered"]:
        output = raster(path / "routed.png")
        admitted = read_mask(path, "routed-edit")
        native_admission = dev_path(path / "routed-admitted.png", exists=False)
        native_envelope = dev_path(path / "routed-envelope.png", exists=False)
        if native_admission.is_file():
            admitted, audit = read_mask(path, "routed-admitted"), "native-admission"
        elif native_envelope.is_file():
            audit = "native-envelope"
        else:
            audit = "preview-grid"
    envelope = read_mask(path, "routed-envelope") if audit == "native-envelope" else admitted
    result = {**case, **attempt, **pixels_metrics(clean, original, marked, output, ink, shadow, truth, envelope),
              "audit": audit}
    if audit == "native-envelope":
        result["shadowCoverage"] = mean(admitted[(shadow > 4) & (ink == 0)])
    if attempt["delivered"]:
        x0, y0, x1, y1 = Image.fromarray(truth).getbbox()
        box = (max(0, x0 - 20), max(0, y0 - 20), min(truth.shape[1], x1 + 20), min(truth.shape[0], y1 + 20))
        panels = [Image.fromarray(image).crop(box).convert("RGB") for image in (clean, marked, output)]
        w, h = panels[0].size
        sheet = Image.new("RGB", (w, 3 * (h + 18)), "white")
        for index, (label, panel) in enumerate(zip(("Clean", "Marked", "Routed"), panels)):
            y = index * (h + 18)
            ImageDraw.Draw(sheet).text((5, y + 2), label, fill="black")
            sheet.paste(panel, (0, y + 18))
        sheet.save(dev_path(path / "native-crops.png", exists=False))
    return result


def score(out):
    out = dev_path(out)
    manifest = json.loads(dev_path(out / "cases.json").read_text())
    attempts = json.loads(dev_path(out / "attempts.json").read_text())
    if len(attempts) != len(manifest) or set(attempts) != {item["id"] for item in manifest}:
        raise ValueError("Missing or unexpected physics-v2 attempts.")
    rows = [score_case(out / item["id"], item, attempts[item["id"]]["routed"]) for item in manifest]
    dev_path(out / "scores.json", exists=False).write_text(json.dumps(rows, indent=2) + "\n")
    keys = ("inkRgbMae", "shadowRgbMae", "outsideMarkExact", "unsignedGhostOutlineRatio", "shadowCoverage")
    report = ["Family / route | Delivered | Ink RGB MAE | Shadow-only RGB MAE | Outside-mark exact | Unsigned ghost | Shadow coverage"]
    selectors = [("all", rows)]
    for family in dict.fromkeys(r["group"] for r in rows):
        group = [r for r in rows if r["group"] == family]
        selectors.append((family, group))
        for route in dict.fromkeys(row["grounding"] for row in group):
            selectors.append((f"{family} / {route}", [r for r in group if r["grounding"] == route]))
    for label, group in selectors:
        metrics = [mean(np.array([r[key] for r in group if r[key] is not None])) for key in keys]
        figures = " | ".join("—" if value is None else f"{value:.6f}" for value in metrics)
        report.append(f"{label} | {sum(r['delivered'] for r in group)}/{len(group)} | {figures}")
    print("\n".join(report))
    dev_path(out / "summary.txt", exists=False).write_text("\n".join(report) + "\n")
    violations = [r["id"] for r in rows if r["outsideAuthorizedPixelsChanged"] or r["alphaPixelsChanged"]
                  or r.get("outsidePreviewPixelsChanged")]
    if violations:
        raise ValueError(f"Unauthorized pixel changes: {', '.join(violations)}")
