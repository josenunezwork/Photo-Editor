"""The tools look at their own work: each runs the checks that fit it, and the desk hears of a step that is not right. At the end each such step is
held against the finished picture, to tell whether it went on into that; one that the program itself left behind did not (feeds.py)."""
import os
import re
import sys
from dataclasses import dataclass

import cv2
import numpy as np

from . import check, feeds, link
from .check._cleared import both
from .check._rest import SMEAR
from .edges import box_of, is_hair, kept
from .known_cuts import is_known

SPOTS, NEAR, MOST_STEPS, CLEAR = 20_000, 8, 40, 0.02
DARK, BRIGHTENED = 0.6, 10
PLACE = re.compile(r'\((\d+), (\d+), (\d+), (\d+)\)')
CERTAIN_COLOR = 0.9
"""Surer than this must a check of color be that a piece was missed. On a ground of the thing's own color it is about 0.85 sure of what is not there. Set on seven photos."""


@dataclass
class Doubt:
    """`is_certain`: False where the program may have meant it so."""
    check: str
    why: str
    box: tuple | None
    numbers: dict
    is_certain: bool = True


def doubts_of(name, result, is_certain=True, counts=lambda fault: True):
    faults = [one for one in result.faults if one.sure >= 0.5 and counts(one)]
    return [Doubt(name, one.why, one.box, result.numbers, is_certain(one) if callable(is_certain) else is_certain) for one in faults]


