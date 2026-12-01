"""Choose a removal method using the permitted native region and its immediate surround."""

from zlib import crc32

import numpy as np
from scipy import fft, ndimage, signal, spatial

_MEASURED_REMOVAL_INPAINT_QUALIFIED = False
_MEASURED_REMOVAL_VENT_GUARD = False


def _removal_grain_correlation(field, dy, dx):
    h, w = field.shape
    a = field[max(0, -dy):min(h, h - dy), max(0, -dx):min(w, w - dx)]
    b = field[max(0, dy):min(h, h + dy), max(0, dx):min(w, w + dx)]
    norm = np.sqrt(np.vdot(a, a) * np.vdot(b, b))
    return float(np.vdot(a, b) / norm) if norm else 0.0


def _removal_grain_spectrum(fields, size, period):
    # Measure on the same physical lags in each strip. Downweight large offsets with few paired samples.
    h, w = fields[0].shape
    dy, dx = np.mgrid[1 - h:h, 1 - w:w]
    overlap = (h - np.abs(dy)) * (w - np.abs(dx))
    supported = (np.abs(dy) < size[0] // 2) & (np.abs(dx) < size[1] // 2) & (overlap >= 64)
    indices = (dy[supported], dx[supported])
    covariance = np.zeros(size, dtype=np.float32)
    for field in fields:
        correlation = signal.fftconvolve(field, field[::-1, ::-1])
        covariance[indices] += correlation[supported] / overlap[supported]
    covariance /= covariance[0, 0]
    tapered = np.zeros_like(covariance)
    tapered[indices] = covariance[indices] * np.minimum(overlap[supported] / (0.4 * h * w), 1)
    power = np.maximum(0, fft.rfft2(tapered).real)
    power /= power.max()

    # Finite strips broaden a narrow spectral peak. Sharpen it only when that reproduces
    # the measured short lags and long-range continuity more faithfully in the combined sample.
    neighborhood = supported & (dy ** 2 + dx ** 2 <= 7 ** 2)
    local = (dy[neighborhood], dx[neighborhood])
    across = np.arange(2, min(h, w) - 3)
    transverse = (np.zeros_like(across), across) if period[0] else (across, np.zeros_like(across))

    def fit_error(candidate):
        reconstructed = fft.irfft2(candidate, s=size)
        reconstructed /= reconstructed[0, 0]
        difference = reconstructed - covariance
        return np.mean(difference[local] ** 2) + np.mean(difference[transverse] ** 2) + difference[period] ** 2

    return np.sqrt(min((power, power ** 2, power ** 4), key=fit_error))


def _removal_directional_grain(rgb, residual, far, med, box, strip_shape):
    y0, y1, x0, x1 = box
    h, w = rgb.shape[:2]
    shape = (y1 - y0, x1 - x0)
    if max(shape) > 1024 or shape[0] * shape[1] > 512 ** 2:
        return None

    # Compare the imposed mirror period with two independent strips running along that axis.
    # The 12–24 px ring keeps the high-pass filter footprint clear of marked pixels.
    if shape[0] >= 2 * strip_shape[0] + 16 and x0 >= 24 and w - x1 >= 24:
        period = (2 * strip_shape[0], 0)
        strips = (np.s_[y0:y1, x0 - 24:x0 - 12], np.s_[y0:y1, x1 + 12:x1 + 24])
        corridors = (np.s_[y0:y1, x0 - 24:x0], np.s_[y0:y1, x1:x1 + 24])
    elif shape[1] >= 2 * strip_shape[1] + 16 and y0 >= 24 and h - y1 >= 24:
        period = (0, 2 * strip_shape[1])
        strips = (np.s_[y0 - 24:y0 - 12, x0:x1], np.s_[y1 + 12:y1 + 24, x0:x1])
        corridors = (np.s_[y0 - 24:y0, x0:x1], np.s_[y1:y1 + 24, x0:x1])
    else:
        return None
    if not all(np.all(far[strip]) for strip in strips):
        return None
    if any(np.max(np.abs(rgb[corridor] - med)) > 12 for corridor in corridors):
        return None

    fields, profiles, scales, gains = [], [], [], []
    offsets = ((0, 1), (1, 0), (1, 1), (1, -1), (0, 2), (2, 0), (2, 2), (2, -2), period)
    for strip, corridor in zip(strips, corridors):
        samples = rgb[corridor]
        # A small coherent brightness step can pass the span check but belongs to the substrate geometry.
        corridor_profile = samples.mean(axis=0 if period[0] else 1)
        if np.max(np.abs(np.diff(corridor_profile, axis=0))) > 2:
            return None
        # Detrend each strip on its own. The legacy high-pass removes some of the grain's
        # longer wavelengths, which biases the measured spectrum across the brush direction.
        clean = rgb[strip]
        yy, xx = np.indices(clean.shape[:2], dtype=np.float32)
        design = np.column_stack([np.ones(yy.size), yy.ravel(), xx.ravel()])
        fit, *_ = np.linalg.lstsq(design, clean.reshape(-1, 3), rcond=None)
        texture = clean - (design @ fit).reshape(clean.shape).astype(np.float32)
        field = texture.mean(axis=2)
        scale = float(field.std())
        high_pass_scale = residual[strip].mean(axis=2).std()
        if not 0.45 <= scale <= 2 * high_pass_scale or abs(_removal_grain_correlation(field, *period)) > 0.85:
            return None
        gain = (texture * field[..., None]).mean(axis=(0, 1)) / scale ** 2
        if np.std(texture - field[..., None] * gain) > 0.5 * scale:
            return None
        fields.append(field)
        scales.append(scale)
        gains.append(gain)
        profiles.append(np.array([_removal_grain_correlation(field, dy, dx) for dy, dx in offsets]))

    # Require the same direction, correlation decay and contrast in both witnesses.
    a, b = profiles
    directions = [p[[0, 2]] - p[[1, 3]] for p in profiles]
    magnitudes = np.linalg.norm(directions, axis=1)
    if (min(magnitudes) < 0.30 or np.dot(*directions) < 0.90 * np.prod(magnitudes)
            or np.max(np.abs(a - b)) > 0.22 or max(scales) > 1.45 * min(scales)
            or np.max(np.abs(gains[0] - gains[1])) > 0.20):
        return None

    # Padding separates opposing edges and keeps measured lags away from circular wraparound.
    padding = max(period)
    size = tuple(fft.next_fast_len(side + 2 * padding) for side in shape)
    spectrum = _removal_grain_spectrum(fields, size, period)
    seed = crc32(rgb[strips[1]].tobytes(), crc32(rgb[strips[0]].tobytes()))
    white = np.random.default_rng(seed).standard_normal(size, dtype=np.float32)
    filtered = fft.irfft2(fft.rfft2(white) * spectrum, s=size)
    grain = filtered[padding:padding + shape[0], padding:padding + shape[1]]
    sigma = float(grain.std())
    if sigma == 0:
        return None
    contrast = (scales[0] + scales[1]) / 2
    grain = np.clip((grain - grain.mean()) * (contrast / sigma), -3 * contrast, 3 * contrast)
    return grain[..., None] * (gains[0] + gains[1]) / 2


def _removal_surface_faithful_fill(rgb, mask, far, med):
    # Preserve pure flat studio backdrops exactly while matching spatial shading and natural
    # paint or brushed-metal grain on uniform-looking product panels.
    rgb_f = rgb.astype(np.float32)
    h, w, _ = rgb_f.shape
    far_samples = rgb_f[far]
    far_span = _uot_robust_rgb_span(far_samples)
    if far_span <= 2.0 and float(np.std(far_samples)) < 0.5:
        return np.rint(med).astype(np.uint8), False
    smooth_full = np.stack([ndimage.gaussian_filter(rgb_f[..., c], sigma=2.5) for c in range(3)], axis=-1)
    resid_full = rgb_f - smooth_full
    grain_std = float(np.std(resid_full[far]))
    if far_span <= 2.0 and grain_std < 0.25:
        return np.rint(med).astype(np.uint8), False

    yy, xx = np.mgrid[0:h, 0:w]
    fy, fx = np.nonzero(far)
    design = np.column_stack([np.ones_like(fx), fx.astype(np.float64), fy.astype(np.float64)])
    work = rgb_f.copy()
    for c in range(3):
        coef, *_ = np.linalg.lstsq(design, rgb_f[fy, fx, c].astype(np.float64), rcond=None)
        plane = coef[0] + coef[1] * xx + coef[2] * yy
        work[mask, c] = plane[mask].astype(np.float32)

    buf = np.empty((h, w), dtype=np.float32)
    for _ in range(45):
        for c in range(3):
            ndimage.uniform_filter(work[..., c], size=3, output=buf)
            work[mask, c] = buf[mask]

    if grain_std >= 0.30:
        ys_m, xs_m = np.nonzero(mask)
        y0, y1 = int(ys_m.min()), int(ys_m.max()) + 1
        x0, x1 = int(xs_m.min()), int(xs_m.max()) + 1
        strip = None
        for sy, sx in (
            (slice(y0 - 20, y0 - 6), slice(max(0, x0 - 4), min(w, x1 + 4))) if y0 >= 22 else (None, None),
            (slice(y1 + 6, y1 + 20), slice(max(0, x0 - 4), min(w, x1 + 4))) if h - y1 >= 22 else (None, None),
            (slice(max(0, y0 - 4), min(h, y1 + 4)), slice(x0 - 20, x0 - 6)) if x0 >= 22 else (None, None),
            (slice(max(0, y0 - 4), min(h, y1 + 4)), slice(x1 + 6, x1 + 20)) if w - x1 >= 22 else (None, None),
        ):
            if sy is None:
                continue
            cand_rgb = rgb_f[sy, sx]
            if cand_rgb.shape[0] >= 6 and cand_rgb.shape[1] >= 6 and _uot_robust_rgb_span(cand_rgb.reshape(-1, 3)) <= 12:
                strip = resid_full[sy, sx]
                break
        if strip is not None:
            mh, mw = y1 - y0, x1 - x0
            grain_patch = _removal_directional_grain(rgb_f, resid_full, far, med, (y0, y1, x0, x1), strip.shape[:2])
            if grain_patch is None:
                tile_y = np.concatenate([strip, strip[::-1]], axis=0)
                tile = np.concatenate([tile_y, tile_y[:, ::-1]], axis=1)
                ry = (np.arange(mh) % tile.shape[0])[:, None]
                rx = (np.arange(mw) % tile.shape[1])[None, :]
                grain_patch = tile[ry, rx]
            in_dist = ndimage.distance_transform_edt(mask)[y0:y1, x0:x1]
            feather = np.clip(in_dist / 3.0, 0.0, 1.0)[..., None]
            sub_mask = mask[y0:y1, x0:x1]
            work[y0:y1, x0:x1][sub_mask] += (grain_patch * feather)[sub_mask]

    return np.clip(np.rint(work[mask]), 0, 255).astype(np.uint8), True


def _removal_has_occluder(rgb, mask, backdrop):
    # Flat colour that occupies a connected interior and has no close analogue in the surround
    # is evidence of a covering mark. An isolated outlier or a textured glyph is insufficient.
    core = ndimage.binary_erosion(mask, iterations=2)
    if not np.any(core):
        return False
    distance, _ = spatial.cKDTree(np.unique(backdrop, axis=0)).query(rgb[core], p=np.inf)
    candidates = np.zeros_like(mask)
    candidates[core] = distance >= 24
    if not candidates.any():
        return False
    # Printing on a sticker can have more contrast than the sticker itself. Test the base colour separately.
    dominant = np.median(rgb[candidates], axis=0)
    base_color = np.max(np.abs(rgb.astype(np.int16) - dominant), axis=2) <= 12
    labels, count = ndimage.label(candidates & base_color)
    if count == 0:
        return False
    sizes = np.bincount(labels.ravel(), minlength=count + 1)
    return sizes[1:].max() >= max(16, core.sum() * 0.20)


def _removal_has_periodic_vent_pattern(rgb, mask):
    # Skip local LaMa inpainting when the mark sits on a repeating perforated grille/vent lattice
    # or a stamped horizontal louver bank: within a bounded local crop, LaMa smears or invents
    # holes/louvers, whereas whole-image donor alignment can copy intact geometry cleanly.
    ext = ~ndimage.binary_dilation(mask, iterations=2)
    dist = ndimage.distance_transform_edt(~mask)
    luma_raw = (0.299 * rgb[..., 0].astype(np.float32)
                + 0.587 * rgb[..., 1].astype(np.float32)
                + 0.114 * rgb[..., 2].astype(np.float32))
    luma = ndimage.median_filter(luma_raw, size=3)

    # 1. Perforated vent / diamond grille / square cutout lattice punched into one uniform panel.
    panel = ndimage.grey_closing(luma, size=(25, 25))
    dip = panel - luma
    cav = ndimage.binary_opening((dip >= 26.0) & ext, structure=ndimage.generate_binary_structure(2, 1))
    lbl, n = ndimage.label(cav)
    sizes = np.bincount(lbl.ravel())[1:] if n else np.array([], dtype=np.int64)
    holes = []
    for cid in range(1, n + 1):
        s = int(sizes[cid - 1])
        if 18 <= s <= 550:
            comp = lbl == cid
            hy, hx = np.nonzero(comp)
            bh, bw = int(hy.max() - hy.min() + 1), int(hx.max() - hx.min() + 1)
            if s / (bw * bh) < 0.35 or max(bw, bh) > 44 or min(bw, bh) < 3:
                continue
            comp_dip = dip[comp]
            p75_dip = float(np.percentile(comp_dip, 75))
            if p75_dip < 32.0:
                continue
            p90_dip = float(np.percentile(comp_dip, 90))
            rim = ndimage.binary_dilation(comp, iterations=3) & (~cav) & ext
            if rim.sum() < 12:
                continue
            rim_samples = rgb[rim]
            rim_spread = float(np.max(np.percentile(rim_samples, 85, axis=0) - np.percentile(rim_samples, 15, axis=0)))
            if rim_spread <= 45.0:
                holes.append((s, bw, bh, float(hy.mean()), float(hx.mean()),
                              float(dist[comp].min()), np.median(rim_samples, axis=0).astype(np.float32), p90_dip))

    if len(holes) >= 4:
        pts = np.array([(h[3], h[4]) for h in holes], dtype=np.float32)
        rims = np.array([h[6] for h in holes], dtype=np.float32)
        for i in range(len(holes)):
            for j in range(i + 1, len(holes)):
                dy, dx = float(pts[j, 0] - pts[i, 0]), float(pts[j, 1] - pts[i, 1])
                d = float(np.hypot(dx, dy))
                if d < 6.0 or d > 38.0 or float(np.max(np.abs(rims[i] - rims[j]))) > 26.0:
                    continue
                if (max(holes[i][0], holes[j][0]) / max(1, min(holes[i][0], holes[j][0])) > 2.2
                        or max(holes[i][1], holes[j][1]) / max(1, min(holes[i][1], holes[j][1])) > 1.8
                        or max(holes[i][2], holes[j][2]) / max(1, min(holes[i][2], holes[j][2])) > 1.8):
                    continue
                matched = set()
                for a in range(len(holes)):
                    for b in range(a + 1, len(holes)):
                        ddy, ddx = float(pts[b, 0] - pts[a, 0]), float(pts[b, 1] - pts[a, 1])
                        if ((abs(ddy - dy) <= 2.8 and abs(ddx - dx) <= 2.8)
                                or (abs(ddy + dy) <= 2.8 and abs(ddx + dx) <= 2.8)):
                            if (float(np.max(np.abs(rims[a] - rims[b]))) <= 26.0
                                    and max(holes[a][0], holes[b][0]) / max(1, min(holes[a][0], holes[b][0])) <= 2.2
                                    and max(holes[a][1], holes[b][1]) / max(1, min(holes[a][1], holes[b][1])) <= 1.8
                                    and max(holes[a][2], holes[b][2]) / max(1, min(holes[a][2], holes[b][2])) <= 1.8):
                                matched.add(a)
                                matched.add(b)
                if len(matched) >= 4:
                    m_rims = rims[list(matched)]
                    if float(np.max(m_rims.max(axis=0) - m_rims.min(axis=0))) > 35.0:
                        continue
                    adj = sum(1 for k in matched if holes[k][5] <= 22.0)
                    deep = sum(1 for k in matched if holes[k][7] >= 80.0)
                    if adj >= 2 and deep >= 2:
                        return True

    # 2. Horizontal stamped louver bank (parallel horizontal ridges stacked at a regular pitch).
    ys_m, _ = np.nonzero(mask)
    my0, my1 = int(ys_m.min()), int(ys_m.max()) + 1
    by0, by1 = max(0, my0 - 20), min(luma_raw.shape[0], my1 + 20)
    if by1 - by0 >= 24:
        gy = ndimage.sobel(luma_raw, axis=0) / 8.0
        gx = ndimage.sobel(luma_raw, axis=1) / 8.0
        gy_h = ndimage.uniform_filter1d(gy, size=9, axis=1)[by0:by1, :]
        gx_h = ndimage.uniform_filter1d(np.abs(gx), size=9, axis=1)[by0:by1, :]
        band_ext = ext[by0:by1, :]
        for lag in range(5, 17):
            if lag >= (by1 - by0) - 8:
                break
            valid = band_ext[:-lag, :] & band_ext[lag:, :]
            nval = valid.sum(axis=0)
            g1 = np.where(valid, gy_h[:-lag, :], 0.0)
            g2 = np.where(valid, gy_h[lag:, :], 0.0)
            d1 = np.sum(g1 * g1, axis=0)
            d2 = np.sum(g2 * g2, axis=0)
            corr = np.where((nval >= 16) & (d1 > 200.0) & (d2 > 200.0),
                            np.sum(g1 * g2, axis=0) / np.sqrt(np.maximum(1e-6, d1 * d2)), 0.0)
            hlag = max(2, lag // 2)
            hvalid = band_ext[:-hlag, :] & band_ext[hlag:, :]
            hg1 = np.where(hvalid, gy_h[:-hlag, :], 0.0)
            hg2 = np.where(hvalid, gy_h[hlag:, :], 0.0)
            hd = np.sqrt(np.maximum(1e-6, np.sum(hg1 * hg1, axis=0) * np.sum(hg2 * hg2, axis=0)))
            hcorr = np.where(hvalid.sum(axis=0) >= 16, np.sum(hg1 * hg2, axis=0) / hd, 0.0)
            m_gy = np.sum(np.abs(g1), axis=0) / np.maximum(1, nval)
            m_gx = np.sum(np.where(valid, gx_h[:-lag, :], 0.0), axis=0) / np.maximum(1, nval)
            ok = ((corr >= 0.45) & (hcorr <= 0.25) & (corr - hcorr >= 0.45) & (m_gy >= 1.6 * m_gx)
                  & (np.max(np.abs(g1), axis=0) >= 7.0)
                  & (np.max(g1, axis=0) >= 5.0) & (np.min(g1, axis=0) <= -5.0))
            run = 0
            for flag in ok:
                run = run + 1 if flag else 0
                if run >= 14:
                    return True
    return False


def edit(images, context):
    source = images[context["sourceAssetId"]]
    mask = images["mask"][..., 3] != 0
    rgb = source[..., :3]
    output = source.copy()
    measurements = {"removalMethod": 0}

    def finish(summary):
        return {"pixels": output, "summary": summary, "measurements": measurements}

    if not np.any(mask) or np.any(source[..., 3][mask] != 255):
        return finish("The mark needs an opaque source region.")
    distance = ndimage.distance_transform_edt(~mask)
    near = (distance > 0) & (distance <= 12)
    far = (distance > 12) & (distance <= 24)
    if near.sum() < 32 or far.sum() < 32 or np.any(source[..., 3][near | far] != 255):
        return finish("There is too little opaque context around the mark.")
    samples = rgb[near | far]
    span = _uot_robust_rgb_span(samples)
    measurements["backdropSpan"] = span
    uniform_ring = far if span <= 12 else None
    if uniform_ring is None:
        # A mark or corner speck sitting 8..20 px from a product has uniform immediate context
        # even when the outer 12..24 px ring reaches the product. Keep the strict 1-px edge guard.
        for radius in (12, 8):
            ring = (distance > 0) & (distance <= radius)
            if ring.sum() >= 32 and _uot_robust_rgb_span(rgb[ring]) <= 12:
                uniform_ring = ring
                break
    if uniform_ring is not None:
        fill_med = np.median(rgb[uniform_ring], axis=0)
        fill = np.rint(fill_med).astype(np.uint8)
        # A rectangle that includes a seam or product edge is unsafe even when the larger ring looks plain.
        exterior_edge = rgb[distance == 1].astype(np.int16)
        if np.max(np.abs(exterior_edge - fill)) <= 18:
            # Never flat-fill an opaque sticker sitting beside/over a repeating louver or grille bank when the guard is enabled.
            if _MEASURED_REMOVAL_VENT_GUARD and _removal_has_occluder(rgb, mask, samples) and _removal_has_periodic_vent_pattern(rgb, mask):
                measurements["ventGuardTriggered"] = 1
                return finish("The mark overlaps a repeating vent or louver pattern that local inpainting would smear.")
            patched, shaded = _removal_surface_faithful_fill(rgb, mask, uniform_ring, fill_med)
            output[mask, :3] = patched
            measurements["removalMethod"] = 1
            return finish("Matched the surrounding shading and grain." if shaded else "Filled the mark from a uniform surrounding sample.")
        if span <= 12:
            return finish("The mark boundary crosses a different surface.")

    opaque = _removal_has_occluder(rgb, mask, samples)
    if not opaque:
        unmixed = unmix_overlay_text(source, mask, mode="auto", edit_mask=mask, clean_white_backdrop=True,
                                     report_opacity_evidence=True)
        fit = unmixed["measurements"]
        if (fit["isTranslucent"] and fit["samplePairs"] >= 12 and fit.get("pairedSurfaceSpan", 0) >= 25
                and fit["fitMae"] <= 3 and fit["changedPixels"] > 0):
            # Always run residue refinement after unmixing so residual edge ghosts, drop shadows,
            # and panel mottling are cleaned even when source detail recovery succeeded.
            recovered = refine_overlay_residue(unmixed["pixels"], source, mask, edit_mask=mask,
                                               clean_white_backdrop=True)["pixels"]
            opaque_ink = _removal_opaque_ink(rgb, mask, fit)
            visible_ink = int(opaque_ink.sum())
            if visible_ink:
                measurements["protectedOpaqueInkPixels"] = visible_ink
            writable = mask & ~opaque_ink
            output[writable, :3] = recovered[writable, :3]
            measurements.update(removalMethod=2, overlayAlpha=fit["overlayAlpha"], overlayFitMae=fit["fitMae"])
            return finish("Recovered detail from the fitted translucent overlay.")

        fallback = recover_refused_overlay(source, mask)
        if fallback is not None:
            recovered, fit = fallback
            output[mask, :3] = recovered[mask, :3]
            measurements.update(removalMethod=2, overlayAlpha=fit["overlayAlpha"], overlayFitMae=fit["fitMae"])
            return finish("Recovered detail from the fitted translucent overlay.")

    inpaint = globals().get("inpaint_local_region")
    if opaque and _MEASURED_REMOVAL_INPAINT_QUALIFIED and callable(inpaint):
        if _MEASURED_REMOVAL_VENT_GUARD and _removal_has_periodic_vent_pattern(rgb, mask):
            measurements["ventGuardTriggered"] = 1
            return finish("The mark overlaps a repeating vent or louver pattern that local inpainting would smear.")
        result = inpaint(source, mask)
        output[mask, :3] = result["pixels"][mask, :3]
        measurements.update(result["measurements"], removalMethod=3)
        return finish("Reconstructed texture covered by an opaque mark.")
    return finish("The available methods could not establish a supported removal.")
