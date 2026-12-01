"""Register a second photograph using visible product detail outside the edit."""
from dataclasses import dataclass

import numpy as np
from PIL import Image
from scipy.ndimage import (distance_transform_edt, gaussian_filter, map_coordinates,
                           maximum_filter)
from scipy.optimize import least_squares

WORK_EDGE = 448


def resize(image, edge):
    height, width = image.shape[:2]
    scale = min(1, edge / max(height, width))
    return np.asarray(Image.fromarray(image).resize(
        (round(width * scale), round(height * scale)), Image.Resampling.LANCZOS))


def work_mask(mask, shape):
    height, width = shape
    return np.asarray(Image.fromarray(mask.astype(np.uint8) * 255).resize(
        (width, height), Image.Resampling.BOX)) != 0


def luma(image):
    return image[..., :3].astype(np.float32) @ np.array([.2126, .7152, .0722], np.float32)


def coordinates(x, y, shape):
    height, width = shape
    scale = max(shape)
    return np.stack(((x + .5 - width / 2) / scale, (y + .5 - height / 2) / scale), axis=-1)


def project(matrix, points):
    numerator = points @ matrix[:2, :2].T + matrix[:2, 2]
    denominator = points @ matrix[2, :2] + matrix[2, 2]
    with np.errstate(divide='ignore', invalid='ignore'):
        return numerator / denominator[..., None]


def sample(image, points, *, outside=np.nan):
    height, width = image.shape[:2]
    scale = max(height, width)
    x, y = points.T * scale
    coords = (y + (height - 1) / 2, x + (width - 1) / 2)
    if image.ndim == 2:
        return map_coordinates(image, coords, order=1, mode='constant', cval=outside)
    return np.stack([map_coordinates(channel, coords, order=1, mode='constant', cval=outside,
                                     output=np.float32) for channel in image.transpose(2, 0, 1)], axis=-1)


@dataclass
class Features:
    points: np.ndarray
    descriptors: np.ndarray


