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
    fp_roi = footprint > 0
    for a, b in edges:
        smooth = writable[a] & clean[b] & (exterior_max[b] < 6)
        if not np.any(smooth):
            continue
        d_border = np.mean(np.abs(draft_rgb[a][smooth] - src_rgb[b][smooth]), axis=-1)
        # Outside the ink footprint, source[a] is untouched photograph; only a step away from both
        # the exterior anchor and the untouched source is an edit seam rather than native photo grain.
        d_self = np.mean(np.abs(draft_rgb[a][smooth] - src_rgb[a][smooth]), axis=-1)
        steps.append(np.where(fp_roi[a][smooth], d_border, np.minimum(d_border, d_self)))
    steps = np.concatenate(steps) if steps else np.empty(0, dtype=np.float32)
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


def inspect(src, draft, writable, protected, footprint, pigment, options, whole_context=None):
    hardware = audit_hardware_inventory(src, draft, writable, whole_context=whole_context, **options)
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


def _read_exact(stream, byte_count):
    chunks = []
    remaining = byte_count
    while remaining > 0:
        part = stream.read(remaining)
        if not part:
            raise EOFError("Unexpected end of shop-ready evidence stream.")
        chunks.append(part)
        remaining -= len(part)
    return chunks[0] if len(chunks) == 1 else b"".join(chunks)


def measure_native_tiles(stream, tiled_spec, pigment):
    """Stream native-resolution tiles to compute exact residual ink and boundary steps in bounded memory."""
    roi_w, roi_h = int(tiled_spec["roiWidth"]), int(tiled_spec["roiHeight"])
    axis = pigment - pigment.mean()
    length = float(np.linalg.norm(axis))
    has_axis = length >= 12
    if has_axis:
        axis = axis / length
        tangent = np.cross(axis, np.full(3, 1 / np.sqrt(3), dtype=np.float32))
    else:
        tangent = np.zeros(3, dtype=np.float32)

    ring_along_parts = []
    ring_across_parts = []
    step_parts = []
    w_ys, w_xs, w_along, w_across = [], [], [], []

    for tile in tiled_spec["tiles"]:
        tw, th = int(tile["width"]), int(tile["height"])
        tsize = tw * th
        t_src = np.frombuffer(_read_exact(stream, tsize * 4), dtype=np.uint8).reshape((th, tw, 4))
        t_drf = np.frombuffer(_read_exact(stream, tsize * 4), dtype=np.uint8).reshape((th, tw, 4))
        t_perm = np.frombuffer(_read_exact(stream, tsize), dtype=np.uint8).reshape((th, tw))
        t_prot = np.frombuffer(_read_exact(stream, tsize), dtype=np.uint8).reshape((th, tw)) != 0
        t_foot = np.frombuffer(_read_exact(stream, tsize), dtype=np.uint8).reshape((th, tw))

        writable = (t_perm == 255) & ~t_prot & (t_src[..., 3] == 255) & (t_drf[..., 3] == 255)
        clean = ~writable & ~t_prot & (t_foot == 0) & (t_src[..., 3] == 255)
        distance = ndi.distance_transform_edt(~writable)
        ring = clean & (distance > 2) & (distance <= 12)
        src_rgb = t_src[..., :3].astype(np.float32)
        drf_rgb = t_drf[..., :3].astype(np.float32)

        ix0, iy0 = int(tile["innerX"]), int(tile["innerY"])
        ix1, iy1 = ix0 + int(tile["innerWidth"]), iy0 + int(tile["innerHeight"])
        ox, oy = int(tile["roiOffsetX"]), int(tile["roiOffsetY"])
        inner = np.zeros((th, tw), dtype=bool)
        inner[iy0:iy1, ix0:ix1] = True

        if has_axis:
            inner_ring = ring & inner
            if np.any(inner_ring):
                ring_along_parts.append((src_rgb[inner_ring] @ axis).astype(np.float32))
                ring_across_parts.append((src_rgb[inner_ring] @ tangent).astype(np.float32))
            inner_w = writable & inner
            if np.any(inner_w):
                ys, xs = np.where(inner_w)
                w_ys.append((ys - iy0 + oy).astype(np.uint16))
                w_xs.append((xs - ix0 + ox).astype(np.uint16))
                w_along.append((drf_rgb[inner_w] @ axis).astype(np.float16))
                w_across.append((drf_rgb[inner_w] @ tangent).astype(np.float16))

        # Touching print colours outside edit authority are excluded from smooth boundary anchors too.
        exterior_clean = clean.copy()
        if has_axis and np.any(ring):
            along_t = src_rgb @ axis
            across_t = src_rgb @ tangent
            mid_t = float(np.median(along_t[ring]))
            mid_at = float(np.median(across_t[ring]))
            src_ex = along_t - mid_t
            touching = (src_ex > 18) & (np.abs(across_t - mid_at) <= np.tan(np.deg2rad(18)) * src_ex)
            exterior_clean &= ~touching
        exterior_max = np.zeros((th, tw), dtype=np.float32)
        edges = []
        for a, b in ((np.s_[:, :-1], np.s_[:, 1:]), (np.s_[:-1, :], np.s_[1:, :])):
            step = np.max(np.abs(src_rgb[a] - src_rgb[b]), axis=-1)
            ext = np.where(exterior_clean[a] & exterior_clean[b], step, 0)
            np.maximum(exterior_max[a], ext, out=exterior_max[a])
            np.maximum(exterior_max[b], ext, out=exterior_max[b])
            edges.extend(((a, b), (b, a)))
        t_fp = t_foot > 0
        for a, b in edges:
            smooth = writable[a] & inner[a] & exterior_clean[b] & (exterior_max[b] < 6)
            if np.any(smooth):
                d_border = np.mean(np.abs(drf_rgb[a][smooth] - src_rgb[b][smooth]), axis=-1)
                d_self = np.mean(np.abs(drf_rgb[a][smooth] - src_rgb[a][smooth]), axis=-1)
                step_parts.append(np.where(t_fp[a][smooth], d_border, np.minimum(d_border, d_self)))

    result = dict(ringSamples=0, cleanRingP99=0.0, inkExcess=0, glyphClusters=0, boundarySamples=0, boundaryP90=0.0)
    if step_parts:
        steps = np.concatenate(step_parts)
        result["boundarySamples"] = int(steps.size)
        result["boundaryP90"] = float(np.percentile(steps, 90))
    if has_axis and ring_along_parts:
        r_along = np.concatenate(ring_along_parts)
        r_across = np.concatenate(ring_across_parts)
        mid = float(np.median(r_along))
        mid_across = float(np.median(r_across))
        source_excess = r_along - mid
        print_colours = (source_excess > 18) & (np.abs(r_across - mid_across) <= np.tan(np.deg2rad(18)) * source_excess)
        valid_ring = ~print_colours
        result["ringSamples"] = int(np.count_nonzero(valid_ring))
        if result["ringSamples"] > 0:
            p99 = float(np.percentile(r_along[valid_ring], 99))
            result["cleanRingP99"] = p99
            if w_ys:
                all_y = np.concatenate(w_ys)
                all_x = np.concatenate(w_xs)
                d_along = np.concatenate(w_along).astype(np.float32)
                d_across = np.concatenate(w_across).astype(np.float32)
                delta = d_along - mid
                off_axis = d_across - mid_across
                is_ghost = (d_along > p99 + 18) & (np.abs(off_axis) <= np.tan(np.deg2rad(18)) * delta)
                result["inkExcess"] = int(np.count_nonzero(is_ghost))
                if result["inkExcess"] >= 8:
                    ghost_map = np.zeros((roi_h, roi_w), dtype=bool)
                    ghost_map[all_y[is_ghost], all_x[is_ghost]] = True
                    labels, _ = ndi.label(ghost_map, np.ones((3, 3), dtype=bool))
                    result["glyphClusters"] = sum(
                        int(np.count_nonzero(labels[box] == i) >= 8)
                        for i, box in enumerate(ndi.find_objects(labels), 1)
                        if box is not None and min(part.stop - part.start for part in box) >= 3
                    )
    return result


