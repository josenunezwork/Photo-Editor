"""Fit a local affine transform against visible pixels surrounding a catalogue edit."""
from dataclasses import dataclass

import numpy as np
from scipy.ndimage import gaussian_filter
from scipy.optimize import least_squares
from scipy.signal import find_peaks

from siblingRegistration import luma, project, resize, sample, tone_fit

SEARCH_EDGE = 160
PHASES = np.array([(x, y) for y in (-5, -2, 0, 2, 5) for x in (-5, -2, 0, 2, 5)])
REFINE_LIMIT = 8


@dataclass
class Donor:
    path: str
    sha: str
    family: frozenset
    gray: np.ndarray
    box: np.ndarray


def search_grid(rgba):
    gray = gaussian_filter(luma(resize(rgba, SEARCH_EDGE)), .65)
    height, width = gray.shape
    grid = np.full((SEARCH_EDGE, SEARCH_EDGE), 255, np.float32)
    top, left = (SEARCH_EDGE - height) // 2, (SEARCH_EDGE - width) // 2
    grid[top:top+height, left:left+width] = gray
    return grid


def product_box(gray, excluded=None):
    product = gray < 232
    if excluded is not None:
        product &= ~excluded
    y, x = np.nonzero(product)
    if len(x) < 100:
        return np.array([[-.5, -.5], [.5, .5]])
    return np.quantile(np.column_stack((x, y)), [.02, .98], axis=0) / SEARCH_EDGE - .5


def cell_size(gray, visible, native_edge):
    # Long, visible parallel boundaries estimate the spacing of plates or rails.
    spacing = []
    for axis in (0, 1):
        slope = np.abs(np.gradient(gray, axis=axis))
        profile = np.mean((slope >= 8) & visible, axis=1-axis)
        peaks, _ = find_peaks(profile, height=.065, prominence=.035, distance=6)
        gaps = np.diff(peaks)
        if len(gaps) >= 2:
            spacing.extend(gaps[gaps <= SEARCH_EDGE / 4])
    measured = np.median(spacing) if len(spacing) >= 2 else SEARCH_EDGE / 10
    return round(np.clip(measured / SEARCH_EDGE, .045, .18) * native_edge)


def select_indices(indices, count):
    return indices[np.linspace(0, len(indices) - 1, min(count, len(indices)), dtype=int)]


def rank_ring(bank, boxes, target_box, points, reference):
    """Compare every admitted family member with two framing seeds and a translation grid."""
    count = len(bank)
    ratio = np.clip(np.diff(boxes, axis=1)[:, 0] /
                    np.maximum(np.diff(target_box, axis=0)[0], .1), .65, 1.55)
    shift = boxes.mean(axis=1) - target_box.mean(axis=0) * ratio
    best = np.full(count, np.inf)
    transforms = np.repeat(np.eye(3)[None], count, axis=0)
    indices = np.arange(count)
    for scales, offsets in ((np.ones_like(ratio), np.zeros_like(shift)), (ratio, shift)):
        positions = points[None] * scales[:, None] + offsets[:, None]
        # Nearest working-grid samples are only seeds. The affine fit and check use bilinear samples.
        grid = np.rint(positions[:, None] * SEARCH_EDGE + (SEARCH_EDGE - 1) / 2
                        + PHASES[None, :, None]).astype(np.int16)
        valid = (grid >= 0).all(axis=(2, 3)) & (grid < SEARCH_EDGE).all(axis=(2, 3))
        x, y = np.moveaxis(np.clip(grid, 0, SEARCH_EDGE - 1), -1, 0)
        values = bank[indices[:, None, None], y, x]
        delta = values - reference
        delta -= np.mean(delta, axis=2, keepdims=True).clip(-28, 28)
        error = np.mean(np.abs(delta), axis=2)
        error += .06 * np.linalg.norm(PHASES, axis=1)
        error[~valid] = np.inf
        phase = np.argmin(error, axis=1)
        improve = error[indices, phase] < best
        transforms[improve, 0, 0] = scales[improve, 0]
        transforms[improve, 1, 1] = scales[improve, 1]
        transforms[improve, :2, 2] = offsets[improve] + PHASES[phase[improve]] / SEARCH_EDGE
        best = np.minimum(best, error[indices, phase])
    return np.argsort(best, kind='stable'), best, transforms


