"""Native catalogue text inversion with separately fitted luminance and chroma spread."""
from dataclasses import dataclass

import numpy as np
from scipy import ndimage, optimize

from cohortTextModel import MIN_INK, MIN_SHADOW, Placement, anchors, region, substrate

# JPEG-like opponent coordinates in gamma-encoded sRGB. Chroma uses difference units.
TO_COMPONENTS = np.array([[.299, .587, .114], [1, -.587 / .701, -.114 / .701],
                          [-.299 / .886, -.587 / .886, 1]], dtype=np.float32)
TO_RGB = np.linalg.inv(TO_COMPONENTS)
SPREADS = np.array([-1, 0, .45, .85, 1.35, 2., 3.])
IDENTITY = np.array([0., 0., 0., 0., 0., 1., 1., 0., 0., 0., 0., 0.])
PARAMETERS = ("dx", "dy", "scaleDelta", "lumaSpread", "chromaSpread", "opacityFactor", "shadowFactor",
              "chromaDx", "chromaDy", "lumaInkShift", "redInkShift", "blueInkShift")


@dataclass(frozen=True)
class PhotoPrior:
    kernels: tuple
    center: np.ndarray
    span: float
    colour: np.ndarray
    opacity: float
    has_shadow: bool


def prepare_photo_prior(model, planes):
    glyph, cast = planes
    # For a locally constant substrate, convolution distributes over the ink,
    # shadow and interaction terms of the knockout transmission equation.
    cover = cast * (1 - glyph)
    features = np.stack((glyph, cover, glyph * cover)).astype(np.float32)
    kernels = [features + (features - ndimage.gaussian_filter(features, (0, .85, .85)))]
    kernels.append(features)
    kernels.extend(ndimage.gaussian_filter(features, (0, sigma, sigma), mode="constant")
                   for sigma in SPREADS[2:])
    y, x = np.where(glyph > .2)
    center = np.array([(y.min() + y.max()) / 2, (x.min() + x.max()) / 2])
    span = max(1., np.ptp(y) / 2, np.ptp(x) / 2)
    return PhotoPrior(tuple(kernels), center, span, TO_COMPONENTS @ model.colour, model.opacity,
                      bool(np.any(cover > MIN_SHADOW)))


def spread_bracket(spread):
    lower = np.clip(np.searchsorted(SPREADS, spread) - 1, 0, len(SPREADS) - 2)
    factor = (spread - SPREADS[lower]) / (SPREADS[lower + 1] - SPREADS[lower])
    return lower, factor


def placement_after(initial, prior, params):
    dx, dy, size = params[:3]
    scale = initial.scale * (1 + size / prior.span)
    cy, cx = prior.center
    return Placement(initial.x + dx * initial.scale + (initial.scale - scale) * cx,
                     initial.y + dy * initial.scale + (initial.scale - scale) * cy, scale)


def coefficients(prior, params, sample):
    opacity = prior.opacity * params[5]
    strength = params[6]
    values = []
    for channel, spread in enumerate(params[3:5]):
        index, mix = spread_bracket(spread)
        features = sample(prior.kernels[index if mix < 1 else index + 1], channel)
        if 0 < mix < 1:
            features = (1 - mix) * features + mix * sample(prior.kernels[index + 1], channel)
        glyph, cover, interaction = features.clip(0, 1)
        ink = (opacity * glyph).clip(0, .89)
        transmission = (1 - ink - strength * cover + opacity * strength * interaction).clip(.12, 1)
        values.append((ink, transmission))
    return tuple(np.stack((luma, chroma, chroma), axis=-1)
                 for luma, chroma in zip(*values))


def raster(planes, placement, shape, offset):
    scale = placement.scale
    y, x = offset
    return np.stack([ndimage.affine_transform(
        plane, np.eye(2) / scale, ((y - placement.y) / scale, (x - placement.x) / scale),
        output_shape=shape, order=1, prefilter=False,
    ) for plane in planes])


def work_chip(image, initial, shape):
    x0, y0, x1, y1 = region(image.shape, initial, shape)
    # An interpolated chip adds blur the native inverse then incorrectly removes.
    # Stride over native samples at larger scales to retain the camera's own spread.
    unit = max(1, int(initial.scale))
    view = image[y0:y1:unit, x0:x1:unit, :3]
    return view, Placement((initial.x - x0) / unit, (initial.y - y0) / unit,
                           initial.scale / unit)


