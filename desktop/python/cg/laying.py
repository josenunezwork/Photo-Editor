"""A cut-out laid on a new ground."""
from numbers import Real

import cv2
import numpy as np

from . import selfcheck
from .asked import made as noted
from .edges import box_of
from .pictures import picture
from .told import WrongCall, told


def _mixed(thing, ground):
    """The thing over the ground, each weighed by how much it covers, with values from 0 to 1. `thing` is weighed already."""
    through = 1 - thing[..., 3:]
    ground_covers = ground[..., 3:] * through
    covers = thing[..., 3:] + ground_covers
    colors = (thing[..., :3] + ground[..., :3] * ground_covers) / np.maximum(covers, 1e-6)
    return np.rint(np.clip(np.dstack([colors, covers]), 0, 1) * 255).astype(np.uint8)


def say_if_round(tool, cut, box):
    """Whoever reckons from the middle of a circle has the corner of the whole picture in hand, and `at` is that of the letters."""
    if getattr(cut, 'is_round', False) and box:
        print(f'cg.{tool}: at is the corner of the letters, which lies at ({box[0]}, {box[1]}) in the picture of cg.text_on_arc, and not the corner of that picture. By the middle of the circle: cg.lay(arc, img, circle=(x, y)).')


@told
def lay(cut, ground, at=None, scale=1, circle=None):
    """cg.lay(cut, ground, at=None, scale=1, circle=None) -> the cut-out on a ground. Without at it stays where it stood, on a ground as large as its photo.
    at=(x, y): where the upper left corner of the thing's own box goes; scale=0.5: half as large. It casts no shadow.
    Words go onto a picture the same way: cg.lay(title, img, at=(x, y)).
    circle=(x, y), in the place of at and only for what cg.text_on_arc gave: where the middle of its circle goes.

    cut is what cg.cutout gave, also after a change of its colors, or any other picture on clear ground; ground is a picture. No rim of the old ground comes along, and what reaches over the new one is cut off. cg.shadow lays a thing with its shadow, by the same at and scale.
    The result has .ok and .why: whether color of the old ground is left on the thing's rim."""
    if isinstance(cut, np.ndarray) and cut.ndim == 2 and cut.dtype != np.uint8:
        raise WrongCall('this is only a mask and has no colors. Take cut = cg.cutout(img, mask=mask) and lay that.')
    thing, ground = picture(cut, 'cut'), picture(ground, 'ground')
    if thing[..., 3].min() == 255:
        print('cg.lay: nothing of cut is see-through, so it is laid as a whole picture. For the thing alone lay cg.cutout(img).')
    if isinstance(scale, bool) or not isinstance(scale, Real) or not 0 < scale <= 64:
        raise WrongCall(f'scale must be a number from 0 to 64, not {scale!r}.')
    box = box_of(thing[..., 3] / np.float32(255))
    if not box:
        raise WrongCall('cut is empty: nothing in it covers.')
    if circle is not None:
        if at is not None:
            raise WrongCall('say at or circle, not both.')
        try:
            at = tuple(float(one) + (corner - side // 2) * scale for one, corner, side in zip(circle, box[:2], (thing.shape[1], thing.shape[0]), strict=True))
        except (TypeError, ValueError):
            raise WrongCall(f'circle must be (x, y) in pixels of the ground, not {circle!r}.') from None
    elif at is not None:
        say_if_round('lay', cut, box)
    if at is None:
        if thing.shape != ground.shape:
            raise WrongCall(f'the ground is {ground.shape[1]} wide and {ground.shape[0]} high, the photo of the thing {thing.shape[1]} and {thing.shape[0]}. Say at=(x, y).')
        if scale != 1:
            raise WrongCall('with a scale, say at=(x, y), too.')
        at = box[:2]
    try:
        x, y = (int(round(float(one))) for one in at)
    except (TypeError, ValueError, OverflowError):
        raise WrongCall(f'at must be (x, y) in pixels of the ground, not {at!r}.') from None
    left, top, wide, high = cv2.boundingRect((thing[..., 3] > 0).astype(np.uint8))
    part = cv2.copyMakeBorder(thing[top:top + high, left:left + wide], 2, 2, 2, 2, cv2.BORDER_CONSTANT).astype(np.float32) / 255
    left, top = left - 2, top - 2
    part[..., :3] *= part[..., 3:]
    if scale != 1:
        size = max(1, round(part.shape[1] * scale)), max(1, round(part.shape[0] * scale))
        if size[0] * size[1] > 100_000_000:
            raise WrongCall(f'at this scale the thing would be {size[0]} wide and {size[1]} high, which is too large.')
        part = np.clip(cv2.resize(part, size, interpolation=cv2.INTER_AREA if scale < 1 else cv2.INTER_CUBIC), 0, 1)
        part[..., :3] = np.minimum(part[..., :3], part[..., 3:])
    x0, y0 = x + round((left - box[0]) * scale), y + round((top - box[1]) * scale)
    x1, y1 = min(ground.shape[1], x0 + part.shape[1]), min(ground.shape[0], y0 + part.shape[0])
    if x1 <= max(0, x0) or y1 <= max(0, y0):
        raise WrongCall(f'{"at" if circle is None else "circle"}={tuple(at if circle is None else circle)} lays the thing outside the ground, which is {ground.shape[1]} wide and {ground.shape[0]} high.')
    seen = part[max(0, -y0):y1 - y0, max(0, -x0):x1 - x0]
    made, spot = ground.copy(), (slice(max(0, y0), y1), slice(max(0, x0), x1))
    under = ground[spot]
    made[spot] = np.where(seen[..., 3:] > 0, _mixed(seen, under.astype(np.float32) / 255), under)
    doubts = [] if getattr(cut, 'is_soft', None) is not None else selfcheck.old_ground_on(thing)
    selfcheck.tell('lay', doubts, ground, made)
    return noted(made, not doubts, selfcheck.said(doubts), 'lay')
