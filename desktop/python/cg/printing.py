"""A logo, or words, printed on a thing in a photo."""
import cv2
import numpy as np

from . import changes, in_place, selfcheck
from .asked import asked, made, number, packed, picture_of
from .check import print_place
from .check._pixels import rounded
from .masks import is_place
from .pictures import picture
from .told import WrongCall, told

SIZES = ('small', 'medium', 'large')
GROUNDS = (None, 'stays', 'gone', 'outside')
FAR = 30_000
SAME_PLACE, AS_WIDE = 0.8, 0.1
"""A place that shares so much with the box of what was cleared is the place of the old print; and a print whose width differs by more than such a share from the old one is told."""


def _corners(face):
    """Points as they were given; of a place (x0, y0, x1, y1) its four corners."""
    try:
        if is_place(face):
            (x0, x1), (y0, y1) = (sorted(float(one) for one in face[n::2]) for n in (0, 1))
            corners = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]
        else:
            corners = [[float(x), float(y)] for x, y in face]
    except (TypeError, ValueError):
        corners = []
    if len(corners) not in (4, 6) or not (np.abs(corners) <= FAR).all():
        raise WrongCall('face must be four points (x, y) or a place (x0, y0, x1, y1), or six points for a round body, all in pixels of img.')
    return corners


TURNED = 'The corners of face run counter-clockwise, and in that order the print would be a mirror picture: they were taken clockwise, from the one at the top left of the photo on.'


def _clockwise(corners):
    """The same corners in the order that prints nothing mirrored, and whether they came in the other one."""
    x, y = np.array(corners).T
    if (x * np.roll(y, -1) - np.roll(x, -1) * y).sum() >= 0:
        return corners, False
    points, starts = corners[::-1], range(4)
    if len(points) == 6:
        def bow(n):
            # The middle of a rim lies between the two ends of it.
            before, middle, after = (np.array(points[(n + one) % 6]) for one in (0, 1, 2))
            return np.hypot(*(middle - (before + after) / 2)) / max(1e-6, np.hypot(*(after - before)))
        start = min(range(3), key=lambda n: bow(n) + bow(n + 3))
        starts = (start, start + 3)
    first = min(starts, key=lambda n: sum(points[n]))
    return points[first:] + points[:first], True


def _share(corners, at):
    """Where a spot lies on the face between its corners, as the check counts it."""
    quad = [corners[n] for n in (0, 2, 3, 5)] if len(corners) == 6 else corners
    u, v, by = cv2.getPerspectiveTransform(np.float32(quad), np.float32([(0, 0), (1, 0), (1, 1), (0, 1)])) @ (*at, 1)
    return u / by, v / by


def _is_mask(face, size):
    return not isinstance(face, (list, tuple)) and np.shape(face) == size


def _was_there(img, corners):
    """The mask of what was cleared under that face, the last of it, or None."""
    (left, top), (right, low) = np.min(corners, axis=0), np.max(corners, axis=0)
    for _, gone in changes.before(img):
        if gone is not None and gone[max(0, int(top)):max(0, int(low)), max(0, int(left)):max(0, int(right))].any():
            return gone
    return None


def _is_its_place(corners, gone):
    """Whether these corners are the upright box of what was cleared."""
    box = [*np.min(corners, axis=0), *np.max(corners, axis=0)]
    x, y, wide, high = cv2.boundingRect(gone.astype(np.uint8))
    both = max(0, min(box[2], x + wide) - max(box[0], x)) * max(0, min(box[3], y + high) - max(box[1], y))
    return _is_upright(corners) and both > SAME_PLACE * (wide * high + (box[2] - box[0]) * (box[3] - box[1]) - both)


def _is_upright(corners):
    return len(corners) == 4 and corners[0][1] == corners[1][1] and corners[1][0] == corners[2][0] and corners[2][1] == corners[3][1] and corners[3][0] == corners[0][0]


