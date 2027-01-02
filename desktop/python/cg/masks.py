"""What is to be kept or stays in front, in whatever form a program has it."""
import numpy as np


def is_place(value):
    """Four numbers, as in (x0, y0, x1, y1). All else that names a part of a picture is a mask, of which pictures.mask takes every usual form."""
    return isinstance(value, (list, tuple, np.ndarray)) and (not isinstance(value, np.ndarray) or value.ndim == 1) and len(value) == 4 and all(isinstance(one, (int, float, np.integer, np.floating)) and not isinstance(one, (bool, np.bool_)) for one in value)


def each_of(keep):
    """Each by itself out of a mask, a cut-out, a place or a list of them."""
    return [one for part in keep for one in each_of(part)] if isinstance(keep, (list, tuple)) and not is_place(keep) else [keep]
