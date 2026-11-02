"""Populate fixed numerical signatures in the image, never during installation at task time."""
import numpy as np
from pymatting import estimate_alpha_cf, estimate_foreground_ml
from matting import matte_foreground

image = np.zeros((16, 16, 3), dtype=np.float64)
image[:, 8:] = 1
trimap = np.zeros((16, 16), dtype=np.float64)
trimap[:, 7:9] = 0.5
trimap[:, 9:] = 1
matte_foreground(image, trimap)
