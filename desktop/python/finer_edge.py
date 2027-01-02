"""The fine edge of a cut-out. The mask that the app found says what the thing is; two networks say how its edge runs: one looks at the whole thing in a small
picture, the other at hair and threads in full size. This file holds the rules around them: where a network is believed, and where the mask stays as it was.

It runs beside the desk's lock as a process of its own, for one photo (desktop/scripts/askHarness/fineEdge/edgeHost.ts starts it), and starts the networks itself
(desktop/native/edgeNetworks). Lengths are shares of the photo's longer side, so a photo of 2 and one of 12 megapixels are treated alike."""
import contextlib
import fcntl
import json
import os
import subprocess
import sys

import cv2
import numpy as np
from PIL import Image
from scipy import ndimage

SIDE = 1024
"""Both networks take squares of this size."""
ROOM = 0.12
"""So much of the thing's own size is looked at around it."""
OUTSIDE, STRANDS_OUTSIDE, INSIDE = 0.03, 0.08, 0.012
"""How far from the mask's edge the edge may move: outward, outward for strands alone, and inward without the colors being asked."""
SOLID, STRAND, NEIGHBORS = 0.005, 0.0035, 0.01
"""Half the width from which on a piece is no strand; half the width of the widest strand; how far around a place its colors are counted."""
LOST = 0.05
"""A solid piece farther out is a part that the mask lost, if it has the thing's colors and at most this share of its size. Anything larger is something else."""
UNSURE, HAIRY = 0.0015, 0.004
"""The room that the second network gets around what is unsure, and outward where the edge is hairy."""
LAP, MOST_PIXELS = 192, 24e6
"""How far the squares of the second network overlap; and a larger photo is worked on in a copy of this size, or it would take more memory than a Mac has to give."""
CHOICE, LOOK, SHARP = 1600, 0.002, 0.0025
"""The choice between the mask's edge and the new one is made in a copy of at most this side; how near it looks; and how wide a sharp edge may be."""
MEANT, BESIDE, OTHER = 0.005, 0.03, 0.04
"""Of a mask that a program drew itself: a line that was meant to follow the edge runs so near to it; so far around a place the line is looked at; and with so much beside the thing,
or so much of it left out, of the mask's own size, it was meant to hold something else than the thing."""
HAIR = 0.004
"""As thick, of the side, may a hair be that closes in a gap. Those round the gaps of two furs were 0.003 at most, and the bars round the white keys of a piano 0.012."""
ITS_OWN = 0.1
"""A thick part that goes and has less than this of the ground's colors is the thing itself, whatever goes beside it. With the pale inside of a blue tin, a blue plate, a red sign, a tray
and a coaster the first network took half their rims away, and through the gap the inside was open."""
ALIKE = 0.003
"""Half the width, of the side, up to which a strip between two outlines says nothing about what the thing is."""
AGREED = 0.5
"""The first network has to see this much of what the mask has, else it looks at something else. In 23 photos it saw nine tenths and more; where the mask had taken a
rock beside the animal along, two thirds."""

MEAN, SPREAD = np.array((0.485, 0.456, 0.406), np.float32), np.array((0.229, 0.224, 0.225), np.float32)


def _round(radius):
    radius = max(1, int(round(radius)))
    return cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * radius + 1, 2 * radius + 1))


def _step(value, pair):
    """0 up to the first of the pair, 1 from the second on, smooth between them."""
    at = np.clip((value - pair[0]) / (pair[1] - pair[0]), 0, 1)
    return at * at * (3 - 2 * at)


