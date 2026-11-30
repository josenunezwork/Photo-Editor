"""Compare prepared v1/v2 inputs with the saved physics audit and main's routed v2 drafts."""
import argparse
import json
import math
from pathlib import Path

import numpy as np
from scipy import ndimage, optimize, special

from removalPhysicsV2 import dev_path, sha256
from scoreRemovalPhysicsV2 import pixels_metrics, raster

YCBCR = np.array([[.299, .587, .114], [-.168736, -.331264, .5], [.5, -.418688, -.081312]])
SAVED = {
    "T3": "T3-mailbox-text-02__r1",
    "T4": "T4-mailbox-text-04__r1",
    "T5": "T5-mailbox-text-39__r1",
    "R12": "R12-see-through-inventory-caption__r1",
}


def read_json(path):
    return json.loads(dev_path(path).read_text())


def fit_width(distance, pixels):
    a, b = (np.median(pixels[side]) for side in (distance < -2.5, distance > 2.5))
    if abs(a - b) < 3:
        return None

    def residual(params):
        low, high, at, sigma = params
        return low + (high - low) * .5 * (1 + special.erf((distance - at) / (math.sqrt(2) * sigma))) - pixels

    fit = optimize.least_squares(residual, [a, b, 0, .8],
                                 bounds=([-300, -300, -2.5, .08], [300, 300, 2.5, 5]),
                                 loss="soft_l1", f_scale=2)
    r2 = 1 - np.sum(fit.fun ** 2) / max(np.sum((pixels - pixels.mean()) ** 2), 1e-9)
    return {"px10to90": float(2.563103 * fit.x[3]), "r2": float(r2)}