def paired_evidence(chip, prior, placement):
    """Use separate spatial blocks for fitting and checking the residual."""
    glyph, shadow, _ = raster(prior.kernels[1], placement, chip.shape[:2], (0, 0))
    guard = ndimage.maximum_filter((glyph > .018) | (shadow > .008), size=15)
    rng = np.random.default_rng(57)
    coords, kinds = [], []
    for kind, plane, mask, count in (
        (0, glyph, (glyph > .06) & (glyph < .94), 1500),
        (1, glyph, glyph > .94, 900),
        (2, shadow, (glyph < .018) & (shadow > .035) & (shadow < .32), 1200),
    ):
        y, x = np.where(mask)
        if not y.size:
            continue
        y, x = np.stack((y, x))[:, rng.choice(y.size, min(y.size, count), replace=False)]
        dy = plane[(y + 1).clip(max=plane.shape[0] - 1), x] - plane[(y - 1).clip(min=0), x]
        dx = plane[y, (x + 1).clip(max=plane.shape[1] - 1)] - plane[y, (x - 1).clip(min=0)]
        across = abs(dx) >= abs(dy)
        sy = np.sign(dy).astype(int) * ~across
        sx = np.sign(dx).astype(int) * across
        pair = np.stack((np.stack((y - sy, x - sx)), np.stack((y + sy, x + sx))), axis=-1)
        valid = ((pair >= 0) & (pair < np.array(chip.shape[:2])[:, None, None])).all(axis=(0, 2))
        valid &= (pair[..., 0] // 20 == pair[..., 1] // 20).all(axis=0)
        if kind != 1:
            valid &= np.maximum(abs(dx), abs(dy)) > (.08 if kind == 0 else .012)
        coords.append(pair[:, valid])
        kinds.append(np.full(np.count_nonzero(valid), kind))
    if not coords:
        return None
    points = np.concatenate(coords, axis=1)
    kind = np.concatenate(kinds)
    y, x = points.reshape(2, -1)
    reference, cost = substrate(chip, y, x, anchors(guard, y, x), placement.scale)
    stable = np.max(cost.reshape(-1, 2), axis=1) < 22
    if stable.sum() < 180:
        return None
    points, kind = points[:, stable], kind[stable]
    y, x = points
    reference = (reference @ TO_COMPONENTS.T).reshape(-1, 2, 3)[stable]
    observed = chip[y, x].astype(np.float32) @ TO_COMPONENTS.T
    weights = 1 / (1 + cost.reshape(-1, 2)[stable].max(axis=1) / 10)
    block_y, block_x = (points.mean(axis=-1) / 20).astype(int)
    validate = (block_y + 3 * block_x) % 4 == 0
    if min(validate.sum(), (~validate).sum()) < 45 or (kind[validate] == 0).sum() < 20:
        return None
    return points, kind, reference, observed, weights, validate, np.stack((block_y, block_x))


def corrected_samples(prior, local, params, points, observed):
    placement = placement_after(local, prior, params)
    source = (points.astype(np.float32) - np.array([placement.y, placement.x])[:, None, None]) / placement.scale
    phase = np.array([params[8], params[7]])[:, None, None]
    ink, transmission = coefficients(prior, params, lambda planes, channel: np.stack([
        ndimage.map_coordinates(plane, source - channel * phase, order=1, prefilter=False) for plane in planes
    ]))
    return (observed - ink * (prior.colour + params[9:])) / transmission


def signals(delta, kind):
    average = delta.mean(axis=1)
    gradient = delta[:, 1] - delta[:, 0]
    return np.where((kind != 1)[:, None], gradient, average)


def objective(values, kind, weight):
    # Edge gradients determine geometry and spread. A smaller absolute term keeps a
    # broad letter interior from drifting when its two rims happen to balance.
    derivative = signals(values, kind)
    all_residuals = np.concatenate((derivative, .35 * values.mean(axis=1)), axis=1)
    return (all_residuals * np.sqrt(weight)[:, None]).ravel()


def robust_score(values):
    return float(np.mean(8 * (np.sqrt(1 + (values / 4) ** 2) - 1)))


def visibility(delta, baseline, kind, blocks, signature):
    result = {}
    values, expected = signals(delta, kind), signals(baseline, kind)
    shape = signals(signature, kind)
    for label, group in (("inkEdge", 0), ("inkCore", 1), ("shadowEdge", 2)):
        chosen = kind == group
        if chosen.sum() < 16:
            continue
        result[label] = {}
        for label_channel, channel in (("luma", 0), ("redChroma", 1), ("blueChroma", 2)):
            if group == 2 and channel:
                # Chroma at the edge of a black multiply shadow is substrate-dependent.
                # A codec fringe and a product colour seam can have opposite signs here.
                continue
            # Signs follow the expected physical overlay. Negative residual is an
            # inverted letter, including a bright halo where the input was dark.
            direction = np.sign(shape[:, channel])
            selected = chosen & (np.abs(shape[:, channel]) > (1. if group != 1 else 4.))
            if selected.sum() < 16:
                continue
            before = expected[:, channel] * direction
            after = values[:, channel] * direction
            tile = []
            for key in np.unique(blocks[:, selected], axis=1).T:
                same = selected & (blocks == key[:, None]).all(axis=0)
                if same.sum() >= 10:
                    tile.append(abs(np.median(after[same])))
            result[label][label_channel] = {
                "before": float(np.median(before[selected])),
                "signedAfter": float(np.median(after[selected])),
                "rawAfter": float(np.median(values[selected, channel])),
                "tileP80": float(np.percentile(tile, 80)) if tile else 0.,
                "samples": int(selected.sum()),
            }
    return result


def acceptable(visibility_by_region):
    for region_values in visibility_by_region.values():
        for channel in region_values.values():
            before, after, tile = abs(channel["before"]), abs(channel["signedAfter"]), channel["tileP80"]
            # Small coherent shapes remain visible even if the aggregate gradient loss
            # falls. Permit codec noise and reject both under- and over-subtraction.
            if after > 3.5 or tile > 8 or (after > 1.4 and after >= .65 * before):
                return False
    return True


def fit_photo(evidence, prior, placement, active):
    if evidence is None:
        return None, {"reason": "insufficient-fit-evidence"}
    points, kind, reference, observed, weight, validate, blocks = evidence
    train = ~validate
    initial = IDENTITY.copy()
    names = np.array(PARAMETERS)
    moves = np.array([2.5, 2.5, min(6., .036 * prior.span), 1., 1.5, .13, .25, .4, .4, 3., 3., 3.])
    lower = np.array([-2.5, -2.5, -moves[2], -1., -1., .77, .40, -.8, -.8, -8., -8., -8.])
    upper = np.array([2.5, 2.5, moves[2], 2., 3., min(1.23, .87 / prior.opacity), 1.45, .8, .8, 8., 8., 8.])
    active = np.isin(names, active) & ((names != "shadowFactor") | prior.has_shadow)

    def cost(active_params):
        params = initial.copy()
        params[active] = active_params
        recovered = corrected_samples(prior, placement, params, points[:, train], observed[train])
        error = objective(recovered - reference[train], kind[train], weight[train])
        penalty = 10 * (params[active] - initial[active]) / moves[active]
        return np.concatenate((error, penalty))

    params = initial.copy()
    if active.any():
        # Avoid the derivative kink at zero spread when starting the optical fit.
        seed = initial.copy()
        seed[3:5] = .08, .4
        low, high = lower[active], upper[active]
        start = np.clip(seed[active], low, high)
        step = moves[active] * .015

        def jacobian(values):
            # A relative perturbation at zero offset vanishes in the float32 sampler.
            base = cost(values)
            derivatives = []
            for index, distance in enumerate(step):
                trial = values.copy()
                trial[index] += distance if values[index] + distance <= high[index] else -distance
                derivatives.append((cost(trial) - base) / (trial[index] - values[index]))
            return np.column_stack(derivatives)

        fit = optimize.least_squares(cost, start, jac=jacobian, bounds=(low, high), loss="soft_l1",
                                     f_scale=4, x_scale=moves[active], max_nfev=25)
        params[active] = fit.x
    points, kind, reference, observed, weight, blocks = (
        points[:, validate], kind[validate], reference[validate], observed[validate],
        weight[validate], blocks[:, validate])
    baseline = observed - reference
    fixed = corrected_samples(prior, placement, initial, points, observed) - reference
    recovered = corrected_samples(prior, placement, params, points, observed) - reference
    signature = baseline - fixed
    input_loss, fixed_loss, fitted_loss = (robust_score(objective(values, kind, weight))
                                           for values in (baseline, fixed, recovered))
    visibility_fixed = visibility(fixed, baseline, kind, blocks, signature)
    visibility_fit = visibility(recovered, baseline, kind, blocks, signature)
    counterfactual = {}
    for label, indices in (("registration", [0, 1, 2]), ("lumaSpread", [3]), ("chromaOptics", [4, 7, 8]),
                           ("opacity", [5]), ("shadowStrength", [6]), ("inkColour", [9, 10, 11])):
        if not active[indices].any():
            continue
        ablated = params.copy()
        ablated[indices] = initial[indices]
        error = corrected_samples(prior, placement, ablated, points, observed) - reference
        counterfactual[label] = robust_score(objective(error, kind, weight)) - fitted_loss
    stats = {"fitParameters": dict(zip(PARAMETERS, map(float, params))),
             "validationLossIncreaseWithout": counterfactual,
             "fitTrainPairs": int(train.sum()), "fitValidationPairs": int(validate.sum()),
             "inputLoss": input_loss, "fixedLoss": fixed_loss, "fittedLoss": fitted_loss,
             "fixedVisibility": visibility_fixed, "fittedVisibility": visibility_fit}
    if fitted_loss < .97 * fixed_loss and fitted_loss < .70 * input_loss and acceptable(visibility_fit):
        return params, {**stats, "reason": None, "fitSelection": "per-photo"}
    if fixed_loss < .70 * input_loss and acceptable(visibility_fixed):
        return initial, {**stats, "reason": None, "fitSelection": "cohort"}
    reason = "visible-letter-residual" if not acceptable(visibility_fit) else "unclear-residual-improvement"
    return None, {**stats, "reason": reason}


def edge_profile(glyph, reference, residual):
    """Detect a light/dark double rim that cancels in a signed gradient median."""
    levels = np.digitize(glyph, [.06, .22, .46, .70, .92])
    tones = np.digitize(reference[..., 0], [96, 210])
    ranges = []
    for tone in np.unique(tones):
        profile = []
        for level in np.unique(levels):
            group = (tones == tone) & (levels == level)
            if group.sum() >= 24:
                profile.append(np.median(residual[group], axis=0))
        if len(profile) >= 3:
            ranges.append(np.ptp(profile, axis=0))
    peak = np.max(ranges, axis=0) if ranges else np.zeros(3)
    return dict(zip(("luma", "redChroma", "blueChroma"), map(float, peak)))


def render_patch(image, model, prior, placement, chosen):
    chosen = np.asarray(chosen)
    box = region(image.shape, placement, model.glyph.shape)
    x0, y0, x1, y1 = box
    patch = image[y0:y1, x0:x1]
    output = patch.copy()
    mask = np.zeros(patch.shape[:2], dtype=bool)
    preserved, clipped = 0, 0
    def sample(planes, channel, y):
        shift = channel * placement.scale
        offset = (y0 + y - shift * chosen[8], x0 - shift * chosen[7])
        return raster(planes, placement, patch[y:y + 192].shape[:2], offset)

    for y in range(0, patch.shape[0], 192):
        slab = patch[y:y + 192]
        ink, transmission = coefficients(prior, chosen, lambda planes, channel: sample(planes, channel, y))
        shadow = 1 - transmission - ink
        max_ink, max_shadow = ink.max(axis=-1), shadow.max(axis=-1)
        footprint = (max_ink >= MIN_INK) | (max_shadow >= MIN_SHADOW)
        # Matching product ink can touch the weak edge of a shifted estimate.
        weak = footprint & (max_ink < .10) & (max_shadow < .11)
        protected = np.zeros_like(weak)
        protected[weak] = np.max(np.abs(slab[..., :3][weak] - model.colour), axis=-1) < 12
        footprint &= ~protected
        if np.any(slab[..., 3][footprint] != 255):
            return None, None, {"reason": "insufficient-opaque-ink-support"}
        observed = slab[..., :3][footprint].astype(np.float32) @ TO_COMPONENTS.T
        restored = ((observed - ink[footprint] * (prior.colour + chosen[9:])) / transmission[footprint]) @ TO_RGB.T
        clipped += int(np.count_nonzero((restored < -12) | (restored > 267)))
        preserved += int(protected.sum())
        mask[y:y + 192] = footprint
        output[y:y + 192, :, :3][footprint] = np.rint(restored).clip(0, 255).astype(np.uint8)
    pixels = int(mask.sum())
    clip = clipped / max(1, 3 * pixels)
    stats = {"enteredInversion": True, "maskPixels": pixels, "clipFraction": clip,
             "fittedRegistration": vars(placement), "inkColouredFringePixelsPreserved": preserved}
    if clip > .12:
        return None, None, {**stats, "reason": "high-removal-residual"}
    return output, (box, mask), stats


def evaluate_photo(image, model, prior, initial, *, active=PARAMETERS):
    """Run the gate before emitting a native raster. Refusals carry the original bytes upstream."""
    chip, local = work_chip(image, initial, model.glyph.shape)
    evidence = paired_evidence(chip, prior, local)
    chosen, stats = fit_photo(evidence, prior, local, active)
    stats.update(enteredPhotoFit=True, enteredInversion=False)
    if chosen is None:
        return None, None, stats
    placement = placement_after(initial, prior, chosen)
    patch, render, rendering = render_patch(image, model, prior, placement, chosen)
    stats.update(rendering)
    if patch is None:
        return None, None, stats
    (x0, y0, x1, y1), _ = render
    result = image.copy()
    result[y0:y1, x0:x1] = patch
    output, _ = work_chip(result, initial, model.glyph.shape)
    actual = measured_render(output, prior, local, evidence, include_bands=False)
    stats["renderedLoss"] = actual["loss"]
    stats["renderedVisibility"] = actual["visibility"]
    stats["renderedEdgeProfile"] = actual["edgeProfile"]
    profile = actual["edgeProfile"]
    if profile["luma"] > 3.5 or max(profile["redChroma"], profile["blueChroma"]) > 4.5:
        return None, None, {**stats, "reason": "visible-double-rim"}
    if actual["loss"] >= .70 * actual["inputLoss"] or not acceptable(actual["visibility"]):
        return None, None, {**stats, "reason": "visible-native-residual"}
    return result, render, stats


def assess_render(source, result, prior, placement):
    """Measure signed residuals on the decoded, rounded raster for local proof."""
    shape = prior.kernels[1].shape[1:]
    chip, local = work_chip(source, placement, shape)
    output, _ = work_chip(result, placement, shape)
    evidence = paired_evidence(chip, prior, local)
    return None if evidence is None else measured_render(output, prior, local, evidence)


def measured_render(output, prior, local, evidence, *, include_bands=True):
    points, kind, reference, observed, weight, _, blocks = evidence
    y, x = points
    after = output[y, x].astype(np.float32) @ TO_COMPONENTS.T
    fixed = corrected_samples(prior, local, IDENTITY, points, observed)
    baseline, delta = observed - reference, after - reference
    values = visibility(delta, baseline, kind, blocks, observed - fixed)
    edges = kind == 0
    source = (points[:, edges] - np.array([local.y, local.x])[:, None, None]) / local.scale
    glyph = ndimage.map_coordinates(prior.kernels[1][0], source, order=1, prefilter=False)
    profile = edge_profile(glyph, reference[edges], delta[edges])
    if include_bands:
        luma = delta[..., 0]
        for label, part in (("inkEdge", 0), ("inkCore", 1), ("shadowEdge", 2)):
            selected = kind == part
            if selected.any():
                values.setdefault(label, {})["lumaAtSamples"] = {
                    "outer": float(np.median(luma[selected, 0])),
                    "inner": float(np.median(luma[selected, 1])),
                }
    return {"loss": robust_score(objective(delta, kind, weight)),
            "inputLoss": robust_score(objective(baseline, kind, weight)), "visibility": values,
            "edgeProfile": profile}
