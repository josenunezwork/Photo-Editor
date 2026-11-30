"""Register repeated text and estimate its write support on a native photograph."""
from dataclasses import dataclass

import numpy as np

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

    @property
    def support(self):
        return self.ink | self.shadow


def mask_at(image, model, prior, placement, params):
    box = region(image.shape, placement, model.glyph.shape)
    x0, y0, x1, y1 = box
    crop = image[y0:y1, x0:x1]
    shape = crop.shape[:2]

    def sample(planes, channel):
        step = channel * placement.scale
        return raster(planes, placement, shape, (y0 - step * params[8], x0 - step * params[7]))

    ink, transmission = coefficients(prior, params, sample)
    ink_peak = ink.max(axis=-1)
    cast_peak = (1 - transmission - ink).max(axis=-1)
    ink_support = ink_peak >= MIN_INK
    cast_support = cast_peak >= MIN_SHADOW
    # A same-colour substrate can look exactly like ink after a translucent overlay.
    # Leave those pixels alone even when an optical collar would otherwise reach them.
    protected = (np.max(np.abs(crop[..., :3] - model.colour), axis=-1) < 12) | (crop[..., 3] != 255)
    ink_support &= ~protected
    cast_support &= ~protected
    matte = np.maximum(ink_peak, cast_peak)
    matte[~(ink_support | cast_support)] = 0
    return RegisteredMask(box, ink_support, cast_support, matte, protected, placement)


def register_mask(image, model, prior, nominal, taps=None):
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
    if fit["validationLossIncreaseWithout"]["registration"] <= 0:
        params[:3] = 0
    placement = placement_after(placement, prior, params)
    # The shared matte already encodes a sharp boundary. Positive fitted spread extends
    # support through a wider edge in either component without shrinking the glyph.
    params[3:5] = np.maximum(params[3:5], 0)
    params[5:7] = 1
    params[9:] = 0
    registered = mask_at(image, model, prior, placement, IDENTITY)
    expanded = mask_at(image, model, prior, placement, params)
    mask = RegisteredMask(
        expanded.box, expanded.ink | registered.ink, expanded.shadow | registered.shadow,
        np.maximum(expanded.matte, registered.matte), expanded.protected, placement,
    )
    stats.update(enteredSupport=True, registration=vars(placement),
                 spreadSigmaPx={"luma": float(params[3] * placement.scale),
                                "chroma": float(params[4] * placement.scale)},
                 registeredPixels=int(registered.support.sum()), supportPixels=int(mask.support.sum()),
                 protectedPixels=int(mask.protected.sum()))
    if not mask.support.any():
        return None, None, {**stats, "reason": "empty-cohort-support"}
    return mask, registered, {**stats, "reason": None}


def accept_raster(source, output, prior, placement):
    """Reuse the original per-photo acceptance test on the engine's rounded pixels."""
    before, local = work_chip(source, placement, prior.kernels[1].shape[1:])
    after, _ = work_chip(output, placement, prior.kernels[1].shape[1:])
    evidence = paired_evidence(before, prior, local)
    if evidence is None:
        return False, {"reason": "insufficient-validation-evidence"}
    render = measured_render(after, prior, local, evidence, include_bands=False)
    profile = render["edgeProfile"]
    if profile["luma"] > 3.5 or max(profile["redChroma"], profile["blueChroma"]) > 4.5:
        return False, {**render, "reason": "visible-double-rim"}
    if render["loss"] >= .70 * render["inputLoss"] or not acceptable(render["visibility"]):
        return False, {**render, "reason": "visible-native-residual"}
    return True, {**render, "reason": None}
