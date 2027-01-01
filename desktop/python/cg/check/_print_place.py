import math

import cv2
import numpy as np

from ._pixels import box_of, on_gray, picture, rounded, same_size, up_to_1
from ._result import Fault, at as told, result
from ._surface import is_other_ground, look_at

LAID, OFF, FAR = 0.001, 0.1, 0.2


def _on_face(corners, u, v):
    """Where a place of the unit square lies on the face; None for a face that is no face."""
    q = [(float(x), float(y)) for x, y in corners]
    area = abs(sum(q[n][0] * q[(n + 1) % 4][1] - q[(n + 1) % 4][0] * q[n][1] for n in range(4)) / 2)
    turns = []
    for n in range(4):
        a, b, c = q[n], q[(n + 1) % 4], q[(n + 2) % 4]
        turns.append((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]))
    if area < 1 or any(abs(one) < area * 1e-6 for one in turns) or len({one > 0 for one in turns}) > 1:
        return None
    tl, tr, br, bl = q
    sx, sy = tl[0] - tr[0] + br[0] - bl[0], tl[1] - tr[1] + br[1] - bl[1]
    g = h = 0.0
    if abs(sx) > 1e-12 or abs(sy) > 1e-12:
        dx1, dx2, dy1, dy2 = tr[0] - br[0], bl[0] - br[0], tr[1] - br[1], bl[1] - br[1]
        under = dx1 * dy2 - dy1 * dx2
        g, h = (sx * dy2 - sy * dx2) / under, (dx1 * sy - dy1 * sx) / under
    w = g * u + h * v + 1
    return tuple(((tr[c] - tl[c] + g * tr[c]) * u + (bl[c] - tl[c] + h * bl[c]) * v + tl[c]) / w for c in (0, 1))


def print_place(before, after, corners, at=(0.5, 0.5)):
    """Whether a print is to be seen, and stands where it was asked for on its face.
    `corners`: the face in the picture's pixels, 4 points from the top left clockwise, or 6 on a round body; `at`: the middle that was asked for,
    in shares of the face, None for anywhere. Numbers: `changed`, the share of the face; `off`, in shares of its shorter side."""
    before, after = on_gray(picture(before, "before")), on_gray(picture(after, "after"))
    same_size(before, after)
    if len(corners) not in (4, 6):
        raise ValueError("corners needs 4 points, or 6 on a round body.")
    height, width = before.shape[:2]
    xs, ys = [float(c[0]) for c in corners], [float(c[1]) for c in corners]
    face = min(xs), min(ys), max(xs), max(ys)
    long, short = max(face[2] - face[0], face[3] - face[1]), min(face[2] - face[0], face[3] - face[1])
    good = "The print is to be seen and stands in its place."
    if long <= 0:
        raise ValueError("The corners lie on one point.")
    cover = np.zeros((height, width), np.uint8)
    cover[max(0, math.floor(face[1])):max(0, math.ceil(face[3])), max(0, math.floor(face[0])):max(0, math.ceil(face[2]))] = 255
    on_photo = box_of(cover)
    if on_photo and is_other_ground(look_at(before, after, cover, None, on_photo)):
        where = tuple(rounded(v) for v in face)
        return result([Fault("not there", f"All around the face{told(where)} is not as in the photo any more, so no print can be told from the rest: give the picture just before the print and the one just after it.", face, 1.0, 0.95)], good, {"changed": 1.0, "off": 0.0})
    room = math.ceil(long * 0.5)
    x0, y0 = max(0, math.floor(face[0] - room)), max(0, math.floor(face[1] - room))
    x1, y1 = min(width, math.ceil(face[2] + room)), min(height, math.ceil(face[3] + room))
    hop = max(1, (x1 - x0) // 800)
    by = cv2.absdiff(before[y0:y1:hop, x0:x1:hop].copy(), after[y0:y1:hop, x0:x1:hop].copy())[..., :3].max(axis=2) >= 16
    cols, rows = np.arange(x0, x1, hop), np.arange(y0, y1, hop)
    inside = np.count_nonzero((cols >= face[0]) & (cols < face[2])) * np.count_nonzero((rows >= face[1]) & (rows < face[3]))
    count = np.count_nonzero(by)
    numbers = {"changed": count / max(1, inside), "off": 0.0}
    box = tuple(rounded(v) for v in face)
    if count < max(6, inside * LAID):
        return result([Fault("not there", f"Of the print hardly anything is to be seen where it was put{told(box)}: its color is that of the ground there, or it lies outside of the picture. Give it a color that stands out, or another place.", face, 1.0, 0.6 if count else 0.95)], good, numbers)
    if at is None:
        return result([], good, numbers)

    def span(marks, spots):
        sums = np.cumsum(marks)
        back = np.cumsum(marks[::-1])
        return spots[np.argmax(sums > count * 0.01)], spots[::-1][np.argmax(back > count * 0.01)]
    marks = by.sum(axis=0), by.sum(axis=1)
    (left, right), (top, bottom) = span(marks[0], cols), span(marks[1], rows)
    quad = [corners[n] for n in (0, 2, 3, 5)] if len(corners) == 6 else corners
    asked = _on_face(quad, *at)
    if asked is None:
        return result([], good, numbers)
    off_x, off_y = (left + right + hop) / 2 - asked[0], (top + bottom + hop) / 2 - asked[1]
    off = max(abs(off_x), abs(off_y)) / short
    numbers.update(off=off, off_x=float(off_x), off_y=float(off_y))
    if off < OFF:
        return result([], good, numbers)
    ways = " and ".join(w for w in (f"{rounded(abs(off_x))} pixels too far {'right' if off_x > 0 else 'left'}" if abs(off_x) > short * OFF / 2 else "", f"{rounded(abs(off_y))} pixels too {'low' if off_y > 0 else 'high'}" if abs(off_y) > short * OFF / 2 else "") if w)
    on_x, on_y = cols[marks[0] > 0], rows[marks[1] > 0]
    where = int(on_x[0]), int(on_y[0]), int(on_x[-1]) + hop, int(on_y[-1]) + hop
    return result([Fault("off its place", f"The middle of the print{told(where)} stands {ways} from where it was asked for: move it by that, or give the corners of the whole free face.", where, up_to_1(off / FAR), min(0.95, 0.4 + 0.5 * up_to_1((off - OFF) / (FAR - OFF))))], good, numbers)
