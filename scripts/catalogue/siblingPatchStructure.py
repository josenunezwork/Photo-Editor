"""Find visible contours that a sibling patch must continue across the artwork."""
import numpy as np
from scipy.ndimage import binary_dilation, maximum_filter, minimum_filter

from siblingRegistration import coordinates, project, sample


def structure_probes(gray, mask, excluded, matte, distance, spacing):
    guard = binary_dilation(excluded, iterations=2)
    flat_ink = (distance >= 4) & (maximum_filter(matte, 7) - minimum_filter(matte, 7) <= 6)
    reach = int(np.clip(spacing + 8, 16, 160))
    near = binary_dilation(mask, iterations=8) & ~guard
    probes = []
    extrapolated_risk = np.zeros(mask.shape, bool)
    for tx, ty in ((1, 0), (0, 1), (1, 1), (1, -1)):
        nx, ny = -ty, tx
        slope = np.roll(gray, (-2 * ny, -2 * nx), axis=(0, 1)) - np.roll(
            gray, (2 * ny, 2 * nx), axis=(0, 1))
        along = np.roll(gray, (-2 * ty, -2 * tx), axis=(0, 1)) - np.roll(
            gray, (2 * ty, 2 * tx), axis=(0, 1))
        aligned = (np.abs(slope) >= 15) & (np.abs(slope) >= 2 * np.abs(along))
        y, x = np.nonzero(aligned & (flat_ink | near))
        interior = (x >= 8) & (y >= 8) & (x < gray.shape[1] - 8) & (y < gray.shape[0] - 8)
        y, x = y[interior], x[interior]
        strength = slope[y, x]
        core = flat_ink[y, x]
        probes.append(np.column_stack((x[core], y[core], nx * np.ones(core.sum()),
                                       ny * np.ones(core.sum()), strength[core])))
        ring_y, ring_x, strength = y[~core], x[~core], strength[~core]
        predictions = []
        for sign in (-1, 1):
            direction = []
            dx, dy = tx * sign, ty * sign
            stable = np.ones(len(ring_x), bool)
            for step in (3, 6):
                yy, xx = ring_y - step * dy, ring_x - step * dx
                stable &= ~guard[yy, xx] & (slope[yy, xx] * np.sign(strength) >= .6 * np.abs(strength))
            xx, yy, edge = ring_x[stable], ring_y[stable], strength[stable]
            # Stop at the first clean flank after the edit. A separate nearby mark needs its own evidence.
            entered = np.zeros(len(xx), bool)
            live = np.ones(len(xx), bool)
            for step in range(1, reach + 1):
                xq, yq = xx + dx * step, yy + dy * step
                inside = (xq >= 2) & (xq < gray.shape[1] - 2) & (yq >= 2) & (yq < gray.shape[0] - 2)
                active = np.flatnonzero(live & inside)
                covered = mask[yq[active], xq[active]]
                picked = active[covered]
                if len(picked):
                    direction.append(np.column_stack((yq[picked] * gray.shape[1] + xq[picked], edge[picked])))
                live[active[~covered & (entered[active] | (step >= 8))]] = False
                entered[picked] = True
                if not np.any(live & inside):
                    break
            records = np.concatenate(direction) if direction else np.empty((0, 2))
            predictions.append(records)
        first, second = predictions
        cells = np.concatenate([first[:, 0], second[:, 0]]).astype(int)
        extrapolated_risk.flat[cells] = True
        # A visible edge can end under the mark. Only agreeing flanks certify its continuation.
        for polarity in (-1, 1):
            first_side = first[np.sign(first[:, 1]) == polarity]
            second_side = second[np.sign(second[:, 1]) == polarity]
            common, a, b = np.intersect1d(first_side[:, 0].astype(int), second_side[:, 0].astype(int),
                                          return_indices=True)
            strength = polarity * np.minimum(np.abs(first_side[a, 1]), np.abs(second_side[b, 1]))
            y, x = np.divmod(common, gray.shape[1])
            probes.append(np.column_stack((x, y, nx * np.ones(len(x)), ny * np.ones(len(x)), strength)))
    evidence = np.concatenate(probes).astype(np.float32)
    if len(evidence):
        # Several flanks can predict the same position. Keep the strongest witness per signed direction.
        evidence = evidence[np.argsort(-np.abs(evidence[:, 4]), kind='stable')]
        keys = np.column_stack((evidence[:, :4], np.sign(evidence[:, 4])))
        evidence = evidence[np.unique(keys, axis=0, return_index=True)[1]]
    risk = extrapolated_risk
    risk[evidence[:, 1].astype(int), evidence[:, 0].astype(int)] = True
    return evidence, binary_dilation(risk, iterations=2) & mask


def continues_structure(gray, matrix, evidence, shape):
    if not len(evidence):
        return True
    x, y, nx, ny, slope = evidence.T

    def at(offset):
        points = coordinates(x + offset * nx, y + offset * ny, shape)
        return sample(gray, project(matrix, points))

    # A subpixel fit may put an edge on either adjacent pixel.
    response = np.stack([(at(offset + 2) - at(offset - 2)) * np.sign(slope) for offset in (-1, 0, 1)])
    match = np.max(np.nan_to_num(response, nan=0), axis=0) >= np.maximum(7, .35 * np.abs(slope))
    return int((~match).sum()) <= len(match) // 10
