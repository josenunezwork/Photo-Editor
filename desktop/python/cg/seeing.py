"""What the app's own trained tools see. The work is done by the app, which keeps each answer by its content."""
from dataclasses import dataclass, field

import numpy as np

from . import link
from .pictures import picture, place
from .told import WrongCall, told

MOST_WORDS = 200


class NothingFound(Exception):
    pass


class Mask(np.ndarray):
    """A mask like any other that also knows where it came from. What is worked out from it is a mask that knows nothing."""
    box = None
    sure = None
    why = ''


@dataclass
class Thing:
    box: tuple
    color: str
    sure: bool
    why: str
    part_of: int | None
    mask: np.ndarray = field(repr=False)


def _asked(tool, img, args):
    said, blocks = link.here().call(tool, args, [img])
    if not said['ok']:
        raise RuntimeError(f'cg.{tool} did not work: {said["why"]}')
    height, width = img.shape[:2]
    return said['value'], [np.frombuffer(one, np.uint8).reshape(height, width).astype(np.float32) / 255 for one in blocks]


def _words(words):
    if words is not None and (not isinstance(words, str) or not words.strip() or len(words) > MOST_WORDS):
        raise WrongCall(f'words are a short text such as "the mug", not {words!r}.')
    return words.strip() if words else None


@told
def find(img, words=None):
    """cg.find(img, "the mug") -> a list of things, the likeliest first; without words, what stands out in the picture.
    Each has .box (x0, y0, x1, y1), .mask (float 0 to 1, as large as the picture), .color, .part_of (the number in this list
    of the thing it is a part of), .sure and .why. Where .sure is False, look before you act: cg.show(img, over=thing.mask)."""
    value, masks = _asked('find', picture(img), {'words': _words(words)})
    return [Thing(tuple(one['box']), one['color'], one['sure'], one['why'], one['partOf'], mask) for one, mask in zip(value['things'], masks)]


@told
def cutout(img, words=None, box=None):
    """cg.cutout(img) -> the mask of what stands out, float 0 to 1, as large as the picture, with a fine rim.
    cg.cutout(img, "the mug", box=(x0, y0, x1, y1)) -> of the thing in that place; the box goes round all of it.
    The mask has .box, .sure and .why. Where .sure is False, look before you act: cg.show(img, over=mask, at=mask.box)."""
    img = picture(img)
    value, masks = _asked('cutout', img, {'words': _words(words), 'box': None if box is None else place(box, img.shape[:2])})
    if not masks:
        raise NothingFound(value['why'])
    made = masks[0].view(Mask)
    made.box, made.sure, made.why = tuple(value['box']), value['sure'], value['why']
    if not made.sure:
        print(f'cg.cutout is not sure: {made.why}')
    return made
