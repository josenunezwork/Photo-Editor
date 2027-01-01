"""A window of a photo made smaller out of its known pixels alone, strip by strip: a photo of 48 megapixels as floats would take more memory than a program may have."""
import cv2
import numpy as np

STRIP = 256
"""Rows that are worked on at a time."""


def smaller(img, unknown, at, size):
    """`at`: top, left, high, wide of the window; `size`: wide and high of what comes of it; `unknown`: a mark as large as the photo, or None.
    The mean color of the known pixels in each cell, as floats, and their share of it. Nobody sees what lies under see-through ground, so none of it may speak: that is an error."""
    top, left, high, wide = at
    rows = np.empty((high, size[0], 4), np.float32)
    for y in range(0, high, STRIP):
        part = np.s_[top + y:min(top + y + STRIP, top + high), left:left + wide]
        if img.shape[2] == 4 and img[part][..., 3].min() < 255:
            raise RuntimeError('The ground there is see-through.')
        known = np.ones(img[part].shape[:2], np.float32) if unknown is None else (~unknown[part]).astype(np.float32)
        rows[y:y + STRIP] = cv2.resize(np.dstack([img[part][..., :3] * known[..., None], known]), (size[0], len(known)), interpolation=cv2.INTER_AREA)
    small = cv2.resize(rows, size, interpolation=cv2.INTER_AREA)
    return small[..., :3] / np.maximum(small[..., 3:], 1e-3), small[..., 3]
