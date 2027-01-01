"""From where the light comes on a ground, by the shadows that cg.shadow laid on it. It is known again by the picture itself: a copy, a picture that something else was laid or
written on since, one that was saved and opened or made lighter, they all are new arrays."""
from dataclasses import dataclass

import cv2
import numpy as np

MOST, SPOTS = 32, 4000
"""So many grounds are remembered, the newest, and each by so many pixels of its thing and of the shadow."""
NEAR, ENOUGH = 8, 0.6
"""A pixel is the same that is no farther off than this, 0 to 255, and the thing is still there when this share of them is: something else may lie over a part of it."""
IN_STEP = 0.97
"""A ground that was made lighter or warmer as a whole still goes up and down where it did, so nearly."""
MOVED, LEAST = 3 * NEAR, 50
"""Only a pixel that the thing and its shadow changed by this much tells of them, or the empty ground would pass for the one with a faint shadow; and so many it takes."""
PLAIN, ONE_TONE = 10, 0.97
"""A ground is plain when this share of it is no farther than that from one even run of color."""
_grounds = []


@dataclass
class Ground:
    """`lit_from`: 'left', 'right' or None; `is_seen`: a photo shows it by its shadow; `holds`: the kind of the shadows."""
    lit_from: str | None = None
    is_seen: bool = False
    holds: str | None = None


def remember(before, after, ground):
    moved = np.flatnonzero(np.abs(after[..., :3].astype(np.int16) - before[..., :3]).max(axis=-1) >= MOVED)
    if moved.size < LEAST:
        return
    at = moved[::max(1, -(-moved.size // SPOTS))]
    _grounds.append((after.shape[:2], at, after.reshape(-1, 4)[at, :3].copy(), ground))
    del _grounds[:-MOST]


def of(picture):
    """The ground that this picture shows, or None where nothing is known of it."""
    flat, there = picture.reshape(-1, 4), []
    for size, at, then, ground in reversed(_grounds):
        if size == picture.shape[:2]:
            now = flat[at, :3]
            there.append((_share_kept(now, then), _in_step(now, then), ground))
    # The same thing may lie on two grounds in the same place: the nearest counts, and of two as near the newest.
    for which, least in ((0, ENOUGH), (1, IN_STEP)):
        best = max(there, key=lambda one: one[which], default=None)
        if best and best[which] >= least:
            return best[2]
    return None


def _share_kept(now, then):
    return float((np.abs(now.astype(np.int16) - then).max(axis=1) <= NEAR).mean())


def _in_step(now, then):
    """How nearly each of its colors goes up and down as it did, 0 to 1, whatever was made of its light."""
    one, other = (part.astype(np.float32) - part.mean(axis=0, dtype=np.float64).astype(np.float32) for part in (now, then))
    sizes = np.linalg.norm(one, axis=0) * np.linalg.norm(other, axis=0)
    return float((np.sum(one * other, axis=0) / np.maximum(sizes, 1e-6)).min())


def is_plain(picture):
    """Whether nothing stands on it, as on paper or on a wall that gets lighter to one side."""
    small = cv2.resize(picture[..., :3], (48, 48), interpolation=cv2.INTER_NEAREST).astype(np.float32).reshape(-1, 3)
    down, across = np.mgrid[:48, :48].reshape(2, -1).astype(np.float32)
    run = np.stack([np.ones_like(down), down, across, down * down, across * across, down * across], 1)
    even = run @ np.linalg.lstsq(run, small, rcond=None)[0]
    return float((np.abs(small - even).max(axis=1) <= PLAIN).mean()) >= ONE_TONE
