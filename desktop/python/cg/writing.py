"""Ready-made lettering: words that find their size, place, color and contrast on a photo by themselves."""
import re
from numbers import Real

import numpy as np

from . import selfcheck
from .asked import Made, asked, color_of, number, packed, picture_of, text_of
from .edges import box_of
from .layers import Words, _print
from .masks import each_of, is_place
from .pictures import mask as held
from .pictures import picture, place
from .seeing import NothingFound
from .told import WrongCall, told

KINDS = ('title', 'caption', 'badge', 'price', 'tag', 'strip')
SIDES = ('on', 'under', 'above', 'beside')
WHERE = re.compile(r'(top|bottom|middle)( (left|right))?|left|right')
ONLY = {'shape': ('badge',), 'was': ('price', 'tag'), 'big': ('title', 'price'), 'size': ('strip',)}
"""What goes with some kinds alone."""
MOST_KEPT = 12
SEEN, BAND = 8, 0.02
"""A change of the ground is seen from so many of 255 on, and told from that share of the picture on."""
OWN_SIZE = 'For letters of a height of your own set them and lay them: words = cg.text("Fresh today", 64, color="#2b2b2b", bold=True), then cg.lay(words, img, at=(x, y)).'


class Written(Made):
    """The picture with its words. It also knows them alone and where they lie, and what was kept free, for whatever is written on it next."""
    box = None
    kept = None
    _over = None

    @property
    def layer(self):
        """The words, and the plate or tag under them, alone: as large as the picture, clear around them. None for a strip."""
        if self._over is None:
            return None
        ink, (x, y) = self._over
        whole = np.zeros(self.shape, np.uint8).view(Words)
        whole[y:y + ink.shape[0], x:x + ink.shape[1]] = ink
        whole.print, whole.why = _print(whole), 'this lettering is set closer than a text layer here can say'
        return whole


def _near(at, size):
    """A place for the words by its word, or by a box or a thing that they stand on, under, above or beside."""
    if at is None or isinstance(at, str) and WHERE.fullmatch(at):
        return at, None
    side, by = next(iter(at.items())) if isinstance(at, dict) and len(at) == 1 else ('on', at)
    if isinstance(at, str) or side not in SIDES:
        raise WrongCall(f'at is a word such as "top right", "bottom" or "middle", a place (x0, y0, x1, y1), or {{"under": thing}}, also "above" and "beside"; not {at!r}.')
    if side == 'on' and isinstance(by, (list, tuple)) and len(by) == 2 and all(isinstance(one, Real) for one in by):
        raise WrongCall(f'at={tuple(by)} is one corner, and the words need a place to stand in: at=(x0, y0, x1, y1). {OWN_SIZE}')
    box = place(by, size, 'at') if is_place(by) else box_of(held(by, size, 'at'))
    if box is None:
        raise WrongCall('at names a thing whose mask is empty.')
    return {'side': side, 'box': [int(one) for one in box]}, box if side != 'on' else None


def _band(img, out, made):
    """What a color of one's own cost: a ground that got darker or lighter far around the words."""
    x, y, wide, high = made
    part = np.s_[y:y + high, x:x + wide, :3]
    off = out[part].astype(np.int16) - img[part]
    is_seen = np.abs(off).max(axis=2) > SEEN
    left, top, right, bottom = out.box
    is_seen[max(0, top - y):max(0, bottom - y), max(0, left - x):max(0, right - x)] = False
    share = np.count_nonzero(is_seen) / (img.shape[0] * img.shape[1])
    if share < BAND:
        return []
    way = 'lighter' if off[is_seen].mean() > 0 else 'darker'
    return [f'Words in this color do not stand out there, so the photo was made {way} around them, on {max(1, round(share * 100))} % of it. Leave color out, or give another color or place.']


