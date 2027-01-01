"""The fine edge of a cut-out. The mask that the app found says what the thing is; two networks say how its edge runs: one looks at the whole thing in a small
picture, the other at hair and threads in full size. This file holds the rules around them: where a network is believed, and where the mask stays as it was.

It runs beside the desk's lock as a process of its own, for one photo (desktop/scripts/askHarness/fineEdge/edgeHost.ts starts it), and starts the networks itself
(desktop/native/edgeNetworks). Lengths are shares of the photo's longer side, so a photo of 2 and one of 12 megapixels are treated alike."""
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
IS_OWN, IS_GROUND = (0.2, 0.4), (0.45, 0.55)
"""So much of what the first network takes away has to have the ground's colors: near the edge, and deeper inside."""
LEAST_PART, LEFT, CERTAIN = 0.0015, 0.7, 0.8
"""Half the width from which on a piece of the mask is a part of the thing and no hair; how much of it has to be left; and how much of what goes has to have the
ground's colors for it to be fading fur or ground that the mask had taken along."""
LOOSE = 0.01
"""A bit that floats beside the piece it was broken off from goes, if it is smaller than this share of it."""
LOOK, HAIRS = 0.002, (0.11, 0.22)
"""How near one looks for hairs, and how much the cover then goes up and down, 1 being all or nothing from pixel to pixel. An edge that needs all of INSIDE to fade has
0.11. Whatever is calmer than that is not seen, only guessed: a part of the thing that looks like its ground fades like this."""
OF_THE_MASK, CLEAR = 0.3, 0.2
"""An opening lies inside the thing: at most so much of its outline runs along the mask's own edge, where a part that is gone hangs out of the thing. And somewhere in
it the ground is clear: the lowest cover there is under this. In a part that is only guessed it stays above."""
UNSURE, HAIRY = 0.0015, 0.004
"""The room that the second network gets around what is unsure, and outward where the edge is hairy."""
LAP, MOST_PIXELS = 192, 24e6
"""How far the squares of the second network overlap; and a larger photo is worked on in a copy of this size, or it would take more memory than a Mac has to give."""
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


def _share(gone, like, side):
    """How much of what is taken away around a place has the ground's colors."""
    around = max(1.0, NEIGHBORS * side)
    return _blurred(gone * like, around) / (_blurred(gone, around) + 1e-3)


def _parts_that_stay(mask, made, like, side):
    """The parts of the mask of which too little would be left, a paw or a thread, unless it is the ground that goes: they stay as the mask had them. A part runs along
    its own middle line. So an edge that only moved is none, and neither is a rim of ground around the thing."""
    inside, gone = mask >= 0.5, np.clip(mask - made, 0, 1)
    deep = _far_from(~inside)
    # Everywhere else the distance from the edge grows by a pixel for each pixel.
    middle = np.hypot(cv2.Sobel(deep, cv2.CV_32F, 1, 0, ksize=3), cv2.Sobel(deep, cv2.CV_32F, 0, 1, ksize=3)) < 6
    thin = middle & (deep >= max(2.5, LEAST_PART * side)) & (made < 0.5)
    part, half, most = np.zeros(mask.shape, bool), float(deep[thin].min(initial=1e6)), float(deep[thin].max(initial=0))
    while half <= most:
        here = thin & (deep >= half) & (deep < half * 1.3)
        if here.any():
            part |= _grown(here, half * 1.3)
        half *= 1.3
    count, label = cv2.connectedComponents((part & inside).astype(np.uint8), connectivity=8)
    had, lost, ground = (np.bincount(label.ravel(), weights=one.ravel(), minlength=count) for one in (mask, gone, gone * like))
    stays = (lost > (1 - LEFT) * had) & (ground <= CERTAIN * lost)
    stays[0] = False
    return stays[label]


