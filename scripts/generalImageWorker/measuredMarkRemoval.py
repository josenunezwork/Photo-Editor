"""Choose a removal method using the permitted native region and its immediate surround."""

import numpy as np
from scipy import ndimage, spatial

_MEASURED_REMOVAL_INPAINT_QUALIFIED = False


def _removal_rgb_span(samples):
    lo, hi = np.percentile(samples, (5, 95), axis=0)
    return float(np.max(hi - lo))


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
        fill = np.rint(np.median(samples, axis=0)).astype(np.uint8)
        # A rectangle that includes a seam or product edge is unsafe even when the larger ring looks plain.
        exterior_edge = rgb[distance == 1].astype(np.int16)
        if np.max(np.abs(exterior_edge - fill)) > 18:
            return finish("The mark boundary crosses a different surface.")
        output[mask, :3] = fill
        measurements["removalMethod"] = 1
        return finish("Filled the mark from a uniform surrounding sample.")

    opaque = _removal_has_occluder(rgb, mask, samples)
    if not opaque:
        unmixed = unmix_overlay_text(source, mask, mode="auto", edit_mask=mask, clean_white_backdrop=False,
                                     report_opacity_evidence=True)
        fit = unmixed["measurements"]
        if (fit["isTranslucent"] and fit["samplePairs"] >= 12 and fit.get("pairedSurfaceSpan", 0) >= 25
                and fit["fitMae"] <= 3 and fit["changedPixels"] > 0):
            recovered = unmixed["pixels"]
            if not fit.get("sourceDetailRecovered"):
                recovered = refine_overlay_residue(recovered, source, mask, edit_mask=mask)["pixels"]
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
