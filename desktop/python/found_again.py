"""Finds the things of the given photos again in a finished picture, wherever it has them: moved, sized, turned or mirrored, but never bent."""
import functools
from dataclasses import dataclass

import cv2
import numpy as np

EDGE, MOST_OF_ONE, LEAST_POINTS = 1400, 4, 14
MIRRORED = 1.5


@dataclass(frozen=True, eq=False)
class Photo:
    """A given photo, on white. `cut`: the mask of the one thing that stands out in it. `drawn`: that, or what is not see-through, as in a logo. None where there is no such thing."""
    name: str
    rgb: np.ndarray
    cut: np.ndarray | None = None
    drawn: np.ndarray | None = None

    @property
    def size(self):
        return self.rgb.shape[1], self.rgb.shape[0]


@dataclass(frozen=True, eq=False)
class Found:
    """`to` leads from the photo's pixels to those of the picture; `file` and `size` are the picture's, `at` is the middle of the thing in it."""
    photo: Photo
    file: int
    size: tuple
    to: np.ndarray
    scale: float
    points: int

    def lead(self, spots):
        return np.asarray(spots, float) @ self.to[:, :2].T + self.to[:, 2]

    @property
    def at(self):
        if self.photo.cut is None:
            return self.lead([self.photo.size[0] / 2, self.photo.size[1] / 2])
        ys, xs = np.nonzero(self.photo.cut > 0.5)
        return self.lead([xs.mean(), ys.mean()])


def _points(rgb, mask=None, is_mirrored=False):
    by = min(1.0, EDGE / max(rgb.shape[:2]))
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    if by < 1:
        gray = cv2.resize(gray, None, fx=by, fy=by, interpolation=cv2.INTER_AREA)
    if mask is not None:
        mask = cv2.dilate((cv2.resize(mask, gray.shape[::-1], interpolation=cv2.INTER_AREA) > 0.5).astype(np.uint8) * 255, np.ones((9, 9), np.uint8))
    if is_mirrored:
        gray, mask = gray[:, ::-1].copy(), None if mask is None else mask[:, ::-1].copy()
    points, prints = cv2.SIFT_create(6000, contrastThreshold=0.015).detectAndCompute(gray, mask)
    return np.array([one.pt for one in points], np.float32).reshape(-1, 2) / by, prints


@functools.lru_cache(None)
def _own_points(photo, is_mirrored):
    return _points(photo.rgb, photo.cut, is_mirrored)


def _corners(photo):
    if photo.cut is None:
        width, height = photo.size
        return np.array([[0, 0], [width, 0], [width, height], [0, height]], float)
    ys, xs = np.nonzero(photo.cut > 0.5)
    return np.array([[xs.min(), ys.min()], [xs.max(), ys.min()], [xs.max(), ys.max()], [xs.min(), ys.max()]], float)


def _places(photo, file, size, spots, prints, is_mirrored):
    own, own_prints = _own_points(photo, is_mirrored)
    if own_prints is None or prints is None or len(own) < LEAST_POINTS:
        return []
    out, is_free, matcher = [], np.ones(len(spots), bool), cv2.FlannBasedMatcher({'algorithm': 1, 'trees': 4}, {'checks': 64})
    while len(out) < MOST_OF_ONE:
        free = np.nonzero(is_free)[0]
        if len(free) < LEAST_POINTS:
            break
        # From the picture to the photo, so that a thing which stands there three times is found three times.
        pairs = [(free[one.queryIdx], one.trainIdx) for one, next_one in (near for near in matcher.knnMatch(prints[free], own_prints, k=2) if len(near) == 2) if one.distance < 0.8 * next_one.distance]
        if len(pairs) < LEAST_POINTS:
            break
        to, fits = cv2.estimateAffinePartial2D(own[[k for _, k in pairs]], spots[[k for k, _ in pairs]], method=cv2.RANSAC, ransacReprojThreshold=max(3.0, max(size) / 500), maxIters=8000, confidence=0.999)
        if to is None or fits.sum() < LEAST_POINTS:
            break
        scale = float(np.hypot(to[0, 0], to[1, 0]))
        if not 0.05 < scale < 12:
            break
        if is_mirrored:
            to = to @ np.array([[-1, 0, photo.size[0] - 1], [0, 1, 0], [0, 0, 1]], float)
        found = Found(photo, file, size, to, scale, int(fits.sum()))
        out.append(found)
        around = found.lead(_corners(photo)).astype(np.float32).reshape(-1, 1, 2)
        is_free &= np.array([cv2.pointPolygonTest(around, (float(x), float(y)), False) < 0 for x, y in spots])
    return out


def found_in(photos, pictures):
    """Every place of every photo's thing in each of the pictures, which are RGB."""
    out = []
    for file, rgb in enumerate(pictures):
        size, (spots, prints) = (rgb.shape[1], rgb.shape[0]), _points(rgb)
        for photo in photos:
            plain, turned = (_places(photo, file, size, spots, prints, is_mirrored) for is_mirrored in (False, True))
            # It is there turned round only where it is not there as it was.
            out += turned if turned and (not plain or max(one.points for one in turned) > MIRRORED * max(one.points for one in plain)) else plain
    return out