@told
def print_on(img, mark, face, on=None, size=None, at=None, in_front=None, ground=None, anyway=False):
    """cg.print_on(img, mark, face, on=None, size=None, at=None, in_front=None, ground=None, anyway=False) -> a logo, or words from cg.text, printed on a thing along its slant, curve and folds.
    face: four corners clockwise from the top left, or six for a round body; on="cloth" for a free piece of cloth. In place of an old print: face=the mask you cleared gives its size, middle and slant.
    ground="stays" keeps the white ground of a logo; anyway=True: it is meant to lie over an edge, a zip or lettering.

    face may also be a place. The six are top left, top middle, top right, bottom right, bottom middle, bottom left of the body without its handle; the middle ones lie on the front edge, where it bows towards you.
    Corners in the other direction are turned, and .why says so: nothing comes out mirrored by that. A mirror picture is asked for with mark[:, ::-1].
    size: "small", "medium", "large", or its width in pixels; at=(x, y): where its middle goes, not a corner; in_front: the mask of what lies over that place.
    The plain white ground of a logo goes by itself; ground="stays" keeps it, as on a label. The result has .ok and .why: whether the print is to be seen and sits in its place.
    A print over an edge, a zip or lettering, or in the color of the thing, is made, too, but then .ok is False; anyway=True says that it is meant so.
    With anyway=True face may also be a place inside a flat face, or on a bare wall: the print goes just there, and no edges are looked for."""
    img, mark = picture(img), picture(mark, 'mark')
    old = in_place.old_print(face, img.shape[:2]) if _is_mask(face, img.shape[:2]) else None
    if _is_mask(face, img.shape[:2]) and not old:
        raise WrongCall('face is an empty mask. It is the mask of the old print, or the corners of a face.')
    corners, is_turned = (None, False) if old else _clockwise(_corners(face))
    gone = None if old else _was_there(img, corners)
    was = old or (in_place.old_print(gone, img.shape[:2]) if gone is not None else None)
    if gone is not None and size is None and at is None and _is_its_place(corners, gone):
        old = was
    on = on or ('round' if corners and len(corners) == 6 else 'flat')
    if old and (on == 'round' or size in SIZES):
        raise WrongCall('in the place of an old print on is "flat" or "cloth", and size a width in pixels or left out.')
    if on not in ('flat', 'cloth', 'round') or not old and (on == 'round') != (len(corners) == 6):
        raise WrongCall(f'on is "flat" or "cloth" with four corners, or "round" with six points, not {on!r} with {len(corners or ())}.')
    if ground not in GROUNDS or not isinstance(anyway, bool):
        raise WrongCall('ground is "stays", "gone" or "outside" (white inside the logo stays), and anyway True or False.')
    if size is not None and size not in SIZES:
        size = number(size, 1, FAR, 'size, where it is none of "small", "medium", "large",')
    if at is not None:
        try:
            at = [float(one) for one in at]
            x, y = at
        except (TypeError, ValueError):
            raise WrongCall(f'at must be (x, y) in pixels of img, not {at!r}.') from None
        number(max(abs(x), abs(y)), 0, FAR, 'at')
    if old:
        mark, corners, size = in_place.laid_as(old, mark, size, at)
        at = None
    height, width = img.shape[:2]
    front = [] if in_front is None else [packed(in_front, (height, width), 'in_front')]
    value, blocks = asked('print_on', {'anyway': anyway, 'at': at, 'face': corners, 'front': bool(front), 'ground': ground, 'just': bool(old), 'on': on, 'size': size or 'medium'}, [img, mark, *front])
    if value['why']:
        raise WrongCall(value['why'])
    out = picture_of(blocks[0], width, height)
    x, y, wide, high = cv2.boundingRect((out != img).any(2).astype(np.uint8))
    doubts = [selfcheck.Doubt('way', f'{one} If it is right as it is, say anyway=True.', (x, y, x + wide, y + high) if wide else None, {}) for one in value['doubts']]
    # A print that was wanted in any case may be hidden or faint on purpose.
    for one in selfcheck.doubts_of('print_place', print_place(img, out, corners, None if at is None else _share(corners, at)), not anyway):
        one.box = tuple(rounded(side) for side in one.box)
        doubts.append(one)
    selfcheck.tell('print_on', doubts, img, out)
    notes = [TURNED] * is_turned + value['notes']
    if wide and (size is None or at or was):
        is_other = was and not old and abs(wide / was.wide - 1) > AS_WIDE
        notes += [('In the place of the old print: ' if old else 'No size was given, so it is "medium": ' if size is None else 'It is ') + f'{wide} pixels wide, its middle at ({x + wide // 2}, {y + high // 2}).' + (' at names its middle, not its corner.' if at else '')]
        notes += [f'The old print that was cleared there was {was}: face=its mask gives the new one that size and place.'] * bool(is_other)
    return made(out, not doubts, selfcheck.said(doubts, ' '.join(notes)), 'print_on', img)
