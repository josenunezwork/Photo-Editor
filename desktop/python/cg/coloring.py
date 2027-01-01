"""Color and light: a part in a new color, and one picture in the light of another."""
import cv2
import numpy as np

from . import check, print_kept, selfcheck
from .asked import asked, color_of, made, number, number_or_none, packed, picture_of
from .check._result import percent
from .pictures import mask as held
from .pictures import picture, place
from .told import WrongCall, told


BURNT, DARKER, LOST = 249, 40, (0.08, 0.9)
"""From this light on, of 255, a pixel is burnt out; where the new color is not darker by so much, nobody sees it. A gleam alone is a smaller share than the first; past the second the thing is a flat white one, a sign or a logo, and had no light to lose."""


def _burnt(img, out, mask):
    """How much of the thing had run out to pure white in the photo and is dark now: no light is left there to show its shape by."""
    on = mask > 0.5
    light = img[on][:, :3] @ np.float32((0.2126, 0.7152, 0.0722))
    if not light.size:
        return ''
    is_white = light >= BURNT
    is_white[is_white] = out[on][is_white][:, :3].max(axis=1) < BURNT - DARKER
    share = float(is_white.mean())
    return f'About {percent(share)} of it was burnt out to white in the photo, so its light and its gleams are missing there, and it looks flat in the new color. A photo with less light is the way; say so in the note.' if LOST[0] < share < LOST[1] else ''


NEAR = 48
"""Pixels of ground that the app reads beside a thing, to tell the two apart at the edge; it reads 30 and a few."""


def _room(mask, around):
    """What the app has to see of a photo: the thing and some ground. Its light on the ground goes no farther than this, and its mirror image two and a half times its height down."""
    height, width = mask.shape
    rows, columns = np.flatnonzero(mask.any(1)), np.flatnonzero(mask.any(0))
    if not len(rows):
        return 0, height, 0, width
    top, bottom, left, right = rows[0], rows[-1] + 1, columns[0], columns[-1] + 1
    high, wide = bottom - top, right - left
    side = NEAR + (int(1.1 * min(high, wide)) if around else 0)
    down = max(side, NEAR + int(2.5 * high)) if around else side
    return max(0, top - side), min(height, bottom + down), max(0, left - side), min(width, right + side)


@told
def recolor(img, mask, color, around=False):
    """cg.recolor(img, mask, color, around=False) -> what the mask holds in that color; light, folds and shine stay, and a light print keeps its own color on a dark thing. .why names a print that can hardly be read any more; a broad faint shine on a pale thing gets dim in a dark color, and that is not named. Leave out of the mask what keeps its color.

    color: "#rrggbb", a name, or (red, green, blue). Outside the mask nothing changes;
    around=True lets the colored light follow, too, that the thing throws on the ground beside it.
    The result has .ok and .why: whether all of it took the color."""
    img, color = picture(img), color_of(color)
    if not isinstance(around, bool):
        raise WrongCall(f'around must be True or False, not {around!r}.')
    height, width = img.shape[:2]
    mask = held(mask, (height, width))
    top, bottom, left, right = _room(mask, around)
    held_part = mask[top:bottom, left:right]

    def colored(photo):
        part = np.ascontiguousarray(photo[top:bottom, left:right])
        _, (block,) = asked('recolor', {'color': color, 'around': around}, [part, packed(held_part, part.shape[:2])])
        out = photo.copy()
        out[top:bottom, left:right] = picture_of(block, right - left, bottom - top)
        return out
    kept = print_kept.keep(img, mask, colored(img), colored)
    # A print that is laid back has not taken the color, and rightly so: what is checked is the thing under it.
    doubts = selfcheck.color(kept.img, kept.plain, mask, color)
    selfcheck.tell('recolor', doubts, img, kept.out)
    own = ' '.join(one for one in (_burnt(kept.img, kept.plain, mask), print_kept.said(kept.lost)) if one)
    return made(kept.out, not doubts and not own, selfcheck.said(doubts, own), 'recolor', img)


@told
def match(img, like, thing=None, light=1, color=1):
    """cg.match(img, like, thing=None, light=1, color=1) -> img in the light and tint of like. With thing=mask the thing keeps its colors, and like's plain ground comes behind it with its shadow.

    Where like is the same photo in another light all of it takes that light, the thing too.
    light and color: how much of it, 0 none, 1 as it is. The result has .ok and .why: what could only be brought near."""
    img, like = picture(img), picture(like, 'like')
    if img.shape == like.shape and (img == like).all():
        raise WrongCall('img and like are the same picture.')
    height, width = img.shape[:2]
    args = {'light': number(light, 0, 4, 'light'), 'color': number(color, 0, 4, 'color'), 'thing': thing is not None}
    is_checked, thing = getattr(thing, 'is_soft', None) is not None, None if thing is None else held(thing, (height, width), 'thing')
    value, (block,) = asked('match', args, [img, like, *([] if thing is None else [packed(thing, (height, width), 'thing')])])
    out = picture_of(block, width, height)
    if thing is None:
        doubts = selfcheck.doubts_of('changed', check.changed(img, out), False)
    else:
        # Of one photo in two lights the good one shows how its thing has to look, once all of its light is taken.
        is_shown = value['isSame'] and args['light'] == args['color'] == 1
        right = img if not is_shown else like if like.shape == img.shape else cv2.resize(like, (width, height), interpolation=cv2.INTER_AREA)
        # Of one that lost some rows nobody knows here which: then the app, which found them, has held the two against each other.
        is_cropped = is_shown and like.shape != img.shape and max(abs(like.shape[0] / height - 1), abs(like.shape[1] / width - 1)) < 0.06
        doubts = ([] if is_cropped else selfcheck.doubts_of('thing', check.thing(right, out, thing), False)) + ([] if is_checked else selfcheck.rim(img, thing, False))
    selfcheck.tell('match', doubts, img, out)
    own = ''.join(f'{one}. ' for one in value['misfits']).strip()
    return made(out, not own and not doubts, selfcheck.said(doubts, own), 'match', img)


@told
def relight(img, by=None, white=None, warmer=None):
    """cg.relight(img, by=None, white=None, warmer=None) -> a dark photo as light as photos usually are; one that is light enough comes back as it is. by: -1 to 1, 0.3 is a little lighter.
    white: what is white in truth, such as the thing itself, paper or a wall, as a mask or a box (x0, y0, x1, y1); a photo that came out yellow, blue or green gets its true colors by it.

    Nothing burns out, and colors keep their hue. warmer: -1 to 1, below 0 is cooler. The result has .ok and .why."""
    img = picture(img)
    height, width = img.shape[:2]
    is_mask = getattr(white, 'ndim', 0) >= 2
    args = {'by': number_or_none(by, -1, 1, 'by'), 'warmer': number_or_none(warmer, -1, 1, 'warmer'), 'white': None if white is None or is_mask else place(white, (height, width), 'white')}
    value, (block,) = asked('relight', args, [img, *([packed(white, (height, width), 'white')] if is_mask else [])])
    out = picture_of(block, width, height)
    # A lamp that had no color of its own leaves the photo rightly as it was.
    doubts = selfcheck.doubts_of('changed', check.changed(img, out), False) if by or warmer else []
    selfcheck.tell('relight', doubts, img, out)
    return made(out, value['ok'] and not doubts, selfcheck.said(doubts, value['why']), 'relight', img)
