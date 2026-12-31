"""What the app's own trained tools see. The work is done by the app, which keeps each answer by its content."""
from dataclasses import dataclass, field

import numpy as np

from . import edges, link
from .pictures import mask as held
from .pictures import picture, place
from .told import WrongCall, told

MOST_WORDS = 200


class NothingFound(Exception):
    pass


class Mask(np.ndarray):
    """What cutout gives: a mask like any other that also knows its thing. What is worked out from it is a mask that knows nothing."""
    box = None
    sure = None
    why = ''
    rgba = None
    is_soft = None
    _of = None

    @property
    def mask(self):
        return np.array(self, np.float32)

    @property
    def soft(self):
        """The same thing with its rim worked out hair by hair, or None: at a hard edge there is nothing to gain, and it may find no answer."""
        if not self.is_soft:
            return None
        photo, mask, spot, size = self._of
        fine = edges.fine_mask(photo, mask)
        if fine is None:
            print('cg.cutout: no finer rim was found, so .soft is None. Go on with the cut-out as it is.')
            return None
        return _with_colors(_whole(fine, spot, size), photo, fine, spot, self.sure, self.why, True)


def _whole(part, spot, size):
    all_of_it = np.zeros((*size, *part.shape[2:]), part.dtype)
    all_of_it[spot] = part
    return all_of_it


def _with_colors(whole, photo, mask, spot, sure, why, is_soft):
    made = whole.view(Mask)
    made.box, made.sure, made.why, made.is_soft = edges.box_of(whole), sure, why, is_soft
    made.rgba = _whole(edges.own_colors(photo, mask), spot, whole.shape)
    made._of = photo, mask, spot, whole.shape
    return made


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
def cutout(img, words=None, box=None, mask=None):
    """cg.cutout(img) -> what stands out, cut out. cg.cutout(img, "the mug", box=(x0, y0, x1, y1)) -> the thing in that place; the box goes round all of it.
    cg.cutout(img, mask=mask) -> the thing under a mask you have or have changed.
    .rgba is the thing on clear ground, as large as the picture, with the old ground's color taken out of its rim. cg.lay(cut, ground) lays it on a new one.
    img's own pixels times the mask would bring a rim of the old ground along.
    .mask is the mask alone, float 0 to 1, for a change within the same photo. The mask has .box, .sure and .why, too.
    Where .sure is False, look before you act: cg.show(img, over=cut, at=cut.box).
    .is_soft says that the edge is fur, hair or the like. Then .soft is a second cut-out with a finer rim, not always the better one: look at both."""
    img = picture(img)
    size = img.shape[:2]
    if mask is not None:
        if words is not None or box is not None:
            raise WrongCall('either a mask, or words and a box.')
        whole, sure, why = np.array(held(mask, size)), True, 'The mask was given.'
    else:
        value, masks = _asked('cutout', img, {'words': _words(words), 'box': None if box is None else place(box, size)})
        if not masks:
            raise NothingFound(value['why'])
        whole, sure, why = masks[0], value['sure'], value['why']
    spot = edges.around(whole)
    if not spot or not edges.box_of(whole):
        raise NothingFound('The mask is empty: no pixel of it is half covered or more.')
    photo, part = img[spot].copy(), np.array(whole[spot])
    soft = edges.soft_share(part)
    made = _with_colors(whole, photo, part, spot, sure, why, soft >= edges.SOFT_SHARE)
    if mask is None:
        made.box = tuple(value['box'])
    if not made.sure:
        print(f'cg.cutout is not sure: {made.why}')
    if made.is_soft:
        print(f'cg.cutout: {soft:.0%} of the edge is soft, like fur or hair. .soft has a finer rim: look at both.')
    return made