def _well_lit(photo):
    """A dark photo as bright as it could be, for there the step at each edge is as small as its light."""
    hop = max(1, max(photo.shape[:2]) // 800)
    most = float(np.percentile(photo[::hop, ::hop, :3].max(axis=2), 99)) / 255
    if not 0 < most < DARK:
        return photo
    lit = photo.copy()
    lit[..., :3] = np.rint(photo[..., :3] * min(1 / most, BRIGHTENED)).clip(0, 255)
    return lit


@kept
def _rim(photo, mask):
    return check.rim(_well_lit(photo), mask)


def _is_alone(picture, mask):
    """Whether no photo is around the thing whose edges could tell where it ends: it lies on an empty page, or is a cut-out that the desk made."""
    on = (mask > CLEAR).astype(np.uint8)
    around = picture[cv2.dilate(on, np.ones((5, 5), np.uint8)) > on]
    return len(around) > 0 and float((around[:, 3] <= CLEAR * 255).mean()) > 0.5 and (float(around[:, :3].any(axis=1).mean()) < 0.5 or is_known(picture))


def rim(photo, mask, is_certain):
    """Of the thing's place alone, for all else of a large photo costs time and tells nothing. `is_certain`: the desk cut it out itself."""
    box = box_of(mask)
    if box is None:
        return []
    room = max(box[2] - box[0], box[3] - box[1]) // 5 + 48
    left, top = max(0, box[0] - room), max(0, box[1] - room)
    part = np.s_[top:box[3] + room, left:box[2] + room]
    if _is_alone(photo[part], mask[part]):
        return []
    result = _rim(np.ascontiguousarray(photo[part]), np.ascontiguousarray(mask[part]))
    out = []
    for one in result.faults:
        # Fur and hair have no single line, and a cut-out model draws each tuft of them. In a mask made by hand the same look comes from a bad line that was blurred.
        if one.sure >= 0.5 and not (is_certain and one.kind == 'ragged' and is_hair(mask[part], one.box)):
            # The place is in the sentence, too; both are to be in the pixels of the whole picture.
            place = PLACE.search(one.why)
            home = place and tuple(int(v) + by for v, by in zip(place.groups(), (left, top, left, top)))
            out.append(Doubt('rim', PLACE.sub(str(home), one.why, 1) if place else one.why, home, result.numbers, is_certain))
    return out


def color(before, after, mask, asked):
    def counts(one):
        return one.kind not in ('old color', 'spilled') or one.sure >= CERTAIN_COLOR

    def is_certain(one):
        # A piece beside the mask may be left as it was on purpose.
        x0, y0, x1, y1 = one.box
        return one.kind != 'old color' or float(mask[y0:y1, x0:x1].mean()) > 0.5
    return doubts_of('color', check.color(before, after, mask, asked), is_certain, counts)


def cleared(place, after):
    """What speaks against one filling of a cleared place (`check._cleared.Place`), and how much in all. One reason is enough to tell; how bad it is, all of them say.
    A smear is a cloud, too, where the ground is calm, and where an edge ends its fine lines do: both looks see one thing, and the stronger of them counts."""
    looks = both(place, after)
    doubts, faults = [doubts_of(name, one) for name, one in looks.items()], [one for look in looks.values() for one in look.faults if one.sure >= 0.5]

    def most(is_it):
        return max((one.strong for one in faults if is_it(one)), default=0)
    twice = min(most(lambda one: one.why.startswith(SMEAR)), most(lambda one: one.kind == 'cloud')) + min(most(lambda one: one.kind in ('edge', 'ends')), most(lambda one: one.kind == 'lines'))
    return doubts[0] or doubts[1], sum(one.strong for one in faults) - twice


def old_ground_on(cut):
    """Of a cut-out that was made by hand: there the photo still lies under what is clear, and tells what its ground was."""
    line = np.concatenate([cut[0], cut[-1], cut[:, 0], cut[:, -1]])
    if line[:, 3].max() or not line[:, :3].any() or is_known(cut):
        return []
    photo = cut.copy()
    photo[..., 3] = 255
    return doubts_of('pasted', check.pasted(photo, cut), True, lambda one: one.kind == 'rim')


def said(doubts, own=''):
    """`.why` of a result: what the tool itself says, then the first that its checks found. The desk's record has them all."""
    return ' '.join(one for one in (own, *(doubt.why for doubt in doubts[:1])) if one)


def _line():
    """Of the cell that called, or None."""
    frame = sys._getframe(1)
    while frame and not frame.f_code.co_filename.startswith('<cell '):
        frame = frame.f_back
    return frame.f_lineno if frame else None


def _some(is_on):
    at = np.flatnonzero(is_on)
    return at[::max(1, -(-at.size // SPOTS))]


def _far(one, other):
    return np.abs(one[..., :3].astype(np.int16) - other[..., :3]).max(axis=-1) > NEAR


class Step:
    """One doubt of one step, with some pixels by which its picture is known again."""

    def __init__(self, tool, doubt, before, after):
        self.tool, self.doubt, self.size, self.line = tool, doubt, after.shape[:2], _line()
        height, width = self.size
        x0, y0, x1, y1 = doubt.box or (0, 0, width, height)
        room = max(x1 - x0, y1 - y0) // 4 + 16
        part = np.s_[max(0, y0 - room):y1 + room, max(0, x0 - room):x1 + room]
        self.part, was, now = part, before[part], after[part]
        self.is_cut = tool == 'cutout'
        if self.is_cut:
            alpha = now[..., 3]
            on, wide = (alpha > 127).astype(np.uint8), np.ones((7, 7), np.uint8)
            inner, outer = _some((alpha > 250) & (cv2.erode(on, wide) == 0)), _some((alpha < 5) & (cv2.dilate(on, wide) > 0))
            self.at, self.now, self.outer, self.ground = inner, was.reshape(-1, 4)[inner], outer, was.reshape(-1, 4)[outer]
        else:
            moved = _far(was, now)
            self.is_other = bool(moved.any())
            self.at = _some(moved if self.is_other else np.ones(moved.shape, bool))
            self.was, self.now = was.reshape(-1, 4)[self.at], now.reshape(-1, 4)[self.at]

    def went(self, results):
        """'on' into one of the finished pictures, 'gone', or 'unknown', and into which picture."""
        ways = [self._into(one) for one in results]
        return next(((way, ways.index(way)) for way in ('on', 'unknown') if way in ways), ('gone', 0))

    def _into(self, img):
        if img is None or img.shape[:2] != self.size:
            return 'unknown'
        flat = img[self.part].reshape(-1, 4)

        def like(at, colors):
            return float((~_far(flat[at], colors)).mean()) if at.size else 0.0
        if self.is_cut:
            its_ground = like(self.outer, self.ground)
            if like(self.at, self.now) < 0.9:
                # Whether a thing is whole counts only for a new ground.
                return 'gone' if its_ground > 0.9 and self.doubt.check == 'whole' else 'unknown'
            return 'on' if its_ground < 0.5 else 'gone' if its_ground > 0.9 else 'unknown'
        if like(self.at, self.now) >= 0.9:
            return 'on' if self.is_other else 'unknown'
        return 'gone' if self.is_other and like(self.at, self.was) >= 0.9 else 'unknown'

    def told(self):
        box, numbers = self.doubt.box, {name: float(one) for name, one in self.doubt.numbers.items() if isinstance(one, (int, float, np.number))}
        return {'tool': self.tool, 'line': self.line, 'check': self.doubt.check, 'why': self.doubt.why, 'at': None if box is None else [int(v) for v in box],
                'numbers': {name: one for name, one in numbers.items() if np.isfinite(one)}, 'certain': bool(self.doubt.is_certain)}


heard = []
"""(tool, why) of every doubt, also of those for which the record has no room: cg.each asks which of them are of the photo that it works on."""


def tell(tool, doubts, before, after):
    """Into the desk's record. Nothing stops the program."""
    heard.extend((tool, doubt.why) for doubt in doubts)
    if link.desk is None or not doubts:
        return
    for doubt in doubts:
        if len(link.desk.steps) < MOST_STEPS:
            link.desk.steps.append((link.desk.cell, Step(tool, doubt, np.asarray(before), np.asarray(after))))


def _fed():
    """The lines that the result is made of, or None where nobody knows. To find them must never stop a program that is done."""
    try:
        return feeds.feeding(link.desk.codes, _line())
    except Exception:
        return None


def end(results, opened):
    """Every step so far that was not right, and what became of it. `opened` opens a saved file. Called by the line of the program that hands its results over."""
    fed = _fed() if link.desk.steps else None
    pictures = []
    for one in results if link.desk.steps else ():
        try:
            pictures.append(np.asarray(one) if isinstance(one, np.ndarray) else opened(one) if os.path.splitext(one)[1].lower() not in ('.psd', '.psb') else None)
        except Exception:
            pictures.append(None)
    pictures = [one if one is not None and one.ndim == 3 and one.shape[2] == 4 else None for one in pictures]
    out = []
    # The app reads only so many, and one sentence of a set may be of all its photos: those come first.
    for cell, step in sorted(link.desk.steps, key=lambda one: isinstance(one[1], Step)):
        if said := step.told():
            way, picture = step.went(pictures) if fed is None or not isinstance(step, Step) or (cell, step.line) in fed else ('gone', 0)
            out.append({**said, 'cell': cell, 'went': way, 'picture': picture})
    return out
