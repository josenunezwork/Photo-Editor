"""Compare prepared v1/v2 inputs with the saved physics audit and main's routed v2 drafts."""
import argparse
import json
import math
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage, optimize, special

from removalPhysicsV2 import TERRACOTTA, TEXT_COLOURS, dev_path, jpeg, sha256, vendor_jpeg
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
    tails = [pixels[distance < -2.5], pixels[distance > 2.5]]
    if min(map(len, tails)) < 3:
        return None
    a, b = map(np.median, tails)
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
    """Fit locally straight planted edges using the exact glyph mask and clean raster."""
    ys, xs = np.nonzero(ink)
    region = np.s_[max(0, ys.min() - 12):ys.max() + 13, max(0, xs.min() - 12):xs.max() + 13]
    reference = clean[region][..., :3].astype(np.float32)
    signal = (marked[region][..., :3] - reference) @ YCBCR.T
    alpha = ink[region].astype(np.float32) / ink.max()
    coverage = ndimage.gaussian_filter(alpha, .65)
    dy, dx = np.gradient(coverage)
    py, px = np.nonzero((coverage >= .5) ^ ndimage.binary_erosion(coverage >= .5))
    select = slice(None, None, max(1, len(py) // 1400))
    yy, xx = np.mgrid[-6:7, -6:7]
    distances, channels = [], []
    for y, x in zip(py[select], px[select]):
        if not (6 <= y < alpha.shape[0] - 6 and 6 <= x < alpha.shape[1] - 6):
            continue
        norm = math.hypot(dy[y, x], dx[y, x])
        if norm < .17:
            continue
        ny, nx = dy[y, x] / norm, dx[y, x] / norm
        if shadow_direction is not None and np.dot((-ny, -nx), shadow_direction) / np.linalg.norm(shadow_direction) > -.25:
            continue
        distance = yy * ny + xx * nx - (.5 - coverage[y, x]) / norm
        tangent = xx * ny - yy * nx
        patch = np.s_[y-6:y+7, x-6:x+7]
        support = alpha[patch]
        local = np.abs(tangent) <= 2.8
        inner = local & (distance >= 2.5) & (distance <= 4.2)
        outer = local & (distance <= -2.5) & (distance >= -5)
        if support[inner].size < 5 or support[outer].size < 7:
            continue
        if support[inner].mean() < .86 or support[outer].mean() > .10:
            continue
        edge = local & (np.abs(distance) <= 1.5)
        if np.abs(support[edge] - np.clip(distance[edge] + .5, 0, 1)).mean() > .21:
            continue
        patch_signal = signal[patch]
        base, peak = np.median(patch_signal[outer], axis=0), np.median(patch_signal[inner], axis=0)
        amplitude = peak - base
        if abs(amplitude[primary]) < 9 or abs(amplitude[0]) < 5:
            continue
        keep = local & (distance >= -5) & (distance <= 4.2)
        distances.append(distance[keep])
        channels.append((patch_signal[keep] - base) * np.sign(amplitude))
    if not distances:
        return {"patches": 0}
    distance, samples = np.concatenate(distances), np.concatenate(channels)
    return {"patches": len(distances), **{name: fit_width(distance, samples[:, i]) for i, name in enumerate(("Y", "Cb", "Cr"))}}


def codec_edge_control():
    # Known subpixel geometry prevents antialiasing and JPEG phase from moving the reference edge.
    y, x = np.mgrid[:240, :240]
    distance = (x - 120 + .16 * (y - 120)) / math.hypot(1, .16)
    coverage = np.clip(distance + .5, 0, 1) * .65
    centre = (np.abs(distance) <= 6) & (y >= 16) & (y < 224)
    results = {}
    for tone in (55, 176, 255):
        rgb = np.rint(tone * (1 - coverage[..., None]) + np.asarray(TERRACOTTA) * coverage[..., None])
        uncompressed = Image.fromarray(rgb.astype(np.uint8), "RGB").convert("RGBA")
        generations = {"uncompressed": uncompressed, "v1-single-420": jpeg(uncompressed, 85, 2),
                       "v2-420-444": vendor_jpeg(uncompressed)}
        fits = {}
        for name, image in generations.items():
            pixels = np.asarray(image)[centre, :3] @ YCBCR.T
            fits[name] = {channel: fit_width(distance[centre], pixels[:, i]) for i, channel in enumerate(("Y", "Cb", "Cr"))}
        results[str(tone)] = fits
    return results


def shadow_profile(ink, shadow, scale):
    core = ndimage.binary_erosion(ink == ink.max())
    ink = ink > 4
    outside = (shadow > 4) & ~ink
    if not outside.any():
        return None
    distance = ndimage.distance_transform_edt(~ink)[outside] / scale
    opacity = shadow[outside] / 255
    collar = ndimage.binary_dilation(ink, iterations=2)
    return {"p90DistancePx": float(np.percentile(distance, 90)), "maxDistancePx": float(distance.max()),
            "peakOpacity": float(opacity.max()), "collarCoverage": float(collar[outside].mean()),
            "peakCoreOpacity": float(shadow[core].max(initial=0) / 255),
            "meanOpacityByDistance": [float(opacity[(distance >= lo) & (distance < hi)].mean())
                                      if np.any((distance >= lo) & (distance < hi)) else None
                                      for lo, hi in ((0, 2), (2, 5), (5, 10), (10, 15), (15, 20))]}


def publication_controls(v2, manifest):
    """Isolate coverage losses by replaying the same draft under a narrower write limit."""
    rows = {}
    for row in manifest:
        shadow_case = row["group"] == "shadow" and row["grounding"] == "mark-stroke"
        dark_case = row["group"] == "diagonal" and row["grounding"] == "find"
        if not (shadow_case or dark_case):
            continue
        case = v2 / row["id"]
        clean, marked, ink, shadow, truth, draft, mask = (
            raster(case / f"{name}.png")
            for name in ("clean", "marked", "ink", "shadow", "truth", "routed", "routed-edit"))
        admitted = mask[..., 0] > 0
        if shadow_case:
            variant = "two-pixel-ink-collar"
            limit = ndimage.binary_dilation(ink > 4, iterations=2)
        else:
            variant = "closed-gap-over-dark-strokes"
            dark = (clean[..., :3] @ YCBCR[0] < 95) & (ink > 4)
            _, x = np.nonzero(dark)
            if not len(x):
                continue
            left, right = np.percentile(x, [35, 65])
            gap = dark & (np.arange(ink.shape[1]) >= left) & (np.arange(ink.shape[1]) <= right)
            limit = ~ndimage.binary_dilation(gap, iterations=2)
        restricted = admitted & limit
        result = np.where(restricted[..., None], draft, marked)
        rows[row["id"]] = {"control": variant,
                           "draft": pixels_metrics(clean, clean, marked, draft, ink, shadow, truth, admitted),
                           "restricted": pixels_metrics(clean, clean, marked, result, ink, shadow, truth, restricted)}
    return rows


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

    widths, profiles, legacy_residue, shadow_edge_controls = {}, {}, {}, {}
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
    manifest = read_json(v2 / "cases.json")
    for row in manifest:
        if row["grounding"] != "find" or row["group"] == "native":
            continue
        case = v2 / row["id"]
        clean, marked, ink, shadow = (raster(case / f"{name}.png") for name in ("clean", "marked", "ink", "shadow"))
        model = row["shadowModel"]
        widths[row["id"]] = edge_widths(marked, clean, ink, 1 if "r12-" in row["id"] else 2, model[:2] if model else None)
        if model:
            profile = shadow_profile(ink, shadow, 1)
            clean_luma, marked_luma = (array[..., :3].mean(axis=2) for array in (clean, marked))
            drop = clean_luma - marked_luma
            exposed = (ink == 0) & (shadow > 4) & (drop >= 4)
            profile["visibleOpacityP98"] = float(np.percentile(drop[exposed] / np.maximum(clean_luma[exposed], 20), 98))
            profiles[row["id"]] = profile
            pristine = Image.fromarray(raster(case / "clean-original.png"))
            colour = TEXT_COLOURS[int(row["id"].split("-")[2]) - 1]
            layer = Image.new("RGBA", pristine.size, colour)
            layer.putalpha(Image.fromarray(ink))
            unshadowed = vendor_jpeg(Image.alpha_composite(pristine, layer))
            shadow_edge_controls[row["id"]] = edge_widths(np.asarray(unshadowed), clean, ink, 2, model[:2])
    output = {"saved": measured, "edgeWidths": widths, "v1Shadow": legacy_audit["groups"], "v2Shadow": profiles, "v1Residue": legacy_residue,
              "codecEdgeControl": codec_edge_control(), "shadowEdgeControls": shadow_edge_controls,
              "publicationControls": publication_controls(v2, manifest)}
    dev_path(args.out, exists=False).write_text(json.dumps(output, indent=2) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for option in ("v1", "v2", "registered", "audit", "live", "out"):
        parser.add_argument(f"--{option}", type=Path, required=True)
    comparison(parser.parse_args())
