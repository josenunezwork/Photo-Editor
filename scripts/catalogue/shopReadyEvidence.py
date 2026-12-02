"""Measure catalogue candidates on their own grid using local raster evidence."""

import json
from pathlib import Path
import sys

import numpy as np
from scipy import ndimage as ndi

sys.path.insert(0, str(Path(__file__).resolve().parent))
from cohortHardwareRecovery import invert_through_ink_gamma_srgb, recover_through_ink_hardware
from hardwareInventoryGuard import audit_hardware_inventory

CROSS = np.array([[0, 1, 0], [1, 0, 1], [0, 1, 0]], dtype=np.float32) / 4
LUMA = np.array([0.299, 0.587, 0.114], dtype=np.float32)


def harmonic_panel(source, anchors):
    # Initialize from the closest observed panel and then relax only the unobserved pixels.
    _, nearest = ndi.distance_transform_edt(~anchors, return_indices=True)
    panel = source[tuple(nearest)]
    unknown = ~anchors
    for _ in range(96):
        average = ndi.convolve(panel, CROSS, mode="nearest")
        change = np.max(np.abs(average[unknown] - panel[unknown]), initial=0)
        panel[unknown] = average[unknown]
        if change < 0.025:
            break
    return panel


def surface_evidence(src, draft, writable, protected, footprint, pigment, hardware_strokes,
                     inverted_rgb=None, alpha_map=None):
    evidence = dict(ringSamples=0, cleanRingP99=0.0, inkExcess=0, glyphClusters=0, interiorSamples=0,
                    footprintCorrelation=0.0, bandJump=0.0, exteriorBandNoise=0.0, boundarySamples=0, boundaryP90=0.0)
    rows, cols = np.where(writable)
    if not rows.size:
        return evidence
    roi = np.s_[max(0, rows.min()-14):rows.max()+15, max(0, cols.min()-14):cols.max()+15]
    src, draft = src[roi], draft[roi]
    writable, protected, footprint = writable[roi], protected[roi], footprint[roi]
    inv_roi = inverted_rgb[roi] if inverted_rgb is not None else None
    alpha_roi = alpha_map[roi] if alpha_map is not None else None
    clean = ~writable & ~protected & (footprint == 0) & (src[..., 3] == 255)
    distance = ndi.distance_transform_edt(~writable)
    ring = clean & (distance > 2) & (distance <= 12)
    evidence["ringSamples"] = int(ring.sum())
    src_rgb = src[..., :3].astype(np.float32)
    draft_rgb = draft[..., :3].astype(np.float32)
    src_luma, draft_luma = src_rgb @ LUMA, draft_rgb @ LUMA

    axis = pigment - pigment.mean()
    length = float(np.linalg.norm(axis))
    if evidence["ringSamples"] and length >= 12:
        axis /= length
        tangent = np.cross(axis, np.full(3, 1 / np.sqrt(3), dtype=np.float32))
        along = src_rgb @ axis
        across = src_rgb @ tangent
        mid = float(np.median(along[ring]))
        mid_across = float(np.median(across[ring]))
        source_excess = along - mid
        # A touching print can have the ink hue even though it lies outside edit authority.
        # Its colour is valid source content but is a poor witness for the underlying panel.
        print_colours = (source_excess > 18) & (np.abs(across - mid_across) <= np.tan(np.deg2rad(18)) * source_excess)
        clean &= ~print_colours
        ring &= clean
        evidence["ringSamples"] = int(ring.sum())
        p99 = float(np.percentile(along[ring], 99))
        draft_along = draft_rgb @ axis
        delta = draft_along - mid
        off_axis = draft_rgb @ tangent - mid_across
        ghost = writable & (draft_along > p99 + 18) & (np.abs(off_axis) <= np.tan(np.deg2rad(18)) * delta)
        evidence["cleanRingP99"] = p99
        evidence["inkExcess"] = int(ghost.sum())
        labels, _ = ndi.label(ghost, np.ones((3, 3), dtype=bool))
        evidence["glyphClusters"] = sum(
            int(np.count_nonzero(labels[box] == i) >= 8)
            for i, box in enumerate(ndi.find_objects(labels), 1)
            if box is not None and min(part.stop - part.start for part in box) >= 3
        )
    elif length < 12:
        evidence["ringSamples"] = 0

    # A smooth anchor has no adjacent exterior edge. Large steps from the draft still count.
    exterior_max = np.zeros(writable.shape, dtype=np.float32)
    edges = []
    for a, b in ((np.s_[:, :-1], np.s_[:, 1:]), (np.s_[:-1, :], np.s_[1:, :])):
        step = np.max(np.abs(src_rgb[a] - src_rgb[b]), axis=-1)
        exterior = np.where(clean[a] & clean[b], step, 0)
        np.maximum(exterior_max[a], exterior, out=exterior_max[a])
        np.maximum(exterior_max[b], exterior, out=exterior_max[b])
        edges.extend(((a, b), (b, a)))
    steps = []
    for a, b in edges:
        smooth = writable[a] & clean[b] & (exterior_max[b] < 6)
        steps.append(np.mean(np.abs(draft_rgb[a][smooth] - src_rgb[b][smooth]), axis=-1))
    steps = np.concatenate(steps)
    if steps.size:
        evidence["boundarySamples"] = int(steps.size)
        evidence["boundaryP90"] = float(np.percentile(steps, 90))

    anchors = clean & (exterior_max < 6)
    if not np.any(anchors):
        return evidence
    residual = draft_luma - harmonic_panel(src_luma, anchors)
    # A harmonic interpolation across a real door or enclosure boundary is not a panel reference.
    # Require nearby clean anchors on the same tonal band before attributing a residual to artwork.
    local_max = ndi.maximum_filter(np.where(anchors, src_luma, -np.inf), size=21)
    local_min = ndi.minimum_filter(np.where(anchors, src_luma, np.inf), size=21)
    context = np.isfinite(local_min)
    if not np.any(context):
        return evidence
    nearest_context = ndi.distance_transform_edt(~context, return_distances=False, return_indices=True)
    coherent = context & (local_max - local_min < 12)
    panel = writable & coherent[tuple(nearest_context)] & ~hardware_strokes[roi]
    if not np.any(panel):
        return evidence
    sigma = 4.0
    ext_cov = ndi.gaussian_filter(anchors.astype(np.float32), sigma)
    ext_low = ndi.gaussian_filter(np.where(anchors, src_luma, 0), sigma) / np.maximum(ext_cov, 1e-4)
    evidence["exteriorBandNoise"] = float(np.percentile(np.abs(src_luma[anchors] - ext_low[anchors]), 90))
    coverage = ndi.gaussian_filter(panel.astype(np.float32), sigma)
    low_hp = ndi.gaussian_filter(np.where(panel, residual, 0), sigma) / np.maximum(coverage, 1e-4)
    if inv_roi is not None and alpha_roi is not None:
        # Real door seams, slots and shaded panels inside the mask differ from the exterior harmonic
        # fit, but they are witnessed by the unmixed source. Attribute a smooth band to an interior
        # cloud only where the draft departs from both the surround and the unmixed source together.
        inv_luma = inv_roi @ LUMA
        low_inv = ndi.gaussian_filter(np.where(panel, draft_luma - inv_luma, 0), sigma) / np.maximum(coverage, 1e-4)
        opaque = alpha_roi >= 0.80
        same_sign = (low_hp * low_inv) > 0
        unexplained = np.where(same_sign, np.sign(low_hp) * np.minimum(np.abs(low_hp), np.abs(low_inv)), 0.0)
        low = np.where(opaque, low_hp, unexplained)
    else:
        low = low_hp
    signal = ndi.gaussian_filter(footprint.astype(np.float32) / 255, sigma)
    interior = panel & (coverage >= 0.25)
    if not np.any(interior):
        interior = panel
    measured = low[interior]
    artwork = signal[interior]
    evidence["interiorSamples"] = int(measured.size)
    centered = measured - measured.mean()
    shape = artwork - artwork.mean()
    # Constant bands have no correlation. Ignore floating-point roundoff in that case.
    if float(centered.std()) > 1e-4 and float(shape.std()) > 1e-4:
        evidence["footprintCorrelation"] = float(np.dot(centered, shape) / (np.linalg.norm(centered) * np.linalg.norm(shape)))
    # Band energy uses the smooth unexplained residual on coherent panel anchors; narrow texture is averaged out.
    evidence["bandJump"] = float(np.percentile(np.abs(measured), 90))
    return evidence


