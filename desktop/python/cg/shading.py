"""The light on a surface, read off it and laid on something else."""
import cv2
import numpy as np

from . import selfcheck
from .asked import asked, color_of, made, packed
from .edges import around
from .laying import _mixed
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


def _held_under_white(lit, is_lit):
    """The lit side of a light cloth would come out lighter than white, and its folds would be gone there. So from where that begins to matter values are drawn
    together, the more the farther they go. None where nothing goes past white."""
    lightest = lit.max(2)[is_lit].astype(np.intp)
    if not lightest.size:
        return None
    top = int(np.searchsorted(np.cumsum(np.bincount(lightest, minlength=MOST)), lightest.size * LIT, side='right'))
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
    part, cover, out = img[spot], cover[spot], img.copy()
    rim, near = (cover > 0) & (cover < 1), cv2.dilate((cover > 0).astype(np.uint8), np.ones((2 * BESIDE + 1,) * 2, np.uint8))
    ground, is_free = part.copy(), near == 0
    if is_free.any():
        _, nearest = cv2.distanceTransformWithLabels(near, cv2.DIST_L2, 5, labelType=cv2.DIST_LABEL_PIXEL)
        places = np.zeros(nearest.max() + 1, np.intp)
        places[nearest[is_free]] = np.flatnonzero(is_free)
        ground[rim] = part.reshape(-1, 4)[places[nearest[rim]]]
    over = new[spot].astype(np.float32) / 255
    over[..., 3] *= cover
    over[..., :3] *= over[..., 3:]
    out[spot] = np.where((cover > 0)[..., None], _mixed(over, ground.astype(np.float32) / 255), part)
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
    light = shading.astype(np.float32)
    is_lit = light != 1
    if mask is not None:
        img, cover = picture(img), held(mask, shading.shape)
        if img.shape != out.shape:
            raise WrongCall(f'img is {img.shape[1]} wide and {img.shape[0]} high, the shading {out.shape[1]} and {out.shape[0]}.')
        is_lit |= cover > 0
    lit = np.minimum(np.floor(out[..., :3] * light[..., None] + 0.5), MOST - 1)
    drawn = _held_under_white(lit, is_lit & (out[..., 3] > 0))
    np.copyto(out[..., :3], np.minimum(lit, 255).astype(np.uint8) if drawn is None else drawn[lit.astype(np.intp)], where=is_lit[..., None])
    if img is None:
        return out
    out = _laid_back(out, img, cover)
    # The rim of a cut-out was looked at when it was made.
    doubts = [] if getattr(mask, 'is_soft', None) is not None else selfcheck.rim(img, cover, False)
    selfcheck.tell('apply_shading', doubts, img, out)
    return made(out, not doubts, selfcheck.said(doubts), 'apply_shading', img)
