"""A thing with a white rim around it."""
import cv2
import numpy as np

from . import selfcheck
from .asked import asked, color_of, made, number, picture_of
from .pictures import picture
from .told import WrongCall, told


@told
def sticker(cut, rim=None, color='#ffffff'):
    """cg.sticker(cut) -> the thing that cg.cutout gave with an even white rim around it, as on a sticker: a picture just as large as thing and rim, clear around it.
    rim: how wide it is in pixels, else a hundredth of the longer side of the photo. Around fur and loose threads it is one closed line. Lay it with cg.lay(it, ground, at=(x, y)).
    The result has .ok and .why: whether color of the old ground is left on the thing's rim, with the place in the pixels of cut."""
    if isinstance(cut, np.ndarray) and cut.ndim == 2:
        raise WrongCall('this is only a mask and has no colors. Take cut = cg.cutout(img, mask=mask).')
    thing = picture(cut, 'cut')
    x, y, wide, high = cv2.boundingRect((thing[..., 3] > 0).astype(np.uint8))
    if not wide:
        raise WrongCall('cut is empty: nothing in it covers.')
    rim = max(2.0, max(thing.shape[:2]) / 100) if rim is None else number(rim, 0.5, 500, 'rim')
    value, (block,) = asked('sticker', {'color': color_of(color), 'rim': rim}, [np.ascontiguousarray(thing[y:y + high, x:x + wide])])
    out = picture_of(block, value['width'], value['height'])
    doubts = [] if getattr(cut, 'is_soft', None) is not None else selfcheck.old_ground_on(thing)
    # The place that a doubt names lies in the cut-out, which is larger than the sticker.
    selfcheck.tell('sticker', doubts, thing, thing)
    return made(out, not doubts, selfcheck.said(doubts), 'sticker')