def features(gray, excluded):
    # A zero-mean patch tolerates a change of finish or exposure. Two scales handle different framing.
    points, descriptors = [], []
    offsets = np.arange(-5, 6, dtype=np.float32)
    distance = distance_transform_edt(~excluded) if excluded.any() else None
    for step in (1.5, 2.7):
        smoothed = gaussian_filter(gray, step / 2)
        gy, gx = np.gradient(smoothed)
        xx, xy, yy = (gaussian_filter(value, step * 1.3) for value in (gx * gx, gx * gy, gy * gy))
        strength = (xx * yy - xy * xy) / (xx + yy + 1e-4)
        eligible = (strength == maximum_filter(strength, size=7)) & (strength > 2)
        radius = int(np.ceil(8 * step))
        eligible[:radius] = eligible[-radius:] = False
        eligible[:, :radius] = eligible[:, -radius:] = False
        if distance is not None:
            eligible &= distance > radius
        y, x = np.nonzero(eligible)
        # Cap each cell separately so repeated doors cannot crowd out the frame and hardware.
        cells = (y // 56) * 16 + x // 56
        order = np.argsort(-strength[y, x], kind='stable')
        counts = np.zeros(128, np.int32)
        kept = []
        for i in order:
            cell = cells[i]
            if counts[cell] < 11:
                kept.append(i)
                counts[cell] += 1
        y, x = y[kept], x[kept]
        gy, gx = np.meshgrid(offsets * step, offsets * step, indexing='ij')
        patches = map_coordinates(smoothed, (y[:, None, None] + gy, x[:, None, None] + gx), order=1)
        patches = patches.reshape(len(x), offsets.size ** 2)
        patches -= patches.mean(axis=1, keepdims=True)
        norm = np.linalg.norm(patches, axis=1)
        keep = norm > 18
        points.append(coordinates(x[keep], y[keep], gray.shape))
        descriptors.append(patches[keep] / norm[keep, None])
    return Features(np.concatenate(points), np.concatenate(descriptors))


def correspondence(first, second):
    a, b = first.descriptors, second.descriptors
    if len(a) < 2 or len(b) < 2:
        return first.points[:0], second.points[:0]
    score = a @ b.T
    left = np.arange(len(a))
    right = np.argmax(score, axis=1)
    mutual = np.argmax(score, axis=0)[right] == left
    best = score[left, right].copy()
    # The same corner can appear at both descriptor scales. It is one spatial match.
    for shift in range(0, len(a), 64):
        batch = slice(shift, shift + 64)
        delta = second.points[right[batch], None] - second.points[None]
        score[batch][np.sum(delta ** 2, axis=-1) < (.012 ** 2)] = -1
    runner_up = score.max(axis=1)
    keep = mutual & (best > .86) & ((1 - best) < .78 * (1 - runner_up))
    return first.points[keep], second.points[right[keep]]


def equations(target, donor):
    x, y = target.T
    u, v = donor.T
    one, zero = np.ones_like(x), np.zeros_like(x)
    return np.stack((np.stack((x, y, one, zero, zero, zero, -x * u, -y * u), axis=-1),
                     np.stack((zero, zero, zero, x, y, one, -x * v, -y * v), axis=-1)), axis=1)


def feature_homography(target, donor, pixel_scale):
    if len(target) < 12:
        return None, 0
    threshold = 2.25 / pixel_scale
    system = equations(target, donor)
    rng = np.random.default_rng(0)
    picks = np.stack([rng.choice(len(target), 4, replace=False) for _ in range(192)])
    a = system[picks].reshape(-1, 8, 8)
    b = donor[picks].reshape(-1, 8, 1)
    valid = np.abs(np.linalg.det(a)) > 1e-11
    models = np.linalg.solve(a[valid], b[valid]).reshape(-1, 8)
    if not len(models):
        return None, 0
    matrices = np.column_stack((models, np.ones(len(models)))).reshape(-1, 3, 3)
    predictions = project(matrices[0], target)[None] if len(matrices) == 1 else np.stack([
        project(matrix, target) for matrix in matrices])
    errors = np.linalg.norm(predictions - donor, axis=-1)
    inliers = errors < threshold
    best = np.argmax(inliers.sum(axis=1))
    support = inliers[best]
    count = int(support.sum())
    if count < max(12, .26 * len(target)) or np.min(np.ptp(target[support], axis=0)) < .14:
        return None, count
    matrix, _, rank, _ = np.linalg.lstsq(system[support].reshape(-1, 8), donor[support].ravel(), rcond=None)
    return (np.append(matrix, 1).reshape(3, 3) if rank == 8 else None), count


def tone_fit(donor, target, *, axis=0):
    # Bound photometric compensation so a geometric mismatch cannot be hidden by a large recolour.
    d = donor - np.median(donor, axis=axis)
    t = target - np.median(target, axis=axis)
    features = np.abs(d) > 12
    gain = np.clip(np.sum(np.where(features, d * t, 0), axis=axis) /
                   np.maximum(np.sum(np.where(features, d * d, 0), axis=axis), 1), .8, 1.25)
    gain = np.where(np.sum(features, axis=axis) >= 24, gain, 1)
    offset = np.clip(np.median(target - donor * gain, axis=axis), -28, 28)
    return gain, offset


def dense_evidence(gray, mask, excluded):
    distance = distance_transform_edt(~mask)
    near = (distance >= 3) & (distance <= 25) & ~excluded
    gy, gx = np.gradient(gray)
    detail = maximum_filter(np.hypot(gx, gy), size=9)
    structure = (detail > 6) | (gray < 236)
    y, x = np.where(near & structure)
    cells = (x // 12 + y // 12) % 3
    texture = detail[y, x] > 6
    values = gray[y, x]
    evidence = []
    for split in (cells != 0, cells == 0):
        pick = np.flatnonzero(split)
        if len(pick) > 3200:
            pick = np.random.default_rng(0).choice(pick, 3200, replace=False)
        evidence.append((coordinates(x[pick], y[pick], gray.shape), values[pick], texture[pick]))
    return evidence


def residual(donor, matrix, fit, check):
    x, y, _ = fit
    source = sample(donor, project(matrix, x))
    valid = np.isfinite(source)
    if valid.sum() < .97 * len(y):
        return None
    gain, offset = tone_fit(source[valid], y[valid])
    x, y, texture = check
    source = sample(donor, project(matrix, x))
    valid = np.isfinite(source)
    if valid.sum() < .97 * len(y) or (texture & valid).sum() < 30:
        return None
    error = np.abs(source[valid] * gain + offset - y[valid])
    return {"median": float(np.median(error)), "p90": float(np.quantile(error, .90)),
            "edgeP90": float(np.quantile(error[texture[valid]], .90))}


def refine_registration(target, donor, matrix, mask, excluded):
    fit, check = dense_evidence(target, mask, excluded)
    if min(len(fit[0]), len(check[0])) < 100:
        return None, {"reason": "insufficient-local-evidence"}
    initial = residual(donor, matrix, fit, check)
    if initial is None or initial['edgeP90'] > 60:
        return None, {"reason": "initial-ring-mismatch", "initial": initial}
    x, y, _ = fit
    donor_values = sample(donor, project(matrix, x))
    valid = np.isfinite(donor_values)
    x, y, donor_values = x[valid], y[valid], donor_values[valid]
    gain, offset = tone_fit(donor_values, y)
    base = matrix.ravel()[:8]
    bound = np.array([.028, .028, .012, .028, .028, .012, .045, .045])

    def loss(delta):
        moved = np.append(base + delta, 1).reshape(3, 3)
        value = sample(donor, project(moved, x), outside=-255)
        return (value * gain + offset - y).astype(np.float64)

    # Finite differences on float32 samples need a step larger than one sample's rounding.
    def jac(delta):
        unit = np.eye(8) * 0.00008
        return np.column_stack([(loss(delta + step) - loss(delta - step)) / .00016 for step in unit])

    fit_result = least_squares(loss, np.zeros(8), jac=jac, bounds=(-bound, bound),
                               loss='soft_l1', f_scale=7, max_nfev=16)
    refined = np.append(base + fit_result.x, 1).reshape(3, 3)
    final = residual(donor, refined, fit, check)
    if final is None or final['edgeP90'] + final['median'] > initial['edgeP90'] + initial['median']:
        refined, final = matrix, initial
    stats = {"initial": initial, "final": final, "fitSamples": len(x), "checkSamples": len(check[0]),
             "retainedRefinement": refined is not matrix}
    if final['median'] > 8 or final['p90'] > 19 or final['edgeP90'] > 23:
        return None, {**stats, "reason": "refined-ring-mismatch"}
    return refined, stats
