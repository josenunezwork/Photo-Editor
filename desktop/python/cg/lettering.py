"""Words in lines, on a plate and round a circle, and how large they come out."""
import math

import numpy as np

from .asked import asked, color_of, number, picture_of, text_of
from .check._pixels import LINEAR, rounded
from .laying import _mixed
from .layers import Words, _print, text
from .pictures import picture
from .told import WrongCall, told

ALIGNS = ('left', 'center', 'right')
SHAPES = ('plate', 'pill', 'round')
LINE = 1.25
"""From one line to the next, in heights of the letters."""
PAD, CORNER = (0.95, 0.72), 0.42
"""Beside and above the words on a plate, and how round its corners are, in heights of the letters."""
ROUND = (0.92, 1.32)
"""Of a circle around words their corners count: they are a little nearer than their box, and need so much more room."""


def _set(tool, args):
    value, blocks = asked(tool, args, [])
    if value['why']:
        raise WrongCall(value['why'])
    return value, blocks


def _lines(tool, words, size, color, font, bold, align, gap=0, width=None, height=None, is_round=False):
    """Words set line by line and stacked by what is painted of each line, as one text."""
    look = {'color': color_of(color), 'font': text_of(font, 'font'), 'bold': bool(bold)}
    value, (block,) = _set(tool, {'text': text_of(words, 'words', 2000), 'size': size, 'width': width, 'height': height, 'gap': gap, 'isRound': is_round, **look})
    size, at, laid = value['size'], 0, []
    for n, one in enumerate(value['lines']):
        left, wide, high = one['left'], one['width'], one['height']
        if not wide:
            continue
        ink = np.frombuffer(block, np.uint8, wide * high * 4, at).reshape(high, wide, 4)[..., 3]
        at += wide * high * 4
        x = left if align == 'left' else -wide if align == 'right' else left + rounded(-(2 * left + wide) / 2)
        laid.append((ink, x, one['top'] + rounded(n * (size * LINE + gap))))
    left, top = (min(one[n] for one in laid) for n in (1, 2))
    out = np.zeros((max(y + len(ink) for ink, _, y in laid) - top, max(x + ink.shape[1] for ink, x, _ in laid) - left, 4), np.uint8)
    out[..., :3] = tuple(bytes.fromhex(look['color'][1:]))
    for ink, x, y in laid:
        under = out[y - top:y - top + len(ink), x - left:x - left + ink.shape[1], 3]
        # Lines set close run into each other: there the stronger paint stays.
        np.maximum(under, ink, out=under)
    made = out.view(Words)
    # Of one line its place in a file tells best how it is set.
    lines = [one['text'] for one in value['lines']]
    made.said = {'text': '\n'.join(lines), 'size': size, **look, 'left': left, 'top': top, **({'align': align, 'gap': gap} if len(lines) > 1 else {})}
    made.print = _print(out)
    return made


@told
def paragraph(words, width, size=None, color='#000000', font='Helvetica', bold=False, align='left', line_gap=0, height=None):
    """cg.paragraph(words, width, size, color="#000000", font="Helvetica", bold=False, align="left", line_gap=0) -> the words in lines no wider than width; height=200 in the place of size fits them into width by height.

    It is a picture just as large as their ink, clear around it. align: "left", "center" or "right"; line_gap: pixels more, or below 0 fewer, between two lines. A line break in words begins a new line.
    Lay it on a picture by its alpha, or into a file with doc.add: there it stays one text, with its lines, their alignment and their gap."""
    if align not in ALIGNS:
        raise WrongCall(f'align must be one of {", ".join(ALIGNS)}, not {align!r}.')
    if (size is None) == (height is None):
        raise WrongCall('say either size, the height of the letters, or height, the room that they may fill.')
    width, gap = int(number(width, 1, 30_000, 'width')), number(line_gap, -4000, 16_000, 'line_gap')
    if size is not None:
        size = number(size, 4, 4000, 'size')
        number(line_gap, -size / 2, size * 4, 'line_gap')
    return _lines('paragraph', words, size, color, font, bold, align, gap, width, None if height is None else int(number(height, 1, 30_000, 'height')))


@told
def text_size(words, size, width=None, font='Helvetica', bold=False, line_gap=0):
    """cg.text_size(words, size, width=None, font="Helvetica", bold=False, line_gap=0) -> (width, height) of what cg.text, or with width cg.paragraph, will give.

    Ask before you choose a place: cg.free_room(img, keep=mug, size=cg.text_size("Fresh today", 48))."""
    made = text(words, size, '#000000', font, bold) if width is None else paragraph(words, width, size, '#000000', font, bold, line_gap=line_gap)
    return made.shape[1], made.shape[0]


