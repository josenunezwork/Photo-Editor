"""Estimate repeated translucent artwork on a shared gamma-sRGB raster."""
from dataclasses import dataclass

import numpy as np
from scipy import ndimage, optimize

MIN_SCENES = 4
MIN_INK = .018
MIN_SHADOW = .009
PAD = 32
CHROMA = np.array([1, -.5, -.5], dtype=np.float32)


@dataclass(frozen=True)
class TextModel:
    glyph: np.ndarray
    colour: np.ndarray
    opacity: float
    # dy, dx, sigma, strength, spread exponent in canonical pixels.
    shadow: np.ndarray
    uncertainty: dict


@dataclass(frozen=True)
class Placement:
    x: float
    y: float
    scale: float = 1.


def chroma(rgb):
    return rgb[..., 0].astype(np.float32) - .5 * (rgb[..., 1].astype(np.float32) + rgb[..., 2])


def median_edges(chromas):
    # Take the median of signed derivatives so unrelated product edges do not reinforce each other.
    height, width = chromas.shape[1:]
    dx = np.empty((height, width - 1), np.float32)
    dy = np.empty((height - 1, width), np.float32)
    for first in range(0, height, 32):
        end = min(first + 32, height)
        dx[first:end] = np.median(np.diff(chromas[:, first:end], axis=2), axis=0)
        dy[first:min(end, height - 1)] = np.median(np.diff(chromas[:, first:end + 1], axis=1), axis=0)
    return dy, dx


def glyph_seed(chromas):
    dy, dx = median_edges(chromas)
    magnet = np.zeros(chromas.shape[1:], np.float32)
    magnet[:-1] = np.maximum(magnet[:-1], np.abs(dy))
    magnet[:, :-1] = np.maximum(magnet[:, :-1], np.abs(dx))
    median = np.empty(chromas.shape[1:], np.float32)
    for first in range(0, median.shape[0], 32):
        median[first:first + 32] = np.median(chromas[:, first:first + 32], axis=0)
    local_floor = ndimage.minimum_filter(median, size=2 * PAD + 1)
    signal = np.maximum(median - np.maximum(local_floor, 0), 0)
    # Solid glyph cores must connect to a repeated chromatic edge.
    islands, count = ndimage.label(signal > 4)
    support = np.bincount(islands[magnet > 3], minlength=count + 1) >= 4
    support[0] = False
    repeat = np.mean(chromas > np.maximum(local_floor, 0) + 5, axis=0)
    signal[(repeat < .70) | ~support[islands]] = 0
    core = signal[signal > 12]
    if core.size < 50:
        raise ValueError("no-repeated-ink")
    glyph = np.clip(signal / np.percentile(core, 93), 0, 1).astype(np.float32)
    # Weak repeated product colours can survive the gradient median when the same hardware
    # occupies one part of the frame. A soft rim must be adjacent to well-supported ink.
    glyph[ndimage.distance_transform_edt(glyph < .25) > 4] = 0
    return glyph


def cast_shadow(glyph, model):
    dy, dx, sigma, strength, spread = model
    moved = ndimage.shift(glyph, (dy, dx), order=1, mode="constant", prefilter=False)
    blurred = ndimage.gaussian_filter(moved, sigma, mode="constant")
    return strength * np.power(blurred.clip(0, 1), spread)


def model_planes(model):
    return model.glyph, cast_shadow(model.glyph, model.shadow)


def region(shape, placement, model_shape):
    height, width = shape[:2]
    h, w = model_shape
    x, y, scale = placement.x, placement.y, placement.scale
    return (max(0, int(np.floor(x))), max(0, int(np.floor(y))),
            min(width, int(np.ceil(x + scale * (w - 1))) + 1),
            min(height, int(np.ceil(y + scale * (h - 1))) + 1))


def project(image, placement, shape):
    matrix = np.eye(2) * placement.scale
    offset = (placement.y, placement.x)
    channels = [ndimage.affine_transform(channel, matrix, offset, output_shape=shape,
                                         order=1, mode="constant", prefilter=False, cval=0)
                for channel in np.moveaxis(image, -1, 0)]
    return np.stack(channels, axis=-1)