def inspect(src, draft, writable, protected, footprint, pigment, options):
    hardware = audit_hardware_inventory(src, draft, writable, **options)
    # Keep optically witnessed hardware out of the smooth panel fit. Its legitimate luma can
    # otherwise look like a cloud after a lock or label has just been restored.
    hardware_strokes = np.zeros(writable.shape, dtype=bool)
    for island in hardware.intact_islands:
        if island.snr >= 4.5 and island.directional_alignment >= 0.55:
            hardware_strokes |= island.mask
    hardware_strokes = ndi.binary_dilation(hardware_strokes, iterations=2)
    inverted_rgb = invert_through_ink_gamma_srgb(
        src, hardware.opacity_fit.alpha_map, pigment, cover_map=hardware.opacity_fit.cover_map,
    )
    evidence = surface_evidence(
        src, draft, writable, protected, footprint, pigment, hardware_strokes,
        inverted_rgb=inverted_rgb, alpha_map=hardware.opacity_fit.alpha_map,
    )
    report = hardware.stats
    evidence["hardware"] = dict(
        admitted=hardware.admitted, reached=report["reached"],
        witnessed=len(hardware.erased_islands) + len(hardware.intact_islands),
        erasedCount=report["erasedCount"], duplicatedCount=report["duplicatedCount"],
        hallucinatedCount=report["hallucinatedCount"], latticeMissing=report["latticeMissing"],
        minEdgeRetention=report["minEdgeRetention"],
    )
    return evidence


