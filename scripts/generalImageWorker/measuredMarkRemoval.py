"""Choose a removal method using the permitted native region and its immediate surround."""

import numpy as np
from scipy import ndimage, spatial

_MEASURED_REMOVAL_INPAINT_QUALIFIED = False


def _removal_rgb_span(samples):
    lo, hi = np.percentile(samples, (5, 95), axis=0)
    return float(np.max(hi - lo))


def _removal_surface_faithful_fill(rgb, mask, far, med):
    # Preserve pure flat studio backdrops exactly while matching spatial shading and natural
    # paint or brushed-metal grain on uniform-looking product panels.
    rgb_f = rgb.astype(np.float32)
    h, w, _ = rgb_f.shape
    far_samples = rgb_f[far]
    far_span = _removal_rgb_span(far_samples)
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
        if y0 >= 22:
            strip = resid_full[y0 - 20:y0 - 6, max(0, x0 - 4):min(w, x1 + 4)]
        elif h - y1 >= 22:
            strip = resid_full[y1 + 6:y1 + 20, max(0, x0 - 4):min(w, x1 + 4)]
        elif x0 >= 22:
            strip = resid_full[max(0, y0 - 4):min(h, y1 + 4), x0 - 20:x0 - 6]
        elif w - x1 >= 22:
            strip = resid_full[max(0, y0 - 4):min(h, y1 + 4), x1 + 6:x1 + 20]
        if strip is not None and strip.shape[0] >= 6 and strip.shape[1] >= 6:
            mh, mw = y1 - y0, x1 - x0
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
    span = _removal_rgb_span(samples)
    measurements["backdropSpan"] = span
    if span <= 12:
        fill_med = np.median(rgb[far], axis=0)
        fill = np.rint(fill_med).astype(np.uint8)
        # A rectangle that includes a seam or product edge is unsafe even when the larger ring looks plain.
        exterior_edge = rgb[distance == 1].astype(np.int16)
        if np.max(np.abs(exterior_edge - fill)) > 18:
            return finish("The mark boundary crosses a different surface.")
        patched, shaded = _removal_surface_faithful_fill(rgb, mask, far, fill_med)
        output[mask, :3] = patched
        measurements["removalMethod"] = 1
        return finish("Matched the surrounding shading and grain." if shaded else "Filled the mark from a uniform surrounding sample.")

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
            output[mask, :3] = recovered[mask, :3]
            measurements.update(removalMethod=2, overlayAlpha=fit["overlayAlpha"], overlayFitMae=fit["fitMae"])
            return finish("Recovered detail from the fitted translucent overlay.")

    inpaint = globals().get("inpaint_local_region")
    if opaque and _MEASURED_REMOVAL_INPAINT_QUALIFIED and callable(inpaint):
        result = inpaint(source, mask)
        output[mask, :3] = result["pixels"][mask, :3]
        measurements.update(result["measurements"], removalMethod=3)
        return finish("Reconstructed texture covered by an opaque mark.")
    return finish("The available methods could not establish a supported removal.")