def raster_coefficients(planes, placement, image_shape, opacity, shadow=True):
    x0, y0, x1, y1 = region(image_shape, placement, planes[0].shape)
    scale = placement.scale
    glyph, cast = (ndimage.affine_transform(
        plane, np.eye(2) / scale, ((y0 - placement.y) / scale, (x0 - placement.x) / scale),
        output_shape=(max(0, y1 - y0), max(0, x1 - x0)),
        order=1, mode="constant", prefilter=False,
    ) for plane in planes)
    tint = glyph * opacity
    cover = cast * (1 - glyph) if shadow else np.zeros_like(glyph)
    tint[tint < MIN_INK] = 0
    cover[cover < MIN_SHADOW] = 0
    return (x0, y0, x1, y1), tint, cover


def anchors(covered, y, x):
    h, w = covered.shape
    rows, cols = np.arange(h)[:, None], np.arange(w)[None, :]
    left = np.maximum.accumulate(np.where(covered, -1, cols), axis=1)[y, x]
    right = np.minimum.accumulate(np.where(covered, w, cols)[:, ::-1], axis=1)[:, ::-1][y, x]
    top = np.maximum.accumulate(np.where(covered, -1, rows), axis=0)[y, x]
    bottom = np.minimum.accumulate(np.where(covered, h, rows)[::-1], axis=0)[::-1][y, x]
    return np.stack([left, right, top, bottom])


def substrate(rgb, y, x, neighbours, scale=1.):
    h, w = rgb.shape[:2]
    left, right, top, bottom = neighbours
    a, b, c, d = (rgb[y, left.clip(0, w - 1)].astype(np.float32),
                  rgb[y, right.clip(0, w - 1)].astype(np.float32),
                  rgb[top.clip(0, h - 1), x].astype(np.float32),
                  rgb[bottom.clip(0, h - 1), x].astype(np.float32))
    horizontal = (x - left) / np.maximum(right - left, 1)
    vertical = (y - top) / np.maximum(bottom - top, 1)
    across = (a * (1 - horizontal[:, None]) + b * horizontal[:, None])
    down = (c * (1 - vertical[:, None]) + d * vertical[:, None])
    hcost = np.abs(a - b).mean(axis=-1) + .12 * (right - left) / scale
    vcost = np.abs(c - d).mean(axis=-1) + .12 * (bottom - top) / scale
    hcost[(left < 0) | (right >= w)] = np.inf
    vcost[(top < 0) | (bottom >= h)] = np.inf
    return np.where((hcost < vcost)[:, None], across, down), np.minimum(hcost, vcost)


def sample_indices(mask, count, rng):
    indices = np.flatnonzero(mask)
    return np.unravel_index(rng.choice(indices, min(count, indices.size), replace=False), mask.shape)


def alignment_taps(glyph):
    rng = np.random.default_rng(7)
    near = ndimage.maximum_filter(glyph, size=13)
    y, x = sample_indices((glyph > .15) | ((near > .65) & (glyph < .02)), 5000, rng)
    value = glyph[y, x]
    return y, x, value


def register(image, initial, taps):
    """Match ink geometry using bounded chroma correlation independent of the fit colour."""
    y, x, glyph = taps
    center_y, center_x = np.mean(y), np.mean(x)
    signal = chroma(image)
    pattern = glyph - glyph.mean()
    norm = np.linalg.norm(pattern)

    def assess(placement):
        x0, y0, scale = placement
        iy = y0 + scale * y
        ix = x0 + scale * x
        if np.mean((ix >= 0) & (iy >= 0) & (ix < image.shape[1]) & (iy < image.shape[0])) < .98:
            return 1.
        values = ndimage.map_coordinates(signal, (iy, ix), order=1, prefilter=False)
        values = values - np.median(values[glyph < .05])
        values = np.clip(values, -20, 130)
        values -= values.mean()
        return -np.dot(values, pattern) / max(1., norm * np.linalg.norm(values))

    # The label box can include different amounts of padding at different artwork sizes.
    scales = sorted(set([initial.scale * .95, initial.scale, initial.scale * 1.05, 1.]))
    starts = []
    for scale in scales:
        if not .6 * initial.scale <= scale <= 1.45 * initial.scale:
            continue
        start_x = initial.x + (initial.scale - scale) * center_x
        start_y = initial.y + (initial.scale - scale) * center_y
        for dx in (-5, 0, 5):
            for dy in (-5, 0, 5):
                start = (start_x + dx, start_y + dy, scale)
                starts.append((assess(start), start))
    best, start = min(starts)
    if best > -.40:
        return initial, float(-best)
    # Use a small, smooth refinement around the strongest coarse match.
    bounds = [(start[0] - 5, start[0] + 5), (start[1] - 5, start[1] + 5),
              (start[2] * .98, start[2] * 1.02)]
    fine = optimize.minimize(assess, start, method="Powell", bounds=bounds,
                             options={"maxiter": 13, "xtol": .002, "ftol": .0005})
    if fine.fun < best:
        return Placement(*map(float, fine.x)), float(-fine.fun)
    return Placement(*start), float(-best)