def main():
    stream = sys.stdin.buffer
    header = json.loads(stream.readline(4096))
    width, height = header["width"], header["height"]
    if not (width > 0 and height > 0 and width * height <= 2_000_000):
        raise ValueError("Shop-ready grid is outside its local audit limit.")
    size = width * height

    def plane(channels):
        return np.frombuffer(stream.read(size * channels), dtype=np.uint8).reshape(
            (height, width, channels) if channels > 1 else (height, width)
        )

    source, draft = plane(4), plane(4)
    permission, protected, footprint, repair_protection = plane(1), plane(1) != 0, plane(1), plane(1) != 0
    writable = (permission == 255) & ~protected & (source[..., 3] == 255) & (draft[..., 3] == 255)
    pigment = np.array(header["ink"]["rgb"], dtype=np.float32)
    options = dict(ink_rgb=pigment, overlay_mask=(footprint != 0) & writable, protected_mask=protected,
                   cohort_opacity=float(header["ink"]["opacity"]), minimum_edge_retention=0.45)
    before = inspect(source, draft, writable, protected, footprint, pigment, options)
    receipt = dict(before=before, recoveryAttempts=0, pixelsRecovered=0)
    payload = b""
    hardware = before["hardware"]
    if header["recover"] and hardware["erasedCount"] and not (hardware["duplicatedCount"] or hardware["hallucinatedCount"]):
        receipt["recoveryAttempts"] = 1
        recovery_options = {key: value for key, value in options.items() if key != "minimum_edge_retention"}
        recovery_options["protected_mask"] = protected | repair_protection
        recovery = recover_through_ink_hardware(source, draft, writable, erasure_ratio=0.45, **recovery_options)
        if recovery.stats["pixelsRestored"]:
            recovered = recovery.recovered_rgba
            receipt["after"] = inspect(source, recovered, writable, protected, footprint, pigment, options)
            receipt["pixelsRecovered"] = recovery.stats["pixelsRestored"]
            payload = recovered.tobytes()

    sys.stdout.buffer.write(json.dumps(receipt, allow_nan=False).encode() + b"\n" + payload)


if __name__ == "__main__":
    main()