def main():
    stream = sys.stdin.buffer
    header = json.loads(stream.readline(65536))
    width, height = header["width"], header["height"]
    if not (width > 0 and height > 0 and width * height <= 2_000_000):
        raise ValueError("Shop-ready working grid is outside its bounded memory window.")
    size = width * height

    def plane(channels, h=height, w=width):
        raw = _read_exact(stream, h * w * channels)
        return np.frombuffer(raw, dtype=np.uint8).reshape((h, w, channels) if channels > 1 else (h, w))

    source, draft = plane(4), plane(4)
    permission, protected, footprint, repair_protection = plane(1), plane(1) != 0, plane(1), plane(1) != 0
    whole_context = None
    ctx_spec = header.get("wholeContext")
    if ctx_spec is not None:
        cw, ch = int(ctx_spec["width"]), int(ctx_spec["height"])
        if not (cw > 0 and ch > 0 and cw * ch <= 1_500_000):
            raise ValueError("Shop-ready whole-image context exceeds memory window.")
        whole_context = dict(
            src_luma=plane(1, ch, cw),
            drf_luma=plane(1, ch, cw),
            excluded=plane(1, ch, cw) != 0,
            full_width=int(ctx_spec["fullWidth"]),
            full_height=int(ctx_spec["fullHeight"]),
            roi_x=int(ctx_spec["roiX"]),
            roi_y=int(ctx_spec["roiY"]),
            roi_width=int(ctx_spec["roiWidth"]),
            roi_height=int(ctx_spec["roiHeight"]),
        )
    tiled_spec = header.get("tiledSurface")
    native_surface = measure_native_tiles(stream, tiled_spec, np.array(header["ink"]["rgb"], dtype=np.float32)) if tiled_spec else None

    writable = (permission == 255) & ~protected & (source[..., 3] == 255) & (draft[..., 3] == 255)
    pigment = np.array(header["ink"]["rgb"], dtype=np.float32)
    options = dict(ink_rgb=pigment, overlay_mask=(footprint != 0) & writable, protected_mask=protected,
                   cohort_opacity=float(header["ink"]["opacity"]), minimum_edge_retention=0.45)
    before = inspect(source, draft, writable, protected, footprint, pigment, options, whole_context=whole_context)
    if native_surface is not None:
        before.update(native_surface)
    receipt = dict(before=before, recoveryAttempts=0, pixelsRecovered=0)
    payload = b""
    hardware = before["hardware"]
    if header["recover"] and tiled_spec is None and hardware["erasedCount"] and not (hardware["duplicatedCount"] or hardware["hallucinatedCount"]):
        receipt["recoveryAttempts"] = 1
        recovery_options = {key: value for key, value in options.items() if key != "minimum_edge_retention"}
        recovery_options["protected_mask"] = protected | repair_protection
        recovery = recover_through_ink_hardware(source, draft, writable, erasure_ratio=0.45, **recovery_options)
        if recovery.stats["pixelsRestored"]:
            recovered = recovery.recovered_rgba
            receipt["after"] = inspect(source, recovered, writable, protected, footprint, pigment, options, whole_context=whole_context)
            receipt["pixelsRecovered"] = recovery.stats["pixelsRestored"]
            payload = recovered.tobytes()

    sys.stdout.buffer.write(json.dumps(receipt, allow_nan=False).encode() + b"\n" + payload)


if __name__ == "__main__":
    main()