def _openings(inside, made, like):
    """What is gone and lies inside the thing, in the ground's colors."""
    count, label = cv2.connectedComponents((inside & (made < 0.5)).astype(np.uint8), connectivity=4)
    size = np.bincount(label.ravel(), minlength=count)
    ground, lowest = np.bincount(label.ravel(), weights=like.ravel(), minlength=count) / np.maximum(size, 1), np.ones(count, np.float32)
    np.minimum.at(lowest, label[label > 0], made[label > 0])
    beside, along = np.zeros(count), np.zeros(count)
    for here, there in ((np.s_[1:], np.s_[:-1]), (np.s_[:, 1:], np.s_[:, :-1])):
        for one, other in ((here, there), (there, here)):
            at_edge = (label[one] > 0) & (label[other] != label[one])
            own = label[one][at_edge]
            beside += np.bincount(own, minlength=count)
            along += np.bincount(own, weights=~inside[other][at_edge], minlength=count)
    is_open = (along <= OF_THE_MASK * beside) & (ground >= IS_GROUND[1]) & (lowest < CLEAR)
    is_open[0] = False
    return is_open[label]


def what_may_go(mask, made, like, side):
    """`made` with everything given back that the networks took from the mask without a reason. At the edge, as deep as INSIDE, they are believed, but for a part of which
    too little would be left. Farther inside they have to see hair by hair what is there and what is not, or an opening: what they only see half clear stays as it was."""
    inside, gone = mask >= 0.5, np.clip(mask - made, 0, 1)
    near, around = max(1.5, LOOK * side), max(1.0, NEIGHBORS / 2 * side)
    mean = _blurred(made, near)
    moves, most = np.clip(_blurred(made * made, near) - mean * mean, 0, 1), mean * (1 - mean)
    hairs = _step(_blurred(moves * gone, around) / (_blurred(most * gone, around) + 0.02 * _blurred(gone, around) + 1e-4), HAIRS)
    edge = 1 - _step(_far_from(~inside), (INSIDE * side, INSIDE * side * 1.5))
    trust, parts = np.maximum(edge, hairs), _parts_that_stay(mask, made, like, side)
    if parts.any():
        # Softly where such a part goes over into the rest of the thing, and in full up to the edge of the mask.
        trust *= 1 - np.clip(_blurred(parts, around) / np.maximum(_blurred(inside, around), 1e-3), 0, 1)
    trust[cv2.dilate(_openings(inside, made, like).astype(np.uint8), _round(max(2, UNSURE * side))) > 0] = 1
    return _without_loose_bits(mask, (made * trust + np.maximum(mask, made) * (1 - trust)).astype(np.float32))


def _without_loose_bits(mask, made):
    """A bit that hung on the thing in the mask and floats beside it now shows more than one that is gone."""
    (many, now), (_, was) = (cv2.connectedComponents(cv2.dilate((one > 0.08).astype(np.uint8), _round(1)), connectivity=8) for one in (made, mask))
    amount, home, both = np.bincount(now.ravel(), weights=made.ravel(), minlength=many), np.zeros(many, np.int64), (now > 0) & (was > 0)
    # Any pixel of a piece will do: it lies in one piece of the mask alone, or joins several.
    home[now[both]] = was[both]
    largest = np.zeros(int(home.max()) + 1)
    np.maximum.at(largest, home[1:], amount[1:])
    is_loose = (amount < LOOSE * largest[home]) & (home > 0)
    return np.where(is_loose[now], 0, made).astype(np.float32)


def held(matte, mask, photo, side):
    """The first network's matte, believed near the edge of the mask; farther off only strands outward, and inward only openings that show the ground.
    Back come the cover and, for each pixel, whether its color is the ground's."""
    inside = mask >= 0.5
    into, away = _far_from(~inside), _far_from(inside)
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

    gone = np.clip(mask - seen, 0, 1)
    share = _share(gone, like, side)
    rim = 1 - _step(into, (INSIDE * side, INSIDE * side * 1.5))
    trust = np.maximum(_step(share, IS_GROUND), rim * _step(share, IS_OWN))
    inner = seen * trust + np.maximum(mask, seen) * (1 - trust)
    return np.where(inside, inner, outer).astype(np.float32), like