def edge_widths(marked, clean, ink, primary, shadow_direction=None):
    """Fit the same error-function edge model on locally straight, flat-substrate glyph edges."""
    ys, xs = np.nonzero(ink)
    y0, x0, y1, x1 = max(0, ys.min() - 12), max(0, xs.min() - 12), ys.max() + 13, xs.max() + 13
    region = np.s_[y0:y1, x0:x1]
    samples = marked[region][..., :3] @ YCBCR.T
    background = clean[region][..., :3] @ YCBCR[0]
    glyph = ink[region] >= ink.max() * .55
    core = ndimage.binary_erosion(glyph, iterations=2)
    far = ~ndimage.binary_dilation(glyph, iterations=3)
    contour = glyph ^ ndimage.binary_erosion(glyph)
    py, px = np.nonzero(contour)
    select = slice(None, None, max(1, len(py) // 1100))
    yy, xx = np.mgrid[-6:7, -6:7]
    normal_samples, channel_samples = [], []
    for y, x in zip(py[select], px[select]):
        if not (6 <= y < glyph.shape[0] - 6 and 6 <= x < glyph.shape[1] - 6):
            continue
        patch = np.s_[y-6:y+7, x-6:x+7]
        inside, outside = core[patch], far[patch]
        if np.count_nonzero(inside) < 8 or np.count_nonzero(outside) < 10 or background[patch].std() > 3.5:
            continue
        signal = samples[patch]
        outer, inner = np.median(signal[outside], axis=0), np.median(signal[inside], axis=0)
        amplitude = inner - outer
        if abs(amplitude[primary]) < 12 or abs(amplitude[0]) < 8:
            continue
        chroma = signal[..., primary] * np.sign(amplitude[primary])
        smooth = ndimage.gaussian_filter(chroma, 1.1)
        ny, nx = smooth[7, 6] - smooth[5, 6], smooth[6, 7] - smooth[6, 5]
        norm = math.hypot(ny, nx)
        if norm < 4:
            continue
        ny, nx = ny / norm, nx / norm
        if shadow_direction is not None and np.dot((-ny, -nx), shadow_direction) / np.linalg.norm(shadow_direction) > -.25:
            continue
        distance, tangent = yy * ny + xx * nx, xx * ny - yy * nx
        midpoint = (inner[primary] + outer[primary]) / 2 * np.sign(amplitude[primary])
        difference = np.abs(chroma - midpoint)
        near = (difference < .30 * abs(amplitude[primary])) & (np.abs(tangent) <= 4.5)
        if np.count_nonzero(near) < 5:
            continue
        weights = 1 / np.maximum(difference[near], .5)
        matrix = np.column_stack((tangent[near], np.ones(near.sum())))
        slope, center = np.linalg.lstsq(matrix * weights[:, None], distance[near] * weights, rcond=None)[0]
        if abs(slope) > .35 or np.average((distance[near] - matrix @ [slope, center]) ** 2, weights=weights) > .45:
            continue
        distance = (distance - slope * tangent - center) / math.hypot(1, slope)
        keep = (np.abs(distance) <= 5) & (np.abs(tangent) <= 4)
        normal_samples.append(distance[keep])
        channel_samples.append((signal[keep] - outer) * np.sign(amplitude))
    if not normal_samples:
        return {"patches": 0}
    distance, samples = np.concatenate(normal_samples), np.concatenate(channel_samples)
    return {"patches": len(normal_samples), **{name: fit_width(distance, samples[:, i]) for i, name in enumerate(("Y", "Cb", "Cr"))}}


def shadow_profile(ink, shadow, scale):
    ink = ink > 4
    outside = (shadow > 4) & ~ink
    if not outside.any():
        return None
    distance = ndimage.distance_transform_edt(~ink)[outside] / scale
    opacity = shadow[outside] / 255
    core = ndimage.binary_erosion(ink, iterations=2)
    collar = ndimage.binary_dilation(ink, iterations=2)
    return {"p90DistancePx": float(np.percentile(distance, 90)), "maxDistancePx": float(distance.max()),
            "peakOpacity": float(opacity.max()), "collarCoverage": float(collar[outside].mean()),
            "peakCoreOpacity": float(shadow[core].max(initial=0) / 255),
            "meanOpacityByDistance": [float(opacity[(distance >= lo) & (distance < hi)].mean())
                                      if np.any((distance >= lo) & (distance < hi)) else None
                                      for lo, hi in ((0, 2), (2, 5), (5, 10), (10, 15), (15, 20))]}


def comparison(args):
    v1, v2, registered, audited, live = map(dev_path, (args.v1, args.v2, args.registered, args.audit, args.live))
    first_audit = read_json(audited / "exp2_results.json")
    fixed_audit = read_json(audited / "exp2_fixed_results.json")
    shadow_audit = read_json(audited / "exp3_results.json")
    legacy_audit = read_json(audited / "exp5_replay_results.json")
    measured = {}
    for name, run in SAVED.items():
        source = live / run / "source.png"
        measured[name] = {"sourceSha256": sha256(source), "draftSha256": sha256(live / run / "result.png")}
    measured["T3"].update(edges=first_audit["edge_widths"]["T3_unshadowed_white"],
                          shadow=shadow_audit["shadow_space_and_shade_comparison"],
                          residue=fixed_audit["verified_residual_energy"]["T3_delivered_C_p1_r1"])
    for name in ("T4", "T5"):
        measured[name]["edges"] = fixed_audit["metal_edge_widths"][f"{name}_metal"]
    measured["T4"]["residue"] = fixed_audit["verified_residual_energy"]["T4_delivered_C_p1_r1_78k_SAM_holes"]
    measured["R12"]["edges"] = fixed_audit["metal_edge_widths"]["R12_planted_png_metal"]

    widths, profiles, legacy_residue = {}, {}, {}
    for row in read_json(v1 / "cases.json"):
        if row["group"] not in ("shadow", "diagonal-multi-surface"):
            continue
        case = v1 / row["id"]
        clean, marked, ink = (raster(case / f"{name}.png") for name in ("clean", "marked", "ink"))
        is_shadow = row["group"] == "shadow"
        widths[row["id"]] = edge_widths(marked, clean, ink, 2, (1, 1) if is_shadow else None)
        recovered = raster(case / "routed.png")
        footprint = raster(case / "footprint.png")
        companion = np.where(ink == 0, footprint, 0) if is_shadow else np.zeros_like(ink)
        legacy_residue[row["id"]] = pixels_metrics(clean, clean, marked, recovered, ink,
                                                     companion, raster(case / "truth.png"), None)
    case = registered / "R12-see-through-inventory-caption"
    marked, ink = raster(case / "marked.png"), raster(case / "truth-mask.png")
    original = raster(v2 / "v2-r12-see-through-inventory-caption" / "clean-original.png")
    widths["R12-v1"] = edge_widths(marked, original, ink, 1)
    source, draft = (raster(live / SAVED["R12"] / f"{name}.png") for name in ("source", "result"))
    # The archival R12 is itself planted and is aligned to the registered clean source.
    if not np.array_equal(source, marked):
        raise ValueError("The saved R12 source differs from the registered uncompressed replay.")
    r12_error = np.abs(draft[..., :3].astype(np.int16) - original[..., :3])
    measured["R12"]["exactInkRgbMae"] = float(r12_error[ink > 0].mean())
    for row in read_json(v2 / "cases.json"):
        if row["grounding"] != "find" or row["group"] == "native":
            continue
        case = v2 / row["id"]
        clean, marked, ink, shadow = (raster(case / f"{name}.png") for name in ("clean", "marked", "ink", "shadow"))
        model = row["shadowModel"]
        widths[row["id"]] = edge_widths(marked, clean, ink, 1 if "r12-" in row["id"] else 2, model[:2] if model else None)
        if model:
            profiles[row["id"]] = shadow_profile(ink, shadow, 1)
    output = {"saved": measured, "edgeWidths": widths, "v1Shadow": legacy_audit["groups"], "v2Shadow": profiles, "v1Residue": legacy_residue}
    dev_path(args.out, exists=False).write_text(json.dumps(output, indent=2) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for option in ("v1", "v2", "registered", "audit", "live", "out"):
        parser.add_argument(f"--{option}", type=Path, required=True)
    comparison(parser.parse_args())
