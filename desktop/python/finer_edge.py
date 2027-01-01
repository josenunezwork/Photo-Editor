"""The fine edge of a cut-out. The mask that the app found says what the thing is; two networks say how its edge runs: one looks at the whole thing in a small
picture, the other at hair and threads in full size. This file holds the rules around them: where a network is believed, and where the mask stays as it was.

It runs beside the desk's lock as a process of its own, for one photo (desktop/scripts/fineEdge/edgeHost.ts starts it), and starts the networks itself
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
IS_OWN, IS_GROUND = (0.2, 0.4), (0.65, 0.75)
"""Of what is taken away so much has the ground's colors. Near the edge it is believed below the first pair only a little; deeper inside from the second on."""
OPEN = 0.7
"""A whole part of the mask may go only if so much of it has the ground's colors: else thing and ground look alike there, and what the mask had stays."""
LEAST_PART = 0.0015
"""Half the width from which on a piece of the mask counts as a part of the thing."""
UNSURE, HAIRY = 0.0015, 0.004
"""The room that the second network gets around what is unsure, and outward where the edge is hairy."""
LAP = 192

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
    steps = (38, 24, 24)
    lab = cv2.cvtColor(photo.astype(np.float32) / 255, cv2.COLOR_RGB2LAB)
    low, size = np.array((0, -60, -60), np.float32), np.array((100, 120, 120), np.float32)
    places = np.clip((lab - low) / size * steps, 0, np.array(steps) - 1).astype(np.int32)
    places = (places[..., 0] * steps[1] + places[..., 1]) * steps[2] + places[..., 2]

    def often(where):
        count = np.bincount(places[where], minlength=int(np.prod(steps))).reshape(steps).astype(np.float32)
        return ndimage.gaussian_filter(count / max(int(where.sum()), 1), 1).ravel()
    grounds, things = often(ground), often(thing)
    return ((grounds + 1e-7) / (grounds + things + 2e-7)).astype(np.float32)[places]


def _share(gone, like, side):
    """How much of what is taken away around a place has the ground's colors."""
    around = max(1.0, NEIGHBORS * side)
    return _blurred(gone * like, around) / (_blurred(gone, around) + 1e-3)


def with_parts(mask, cover, like, side):
    """`cover` with each part of the thing given back that `mask` had and `cover` has lost, or left half clear. A part runs along its own middle line, so an edge that
    only moved loses none. A part goes only where it is ground beyond doubt: as a whole, or not at all."""
    inside = mask >= 0.5
    deep = cv2.distanceTransform(inside.astype(np.uint8), cv2.DIST_L2, 5)
    # Everywhere else the distance from the edge grows by a pixel for each pixel.
    middle = np.hypot(cv2.Sobel(deep, cv2.CV_32F, 1, 0, ksize=3) / 8, cv2.Sobel(deep, cv2.CV_32F, 0, 1, ksize=3) / 8) < 0.75
    lost = middle & (deep >= max(2.5, LEAST_PART * side)) & (cover < np.where(deep >= SOLID * side, 0.75, 0.5) * mask)
    if not lost.any():
        return cover
    part, most = np.zeros(mask.shape, bool), float(deep[lost].max())
    low = float(deep[lost].min())
    while low <= most:
        high = low * 1.3
        here = lost & (deep >= low) & (deep < high)
        if here.any():
            part |= _grown(here, high)
        low = high
    part &= inside
    gone = np.clip(mask - cover, 0, 1)
    count, label = cv2.connectedComponents(part.astype(np.uint8), connectivity=8)
    whole, ground = (np.bincount(label.ravel(), weights=one.ravel(), minlength=count) for one in (gone, gone * like))
    back = ground < OPEN * whole
    back[0] = False
    return np.where(back[label], np.maximum(cover, mask), cover)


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
    trust[gone < 0.02] = 1
    trust = cv2.blur(trust, (3, 3))
    inner = seen * trust + np.maximum(mask, seen) * (1 - trust)
    return with_parts(mask, np.where(inside, inner, outer).astype(np.float32), like, side), like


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


def finer(photo, mask, outline, strands):
    """`photo` (high, wide, 3) and `mask` (high, wide), both uint8. `outline` and `strands` ask the two networks. Back come the mask with its finer edge and the band in
    which it may differ; outside of the band it is the mask that came, to the bit."""
    if not (mask >= 128).any():
        return mask, np.zeros(mask.shape, bool)
    side = max(mask.shape)
    x, y, wide, high = cv2.boundingRect((mask >= 128).astype(np.uint8))
    room = max(32, int(round(ROOM * max(wide, high))))
    spot = np.s_[max(0, y - room):y + high + room, max(0, x - room):x + wide + room]
    part, first = np.ascontiguousarray(photo[spot]), mask[spot].astype(np.float32) / 255
    high, wide = first.shape
    small = np.asarray(Image.fromarray(part).resize((SIDE, SIDE), Image.BILINEAR), np.float32) / 255
    matte = outline(((small - MEAN) / SPREAD).transpose(2, 0, 1))
    matte = np.clip(cv2.resize(matte, (wide, high), interpolation=cv2.INTER_AREA if max(high, wide) < SIDE else cv2.INTER_CUBIC), 0, 1)
    cover, like = held(matte, first, part, side)
    band = unsure(cover, side)
    made = with_parts(first, joined(strands_in(strands, part, cover, band), cover, band, side), like, side)
    change = _may_change(first, made, side)
    out, where = mask.copy(), np.zeros(mask.shape, bool)
    out[spot] = np.where(change, np.rint(made * 255).astype(np.uint8), mask[spot])
    where[spot] = change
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
        made, band = finer(np.frombuffer(photo, np.uint8).reshape(*size, 3), np.frombuffer(mask, np.uint8).reshape(size), outline, lambda picture: networks.ask('strands', picture))
    finally:
        networks.close()
    _tell(sys.stdout.buffer, {'is': 'made'}, [made.tobytes(), band.astype(np.uint8).tobytes()])


if __name__ == '__main__':
    main(*sys.argv[1:])
