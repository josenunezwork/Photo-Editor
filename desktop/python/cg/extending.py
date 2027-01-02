"""A photo in another size, or with more ground at its sides: the ground goes on in the light that it has at the edge, with the grain that it has beside it. Nothing of the photo is mirrored or cut out."""
import cv2
import numpy as np
from scipy.fft import dct, idct

from . import selfcheck
from .asked import made
from .edges import box_of
from .groundfill import _lay_grain
from .laying import in_place
from .layout import _whole, area, sized
from .masks import is_place
from .pictures import mask as held
from .pictures import picture, place
from .told import WrongCall, told

TURNS = {'left': 1, 'top': 2, 'right': -1, 'bottom': 0}
"""So many quarter turns bring that side to the bottom."""
AIR = 0.1
"""So much of each side of a page is left free beside a thing where nobody says its place."""
DEEP, LEAST_DEEP = 0.02, 8
"""The light at an edge is read from so much of the photo, and from so many pixels at least."""
STAYS, LIGHT, RUNS = 2, 5, 0.06
"""The longest waves of the light along an edge go on as they are, the shorter ones fade the sooner the shorter they are. So many tell how the light runs toward the edge, and that goes on over about so much of the photo."""
GRAIN, OF_GRAIN, NEAR, LEAST_NEAR = 10, 60, 0.15, 200
"""How coarse the grain is that is brought along (`scale` in groundfill.py), less in a photo that has not so many times as many pixels; and from how near the edge it comes."""
FINE, COARSE, PATTERN, STEP, WITHIN = 0.0012, 0.008, 6, 18, 0.03
"""What is coarser than grain and finer than light is a pattern or a thing, and so much of it shows, in steps of 255; as does a change of the light by the next within that share of the photo. Set on 17 photos:
plain grounds have 5 and 13 at most, grass, water, sky with wires and the edge of a table 8 or 34 at least."""
SHOWS = ('The ground at the {} is not plain near ({}, {}) of the photo: only its light goes on from there, and that shows as a blur. '
         'Leave that side as it is, cut the photo closer, or give the thing a plain ground: cg.shadow(cut, ground=color, at=place).')


def _edge(img):
    """The light along the lower edge, and how much it changes from each row to the next there."""
    deep = min(len(img), max(LEAST_DEEP, round(DEEP * min(img.shape[:2]))))
    rows = cv2.GaussianBlur(img[-deep:, :, :3].astype(np.float32), (0, 0), sigmaX=deep / 2, sigmaY=0.01)
    down = np.arange(deep, dtype=np.float32) - deep
    off = down - down.mean()
    run = np.tensordot(off, rows, 1) / max(1, (off ** 2).sum())
    return rows.mean(0) - run * down.mean(), run