@told
def write_on(img, words, keep=None, kind='title', at=None, color=None, was=None, shape=None, look='modern', big=False, size=None):
    """cg.write_on(img, words, keep=cut, kind="title", at=None, color=None, was=None, shape=None, look="modern", big=False, size=None) -> img with words set as by hand: size, place, color and contrast come from the photo. keep is needed: what the words may not lie on; [] where img is only ground.
    kind: "title", "caption", "badge", "price" (was="$30" is struck through), "tag", "strip". at: "top right", a place, or {"under": thing}. It has .box and .layer. In a layered file these are a picture.

    words: a text, a list of lines, or a list of pairs ["Coffee", "$4"], which is a price list.
    keep: a mask, a place or a list of them. What is written next on the result keeps off all that, too.
    "caption" is one small line, "badge" takes shape="round" or "label", "tag" is a paper tag, "strip" comes below the photo, with size=(width, height) of all of it. at takes "above" and "beside", too; without it the calmest free place is taken.
    look="classic" has serifs; big=True is for a poster. The result has .ok, .why, .box, where the words lie, and .layer, the words alone.
    color: of the letters, else the one that reads best there. Where your own does not stand out, the photo gets darker or lighter around the words, and .why says so.
    Words on a thing, along its curve and in its light, are printed: cg.print_on."""
    before, img = getattr(img, 'kept', None), picture(img)
    height, width = img.shape[:2]
    lines = [words] if isinstance(words, str) else words
    if not isinstance(lines, (list, tuple)) or not 0 < len(lines) <= 40:
        raise WrongCall('words are a text, a list of lines, or a list of pairs such as ["Coffee", "$4"].')
    lines = [[text_of(part, 'each part of a pair') for part in one] if isinstance(one, (list, tuple)) and len(one) == 2 else text_of(one, 'each line', 2000) for one in lines]
    if kind not in KINDS or shape not in (None, 'round', 'label') or look not in ('modern', 'classic'):
        raise WrongCall(f'kind is one of {", ".join(KINDS)}, shape "round" or "label", look "modern" or "classic".')
    for name, given in (('shape', shape), ('was', was), ('big', big or None), ('size', size)):
        if given is not None and kind not in ONLY[name]:
            raise WrongCall(f'{name} goes with {" or ".join(ONLY[name])}, not with {kind}.{f" A {kind} finds its own size: leave size out. {OWN_SIZE}" if name == "size" else ""}')
    at, thing = _near(at, (height, width))
    if keep is None and before is None and not isinstance(at, dict):
        raise WrongCall('keep is needed: the mask of what the words may not lie on, as cg.cutout gives it, or [] where img is only ground.')
    kept = [*(before or []), *([] if keep is None else each_of(keep)), *([thing] if thing else [])]
    masks = [one for one in kept if not is_place(one)]
    if len(masks) > MOST_KEPT:
        raise WrongCall(f'keep has {len(masks)} masks, and {MOST_KEPT} is the most. Join some of them with np.maximum.')
    if size is not None:
        try:
            size = [int(number(one, 200, 12_000, 'each side of size')) for one in size]
        except TypeError:
            size = []
        if len(size) != 2:
            raise WrongCall('size is (width, height) in pixels.')
    args = {'at': at, 'big': bool(big), 'boxes': [place(one, (height, width), 'keep') for one in kept if is_place(one)], 'color': None if color is None else color_of(color),
            'kind': kind, 'lines': lines, 'look': look, 'shape': shape, 'size': size, 'was': None if was is None else text_of(was, 'was')}
    value, blocks = asked('write_on', args, [img, *(packed(one, (height, width), 'keep') for one in masks)])
    if value['why']:
        raise (NothingFound if value['isNone'] else WrongCall)(value['why'])
    if value['made'] is None:
        out = picture_of(blocks[0], value['width'], value['height']).view(Written)
    else:
        out = img.copy().view(Written)
        x, y, wide, high = value['made']
        out[y:y + high, x:x + wide] = np.frombuffer(blocks[0], np.uint8).reshape(high, wide, 4)
        x, y, wide, high = value['over']
        out._over, out.box = (picture_of(blocks[1], wide, high), (x, y)), (x, y, x + wide, y + high)
        out.kept = [*kept, out.box]
    misfits = [] if color is None or value['made'] is None else _band(img, out, value['made'])
    misfits += [f'{one}.'.replace("{as: 'strip'}", 'kind="strip"') for one in value['misfits']]
    # Each says what may not be good, and whoever asked for it may have meant it so.
    selfcheck.tell('write_on', [selfcheck.Doubt('way', one, out.box, {}, False) for one in misfits], img if out.shape == img.shape else out, out)
    out.ok, out.why = not misfits, ' '.join(misfits)
    if out.why:
        print(f'cg.write_on: {out.why}')
    return out
