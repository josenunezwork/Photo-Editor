"""Whether a filled place has the grain of the ground around it. One that was filled row by row, or softly, has the right light and shows all the same: along the rows, or in every direction, it stays alike from pixel to pixel where the ground does not."""
import cv2
import numpy as np

LONG, ROOM, RIM = 1100, 0.5, 6
"""The place and the ground around it, for such a share of its length, are looked at on a copy of so many pixels at most. What lies nearer to the mask than `RIM` pixels of it is neither."""
WAYS, STEPS, MOST = ((1, 0), (0, 1), (1, 1), (1, -1)), (1, 3), 24
"""Grain is how much the light changes over so many pixels, in four directions. A change by more than `MOST` of 255 is an edge and counts as so much."""
SIDE, FILLED, BARE, NEAREST, CALM = 16, 0.2, 0.6, 16, 0.25
"""It is read in squares of so many pixels, where such a share of one is filled, or is ground. A filled one is held against the calm ones among the `NEAREST` of ground, so that a quiet place beside leaves is none."""
LESS, VISIBLE, SHARE, FEWEST = 0.45, 1.2, 0.5, 4
"""A square is smeared that has less than such a share of the grain in any direction, and by more than so many steps of 255; a place is, where so many of its squares are."""
ENOUGH = 400
"""So many squares of a place tell of all of it."""


def _squares(plane):
    high, wide = (side // SIDE for side in plane.shape)
    return plane[:high * SIDE, :wide * SIDE].reshape(high, SIDE, wide, SIDE).mean(axis=(1, 3))


def _grain(light, is_read):
    """How much the light changes in each square, for each way and step, and the least share of it that could be read."""
    high, wide = light.shape
    changes, shares = [], []
    for step in STEPS:
        for across, down in WAYS:
            x, y = across * step, down * step
            here, there = np.s_[max(0, -y):high - max(0, y), max(0, -x):wide - max(0, x)], np.s_[max(0, y):high + min(0, y), max(0, x):wide + min(0, x)]
            both, change = np.zeros_like(light), np.zeros_like(light)
            both[here] = is_read[here] & is_read[there]
            change[here] = np.minimum(np.abs(light[there] - light[here]), MOST) * both[here]
            share = _squares(both)
            changes.append(_squares(change) / np.maximum(share, 1e-6))
            shares.append(share)
    return np.stack(changes), np.min(shares, axis=0)


def smeared(after, cover, least=0):
    """The box of what lacks the grain of the ground in a filled place, in the pixels of the picture; None where the place passes, or is too small to tell. It is filled where `cover` is more than `least`."""
    x, y, wide, high = cv2.boundingRect((cover > least).astype(np.uint8))
    room = int(ROOM * max(wide, high)) + 3 * SIDE
    left, top, right, bottom = max(0, x - room), max(0, y - room), min(cover.shape[1], x + wide + room), min(cover.shape[0], y + high + room)
    part, by = np.s_[top:bottom, left:right], max(1.0, max(right - left, bottom - top) / LONG)
    size = max(SIDE, round((right - left) / by)), max(SIDE, round((bottom - top) / by))
    light = cv2.resize(after[part], size, interpolation=cv2.INTER_AREA)[..., :3].mean(axis=-1, dtype=np.float32)
    hole = (cv2.resize((cover[part] > least) * np.uint8(255), size, interpolation=cv2.INTER_AREA) > 0).astype(np.uint8)
    inside, filled = _grain(light, hole > 0)
    around, bare = _grain(light, cv2.dilate(hole, np.ones((2 * RIM + 1, 2 * RIM + 1), np.uint8)) == 0)
    places, grounds = np.argwhere(filled > FILLED), np.argwhere(bare > BARE)
    if len(places) < FEWEST or len(grounds) < 2 * FEWEST:
        return None
    places = places[::max(1, len(places) // ENOUGH)]
    usual, is_smeared = around[:, grounds[:, 0], grounds[:, 1]], np.zeros(len(places), bool)
    for n, place in enumerate(places):
        near = np.argsort(((grounds - place) ** 2).sum(axis=1), kind='stable')[:NEAREST]
        ground, own = np.quantile(usual[:, near], CALM, axis=1), inside[:, place[0], place[1]]
        is_smeared[n] = (own + 0.5 < LESS * (ground + 0.5)).any() and (ground - own).max() > VISIBLE
    much = filled[places[:, 0], places[:, 1]]
    if much[is_smeared].sum() < SHARE * much.sum():
        return None
    (y0, x0), (y1, x1) = places[is_smeared].min(axis=0) * SIDE * by, (places[is_smeared].max(axis=0) + 1) * SIDE * by
    return int(left + x0), int(top + y0), int(min(right, left + x1)), int(min(bottom, top + y1))