def _blurred(picture, sigma):
    """A wide blur is made on a smaller copy."""
    by = int(sigma // 4)
    if by < 2:
        return cv2.GaussianBlur(picture.astype(np.float32), (0, 0), sigma)
    high, wide = picture.shape
    small = cv2.resize(picture.astype(np.float32), (max(1, wide // by), max(1, high // by)), interpolation=cv2.INTER_AREA)
    return cv2.resize(cv2.GaussianBlur(small, (0, 0), sigma / by), (wide, high), interpolation=cv2.INTER_LINEAR)


def _far_from(where):
    """How far each pixel lies from there, in pixels."""
    return cv2.distanceTransform((~where).astype(np.uint8), cv2.DIST_L2, 5) if where.any() else np.full(where.shape, 1e6, np.float32)


def _grown(where, radius):
    return _far_from(where) <= radius


def _line(cover):
    """The pixels just inside its edge."""
    inside = (cover >= 0.5).astype(np.uint8)
    return inside > cv2.erode(inside, _round(1))


def _solid(where, radius):
    """The part of it that a round of this radius fits into."""
    return where & _grown(_far_from(~where) > radius, radius + 0.5)


def _without_thin(cover, radius):
    """The cover with everything gone that is thinner than the round."""
    by = max(1, int(radius // 8))
    if by == 1:
        return cv2.morphologyEx(cover, cv2.MORPH_OPEN, _round(radius))
    small = cv2.resize(cover, None, fx=1 / by, fy=1 / by, interpolation=cv2.INTER_AREA)
    return cv2.resize(cv2.morphologyEx(small, cv2.MORPH_OPEN, _round(radius / by)), cover.shape[::-1], interpolation=cv2.INTER_LINEAR)


def _hanging_on(cover, thing, gap):
    """False for what does not hang together with the thing. A hair may be broken by a pixel or two."""
    _, label = cv2.connectedComponents(cv2.dilate((cover > 0.08).astype(np.uint8), _round(gap)), connectivity=8)
    own = np.unique(label[thing & (cover > 0.5)])
    return np.isin(label, own[own > 0])


def ground_like(photo, ground, thing):
    """For each pixel whether its color is the ground's rather than the thing's, 0 to 1, by how often it comes in each of the two."""
    steps, lab = (38, 24, 24), cv2.cvtColor(photo, cv2.COLOR_RGB2LAB)
    # From 0 to 255 the first is 0 to 100; the others are 128 more than they are, and count from -60 to 60.
    levels = np.arange(256)
    light = np.minimum(levels * steps[0] // 255, steps[0] - 1) * steps[1] * steps[2]
    tone = np.clip((levels - 68) * steps[1] // 120, 0, steps[1] - 1)
    places = (light[lab[..., 0]] + tone[lab[..., 1]] * steps[2] + tone[lab[..., 2]]).astype(np.uint16)

    def often(where):
        count = np.bincount(places[where], minlength=int(np.prod(steps))).reshape(steps).astype(np.float32)
        return ndimage.gaussian_filter(count / max(int(where.sum()), 1), 1).ravel()
    grounds, things = often(ground), often(thing)
    return ((grounds + 1e-7) / (grounds + things + 2e-7)).astype(np.float32)[places]


def held(matte, mask, photo, side):
    """The first network's matte, believed inside the mask and near its edge; farther out only strands, and a part that the mask lost."""
    inside = mask >= 0.5
    away = _far_from(inside)
    seen = np.clip((matte - 0.02) / 0.96, 0, 1).astype(np.float32)
    seen[~_hanging_on(seen, inside, max(1, 0.001 * side))] = 0
    like = ground_like(photo, (seen < 0.02) & (mask < 0.02), (seen > 0.98) & (mask > 0.98))
    radius = max(1.0, SOLID * side)

    near = 1 - _step(away, (OUTSIDE * side * 0.7, OUTSIDE * side))
    strands = (seen - _without_thin(seen, radius)) * (1 - _step(away, (STRANDS_OUTSIDE * side * 0.7, STRANDS_OUTSIDE * side)))
    outer = seen * near + np.minimum(seen, strands) * (1 - near)
    pieces = _solid((seen >= 0.5) & ~inside & (away > 2), radius)
    count, label, stats, _ = cv2.connectedComponentsWithStats(pieces.astype(np.uint8), connectivity=8)
    if count > 1:
        numbers = np.arange(1, count)
        reach, looks, size = ndimage.maximum(away, label, numbers), ndimage.mean(like, label, numbers), stats[1:, cv2.CC_STAT_AREA]
        beyond = reach > OUTSIDE * side
        is_part = beyond & (size <= LOST * inside.sum()) & (looks < 0.35)
        for which, what in ((is_part, seen), (beyond & ~is_part, mask)):
            if which.any():
                there = _grown(np.isin(label, numbers[which]), radius + 2)
                outer[there] = what[there]

    return np.where(inside, seen, outer).astype(np.float32)


def unsure(cover, side):
    """Where the second network is asked: the partly covered pixels and the edge, with some room, and more of it outward where the edge is hairy."""
    partly, inside = (cover > 0.03) & (cover < 0.97), cover >= 0.5
    edge = _line(cover)
    seed, scale = (partly | edge).astype(np.uint8), max(1.0, side / 1600)
    hairy = (_blurred(partly, 12 * scale) / (_blurred(edge, 12 * scale) + 0.004) / scale > 7) & (seed > 0)
    return (cv2.dilate(seed, _round(UNSURE * side)) > 0) | (~inside & (cv2.dilate(hairy.astype(np.uint8), _round(HAIRY * side)) > 0))


def _places(length):
    return [0] if length <= SIDE else sorted({min(at, length - SIDE) for at in range(0, length - LAP, SIDE - LAP)})


def strands_in(ask, photo, cover, band):
    """The second network's answer inside the band, square by square in full size; the squares overlap and run into one another."""
    high, wide = cover.shape
    more = (0, max(0, SIDE - high), 0, max(0, SIDE - wide))
    known = np.where(band, 0.5, cover >= 0.5).astype(np.float32)
    photo, known = (cv2.copyMakeBorder(one, *more, cv2.BORDER_REFLECT_101) for one in (photo, known))
    total, weight = np.zeros(known.shape, np.float32), np.zeros(known.shape, np.float32)
    slope = np.minimum(1, np.minimum(np.arange(SIDE) + 1, np.arange(SIDE)[::-1] + 1) / LAP)
    square = np.outer(slope, slope).astype(np.float32)
    for top in _places(high):
        for left in _places(wide):
            here = np.s_[top:top + SIDE, left:left + SIDE]
            if band[here].any():
                seen = np.concatenate([photo[here].astype(np.float32) / 255 * 2 - 1, known[here][..., None]], 2)
                total[here] += np.clip(ask(seen.transpose(2, 0, 1)), 0, 1) * square
                weight[here] += square
    return np.where(band, total[:high, :wide] / np.maximum(weight[:high, :wide], 1e-6), cover)


def joined(fine, cover, band, side):
    """In the soft edge that the first network saw the second one's answer counts as it is; in the room around it only thin things: strands outside, gaps inside."""
    own = cv2.dilate(((cover > 0.03) & (cover < 0.97)).astype(np.uint8), _round(max(2, UNSURE * side))) > 0
    radius = max(2.0, STRAND * side)
    fine = np.clip((fine - 0.015) / 0.97, 0, 1).astype(np.float32)
    strands, gaps = (np.clip(one - _without_thin(one, radius), 0, 1) for one in (fine, 1 - fine))
    made = np.where(band, np.where(own, fine, np.where(cover >= 0.5, 1 - gaps, strands)), cover)
    made[~_hanging_on(made, cover > 0.5, 1) & band] = 0
    return made.astype(np.float32)


def _ramp(cover, around):
    """How many pixels wide the way from nothing to all is around each pixel. A place that is half clear all over has a very wide one."""
    slope = np.hypot(cv2.Sobel(cover, cv2.CV_32F, 1, 0, ksize=3), cv2.Sobel(cover, cv2.CV_32F, 0, 1, ksize=3)) / 8
    return 6 * _blurred(cover * (1 - cover), around) / (_blurred(slope, around) + 2e-3)


def _unfollowed(photo, cover, near):
    """How much of the ups and downs of the photo's colors around each pixel the cover leaves unexplained: 0 none of them, 1 all. How strong both are does not matter: a wire
    at half its cover runs as its wire does."""
    own = cover - _blurred(cover, near)
    strength, whole, told = _blurred(own * own, 2 * near) + 1e-5, 3, 0
    for color in cv2.split(photo):
        seen = color - _blurred(color, near)
        whole, told = whole + _blurred(seen * seen, 2 * near), told + _blurred(seen * own, 2 * near) ** 2 / strength
    return np.clip(1 - told / whole, 0, 1)


def _at_the_rim(mask, made, side):
    """Where one comes from the ground around the thing through what the new cover has open, across nothing thicker than a hair, 0 or 1. Between hairs that is the rim still, however far in."""
    opened = made < 0.5
    _, ground = cv2.connectedComponents((mask < 0.5).astype(np.uint8))
    border = np.unique(np.concatenate([ground[0], ground[-1], ground[:, 0], ground[:, -1]]))
    _, name = cv2.connectedComponents((_far_from(opened) <= max(1, HAIR * side / 2)).astype(np.uint8), connectivity=8)
    return np.isin(name, np.unique(name[opened & np.isin(ground, border[border > 0])])).astype(np.float32)


def _pieces(mask, made, like, thin, furry, after, sharp, rim, its):
    """What the networks take away or add in a thick piece is judged as a whole, or half a piece of ground would stay; but for `its`, the part in the thing's own colors, which stays. -> where such
    a piece is taken, where it is refused, and where it is refused whatever its neighbors say, 0 to 1. What is half clear hair by hair is no piece."""
    words = np.zeros((3, *mask.shape), np.float32)
    words[2] = np.clip(2 - _far_from(its) / sharp, 0, 1)
    for sign in (-1, 1):
        change, settled = (made - mask) * sign, made < 0.25 if sign < 0 else made > 0.8
        core = _solid(change > 0.25, sharp) & ~its
        count, label = cv2.connectedComponents(core.astype(np.uint8), connectivity=8)
        if count == 1:
            continue
        size = np.bincount(label.ravel(), minlength=count)
        away, nearest = cv2.distanceTransformWithLabels((~core).astype(np.uint8), cv2.DIST_L2, 5, labelType=cv2.DIST_LABEL_PIXEL)
        of_core = np.zeros(int(nearest.max()) + 1, np.int32)
        of_core[nearest[core]] = label[core]
        own = of_core[nearest]
        now, looks, follows, slim, hairy, solid = (np.bincount(label.ravel(), weights=one.ravel(), minlength=count) / size for one in (made, like, after, thin, furry, mask >= 0.5))
        if sign < 0:
            ring = (away > sharp) & (away <= 2 * sharp)
            beside = np.bincount(own[ring], weights=((made > 0.7) & (mask > 0.7))[ring], minlength=count) / (np.bincount(own[ring], minlength=count) + 1e-6)
            is_clear, good, is_hair = now < 0.25, (looks > 0.55) & (beside > 0.25) & (slim < 0.5), (hairy > 0.15) & (follows < 0.5)
        else:
            is_clear, good, is_hair = now > 0.8, looks < 0.55, (follows < 0.3) & (looks < 0.55)
        # A gap that shows the ground is never filled. And nothing thick is opened in the midst of a thing whose openings are settled: what is still solid there in the ground's color is a
        # mark of its own, a key or a white field.
        never = ~good if sign > 0 else (solid > 0.5) & (ndimage.maximum(rim, label, np.arange(count)) < 1)
        good &= is_clear & ~never
        # A soft piece runs out slowly: its faint end goes with it.
        _, name = cv2.connectedComponents((core | _solid((change > 0.03) & settled, sharp)).astype(np.uint8), connectivity=8)
        whole = np.isin(name, np.unique(name[core]))
        here = np.clip(2 - np.where(good[own], np.minimum(away, _far_from(whole)), away) / sharp, 0, 1) * (is_clear | ~is_hair)[own]
        for word, which in zip(words, (good, ~good, never)):
            np.maximum(word, here * which[own], out=word)
    return words


def _shade(mask, made, side):
    """Where the cover beside the thing is faint and even, 0 to 1: that is a shadow on its ground. Hair is uneven."""
    fine, wide = max(1.2, 0.001 * side), max(7, 0.006 * side)
    free = ((mask < 0.02) & (_far_from(made >= 0.5) > fine)).astype(np.float32)
    cover = made * free
    even = _blurred(cover, fine) / (_blurred(free, fine) + 1e-3)
    uneven = _blurred(np.abs(made - even) * free, wide) / (_blurred(cover, wide) + 1e-5)
    return free * (cv2.dilate(cover, _round(wide)) < 0.25) * (1 - _step(uneven, (0.15, 0.25)))


def chosen(photo, mask, made, is_settled=False, own=False):
    """How much of the networks' edge is taken at each pixel, 0 to 1. Place by place the mask's own stays, unless the photo speaks for the new one. `is_settled`, `own`: see `finer`."""
    side = max(mask.shape)
    near, sharp, inside = max(1.5, LOOK * side), max(2.0, SHARP * side), mask >= 0.5
    change, gone = np.abs(made - mask), np.clip(mask - made, 0, 1)
    like = ground_like(photo, (made < 0.02) & (mask < 0.02), (made > 0.98) & (mask > 0.98))

    def over(value, far=2 * near):
        """The mean of it around each pixel, where something changes."""
        return _blurred(value * change, far) / (_blurred(change, far) + 1e-4)

    def half(cover):
        return ((cover > 0.1) & (cover < 0.9)).astype(np.float32)
    photo, wide = photo.astype(np.float32), 0.02 * side
    before, after = (over(_unfollowed(photo, one, near)) for one in (mask, made))
    # The cover may not fade: it has to come as near to all as the mask's, here and a little way off.
    holds = 1 - _step(over(cv2.dilate(mask, _round(sharp)) - cv2.dilate(made, _round(sharp))), (0.05, 0.1))
    holds = cv2.erode(np.where(change > 0.05, holds, 1).astype(np.float32), _round(2 * near))
    # Where the networks see through the thing, the photo has to show the ground.
    through = gone * (made < 0.25)
    seen = _blurred(through, wide)
    is_ground, some = _step(_blurred(through * like, wide) / (seen + 1e-4), (0.5, 0.7)), _step(seen / (_blurred(change, wide) + 1e-4), (0.02, 0.1))
    thin = inside & ~_solid(inside, INSIDE * side)
    deep = _blurred(gone * (_far_from(~inside) > 0.004 * side), wide) / (_blurred(gone, wide) + 1e-3)
    furry = deep * _step(_blurred(inside & ~thin, 2 * wide) / (_blurred(inside, 2 * wide) + 1e-3), (0.1, 0.3))
    # Deeper in than hair hangs over there is no ground between the hairs, unless what goes has its colors and nobody else had a say on where the thing is open.
    its = _solid((gone > 0.25) & (_blurred(like, sharp) < ITS_OWN), 2 * sharp)
    far, rim = NEIGHBORS * side, _at_the_rim(mask, np.where(its, mask, made), side) if is_settled else np.ones_like(mask)
    shows = np.maximum(rim * _step(_blurred(gone * like, far) / (_blurred(gone, far) + 1e-3), (0.55, 0.7)), 1 - _step(_far_from(~inside), (0.02 * side, 0.03 * side)))
    fur = _step(furry, (0.1, 0.25)) * (1 - _step(after, (0.5, 0.7))) * is_ground * some * shows
    follows = (1 - _step(after / (before + 0.02), (0.3, 0.5) if own else (0.45, 0.65))) * holds * (1 - (1 - is_ground) * some) * shows
    # What was half clear and is not any more speaks for the new edge where there is one: away from it, hair before hair is half clear by right. It opens nothing that was solid.
    an_edge = _step(_blurred(made * made, 2 * near) - _blurred(made, 2 * near) ** 2, (0.01, 0.04))
    opens = _step(over(((mask > 0.95) & (made < 0.9)).astype(np.float32)), (0.1, 0.3))
    was_unsure = np.maximum(_step(over(_ramp(mask, 2 * near)) / sharp, (1.6, 2.4)), _step(over(half(mask) - half(made)), (0.3, 0.5)) * an_edge) * holds * (1 - opens)
    # A refused piece is one voice among its neighbors: alone it would stand out of an edge that runs on without it.
    taken, refused, never = _pieces(mask, made, like, thin, furry, after, sharp, rim, its)
    if own:
        # A fringe that the mask brought along is not drawn anew, and no thick piece goes or comes for its colors.
        was_unsure, taken, never = 0 * was_unsure, 0 * taken, np.maximum.reduce([never, taken, _has_a_fringe(mask, wide)])
    take = _step(over(np.maximum.reduce([fur, follows, was_unsure]) * (1 - refused), 12 * near), (0.2, 0.8))
    return np.maximum(take, taken) * (1 - never) * (1 - _shade(mask, made, side))


def _has_a_fringe(mask, near):
    """Of a mask that a program drew itself: whether its edge is more than a clean line around each place, 0 to 1. It has many half clear pixels for each pixel of its line, or they lie in
    hairs and in gaps between hairs."""
    half = ((mask > 0.1) & (mask < 0.9)).astype(np.float32)
    hairs = (mask - cv2.morphologyEx(mask, cv2.MORPH_OPEN, _round(2))) * (cv2.dilate(mask, _round(1)) < 0.9)
    gaps = (cv2.morphologyEx(mask, cv2.MORPH_CLOSE, _round(2)) - mask) * (cv2.erode(mask, _round(1)) > 0.1)
    many = _blurred(half, near)
    return np.maximum(_step(many / (_blurred(_line(mask).astype(np.float32), near) + 1e-3), (2.5, 3.5)),
                      _step(_blurred(np.maximum(hairs, gaps) * half, near) / (many + 1e-3), (0.06, 0.12)))


def _is_the_thing(mask, matte, side):
    """Of a mask that a program drew itself: whether it holds the thing as the first network sees it, but for a rough line. If not, it was meant so: a card with its ground, a window in
    the thing, half of it."""
    inside = mask >= 0.5
    seen = (matte >= 0.5) & _hanging_on(matte, inside, 1)
    other = np.where(inside, _far_from(seen), np.where(seen, _far_from(inside), 0)) > INSIDE * side
    return other.sum() <= OTHER * inside.sum()


def _follows(mask, made):
    """Of such a mask: 1 where its line runs along the edge that the networks see, 0 where it runs beside it or is no clean line, for that was meant, too: a rim around the thing for a
    sticker, a feather, a fade."""
    side = max(mask.shape)
    near, wide, line = MEANT * side, BESIDE * side, _line(mask)
    is_clean = (cv2.dilate(mask, _round(near)) > 0.9) & (cv2.erode(mask, _round(near)) < 0.1)
    return _step(_blurred(line & is_clean & (_far_from(_line(made)) <= near), wide) / (_blurred(line, wide) + 1e-4), (0.15, 0.4))


def _are_alike(cover, other):
    """Whether two covers are of the same thing: nowhere do they part by more than a thin strip, or a line that is a pixel off."""
    return _far_from((cover >= 0.5) == (other >= 0.5)).max() <= max(1, ALIKE * max(cover.shape))


def _may_change(mask, made, side):
    """The band at the edge: the mask's own soft pixels, so much on either side of its line, and what was found beyond it, strands outside and openings inside, with its rim."""
    inside = mask >= 0.5
    into, away = _far_from(~inside), _far_from(inside)
    near = ((mask > 0) & (mask < 1)) | np.where(inside, into <= INSIDE * side * 1.5, away <= OUTSIDE * side)
    found = (np.abs(made - mask) > 0.1) & np.where(inside, True, away <= STRANDS_OUTSIDE * side)
    return near | _grown(found, max(2.0, UNSURE * side))


def _worked_out(part, first, outline, strands, own, is_settled):
    """The mask of the thing's place with its finer edge, and where it may differ. None where the networks see something else."""
    side, (high, wide) = max(first.shape), first.shape
    small = np.asarray(Image.fromarray(part).resize((SIDE, SIDE), Image.BILINEAR), np.float32) / 255
    matte = outline(((small - MEAN) / SPREAD).transpose(2, 0, 1))
    matte = np.clip(cv2.resize(matte, (wide, high), interpolation=cv2.INTER_AREA if side < SIDE else cv2.INTER_CUBIC), 0, 1)
    if (matte[first >= 0.5] >= 0.5).mean() < AGREED or own and not _is_the_thing(first, matte, side):
        return None
    cover = held(matte, first, part, side)
    band = unsure(cover, side)
    made = joined(strands_in(strands, part, cover, band), cover, band, side)
    by = max(1, side / CHOICE)
    *copies, seen = [one if by == 1 else cv2.resize(one, (round(wide / by), round(high / by)), interpolation=cv2.INTER_AREA) for one in (part, first, made, matte)]
    take = chosen(*copies, is_settled, own) * (_follows(*copies[1:]) if own else 1)
    is_same = _are_alike(copies[2] * take + copies[1] * (1 - take), seen)
    take = cv2.resize(take, (wide, high), interpolation=cv2.INTER_LINEAR)
    made = made * take + first * (1 - take)
    return made, _may_change(first, made, side), is_same


def finer(photo, mask, outline, strands, own=False, is_settled=False):
    """`photo` (high, wide, 3) and `mask` (high, wide), both uint8; `own`: a program drew the mask itself; `is_settled`: two cut-out models, or one and the light in its
    openings, had their say on where the thing is open. `outline` and `strands` ask the two networks. Back come the mask with its finer edge; the band in which it may differ, and outside of it it
    is the mask that came, to the bit; and whether the first network sees the same thing as the finished mask. None where the networks see something else than the mask does."""
    x, y, wide, high = cv2.boundingRect((mask >= 128).astype(np.uint8))
    room = max(32, int(round(ROOM * max(wide, high))))
    spot = np.s_[max(0, y - room):y + high + room, max(0, x - room):x + wide + room]
    part, first = np.ascontiguousarray(photo[spot]), mask[spot].astype(np.float32) / 255
    high, wide = first.shape
    by = max(1.0, (high * wide / MOST_PIXELS) ** 0.5)
    copies = [one if by == 1 else cv2.resize(one, (round(wide / by), round(high / by)), interpolation=cv2.INTER_AREA) for one in (part, first)]
    got = _worked_out(*copies, outline, strands, own, is_settled)
    if got is None:
        return None
    *got, is_same = got
    made, change = got if by == 1 else (cv2.resize(one.astype(np.float32), (wide, high), interpolation=cv2.INTER_LINEAR) for one in got)
    out, where = mask.copy(), np.zeros(mask.shape, bool)
    where[spot] = change > 0
    out[spot] = np.where(where[spot], np.rint(made * 255).astype(np.uint8), mask[spot])
    return out, where, is_same


class Networks:
    """The two networks, in a process of their own on the graphics chip. A message is one line of JSON, and after it as many raw bytes as its `bytes` says."""

    def __init__(self, program, folder):
        self._process = subprocess.Popen([program, folder], stdin=subprocess.PIPE, stdout=subprocess.PIPE)

    def ask(self, name, picture):
        raw = np.ascontiguousarray(picture, np.float32).tobytes()
        _tell(self._process.stdin, {'is': name}, [raw])
        said, blocks = _hear(self._process.stdout)
        if said['is'] != 'made':
            raise RuntimeError(f'The network for the {name} did not answer: {said.get("why")}')
        return np.frombuffer(blocks[0], np.float32).reshape(SIDE, SIDE)

    def rest(self):
        """Gives their memory back. The next question loads what it needs."""
        _tell(self._process.stdin, {'is': 'rest'})
        _hear(self._process.stdout)

    def close(self):
        self._process.stdin.close()
        self._process.wait(10)


def _hear(stream):
    line = stream.readline()
    if not line:
        raise RuntimeError('The networks ended by themselves.')
    said, blocks = json.loads(line), []
    for size in said.get('bytes') or []:
        block = stream.read(size)
        if len(block) != size:
            raise RuntimeError('A message broke off.')
        blocks.append(block)
    return said, blocks


def _tell(stream, message, blocks=()):
    stream.write(json.dumps({**message, 'bytes': [len(one) for one in blocks]}).encode() + b'\n')
    for one in blocks:
        stream.write(one)
    stream.flush()


@contextlib.contextmanager
def asking(program, folder):
    """What asks the outline and what asks the strands, of the networks in `folder`."""
    # Two never compute side by side: the second waits here. The system opens the lock by itself when a process is gone.
    alone = os.open(os.path.join(folder, 'in-use'), os.O_RDWR | os.O_CREAT, 0o600)
    fcntl.flock(alone, fcntl.LOCK_EX)
    networks = Networks(program, folder)

    def outline(picture):
        seen = networks.ask('outline', picture)
        # It is asked once, and takes twice as much memory as the other.
        networks.rest()
        return seen
    try:
        yield outline, lambda picture: networks.ask('strands', picture)
    finally:
        networks.close()


def main(program, folder):
    """One photo on standard input, its RGB and its mask; the finer mask and the band on standard output."""
    said, (photo, mask) = _hear(sys.stdin.buffer)
    size = said['height'], said['width']
    with asking(program, folder) as (outline, strands):
        made = finer(np.frombuffer(photo, np.uint8).reshape(*size, 3), np.frombuffer(mask, np.uint8).reshape(size), outline, strands, said['own'], said['settled'])
    if made is None:
        _tell(sys.stdout.buffer, {'is': 'other'})
    else:
        *blocks, is_same = made
        _tell(sys.stdout.buffer, {'is': 'made', 'same': bool(is_same)}, [one.astype(np.uint8).tobytes() for one in blocks])


def serve(program, folder):
    """Many photos on standard input, keeping Python and the Core ML helper warm across a run until EOF."""
    alone = os.open(os.path.join(folder, 'in-use'), os.O_RDWR | os.O_CREAT, 0o600)
    networks, locked, resident = None, False, set()
    try:
        while True:
            line = sys.stdin.buffer.readline()
            if not line:
                break
            said, blocks = json.loads(line), []
            for size in said.get('bytes') or []:
                block = sys.stdin.buffer.read(size)
                if len(block) != size:
                    raise RuntimeError('A message broke off.')
                blocks.append(block)
            photo, mask = blocks
            size, keep = (said['height'], said['width']), bool(said.get('keep'))
            if not locked:
                fcntl.flock(alone, fcntl.LOCK_EX)
                locked = True
            if networks is None:
                networks = Networks(program, folder)

            def outline(picture):
                seen = networks.ask('outline', picture)
                resident.add('outline')
                if not keep:
                    networks.rest()
                    resident.clear()
                return seen

            def strands(picture):
                seen = networks.ask('strands', picture)
                resident.add('strands')
                return seen

            made = finer(np.frombuffer(photo, np.uint8).reshape(*size, 3), np.frombuffer(mask, np.uint8).reshape(size), outline, strands, said['own'], said['settled'])
            if not keep or not resident:
                if resident:
                    networks.rest()
                    resident.clear()
                fcntl.flock(alone, fcntl.LOCK_UN)
                locked = False
            loaded = sorted(resident)
            if made is None:
                _tell(sys.stdout.buffer, {'is': 'other', 'loaded': loaded})
            else:
                *out_blocks, is_same = made
                _tell(sys.stdout.buffer, {'is': 'made', 'same': bool(is_same), 'loaded': loaded}, [one.astype(np.uint8).tobytes() for one in out_blocks])
    finally:
        if networks is not None:
            networks.close()
        if locked:
            fcntl.flock(alone, fcntl.LOCK_UN)
        os.close(alone)


if __name__ == '__main__':
    if len(sys.argv) == 4 and sys.argv[3] == '--keep':
        serve(sys.argv[1], sys.argv[2])
    else:
        main(*sys.argv[1:])