def refine_glyph(projected, glyph, opacity, colour, shadow):
    cast = cast_shadow(glyph, shadow)
    footprint = (glyph > .009) | (cast * (1 - glyph) > MIN_SHADOW)
    y, x = np.where(glyph > 0)
    neighbours = anchors(footprint, y, x)
    g = glyph[y, x]
    s = cast[y, x]
    transmission = 1 - s * (1 - g)
    multiplier = (1 - opacity * g) * transmission
    derivative = (1 - opacity * g) * s - opacity * transmission
    offset = g[:, None] * opacity * colour
    deltas = np.full((len(projected), len(y)), np.nan, dtype=np.float32)
    for index, photo in enumerate(projected):
        observed = photo[y, x]
        clean, cost = substrate(photo, y, x, neighbours)
        sensitivity = derivative[:, None] * clean + opacity * colour
        leverage = (sensitivity ** 2).sum(axis=-1)
        supported = (cost < 12) & (leverage > 800.)
        expected = clean * multiplier[:, None] + offset
        delta = ((observed - expected) * sensitivity).sum(axis=-1) / np.maximum(leverage, 1)
        deltas[index, supported] = delta[supported]
    estimate = glyph.copy()
    minimum = min(12, max(4, len(projected) // 4))
    refined = 0
    for first in range(0, len(y), 8192):
        end = first + 8192
        columns = deltas[:, first:end]
        valid = np.count_nonzero(np.isfinite(columns), axis=0) >= minimum
        step = np.nanmedian(columns[:, valid], axis=0).clip(-.21, .21)
        estimate[y[first:end][valid], x[first:end][valid]] += step
        refined += np.count_nonzero(valid)
    return estimate.clip(0, 1), int(refined)


def fit_model(projected):
    """Fit the shared physical coefficients using a separate observed substrate for each raster."""
    if len(projected) < MIN_SCENES:
        raise ValueError("too-few-distinct-scenes")
    chromas = np.empty(projected.shape[:-1], dtype=np.int16)
    for index, photo in enumerate(projected):
        chromas[index] = chroma(photo)
    glyph = glyph_seed(chromas)
    del chromas
    ink_distance = ndimage.distance_transform_edt(glyph < .04)
    use = ink_distance < 22
    rng = np.random.default_rng(3)
    groups = [sample_indices(mask, 650, rng) for mask in (
        glyph > .92, (.06 < glyph) & (glyph <= .92),
        (ink_distance < 7) & (glyph < .06), (ink_distance >= 7) & use,
    )]
    y, x = [np.concatenate(axis) for axis in zip(*groups)]
    neighbours = anchors(use, y, x)
    observations, substrates, weights = [], [], []
    for image in projected:
        observed = image[y, x]
        clean, uncertainty = substrate(image, y, x, neighbours)
        observations.append(observed)
        substrates.append(clean)
        weights.append(np.where(uncertainty < 35, 1 / (1 + uncertainty / 7), 0))
    observed, clean, weight = map(np.asarray, (observations, substrates, weights))
    # Slopes are anchored by variation across independent scenes at each pixel. Intercepts
    # carry ink colour. A constant underlying surface leaves the opacity and colour confounded.
    valid = weight > 0
    core = glyph[y, x] > .9
    positions = np.sum(valid, axis=0) >= 3
    count = np.maximum(1, valid.sum(axis=0))
    clean_mean = np.sum(clean * valid[..., None], axis=0) / count[:, None]
    centered = (clean - clean_mean) * valid[..., None]
    spread = np.sqrt(np.sum(centered ** 2, axis=(0, 2)) / (3 * count))
    diverse = positions & core & (spread > 12)
    if np.count_nonzero(diverse) < 20:
        raise ValueError("insufficient-substrate-variation")

    # Estimate robust per-pixel slopes across the cohort, then pool supported glyph cores.
    slope = np.sum(centered * observed, axis=(0, 2)) / np.maximum(1, np.sum(centered ** 2, axis=(0, 2)))
    initial_opacity = float(np.clip(1 - np.median(slope[diverse]), .16, .87))
    tint = glyph[y, x] * initial_opacity
    ink_samples = (observed - clean * (1 - tint)[None, :, None]) / np.maximum(tint, .02)[None, :, None]
    initial_colour = np.clip(np.median(ink_samples[valid & diverse[None, :]], axis=0), 0, 255)

    # Refine the per-pixel regression seed with the coupled RGB forward equation.
    yy, xx = np.where(valid)
    chosen = rng.choice(len(yy), min(len(yy), 24_000), replace=False)
    rows, points = yy[chosen], xx[chosen]
    c, u = observed[rows, points], clean[rows, points]
    w = np.sqrt(weight[rows, points])[:, None]
    gy, gx = y[points], x[points]
    g = glyph[gy, gx]
    dy_grid, dx_grid = y.astype(np.float32), x.astype(np.float32)

    def shadow_at(params):
        dy, dx, sigma, strength, exponent = params
        blur = ndimage.gaussian_filter(glyph, sigma, mode="constant")
        samples = ndimage.map_coordinates(blur, (dy_grid - dy, dx_grid - dx), order=1,
                                          mode="constant", prefilter=False)
        return strength * samples.clip(0, 1) ** exponent

    def residual(params):
        opacity, *colour, dy, dx, sigma, strength, exponent = params
        cover = shadow_at((dy, dx, sigma, strength, exponent))[points] * (1 - g)
        tint = g * opacity
        predicted = u * ((1 - tint) * (1 - cover))[:, None] + tint[:, None] * colour
        return ((predicted - c) * w).ravel()

    params = [initial_opacity, *initial_colour, 0., 0., 4., .30, .8]
    fit = optimize.least_squares(residual, params, loss="soft_l1", f_scale=3.5, diff_step=.015,
                                 bounds=([.12, 0, 0, 0, -15, -15, .7, 0, .35],
                                         [.90, 255, 255, 255, 15, 15, 9, .85, 2.0]),
                                 x_scale=[.25, 80, 80, 80, 5, 5, 4, .4, .5], max_nfev=28)
    opacity, *colour, dy, dx, sigma, strength, exponent = fit.x
    if float(np.dot(colour, CHROMA)) < 12:
        raise ValueError("ink-colour-ambiguous")
    robust = np.median(np.abs(fit.fun))
    no_shadow = fit.x.copy()
    no_shadow[7] = 0.
    exposed = (g < .08) & (shadow_at(fit.x[4:])[points] > .035)
    shadow_gain = 0.
    if np.count_nonzero(exposed) >= 100:
        null_error = np.abs(residual(no_shadow).reshape(-1, 3))[exposed]
        fitted_error = np.abs(fit.fun.reshape(-1, 3))[exposed]
        shadow_gain = float(np.median(null_error - fitted_error))
    # A narrow achromatic fringe can absorb a JPEG edge mismatch without identifying a cast shadow.
    shadow_supported = bool(sigma > 1.25 and strength > .035 and shadow_gain > .8)
    if not shadow_supported:
        dy, dx, sigma, strength, exponent = 0., 0., 1., 0., 1.
    uncertainties = {
        "diverseCorePixels": int(diverse.sum()),
        "coreOpacityIqr": list(map(float, np.percentile(1 - slope[diverse], [25, 75]))),
        "weightedResidualMedian": float(robust),
        "fitEvaluations": fit.nfev,
        "shadowSupported": shadow_supported,
        "exposedShadowResidualGain": shadow_gain,
        "scenes": len(projected),
    }
    shadow = np.array([dy, dx, sigma, strength, exponent])
    glyph, supported = refine_glyph(projected, glyph, opacity, np.array(colour), shadow)
    uncertainties["refinedCoveragePixels"] = supported
    # Use the same coverage samples on render and export so a saved estimate reproduces its footprint.
    glyph = np.rint(glyph * 65535).astype(np.float32) / 65535
    return TextModel(glyph, np.array(colour), float(opacity), shadow, uncertainties)


def evaluate_and_render(image, model, planes, placement, *, apply_shadow=True, correct_opacity=True):
    """Publish only pixels inside the native footprint after a local residual check."""
    box, tint, cover = raster_coefficients(planes, placement, image.shape, model.opacity, apply_shadow)
    x0, y0, x1, y1 = box
    patch = image[y0:y1, x0:x1]
    footprint = (tint > 0) | (cover > 0)
    # A faint fringe is ambiguous when it meets detail already close to the fitted ink colour.
    # In that fringe, leave the photographed detail in place instead of amplifying it as shadow.
    weak = footprint & (tint < .08) & (cover < .10)
    protected = np.zeros_like(weak)
    protected[weak] = np.max(np.abs(patch[..., :3][weak] - model.colour), axis=-1) < 12
    tint[protected] = 0
    cover[protected] = 0
    footprint &= ~protected
    core = tint > model.opacity * .88
    stats = {"enteredInversion": False, "maskPixels": int(footprint.sum()),
             "inkColouredFringePixelsPreserved": int(protected.sum())}
    if core.sum() < 50 or np.any(patch[..., 3][footprint] != 255):
        return None, None, {**stats, "reason": "insufficient-opaque-ink-support"}

    y, x = sample_indices(core, 1600, np.random.default_rng(42))
    points = anchors(footprint, y, x)
    reference, bracket_cost = substrate(patch[..., :3], y, x, points, placement.scale)
    if np.count_nonzero(bracket_cost < 30) < 50:
        return None, None, {**stats, "reason": "no-stable-photo-background"}
    stable = bracket_cost < 30
    core_rgb = patch[y, x, :3]
    observed = chroma(core_rgb)
    baseline = chroma(reference)
    shadowed_baseline = baseline * (1 - cover[y, x])
    leverage = float(np.dot(model.colour, CHROMA)) - shadowed_baseline
    usable = stable & (np.abs(leverage) > 22)
    if np.count_nonzero(usable) < 50:
        return None, None, {**stats, "reason": "no-photo-ink-contrast"}
    flat = usable & (bracket_cost < 12)
    if np.count_nonzero(flat) < 50:
        return None, None, {**stats, "reason": "no-verified-flat-core"}
    shadowed_rgb = reference[flat] * (1 - cover[y, x][flat, None])
    contrast = model.colour - shadowed_rgb
    measured = ((core_rgb[flat] - shadowed_rgb) * contrast).sum(axis=-1) / (contrast ** 2).sum(axis=-1)
    raw_correction = float(np.median(measured / tint[y, x][flat]))
    stats.update(opacityCorrection=raw_correction, opacitySamples=int(flat.sum()))
    if not .74 <= raw_correction <= 1.26:
        return None, None, {**stats, "reason": "opacity-inconsistent"}
    factor = float(np.clip(raw_correction, .86, 1.14)) if correct_opacity else 1.
    tint *= factor
    keep = (1 - tint) * (1 - cover)
    if keep[footprint].min(initial=1) < .10:
        return None, None, {**stats, "reason": "ill-conditioned-inverse"}

    stats["enteredInversion"] = True
    restored = (patch[..., :3][footprint] - tint[footprint, None] * model.colour) / keep[footprint, None]
    # Clipping beyond codec noise signals a mismatched matte or an unreliable opacity fit.
    clip_fraction = float(np.mean((restored < -12) | (restored > 267)))
    stats["clipFraction"] = clip_fraction
    core_ink = tint[y, x][usable]
    core_keep = keep[y, x][usable]
    before = float(np.median(np.abs(observed[usable] - baseline[usable])))
    after = float(np.median(np.abs((observed[usable] - core_ink * np.dot(model.colour, CHROMA))
                                   / core_keep - baseline[usable])))
    stats.update(beforeChroma=before, afterChroma=after)
    if clip_fraction > .12 or after >= .55 * before:
        return None, None, {**stats, "reason": "high-removal-residual"}
    core_result = (core_rgb[flat] - tint[y, x][flat, None] * model.colour) / keep[y, x][flat, None]
    luma_error = np.abs(np.mean(core_result - reference[flat], axis=-1))
    luma_median, luma_p75 = map(float, np.percentile(luma_error, [50, 75]))
    stats.update(flatCoreLumaMedian=luma_median, flatCoreLumaP75=luma_p75)
    if luma_median > 8 or luma_p75 > 18:
        return None, None, {**stats, "reason": "visible-core-ghost"}

    result = image.copy()
    result[y0:y1, x0:x1, :3][footprint] = np.rint(restored).clip(0, 255).astype(np.uint8)
    return result, (box, tint, cover), {**stats, "reason": None}
