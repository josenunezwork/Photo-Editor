"""A thing with a white rim around it."""
import cv2
import numpy as np

from .asked import asked, color_of, number, picture_of
from .pictures import picture
from .told import WrongCall, told


@told
def sticker(cut, rim=None, color='#ffffff'):
    """cg.sticker(cut) -> the thing that cg.cutout gave with an even white rim around it, as on a sticker: a picture just as large as thing and rim, clear around it.
    rim: how wide it is in pixels, else a hundredth of the longer side of the photo. Around fur and loose threads it is one closed line. Lay it with cg.lay(it, ground, at=(x, y))."""
    thing = getattr(cut, 'rgba', cut)
    if isinstance(thing, np.ndarray) and thing.ndim == 2:
        raise WrongCall('this is only a mask and has no colors. Take cut = cg.cutout(img, mask=mask).')
    thing = picture(thing, 'cut')
    x, y, wide, high = cv2.boundingRect((thing[..., 3] > 0).astype(np.uint8))
    if not wide:
        raise WrongCall('cut is empty: nothing in it covers.')
    rim = max(2.0, max(thing.shape[:2]) / 100) if rim is None else number(rim, 0.5, 500, 'rim')
    value, (block,) = asked('sticker', {'color': color_of(color), 'rim': rim}, [np.ascontiguousarray(thing[y:y + high, x:x + wide])])
    return picture_of(block, value['width'], value['height'])
