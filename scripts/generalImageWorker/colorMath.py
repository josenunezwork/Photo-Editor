"""Vectorized colour conversions under the native sRGB D65 white point."""

import numpy as np


_LAB_EPSILON = 216 / 24389
_LAB_KAPPA = 24389 / 27
_D65_WHITE = np.array([0.95047, 1.0, 1.08883])
_SRGB_TO_XYZ = np.array([[0.4124564, 0.3575761, 0.1804375],
                         [0.2126729, 0.7151522, 0.0721750],
                         [0.0193339, 0.1191920, 0.9503041]])
_XYZ_TO_SRGB = np.array([[3.2404542, -1.5371385, -0.4985314],
                         [-0.9692660, 1.8760108, 0.0415560],
                         [0.0556434, -0.2040259, 1.0572252]])


def srgb_to_linear(srgb):
    """Decode an sRGB channel or array of normalized channels."""
    srgb = np.asarray(srgb)
    return np.where(srgb <= 0.04045, srgb / 12.92, ((np.maximum(srgb, 0) + 0.055) / 1.055) ** 2.4)


def linear_to_srgb(linear):
    """Encode linear-light channels. Callers choose clipping and rounding."""
    linear = np.asarray(linear)
    return np.where(linear <= 0.0031308, 12.92 * linear, 1.055 * np.maximum(linear, 0) ** (1 / 2.4) - 0.055)


SRGB8_TO_LINEAR = srgb_to_linear(np.arange(256, dtype=np.float64) / 255.0)
SRGB8_TO_LINEAR.flags.writeable = False


def lab_curve(t):
    """CIE f(t), where t is XYZ divided by its reference-white component."""
    t = np.asarray(t)
    return np.where(t > _LAB_EPSILON, np.cbrt(t), (_LAB_KAPPA * t + 16) / 116)


def linear_rgb_to_lab(rgb):
    """D65 linear-light sRGB (..., 3) to CIELAB."""
    f = lab_curve(np.asarray(rgb) @ _SRGB_TO_XYZ.T / _D65_WHITE)
    fx, fy, fz = f[..., 0], f[..., 1], f[..., 2]
    return np.stack([116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)], axis=-1)


def srgb8_to_lab(rgb):
    """sRGB code values (uint8, ..., 3) to CIELAB under D65."""
    return linear_rgb_to_lab(SRGB8_TO_LINEAR[rgb])


def lab_to_linear_rgb(lab):
    """D65 CIELAB to linear-light sRGB, preserving out-of-gamut channels."""
    lab = np.asarray(lab)
    fy = (lab[..., 0] + 16) / 116
    f = np.stack([fy + lab[..., 1] / 500, fy, fy - lab[..., 2] / 200], axis=-1)
    xyz = np.where(f > 6 / 29, f ** 3, (116 * f - 16) / _LAB_KAPPA) * _D65_WHITE
    return xyz @ _XYZ_TO_SRGB.T


def delta_e2000_lab(lab1, lab2):
    """Vectorised CIEDE2000 (Sharma et al. 2005); lab2 may broadcast."""
    L1, a1, b1 = lab1[..., 0], lab1[..., 1], lab1[..., 2]
    L2, a2, b2 = lab2[..., 0], lab2[..., 1], lab2[..., 2]
    c_bar = (np.hypot(a1, b1) + np.hypot(a2, b2)) / 2
    g = 0.5 * (1 - np.sqrt(c_bar ** 7 / (c_bar ** 7 + 25.0 ** 7)))
    a1p, a2p = (1 + g) * a1, (1 + g) * a2
    c1p, c2p = np.hypot(a1p, b1), np.hypot(a2p, b2)
    h1p = np.degrees(np.arctan2(b1, a1p)) % 360
    h2p = np.degrees(np.arctan2(b2, a2p)) % 360
    dlp, dcp = L2 - L1, c2p - c1p
    dh = h2p - h1p
    dh = np.where(dh > 180, dh - 360, np.where(dh < -180, dh + 360, dh))
    dh = np.where(c1p * c2p == 0, 0.0, dh)
    dhp = 2 * np.sqrt(c1p * c2p) * np.sin(np.radians(dh / 2))
    lp = (L1 + L2) / 2
    cp = (c1p + c2p) / 2
    hs = h1p + h2p
    hp = np.where(c1p * c2p == 0, hs,
                       np.where(np.abs(h1p - h2p) <= 180, hs / 2,
                                     np.where(hs < 360, (hs + 360) / 2, (hs - 360) / 2)))
    t = (1 - 0.17 * np.cos(np.radians(hp - 30)) + 0.24 * np.cos(np.radians(2 * hp))
         + 0.32 * np.cos(np.radians(3 * hp + 6)) - 0.20 * np.cos(np.radians(4 * hp - 63)))
    sl = 1 + 0.015 * (lp - 50) ** 2 / np.sqrt(20 + (lp - 50) ** 2)
    sc = 1 + 0.045 * cp
    sh = 1 + 0.015 * cp * t
    rt = (-2 * np.sqrt(cp ** 7 / (cp ** 7 + 25.0 ** 7))
          * np.sin(np.radians(60 * np.exp(-(((hp - 275) / 25) ** 2)))))
    return np.sqrt((dlp / sl) ** 2 + (dcp / sc) ** 2 + (dhp / sh) ** 2 + rt * (dcp / sc) * (dhp / sh))


def linear_rgb_to_oklab(rgb):
    """Ottosson's linear-sRGB Oklab transform (..., 3)."""
    rgb = np.asarray(rgb)
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    l = np.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
    m = np.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
    s = np.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
    return np.stack([
        0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
        1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
        0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    ], axis=-1)


def oklab_to_linear_rgb(lab):
    lab = np.asarray(lab)
    l, a, b = lab[..., 0], lab[..., 1], lab[..., 2]
    lm = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3
    mm = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3
    sm = (l - 0.0894841775 * a - 1.291485548 * b) ** 3
    return np.stack([
        4.0767416621 * lm - 3.3077115913 * mm + 0.2309699292 * sm,
        -1.2684380046 * lm + 2.6097574011 * mm - 0.3413193965 * sm,
        -0.0041960863 * lm - 0.7034186147 * mm + 1.707614701 * sm,
    ], axis=-1)


def oklab_to_oklch(lab):
    """Return lightness, chroma and hue in degrees. Zero chroma has hue zero."""
    lab = np.asarray(lab)
    l, a, b = lab[..., 0], lab[..., 1], lab[..., 2]
    chroma = np.hypot(a, b)
    hue = np.where(chroma == 0, 0, np.degrees(np.arctan2(b, a)) % 360)
    return np.stack([l, chroma, hue], axis=-1)


def oklch_to_oklab(lch):
    lch = np.asarray(lch)
    l, c, h = lch[..., 0], lch[..., 1], np.radians(lch[..., 2])
    return np.stack([l, c * np.cos(h), c * np.sin(h)], axis=-1)


def linear_luma709(r, g, b):
    """Relative luminance from channels that have already been decoded to linear light."""
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def srgb_luma709(r, g, b):
    """Encoded-space luma using BT.709 weights and the input channels' scale."""
    return linear_luma709(r, g, b)


def srgb_luma601(r, g, b):
    """Encoded-space luma using BT.601 weights and the input channels' scale."""
    return 0.299 * r + 0.587 * g + 0.114 * b