def refine_affine(donor, matrix, points, values, center, extent, *, limit, steps):
    normalized = (points - center) / extent
    design = np.column_stack((normalized, np.ones(len(points))))
    initial = project(matrix, points)
    observed = sample(donor, initial)
    valid = np.isfinite(observed)
    if valid.sum() < .97 * len(values):
        return matrix
    gain, offset = tone_fit(observed[valid], values[valid])
    design, initial, values = design[valid], initial[valid], values[valid]

    # Parallel rails can leave a shear unobservable. Favor the framing seed along that direction.
    penalty = np.zeros((4, 6))
    penalty[:, :4] = np.eye(4) * max(donor.shape) * np.sqrt(len(values)) * .35

    def loss(delta):
        moved = initial + design @ delta.reshape(3, 2)
        return np.r_[sample(donor, moved, outside=-255) * gain + offset - values, penalty @ delta]

    def jac(delta):
        moved = initial + design @ delta.reshape(3, 2)
        step = .25 / max(donor.shape)
        dx = (sample(donor, moved + [step, 0], outside=-255)
              - sample(donor, moved - [step, 0], outside=-255)) / (2 * step)
        dy = (sample(donor, moved + [0, step], outside=-255)
              - sample(donor, moved - [0, step], outside=-255)) / (2 * step)
        intensity = (design[:, :, None] * np.stack((dx, dy), axis=1)[:, None] * gain).reshape(-1, 6)
        return np.concatenate((intensity, penalty))

    original = np.zeros(6)
    bound = np.tile([extent * .15, extent * .15, limit], (2, 1)).T.ravel()
    result = least_squares(loss, original, jac=jac, bounds=(-bound, bound),
                           loss='soft_l1', f_scale=3, max_nfev=steps)
    if not np.isfinite(result.x).all():
        return matrix
    delta = result.x.reshape(3, 2)
    refined = matrix.copy()
    linear = delta[:2].T / extent
    refined[:2, :2] += linear
    refined[:2, 2] += delta[2] - linear @ center
    singular = np.linalg.svd(refined[:2, :2], compute_uv=False)
    if np.linalg.det(refined[:2, :2]) <= 0 or singular[0] > 1.8 or singular[1] < .55:
        return matrix
    return refined



def fit_error(donor, matrix, points, reference):
    values = sample(donor, project(matrix, points))
    if not np.isfinite(values).all():
        return np.inf
    gain, offset = tone_fit(values, reference)
    return float(np.mean(np.abs(values * gain + offset - reference)))


def native_affine(gray, seed, work, points, values, center, extent, neighbors, noise):
    candidates = [np.eye(3), seed, work]
    # Integer shifts recover sharp native edges that were ambiguous on the reduced search grid.
    pixel = 1 / max(gray.shape)
    for start in (seed, work):
        translation = np.round((project(start, center[None])[0] - center) / pixel) * pixel
        for dx, dy in np.ndindex(3, 3):
            shift = np.eye(3)
            shift[:2, 2] = translation + pixel * np.array([dx - 1, dy - 1])
            candidates.append(shift)
    best = min(candidates, key=lambda trial: fit_error(gray, trial, points, values))
    refined = refine_affine(gray, best, points, values, center, extent, limit=2 / SEARCH_EDGE, steps=10)
    key = lambda trial: fit_error(gray, trial, points, values)
    best = min((best, refined), key=key)
    if neighbors:
        neighbor = min(neighbors, key=key)
        # Prefer the adjoining transform when the new ring cannot distinguish its predicted pixels.
        if key(neighbor) <= key(best) + .15 * noise:
            return neighbor
    return best

def measure_noise(rgb, visible):
    # Differences of adjacent equally spaced samples remove a local slope before estimating noise.
    gray = luma(rgb)
    values = []
    for axis in (0, 1):
        plane = np.moveaxis(gray, axis, 0)
        clear = np.moveaxis(visible, axis, 0)
        flat = np.abs(plane[2:] - plane[:-2]) < 6
        use = flat & clear[2:] & clear[1:-1] & clear[:-2] & (plane[1:-1] < 246)
        highpass = np.abs(plane[1:-1] - (plane[2:] + plane[:-2]) / 2)
        values.append(highpass[use])
    residual = np.concatenate(values)
    # A one-code-value floor also covers quantization in an otherwise perfectly flat image.
    return max(1., float(np.quantile(residual, .90) * np.sqrt(4 / 3))) if len(residual) else 1.
