"""Masks and places in whatever form a program has them."""
import numpy as np


def flat(value):
    """The mask of what cutout gave; anything else as it is."""
    own = getattr(value, 'mask', None)
    return own if isinstance(own, np.ndarray) else value


def is_place(value):
    """Four numbers, as in (x0, y0, x1, y1)."""
    return isinstance(value, (list, tuple, np.ndarray)) and len(value) == 4 and all(isinstance(one, (int, float, np.integer, np.floating)) for one in value)


def is_mask(value):
    return isinstance(value, np.ndarray) and value.ndim == 2


def each_of(keep):
    """Each by itself out of a mask, a cut-out, a place or a list of them."""
    keep = flat(keep)
    return [one for part in keep for one in each_of(part)] if isinstance(keep, (list, tuple)) and not is_place(keep) else [keep]
