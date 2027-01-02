"""A photo in another size, or with more ground at its sides: the ground goes on in the light that it has at the edge, with the grain that it has beside it. Nothing of the photo is mirrored or cut out."""
import cv2
import numpy as np
from scipy.fft import dct, idct

from . import selfcheck
from .asked import made
from .edges import box_of
from .groundfill import _lay_grain
from .layout import MOST_SIDE, PLAIN_ENLARGED, _whole, sized
from .masks import is_place
from .pictures import mask as held
from .pictures import picture, place, said_shape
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
ENLARGE_CAP = 12_000
"""The largest side the app's enlarged tool accepts."""
SHOWS = ('The ground at the {} is not plain near ({}, {}) of the photo: only its light goes on from there, and that shows as a blur. '
         'Leave that side as it is, cut the photo closer, or give the thing a plain ground: cg.shadow(cut, ground=ground, at=(x, y)).')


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


def _in_middle_of(spot, box):
    """Where the upper left corner of `box` goes, and by how much it is scaled, to stand in the middle of `spot`, as large as that holds."""
    bw, bh = box[2] - box[0], box[3] - box[1]
    scale = min((spot[2] - spot[0]) / bw, (spot[3] - spot[1]) / bh)
    return (spot[0] + (spot[2] - spot[0] - bw * scale) / 2, spot[1] + (spot[3] - spot[1] - bh * scale) / 2), scale


def _at_box(at, across, down):
    """A place (x0, y0, x1, y1) inside a page of size `(across, down)`."""
    if not is_place(at) or not all(np.isfinite(float(one)) for one in at):
        raise WrongCall(f'at must be a place (x0, y0, x1, y1) on the page, not {said_shape(at) if isinstance(at, np.ndarray) else repr(at)}.')
    x0, y0, x1, y1 = (int(round(float(one))) for one in at)
    if x1 <= x0 or y1 <= y0:
        raise WrongCall(f'at {(x0, y0, x1, y1)} holds nothing. The order is (x0, y0, x1, y1).')
    if x0 < 0 or y0 < 0 or x1 > across or y1 > down:
        raise WrongCall(f'at {(x0, y0, x1, y1)} reaches over the page, which is {across} wide and {down} high.')
    return x0, y0, x1, y1


def _plain_sized(part, width, height):
    """Plain OpenCV resize for opaque slices that cannot use the app's detail enlarger (a side under 2 pixels)."""
    way = cv2.INTER_AREA if width <= part.shape[1] and height <= part.shape[0] else cv2.INTER_CUBIC
    out = cv2.resize(part, (width, height), interpolation=way)
    out[..., 3] = 255
    return out


def _shown(img, fx0, fy0, scale, px0, py0, px1, py1, across, down):
    """The visible part of `img` at `scale`, of exact shape `(py1 - py0, px1 - px0, 4)`."""
    high, wide = img.shape[:2]
    vis_w, vis_h = px1 - px0, py1 - py0
    if scale == 1:
        x, y = round(fx0), round(fy0)
        return img[py0 - y:py1 - y, px0 - x:px1 - x]
    fx1, fy1 = fx0 + wide * scale, fy0 + high * scale
    ux0, ux1 = max(0.0, (px0 - fx0) / scale), min(float(wide), (px1 - fx0) / scale)
    uy0, uy1 = max(0.0, (py0 - fy0) / scale), min(float(high), (py1 - fy0) / scale)
    sx0 = 0 if fx0 >= 0 else max(0, min(wide - 1, int(np.floor(ux0))))
    sx1 = wide if fx1 <= across else min(wide, max(sx0 + 1, int(np.ceil(ux1))))
    sy0 = 0 if fy0 >= 0 else max(0, min(high - 1, int(np.floor(uy0))))
    sy1 = high if fy1 <= down else min(high, max(sy0 + 1, int(np.ceil(uy1))))
    if scale <= PLAIN_ENLARGED or max((sx1 - sx0 + 2) * scale, (sy1 - sy0 + 2) * scale) <= ENLARGE_CAP:
        if fx0 < 0:
            sx0 = max(0, sx0 - 1)
        if fx1 > across:
            sx1 = min(wide, sx1 + 1)
        if fy0 < 0:
            sy0 = max(0, sy0 - 1)
        if fy1 > down:
            sy1 = min(high, sy1 + 1)
    if sx1 - sx0 == 1 and wide >= 2:
        if sx0 > 0:
            sx0 -= 1
        else:
            sx1 += 1
    if sy1 - sy0 == 1 and high >= 2:
        if sy0 > 0:
            sy0 -= 1
        else:
            sy1 += 1
    part = img[sy0:sy1, sx0:sx1]
    ch, cw = part.shape[:2]
    fit_x, fit_y = fx0 >= 0 and fx1 <= across, fy0 >= 0 and fy1 <= down
    rw = vis_w if fit_x else max(vis_w, round(cw * scale))
    rh = vis_h if fit_y else max(vis_h, round(ch * scale))
    resize = sized if min(cw, ch) >= 2 else _plain_sized
    if min(rw / cw, rh / ch) <= PLAIN_ENLARGED or (rw <= ENLARGE_CAP and rh <= ENLARGE_CAP):
        big = resize(part, rw, rh)
        ox = 0 if fit_x else max(0, min(rw - vis_w, px0 - round(fx0 + sx0 * scale)))
        oy = 0 if fit_y else max(0, min(rh - vis_h, py0 - round(fy0 + sy0 * scale)))
        return big[oy:oy + vis_h, ox:ox + vis_w]
    if cw < ENLARGE_CAP and ch < ENLARGE_CAP:
        by = ENLARGE_CAP / max(rw, rh)
        ew, eh = min(ENLARGE_CAP, max(cw, round(rw * by))), min(ENLARGE_CAP, max(ch, round(rh * by)))
        mid = resize(part, ew, eh)
    else:
        mid, ew, eh = part, cw, ch
    mx0 = 0 if fit_x else max(0, min(ew - 1, round((ux0 - sx0) * ew / cw)))
    mx1 = ew if fit_x else min(ew, max(mx0 + 1, round((ux1 - sx0) * ew / cw)))
    my0 = 0 if fit_y else max(0, min(eh - 1, round((uy0 - sy0) * eh / ch)))
    my1 = eh if fit_y else min(eh, max(my0 + 1, round((uy1 - sy0) * eh / ch)))
    out = cv2.resize(mid[my0:my1, mx0:mx1], (vis_w, vis_h), interpolation=cv2.INTER_CUBIC)
    out[..., 3] = 255
    return out


