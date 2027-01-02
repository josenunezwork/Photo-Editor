"""The light on a surface, read off it and laid on something else."""
import cv2
import numpy as np

from . import selfcheck
from .asked import asked, color_of, made, packed
from .edges import around
from .laying import STRIP, _mixed_strip
from .pictures import mask as held
from .pictures import picture, said_shape
from .told import WrongCall, told

USUAL = 128
"""The step of 256 that means a surface in its usual light."""
A_HAIR_OVER = np.nextafter(np.float32(1), np.float32(2))
"""The usual light on the surface. What lies outside the mask is at 1 itself: so the two are told apart when a light cloth is held under white."""
LIT = 0.98
"""So many of the pixels tell how light the lit side is; the rest are gleams."""
MOST = 512
BESIDE = 2
"""So many pixels beside the mask may still hold some of the thing's color: the ground is taken from farther out."""


@told
def shading_of(img, mask=None):
    """cg.shading_of(img, mask=None) -> the light alone on what the mask holds.

    It is (height, width) float: 1 in its usual light, 0.5 where the values of the picture are half as high, up to 2 on its lit side. Folds, shade and gleams are in it; the color of the surface, a print on it and its fine grain are not. Outside the mask it is 1.
    For a new cloth, pattern or color: cg.apply_shading(cloth, cg.shading_of(img, mask), img, mask)."""
    img = picture(img)
    height, width = img.shape[:2]
    value, blocks = asked('shading_of', {'masked': mask is not None}, [img, *([] if mask is None else [packed(mask, (height, width))])])
    if value['why']:
        raise WrongCall(value['why'])
    light = np.frombuffer(blocks[0], np.uint8).reshape(height, width).astype(np.float32) / USUAL
    light[(light == 1) & (True if mask is None else held(mask, (height, width)) > 0)] = A_HAIR_OVER
    return light


def _held_under_white(counts, total):
    """The lit side of a light cloth would come out lighter than white, and its folds would be gone there. So from where that begins to matter values are drawn
    together, the more the farther they go. None where nothing goes past white."""
    if not total:
        return None
    top = int(np.searchsorted(np.cumsum(counts), total * LIT, side='right'))
    if top < 256:
        return None
    top = min(top, MOST - 1)
    start = 255 * 255 / top
    room, long = 255 - start, top - start
    values = np.arange(MOST, dtype=np.float64)
    over = np.maximum(0, values - start)
    return np.minimum(255, np.floor(np.where(values <= start, values, start + over / (1 + over * (long - room) / (long * room))) + 0.5)).astype(np.uint8)


def _laid_back(new, img, cover):
    """The new surface in the place of the old one. In its rim a photo holds some of the old color, so there the ground beside it goes on under the new one. Outside the mask nothing changes."""
    spot = around(cover)
    if spot is None:
        raise WrongCall('mask is empty: nothing in it is above 0.')
    part, cover, new_part, out = img[spot], cover[spot], new[spot], img.copy()
    rim, near = (cover > 0) & (cover < 1), cv2.dilate((cover > 0).astype(np.uint8), np.ones((2 * BESIDE + 1,) * 2, np.uint8))
    is_free = near == 0
    rim_vals = None
    if is_free.any() and rim.any():
        _, nearest = cv2.distanceTransformWithLabels(near, cv2.DIST_L2, 5, labelType=cv2.DIST_LABEL_PIXEL)
        places = np.zeros(int(nearest.max()) + 1, np.int32)
        places[nearest[is_free]] = np.flatnonzero(is_free).astype(np.int32)
        rim_vals = part.reshape(-1, 4)[places[nearest[rim]]]
        del nearest, places
    del near, is_free
    out_spot, high, offset = out[spot], cover.shape[0], 0
    for r0 in range(0, high, STRIP):
        r1 = min(high, r0 + STRIP)
        c_s, p_s = cover[r0:r1], part[r0:r1]
        g_s = p_s
        if rim_vals is not None:
            rim_s = rim[r0:r1]
            k = int(np.count_nonzero(rim_s))
            if k:
                g_s = p_s.copy()
                g_s[rim_s] = rim_vals[offset:offset + k]
                offset += k
        o_s = new_part[r0:r1].astype(np.float32)
        o_s /= 255
        o_s[..., 3] *= c_s
        o_s[..., :3] *= o_s[..., 3:]
        gf = g_s.astype(np.float32)
        gf /= 255
        out_spot[r0:r1] = np.where((c_s > 0)[..., None], _mixed_strip(o_s, gf), p_s)
    return out