def unsure(cover, side):
    """Where the second network is asked: the partly covered pixels and the edge, with some room, and more of it outward where the edge is hairy."""
    partly, inside = (cover > 0.03) & (cover < 0.97), cover >= 0.5
    edge = inside & (cv2.erode(inside.astype(np.uint8), _round(1)) == 0)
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
    square = (np.minimum(slope[None], slope[:, None]) ** 2 + 1e-4).astype(np.float32)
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


def _may_change(mask, made, side):
    """The band at the edge: the mask's own soft pixels, so much on either side of its line, and what was found beyond it, strands outside and openings inside, with its rim."""
    inside = mask >= 0.5
    into, away = _far_from(~inside), _far_from(inside)
    near = ((mask > 0) & (mask < 1)) | np.where(inside, into <= INSIDE * side * 1.5, away <= OUTSIDE * side)
    found = (np.abs(made - mask) > 0.1) & np.where(inside, True, away <= STRANDS_OUTSIDE * side)
    return near | _grown(found, max(2.0, UNSURE * side))


def _worked_out(part, first, outline, strands):
    """The mask of the thing's place with its finer edge, and where it may differ. None where the networks see something else."""
    side, (high, wide) = max(first.shape), first.shape
    small = np.asarray(Image.fromarray(part).resize((SIDE, SIDE), Image.BILINEAR), np.float32) / 255
    matte = outline(((small - MEAN) / SPREAD).transpose(2, 0, 1))
    matte = np.clip(cv2.resize(matte, (wide, high), interpolation=cv2.INTER_AREA if side < SIDE else cv2.INTER_CUBIC), 0, 1)
    if (matte[first >= 0.5] >= 0.5).mean() < AGREED:
        return None
    cover, like = held(matte, first, part, side)
    band = unsure(cover, side)
    made = what_may_go(first, joined(strands_in(strands, part, cover, band), cover, band, side), like, side)
    return made, _may_change(first, made, side)


def finer(photo, mask, outline, strands):
    """`photo` (high, wide, 3) and `mask` (high, wide), both uint8. `outline` and `strands` ask the two networks. Back come the mask with its finer edge and the band in
    which it may differ; outside of the band it is the mask that came, to the bit. None where the networks see something else than the mask does."""
    x, y, wide, high = cv2.boundingRect((mask >= 128).astype(np.uint8))
    room = max(32, int(round(ROOM * max(wide, high))))
    spot = np.s_[max(0, y - room):y + high + room, max(0, x - room):x + wide + room]
    part, first = np.ascontiguousarray(photo[spot]), mask[spot].astype(np.float32) / 255
    high, wide = first.shape
    by = max(1.0, (high * wide / MOST_PIXELS) ** 0.5)
    copies = [one if by == 1 else cv2.resize(one, (round(wide / by), round(high / by)), interpolation=cv2.INTER_AREA) for one in (part, first)]
    got = _worked_out(*copies, outline, strands)
    if got is None:
        return None
    made, change = got if by == 1 else (cv2.resize(one.astype(np.float32), (wide, high), interpolation=cv2.INTER_LINEAR) for one in got)
    out, where = mask.copy(), np.zeros(mask.shape, bool)
    where[spot] = change > 0
    out[spot] = np.where(where[spot], np.rint(made * 255).astype(np.uint8), mask[spot])
    return out, where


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


def main(program, folder):
    """One photo on standard input, its RGB and its mask; the finer mask and the band on standard output."""
    said, (photo, mask) = _hear(sys.stdin.buffer)
    size = said['height'], said['width']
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
        made = finer(np.frombuffer(photo, np.uint8).reshape(*size, 3), np.frombuffer(mask, np.uint8).reshape(size), outline, lambda picture: networks.ask('strands', picture))
    finally:
        networks.close()
    if made is None:
        _tell(sys.stdout.buffer, {'is': 'other'})
    else:
        _tell(sys.stdout.buffer, {'is': 'made'}, [one.astype(np.uint8).tobytes() for one in made])


if __name__ == '__main__':
    main(*sys.argv[1:])