def _uneven_at(img):
    """Where along the lower edge the ground is not plain, or None."""
    short = min(img.shape[:2])
    rows = img[-max(3 * LEAST_DEEP, round(2 * DEEP * short)):, :, :3].astype(np.float32)
    off = cv2.GaussianBlur(rows, (0, 0), max(0.5, FINE * short)) - cv2.GaussianBlur(rows, (0, 0), max(2, COARSE * short))
    last = np.abs(off[-max(3, LEAST_DEEP * short // 1000):].mean(0)).max(1)
    many, light = max(1, round(WITHIN * short)), _edge(img)[0]
    steps = np.abs(light[many:] - light[:-many]).max(1)
    off = np.abs(off).max(2)
    found = [(np.percentile(off, 99) / PATTERN, off.max(0).argmax()), (last.max() / PATTERN, last.argmax()), (steps.max(initial=0) / STEP, steps.argmax() + many // 2 if len(steps) else 0)]
    worst, at = max(found)
    return int(at) if worst > 1 else None


def _gone_on(img, more):
    """So many rows below the lower edge."""
    (light, run), wide, far = _edge(img), img.shape[1], RUNS * min(img.shape[:2])
    waves, slow = dct(light, axis=0, norm='ortho'), dct(run, axis=0, norm='ortho')
    slow[LIGHT:] = 0
    slow, fades = idct(slow, axis=0, norm='ortho'), np.maximum(0, np.arange(wide) - STAYS)[:, None] * 2 * np.pi / wide
    out, dice = np.full((more, wide, 4), 255, np.uint8), np.random.default_rng(7)
    for n in range(more):
        row = idct(waves * np.exp(-fades * (n + 0.5)), axis=0, norm='ortho') + slow * far * (1 - np.exp(-(n + 0.5) / far))
        # One would see the steps from one value to the next in a light that runs so slowly.
        out[n, :, :3] = np.clip(np.rint(row + dice.uniform(-0.5, 0.5, (wide, 1))), 0, 255)
    return out


def _grown(img, sides):
    """`sides`: how many pixels more at the left, top, right and bottom. The picture, and where at which side the ground is not plain."""
    (high, wide), (left, top, right, bottom) = img.shape[:2], sides
    out, uneven = img, []
    for more, (side, turns) in sorted(zip(sides, TURNS.items())):
        if more:
            at = _uneven_at(np.ascontiguousarray(np.rot90(img, turns)))
            if at is not None:
                uneven.append((side, {'left': (0, at), 'right': (wide - 1, high - 1 - at), 'top': (wide - 1 - at, 0), 'bottom': (at, high - 1)}[side]))
            turned = np.ascontiguousarray(np.rot90(out, turns))
            out = np.ascontiguousarray(np.rot90(np.vstack([turned, _gone_on(turned, more)]), -turns))
    if out is img:
        return img.copy(), uneven
    hole, aside = np.ones(out.shape[:2], bool), np.zeros(out.shape[:2], bool)
    hole[top:top + high, left:left + wide] = False
    # Grain comes from beside the edges alone, for farther in stands the thing.
    near = max(LEAST_NEAR, round(NEAR * max(high, wide)))
    x0, y0, x1, y1 = (near if more else 0 for more in sides)
    aside[top + y0:max(0, top + high - y1), left + x0:max(0, left + wide - x1)] = True
    _lay_grain(out, hole, min(GRAIN, min(high, wide) / OF_GRAIN), aside)
    return out, uneven


@told
def extend(img, size=None, thing=None, at=None, left=0, top=0, right=0, bottom=0):
    """cg.extend(img, size=(1080, 1920), thing=cut, at=None) -> the photo in that size: its thing stands whole in the middle, with its own shadow, and the plain ground around it goes on without a seam.
    The best way to one photo in several formats, for nothing is cut out and laid anew. at=(x0, y0, x1, y1): the place that the thing fills, else all but a tenth at each side. Without thing all of the photo goes in.
    cg.extend(img, bottom=200), also left, top and right -> so many pixels more there, as for words; the photo itself stays as it is.

    thing: a cut-out, a mask or a box. What reaches over the page is cut off. The result has .box, where the thing, or else the photo, lies on it, and .ok and .why:
    a ground with a pattern, grass, a table edge or a thing that the edge cuts off does not go on by itself, and .ok is False there."""
    img = picture(img)
    high, wide = img.shape[:2]
    if img[..., 3].min() < 255:
        raise WrongCall('img has clear parts, so it has no ground that could go on. Lay it on a page: cg.lay(img, page, at=(x, y)).')
    more = [_whole(one, 0, name) for one, name in ((left, 'left'), (top, 'top'), (right, 'right'), (bottom, 'bottom'))]
    if (size is None) == (not any(more)):
        raise WrongCall('say either size=(width, height), or how many pixels more at left, top, right or bottom.')
    if size is None and (thing is not None or at is not None):
        raise WrongCall('thing and at go with size.')
    box, scale = (0, 0, wide, high), 1
    if size is None:
        x, y = more[:2]
        across, down = wide + x + more[2], high + y + more[3]
    else:
        try:
            across, down = (_whole(one, 1, 'each side of size') for one in size)
        except (TypeError, ValueError):
            raise WrongCall(f'size must be (width, height) in pixels, not {size!r}.') from None
        if thing is not None:
            box = place(thing, (high, wide), 'thing') if is_place(thing) else box_of(held(thing, (high, wide), 'thing'))
            if not box:
                raise WrongCall('thing is empty: no pixel of it is half covered or more.')
        free = (AIR if thing is not None else 0)
        spot = area((across * free, down * free, across * (1 - free), down * (1 - free)) if at is None else at, 'at')
        if spot[0] < 0 or spot[1] < 0 or spot[2] > across or spot[3] > down:
            raise WrongCall(f'at {spot} reaches over the page, which is {across} wide and {down} high.')
        (x, y), scale = in_place(spot, 1, box)
        x, y = round(x - box[0] * scale), round(y - box[1] * scale)
    shown = sized(img, max(1, round(wide * scale)), max(1, round(high * scale)))
    there = shown.shape[1], shown.shape[0]
    shown = shown[max(0, -y):down - y, max(0, -x):across - x]
    out, uneven = _grown(np.ascontiguousarray(shown), [max(0, one) for one in (x, y, across - x - there[0], down - y - there[1])])
    doubts = [selfcheck.Doubt('way', SHOWS.format(side if side in ('top', 'bottom') else f'{side} side', *(round((one + max(0, -by)) / scale) for one, by in zip(near, (x, y)))), None, {}) for side, near in uneven]
    selfcheck.tell('extend', doubts, out, out)
    out = made(out, not doubts, selfcheck.said(doubts), 'extend')
    out.box = tuple(round(one * scale) + by for one, by in zip(box, (x, y, x, y)))
    return out