@told
def apply_shading(new, shading, img=None, mask=None):
    """cg.apply_shading(new, shading, img=None, mask=None) -> a new cloth or color in that light.

    Each pixel of new comes as many times lighter or darker as cg.shading_of says, so that a new cloth has the old folds. new: a picture as large as the shading, or a color for a plain cloth.
    A light one is held under white on its lit side, where its folds would else be lost.
    With img and mask, as cg.shading_of got them -> img with the new surface in the place of the old one, without a rim of the old color; outside the mask nothing changes. That result has .ok and .why.
    A pattern is not bent along the thing: where that would show, warp it first."""
    if not isinstance(shading, np.ndarray) or shading.ndim != 2 or not np.issubdtype(shading.dtype, np.floating) or not np.isfinite(shading).all() or shading.min() < 0:
        raise WrongCall(f'shading must be what cg.shading_of gave, (height, width) float from 0 up; this is {said_shape(shading)}.')
    if (img is None) != (mask is None):
        raise WrongCall('img and mask go together.')
    if isinstance(new, np.ndarray) and new.ndim == 3:
        out = picture(new, 'new').copy()
        if out.shape[:2] != shading.shape:
            raise WrongCall(f'new is {out.shape[1]} wide and {out.shape[0]} high, the shading {shading.shape[1]} and {shading.shape[0]}. Bring new to that size first.')
    else:
        out = np.full((*shading.shape, 4), [*bytes.fromhex(color_of(new, 'new')[1:]), 255], np.uint8)
    light = shading.astype(np.float32, copy=False)
    cover = None
    if mask is not None:
        img, cover = picture(img), held(mask, shading.shape)
        if img.shape != out.shape:
            raise WrongCall(f'img is {img.shape[1]} wide and {img.shape[0]} high, the shading {out.shape[1]} and {out.shape[0]}.')
    high = out.shape[0]
    counts, total = np.zeros(MOST, np.int64), 0
    for r0 in range(0, high, STRIP):
        r1 = min(high, r0 + STRIP)
        l_s = light[r0:r1]
        on = (l_s != 1) if cover is None else ((l_s != 1) | (cover[r0:r1] > 0))
        active = on & (out[r0:r1, :, 3] > 0)
        if active.any():
            bright = np.minimum(np.floor(out[r0:r1, :, :3].max(2)[active] * l_s[active] + 0.5), MOST - 1).astype(np.intp)
            counts += np.bincount(bright, minlength=MOST)
            total += bright.size
    drawn = _held_under_white(counts, total)
    for r0 in range(0, high, STRIP):
        r1 = min(high, r0 + STRIP)
        l_s = light[r0:r1]
        on = (l_s != 1) if cover is None else ((l_s != 1) | (cover[r0:r1] > 0))
        if on.any():
            lit = np.minimum(np.floor(out[r0:r1, :, :3] * l_s[..., None] + 0.5), MOST - 1)
            made_s = np.minimum(lit, 255).astype(np.uint8) if drawn is None else drawn[lit.astype(np.intp)]
            np.copyto(out[r0:r1, :, :3], made_s, where=on[..., None])
    if img is None:
        return out
    out = _laid_back(out, img, cover)
    # The rim of a cut-out was looked at when it was made.
    doubts = [] if getattr(mask, 'is_soft', None) is not None else selfcheck.rim(img, cover, False)
    selfcheck.tell('apply_shading', doubts, img, out)
    return made(out, not doubts, selfcheck.said(doubts), 'apply_shading', img)