@told
def extend(img, size=None, thing=None, at=None, left=0, top=0, right=0, bottom=0):
    """cg.extend(img, size=(1080, 1920), thing=cut, at=None) -> the photo in that size, its plain ground going on without a seam; nothing is cut out or mirrored. size is needed unless left, top, right or bottom is given: cg.extend(img, bottom=200) adds pixels there, photo untouched. at=(x0, y0, x1, y1) is where the thing (or without thing the photo) fits; result has .box, .ok and .why.

    The best way to put one photo in several formats, for its own shadow and pixels stay as they are. Without at, a tenth of each side stays free beside thing, or the whole photo fits the page.
    thing: a cut-out, a mask or a box. What reaches over the page is cut off. .box is where the thing (or the photo) lies on the result; .ok is False where the ground at an extended edge is not plain."""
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
        if max(across, down) > MOST_SIDE:
            raise WrongCall(f'the result would be {across} wide and {down} high, which is over {MOST_SIDE} pixels.')
        ox0, oy0, ox1, oy1 = x, y, x + wide, y + high
        fx0, fy0 = float(x), float(y)
        px0, py0, px1, py1 = x, y, x + wide, y + high
    else:
        try:
            across, down = (_whole(one, 1, 'each side of size') for one in size)
        except (TypeError, ValueError):
            raise WrongCall(f'size must be (width, height) in pixels, not {size!r}.') from None
        if thing is not None:
            box = place(thing, (high, wide), 'thing') if is_place(thing) else box_of(held(thing, (high, wide), 'thing'))
            if not box:
                raise WrongCall('thing is empty: no pixel of it is half covered or more.')
        if at is None:
            mx, my = (round(across * AIR), round(down * AIR)) if thing is not None else (0, 0)
            spot = (mx, my, across - mx, down - my)
        else:
            spot = _at_box(at, across, down)
        (cx, cy), scale = _in_middle_of(spot, box)
        ow = min(spot[2] - spot[0], max(1, round((box[2] - box[0]) * scale)))
        oh = min(spot[3] - spot[1], max(1, round((box[3] - box[1]) * scale)))
        ox0 = max(spot[0], min(spot[2] - ow, round(cx)))
        oy0 = max(spot[1], min(spot[3] - oh, round(cy)))
        ox1, oy1 = ox0 + ow, oy0 + oh
        if scale == 1:
            fx0, fy0 = float(ox0 - box[0]), float(oy0 - box[1])
            px0, px1 = max(0, ox0 - box[0]), min(across, ox0 - box[0] + wide)
            py0, py1 = max(0, oy0 - box[1]), min(down, oy0 - box[1] + high)
        else:
            fx0, fy0 = cx - box[0] * scale, cy - box[1] * scale
            fx1, fy1 = fx0 + wide * scale, fy0 + high * scale
            px0 = 0 if fx0 <= 0 else min(ox0, round(fx0))
            px1 = across if fx1 >= across else max(ox1, round(fx1))
            py0 = 0 if fy0 <= 0 else min(oy0, round(fy0))
            py1 = down if fy1 >= down else max(oy1, round(fy1))
    shown = _shown(img, fx0, fy0, scale, px0, py0, px1, py1, across, down)
    sides = (px0, py0, across - px1, down - py1)
    out, uneven = _grown(np.ascontiguousarray(shown), sides)
    strips = {'left': (0, 0, sides[0], down), 'top': (0, 0, across, sides[1]), 'right': (across - sides[2], 0, across, down), 'bottom': (0, down - sides[3], across, down)}
    doubts = [selfcheck.Doubt('way', SHOWS.format(side if side in ('top', 'bottom') else f'{side} side', *(min(limit - 1, max(0, round((one + p0 - f0) / scale))) for one, p0, f0, limit in zip(near, (px0, py0), (fx0, fy0), (wide, high)))), strips[side], {}) for side, near in uneven]
    for doubt in doubts:
        before = out.copy()
        x0, y0, x1, y1 = doubt.box
        before[y0:y1, x0:x1, :3] ^= 128
        selfcheck.tell('extend', [doubt], before, out)
    out = made(out, not doubts, selfcheck.said(doubts), 'extend')
    out.box = (ox0, oy0, ox1, oy1)
    return out
