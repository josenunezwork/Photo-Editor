"""A logo, or words, printed on a thing in a photo."""
import cv2
import numpy as np

from . import selfcheck
from .asked import asked, made, number, packed, picture_of
from .check import print_place
from .check._pixels import rounded
from .masks import is_place
from .pictures import picture
from .told import WrongCall, told

SIZES = ('small', 'medium', 'large')
GROUNDS = (None, 'stays', 'gone', 'outside')
FAR = 30_000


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


@told
def print_on(img, mark, face, on=None, size='medium', at=None, in_front=None, ground=None, anyway=False):
    """cg.print_on(img, mark, face, on=None, size="medium", at=None, in_front=None, ground=None, anyway=False) -> a logo, or words from cg.text, printed on a thing along its slant, curve and folds.
    face: four corners clockwise from the top left, or six for a round body; on="cloth" for a free piece of cloth.
    ground="stays" keeps the white ground of a logo; anyway=True: it is meant to lie over an edge, a zip or lettering.

    face may also be a place. The six are top left, top middle, top right, bottom right, bottom middle, bottom left of the body without its handle; the middle ones lie on the front edge, where it bows towards you.
    Corners in the other direction are turned, and .why says so: nothing comes out mirrored by that. A mirror picture is asked for with mark[:, ::-1].
    size: "small", "medium", "large", or its width in pixels; at=(x, y): where its middle goes, else the middle of the face; in_front: the mask of what lies over that place.
    The plain white ground of a logo goes by itself; ground="stays" keeps it, as on a label. The result has .ok and .why: whether the print is to be seen and sits in its place.
    A print over an edge, a zip or lettering, or in the color of the thing, is made, too, but then .ok is False; anyway=True says that it is meant so.
    With anyway=True face may also be a place inside a flat face, or on a bare wall: the print goes just there, and no edges are looked for."""
    img, mark, (corners, is_turned) = picture(img), picture(mark, 'mark'), _clockwise(_corners(face))
    on = on or ('round' if len(corners) == 6 else 'flat')
    if on not in ('flat', 'cloth', 'round') or (on == 'round') != (len(corners) == 6):
        raise WrongCall(f'on is "flat" or "cloth" with four corners, or "round" with six points, not {on!r} with {len(corners)}.')
    if ground not in GROUNDS or not isinstance(anyway, bool):
        raise WrongCall('ground is "stays", "gone" or "outside" (white inside the logo stays), and anyway True or False.')
    if size not in SIZES:
        size = number(size, 1, FAR, 'size, where it is none of "small", "medium", "large",')
    if at is not None:
        try:
            at = [float(one) for one in at]
            x, y = at
        except (TypeError, ValueError):
            raise WrongCall(f'at must be (x, y) in pixels of img, not {at!r}.') from None
        number(max(abs(x), abs(y)), 0, FAR, 'at')
    height, width = img.shape[:2]
    front = [] if in_front is None else [packed(in_front, (height, width), 'in_front')]
    value, blocks = asked('print_on', {'anyway': anyway, 'at': at, 'face': corners, 'front': bool(front), 'ground': ground, 'on': on, 'size': size}, [img, mark, *front])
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
    return made(out, not doubts, selfcheck.said(doubts, ' '.join([TURNED] * is_turned + value['notes'])), 'print_on', img)
