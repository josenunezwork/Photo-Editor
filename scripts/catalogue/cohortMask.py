"""Register repeated text and estimate its write support on a native photograph."""
from dataclasses import dataclass

import numpy as np
from scipy.ndimage import distance_transform_edt

from cohortTextModel import MIN_INK, MIN_SHADOW, Placement, alignment_taps, register, region
from cohortTextPhotoFit import (
    IDENTITY, PARAMETERS, acceptable, coefficients, fit_photo, measured_render,
    paired_evidence, placement_after, raster, work_chip,
)


@dataclass(frozen=True)
class RegisteredMask:
    box: tuple
    ink: np.ndarray
    shadow: np.ndarray
    matte: np.ndarray
    protected: np.ndarray
    placement: Placement
    ink_evidence: np.ndarray | None = None

    @property
    def support(self):
        return self.ink | self.shadow


def mask_at(image, model, prior, placement, params, *, observe_ink=False):
    box = region(image.shape, placement, model.glyph.shape)
    x0, y0, x1, y1 = box
    crop = image[y0:y1, x0:x1]
    ink_support = np.zeros(crop.shape[:2], bool)
    cast_support = np.zeros_like(ink_support)
    protected = np.zeros_like(ink_support)
    ink_evidence = np.zeros_like(ink_support) if observe_ink else None
    matte = np.zeros(crop.shape[:2], np.float32)
    # Keep temporary channel arrays bounded on native-sized photos.
    for y in range(0, crop.shape[0], 192):
        slab = crop[y:y + 192]
        band = slice(y, y + slab.shape[0])

        def sample(planes, channel):
            step = channel * placement.scale
            return raster(planes, placement, slab.shape[:2], (y0 + y - step * params[8], x0 - step * params[7]))

        ink, transmission = coefficients(prior, params, sample)
        ink_peak = ink.max(axis=-1)
        cast_peak = (1 - transmission - ink).max(axis=-1)
        # Translucent ink on a same-colour substrate can be indistinguishable from product print.
        excluded = (np.max(np.abs(slab[..., :3] - model.colour), axis=-1) < 12) | (slab[..., 3] != 255)
        protected[band] = excluded
        if ink_evidence is not None:
            ink_evidence[band] = (ink_peak >= MIN_INK) & (slab[..., 3] == 255)
        ink_support[band] = (ink_peak >= MIN_INK) & ~excluded
        cast_support[band] = (cast_peak >= MIN_SHADOW) & ~excluded
        matte[band] = np.where(ink_support[band] | cast_support[band], np.maximum(ink_peak, cast_peak), 0)
    return RegisteredMask(box, ink_support, cast_support, matte, protected, placement, ink_evidence)


def register_mask(image, model, prior, nominal, taps=None, *, observe_ink=False):
    """A fit for coverage can succeed even when inverse rendering leaves a readable rim."""
    placement, confidence = register(image, nominal, alignment_taps(model.glyph) if taps is None else taps)
    stats = {"enteredRegistration": True, "registrationConfidence": confidence,
             "enteredOpticsFit": False, "enteredSupport": False}
    if confidence < .68:
        return None, None, {**stats, "reason": "poor-cohort-registration"}
    chip, local = work_chip(image, placement, model.glyph.shape)
    evidence = paired_evidence(chip, prior, local)
    _, fit = fit_photo(evidence, prior, local, PARAMETERS)
    stats.update(enteredOpticsFit=True)
    if "fitParameters" not in fit:
        return None, None, {**stats, "reason": "insufficient-optical-evidence"}
    params = np.array([fit["fitParameters"][key] for key in PARAMETERS])
    # Keep the direct chroma registration when fitted geometry hurts independent edge evidence.
    evidence_gains = fit["validationLossIncreaseWithout"]
    if evidence_gains["registration"] <= 0:
        params[:3] = 0
    if evidence_gains["lumaSpread"] <= 0:
        params[3] = 0
    if evidence_gains["chromaOptics"] <= 0:
        params[[4, 7, 8]] = 0
    placement = placement_after(placement, prior, params)
    # The shared matte already encodes a sharp boundary. Positive fitted spread extends
    # support through a wider edge in either component without shrinking the glyph.
    params[3:5] = np.maximum(params[3:5], 0)
    params[5:7] = 1
    params[9:] = 0
    registered = mask_at(image, model, prior, placement, IDENTITY, observe_ink=observe_ink)
    expanded = mask_at(image, model, prior, placement, params, observe_ink=observe_ink)
    mask = RegisteredMask(
        expanded.box, expanded.ink | registered.ink, expanded.shadow | registered.shadow,
        np.maximum(expanded.matte, registered.matte), expanded.protected, placement,
        expanded.ink_evidence | registered.ink_evidence if observe_ink else None,
    )
    stats.update(enteredSupport=True, registration=vars(placement),
                 spreadSigmaPx={"luma": float(params[3] * placement.scale),
                                "chroma": float(params[4] * placement.scale)},
                 registeredPixels=int(registered.support.sum()), supportPixels=int(mask.support.sum()),
                 protectedPixels=int(mask.protected.sum()))
    if not mask.support.any():
        return (mask if observe_ink and mask.ink_evidence.any() else None), None, {**stats, "reason": "empty-cohort-support"}
    return mask, registered, {**stats, "reason": None}


def accept_raster(source, output, prior, placement):
    """Reuse the original per-photo acceptance test on the engine's rounded pixels."""
    before, local = work_chip(source, placement, prior.kernels[1].shape[1:])
    after, _ = work_chip(output, placement, prior.kernels[1].shape[1:])
    evidence = paired_evidence(before, prior, local)
    if evidence is None:
        return False, {"reason": "insufficient-validation-evidence"}
    points, kind, reference, observed, weight, validate, blocks = evidence
    reserved = (points[:, validate], kind[validate], reference[validate], observed[validate],
                weight[validate], validate[validate], blocks[:, validate])
    render = measured_render(after, prior, local, reserved, include_bands=False)
    profile = render["edgeProfile"]
    if profile["luma"] > 3.5 or max(profile["redChroma"], profile["blueChroma"]) > 4.5:
        return False, {**render, "reason": "visible-double-rim"}
    if render["loss"] >= .70 * render["inputLoss"] or not acceptable(render["visibility"]):
        return False, {**render, "reason": "visible-native-residual"}
    return True, {**render, "reason": None}


def ring_fill_has_uniform_surround(source, support):
    if not support.any():
        return False
    distance = distance_transform_edt(~support)
    near = (distance > 0) & (distance <= 12)
    far = (distance > 12) & (distance <= 24)
    if near.sum() < 32 or far.sum() < 32 or np.any(source[..., 3][near | far] != 255):
        return False

    def uniform(samples):
        lo, hi = np.percentile(samples, (5, 95), axis=0)
        return bool(np.max(hi - lo) <= 12)

    rgb = source[..., :3]
    # Match the measured removal worker's uniform-fill guard before exporting a ring fill.
    if uniform(rgb[near | far]):
        ring = far
    else:
        ring = None
        for radius in (12, 8):
            candidate = near & (distance <= radius)
            if candidate.sum() >= 32 and uniform(rgb[candidate]):
                ring = candidate
                break
        if ring is None:
            return False
    backdrop = np.rint(np.median(rgb[ring], axis=0))
    edge = rgb[distance == 1]
    return bool(edge.size and np.max(np.abs(edge - backdrop)) <= 18)