@told
def text_on_arc(words, radius, size, color='#000000', font='Helvetica', bold=False, upward=True):
    """cg.text_on_arc(words, radius, size, color="#000000", font="Helvetica", bold=False, upward=True) -> one line round a circle. A picture, no text.

    It runs over the top of the circle, or with upward=False along its bottom. radius: pixels from the middle of the circle to the middle of the letters.
    The middle of the picture is the middle of the circle. Round the middle of img: arc = cg.text_on_arc(words, 150, 40), then cg.lay(arc, img, at=((width - arc.shape[1]) // 2, (height - arc.shape[0]) // 2))."""
    size = number(size, 4, 4000, 'size')
    args = {'text': text_of(words, 'words', 2000), 'radius': number(radius, size, 5000, 'radius'), 'size': size, 'color': color_of(color), 'font': text_of(font, 'font'), 'bold': bool(bold), 'upward': bool(upward)}
    value, (block,) = _set('text_on_arc', args)
    made = picture_of(block, value['width'], value['height']).view(Words)
    made.print, made.is_round, made.why = _print(made), True, 'on an arc each letter is turned by itself'
    return made


def _ink_on(color):
    """Black or white letters, whichever stand out more from a plate of this color."""
    light = LINEAR[list(bytes.fromhex(color[1:]))] @ (0.2126, 0.7152, 0.0722) + 0.05
    return '#000000' if light / 0.05 >= 1.05 / light else '#ffffff'


def _plate(wide, high, radius, color):
    """A plate whose corners are round and whose rim is as soft as a pixel."""
    ys, xs = np.ogrid[0.5:high, 0.5:wide]
    dx, dy = np.abs(xs - wide / 2) - wide / 2 + radius, np.abs(ys - high / 2) - high / 2 + radius
    outside = np.hypot(np.maximum(dx, 0), np.maximum(dy, 0)) + np.minimum(np.maximum(dx, dy), 0) - radius
    out = np.empty((high, wide, 4), np.uint8)
    out[..., :3], out[..., 3] = tuple(bytes.fromhex(color[1:])), np.rint(np.clip(0.5 - outside, 0, 1) * 255)
    return out


@told
def plate(words, size=None, color='#000000', shape='plate', ink=None, font='Helvetica', bold=True):
    """cg.plate(words, size, color="#000000", shape="plate", ink=None, font="Helvetica", bold=True) -> words on a plate: "plate", "pill" or "round".

    color is that of the plate, which is as large as the words need; "plate" has corners a little round, and on "round", a badge, the words break into the lines that need the smallest circle.
    ink: the color of the letters, else black or white, whichever stands out more. In the place of words and size what cg.text or cg.paragraph gave may stand, in its own ink.
    Lay it with cg.lay(it, img, at=(x, y)), or into a file with doc.add: there it is a group of the plate and the words, which stay text."""
    color = color_of(color)
    if shape not in SHAPES:
        raise WrongCall(f'shape must be one of {", ".join(SHAPES)}, not {shape!r}.')
    if isinstance(words, Words):
        if size is not None or ink is not None:
            raise WrongCall('size and ink go with a text. What cg.text or cg.paragraph gave has its own.')
        if not words.said or words.print != _print(picture(words, 'words')):
            raise WrongCall('words are a text, or what cg.text or cg.paragraph gave, as it gave it.')
        inner = words
    else:
        inner = _lines('plate', words, number(size, 4, 4000, 'size'), _ink_on(color) if ink is None else ink, font, bold, 'center', is_round=shape == 'round')
    (high, wide), letters = inner.shape[:2], inner.said['size']
    if shape == 'round':
        across = down = 2 * math.ceil(math.hypot(wide * ROUND[0], high) / 2 * ROUND[1])
    else:
        across, down = (rounded(side + 2 * pad * letters) for side, pad in zip((wide, high), PAD))
        across = max(across, down) if shape == 'pill' else across
    below = _plate(across, down, min(CORNER * letters, down / 2) if shape == 'plate' else down / 2, color)
    x, y = rounded((across - wide) / 2), rounded((down - high) / 2)
    over = np.ascontiguousarray(inner).astype(np.float32) / 255
    over[..., :3] *= over[..., 3:]
    out, spot = below.copy(), np.s_[y:y + high, x:x + wide]
    out[spot] = _mixed(over, below[spot].astype(np.float32) / 255)
    made = out.view(Words)
    made.print, made.parts = _print(out), [('Plate', below, (0, 0)), (' '.join(inner.said['text'].split())[:60], inner, (x, y))]
    return made
