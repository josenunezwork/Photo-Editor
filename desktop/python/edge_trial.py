"""Whether the two networks of the fine edge see on this Mac what is there. desktop/scripts/askHarness/fineEdge/bringEdgeNetworks.ts asks once, when they have come.

Each is judged by its own answer to what it was shown, and never by what the rules of finer_edge.py make of it: a network that answers gray everywhere leaves an edge as it was, and so may a
rule that is changed one day. They are shown a thing as in a photo, in the light and with grain, for they learned from nothing else. Of 18 flat discs without grain the first one saw four, and
of balls in the light without grain it missed three of eight colors; with both it saw all of 64, in eight colors and three sizes (1 January 2027)."""
import json
import os
import sys

import numpy as np

# The desk starts its Python so that a program does not find what lies beside it.
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import finer_edge

SIDE, FILLS, GRAIN = 512, 0.7, 3
GROUND, BALL = (225, 222, 215), (190, 50, 40)
MOST_OFF = {'outline': 0.03, 'strands': 0.15}
"""How far each answer may be from what was shown, on average. Right ones were off by 0.002 and 0.08, by the graphics chip and by the processor alone; and of thirteen wrong ones (nothing,
everything, gray, noise, blurred, rows out of their place, a part missing) the nearest by 0.046 and 0.23 (1 January 2027)."""


def ball():
    """Its photo, and a mask that is a little too large, so that there is an edge to draw."""
    y, x = ((np.mgrid[:SIDE, :SIDE] + 0.5) / SIDE * 2 - 1) / FILLS
    far = np.hypot(x, y)
    light = 0.25 + 0.8 * np.clip(0.7 * np.sqrt(np.clip(1 - far ** 2, 0, 1)) - 0.45 * x - 0.55 * y, 0, 1)
    cover = np.clip((1 - far) * SIDE * FILLS / 2 + 0.5, 0, 1)
    photo = np.multiply.outer(cover * light, BALL) + np.multiply.outer(1 - cover, GROUND) + np.random.default_rng(1).normal(0, GRAIN, (SIDE, SIDE, 3))
    return np.rint(photo.clip(0, 255)).astype(np.uint8), np.where(far < 1.03, 255, 0).astype(np.uint8)


def _watched(name, ask, wrong):
    """`ask`, which puts `name` among the `wrong` where its answer is not what it was shown."""
    def asked(picture):
        # In its green the ball is far darker than the ground, on its bright side, too. The second network counts only where it is asked.
        seen, green = ask(picture), picture[1]
        is_ball, counts = green < (green[0, 0] + green.min()) / 2, picture[3] == 0.5 if len(picture) > 3 else np.s_[:]
        if not np.abs(seen - is_ball)[counts].mean() < MOST_OFF[name]:
            wrong.append(name)
        return seen
    return asked


def tried(outline, strands):
    """Which of the two does not see what is there, and whether an edge came of it."""
    (photo, mask), wrong = ball(), []
    made = finer_edge.finer(photo, mask, _watched('outline', outline, wrong), _watched('strands', strands, wrong))
    return wrong, made is not None and bool((made[0] != mask).any())


def main(program, folder):
    with finer_edge.asking(program, folder) as asks:
        wrong, is_drawn = tried(*asks)
    print(json.dumps({'is': 'tried', 'wrong': wrong, 'drawn': is_drawn}))


if __name__ == '__main__':
    main(*sys.argv[1:])
