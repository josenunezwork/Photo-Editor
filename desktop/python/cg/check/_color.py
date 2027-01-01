import math
import re

import numpy as np

from ._pixels import LINEAR, Parts, box_of, cover_of, nearest_set, oklab, on_gray, picture, rounded, same_size, up_to_1
from ._result import Fault, at, percent, result, side_of
from ._surface import ANOTHER, EDGE, EVEN, LEAST, PIECE, TIMES, apart, look_at, middle, mostly_in, step_on, told
from ._tone import main_tone

LEAST_TINT, MOST_TINT, ASIDE, GRAY, DARKER, LIGHTER = 0.5, 1.9, 0.3, 0.035, 0.45, 1.5
TINTED, GRAY_LIGHT, NIGHT = 0.07, (0.62, 1.3), 0.2
STAYED, CHANGED, NEAR = 0.3, 0.5, 0.05
CUT_OUTSIDE, CUT_INSIDE, BESIDE, OTHER_TINT = 0.5, 0.15, 0.2, 0.1
LARGE, AS_IT_WAS = 0.08, 0.02
THROWN, TOWARD, IN_OTHER = 0.09, 0.5, 0.35
BETWEEN, ONE_PIECE, KIN, COLORED, AROUND = 0.2, 0.6, math.cos(80 / 180 * math.pi), 0.05, 0.03
OFF_LIGHT, OFF_HUE = (0.12, 0.2), (22, 45)
RUN, RUN_SHARE, NEARER, AS_GROUND, RIM, OF_IT, THICK, CLEAR, CLOSE = 14, 0.015, 0.45, 0.13, 60, 0.35, 4, 0.05, 1.25


def _is_like(main, lab):
    """Which cells have the thing's main color, in any shade of it."""
    light, a, b = main
    with np.errstate(all="ignore"):
        u0, v0 = np.float64(a) / light, np.float64(b) / light
        tint = math.hypot(u0, v0)
        l = lab[:, 0]
        under = np.maximum(l, 0.05)
        u, v = lab[:, 1] / under, lab[:, 2] / under
        if tint < TINTED:
            return (np.hypot(u - u0, v - v0) < GRAY) & (l > light * GRAY_LIGHT[0]) & (l < light * GRAY_LIGHT[1])
        along = (u * u0 + v * v0) / tint / tint
        return (l > light * DARKER) & (l < light * LIGHTER) & (along > LEAST_TINT) & (along < MOST_TINT) & (np.abs(u * v0 - v * u0) / tint < ASIDE * tint * np.maximum(1, along))


class _Read:
    """The thing in its mask, and its main color."""

    def __init__(self, before, after, cover, kept, box):
        self.box, self.look = box, look_at(before, after, cover, kept, box)
        look = self.look
        body = np.flatnonzero((look.cover > 0.9) & (look.kept < 0.1))
        if body.size < LEAST:
            body = np.concatenate([body, np.flatnonzero((look.cover > 0.5) & (look.kept < 0.1))])
        self.has = body.size >= LEAST
        if self.has:
            self.main = main_tone(look.was[body])
            self.like = _is_like(self.main, look.was)
            self.own = np.count_nonzero(self.like[body])

    def grid(self, flat):
        return flat.reshape(self.look.height, self.look.width)


def _pieces(seen, is_on, is_other):
    """The parts of what is set, the largest first, and how each lies against what `is_other` is."""
    look, w, h = seen.look, seen.look.width, seen.look.height
    parts = Parts(seen.grid(is_on), 4)
    labels, many = parts.labels.ravel(), parts.count + 1
    q = np.flatnonzero(labels)
    x, y = q % w, q // w
    border, beside, cut, steps = (np.zeros(many) for _ in range(4))
    for step, room in ((-1, np.minimum(x, w - 1 - x)), (1, np.minimum(x, w - 1 - x)), (-w, np.minimum(y, h - 1 - y)), (w, np.minimum(y, h - 1 - y))):
        p = q[room >= 3]
        p = p[labels[p + step] != labels[p]]
        border += np.bincount(labels[p], minlength=many)
        far = np.where(is_other[p + step * 2], p + step * 2, np.where(is_other[p + step * 3], p + step * 3, -1))
        p, far = p[far >= 0], far[far >= 0]
        ids = labels[p]
        near = np.where(labels[p - step] == ids, p - step, p)
        stood, stands = step_on(look.was, near, far, step), apart(look.now[near], look.now[far])
        beside += np.bincount(ids, minlength=many)
        steps += np.bincount(ids, weights=stands, minlength=many)
        cut += np.bincount(ids[(stood < EVEN) & (stands > np.maximum(EDGE, stood * TIMES))], minlength=many)
    in_cover, in_kept, like = (np.bincount(labels[q], weights=of[q], minlength=many) for of in (look.cover, look.kept, seen.like.astype(np.float64)))
    out = []
    for n in range(parts.count):
        cells = int(parts.pixels[n])
        if cells >= max(LEAST, seen.own * PIECE):
            i = n + 1
            under = max(1, beside[i])
            out.append({"id": i, "cells": cells, "share": cells / max(1, seen.own), "long": beside[i], "cut": cut[i] / under, "beside": beside[i] / max(1, border[i]), "step": steps[i] / under,
                        "in_cover": in_cover[i] / cells, "in_kept": in_kept[i] / cells, "like": like[i] / cells, "box": look.box(*parts.boxes[n])})
    return sorted(out, key=lambda one: -one["cells"]), labels


def _missed(box, whole, share):
    return f"The new color ends in the middle of a surface {side_of(box, whole)}: a piece there{at(box)}, {percent(share)} of the thing, was missed and still has the old color. Draw the mask wider there, so that all of the thing is in it."


def _taken_in(box, whole):
    return f"The mask took in a piece of the ground {side_of(box, whole)}{at(box)}, and that has the new color now: take it out of the mask."


def _strength(one):
    return up_to_1(one["step"] / 0.25) * up_to_1(math.sqrt(one["share"] / 0.05))


def _still_old(one, whole):
    return f"A piece {side_of(one['box'], whole)}{at(one['box'])}, {percent(min(1, one['share']))} of the thing, still has its old color, though it was to change: recolor it by itself."


def _is_as_it_was(cells, was, moved, way, want):
    return middle(moved[cells]) < AS_IT_WAS and apart(np.array([middle(was[cells, c]) for c in range(3)]), want) > way * CHANGED


def _old_pieces(seen, moved, way, want, has_changed, has_stayed, dyed):
    was, faults = seen.look.was, []

    def tint_of(cells):
        return [middle(was[cells, c] / np.maximum(0.05, was[cells, 0])) for c in (1, 2)]
    own = tint_of(dyed)
    # A ground of the same color runs on from a piece, so a large one is cut off at the mask: it is as it was, and far from the color that it was to have, however little of it lies beside the new one.
    inner, labels = _pieces(seen, has_stayed & seen.like & (seen.look.cover > 0.5), has_changed)
    for one in inner:
        if one["share"] >= LARGE and one["in_kept"] <= 0.5 and _is_as_it_was(np.flatnonzero(labels == one["id"]), was, moved, way, want):
            faults.append(Fault("old color", _still_old(one, seen.box), one["box"], up_to_1(math.sqrt(one["share"] / 0.05)), 0.95))
    pieces, labels = _pieces(seen, has_stayed & seen.like, has_changed)
    for one in pieces:
        is_kept, box = one["in_kept"] > 0.5, one["box"]
        is_inside = one["in_cover"] > 0.5 and not is_kept
        if one["share"] > ANOTHER and not is_inside:
            continue
        if is_inside and (one["cut"] < CUT_INSIDE or one["beside"] < BESIDE):
            continue
        if not is_inside and (one["cut"] < CUT_OUTSIDE or one["long"] * one["cut"] < LEAST / 2):
            continue
        if not is_inside and not is_kept:
            tint = tint_of(np.flatnonzero(labels == one["id"]))
            if one["long"] < math.sqrt(one["cells"]) * CLOSE or math.hypot(tint[0] - own[0], tint[1] - own[1]) > OTHER_TINT:
                continue
        sure = min(0.95, 0.4 + 0.35 * up_to_1(one["cut"] / (0.4 if is_inside else 0.9)) + 0.2 * up_to_1(one["share"] / 0.02))
        if is_kept:
            why = f"What was to stay {side_of(box, seen.box)} holds some of the thing itself{at(box)}, {percent(one['share'])} of it, and that kept its old color: draw the mask of what stays closer."
        elif is_inside:
            why = _still_old(one, seen.box)
        else:
            why = _missed(box, seen.box, one["share"])
        faults.append(Fault("old color", why, box, _strength(one), sure))
    return faults


def _cut_through(seen, has_changed, has_stayed):
    """New edges through an even surface; the photo's color there tells which side of them is wrong."""
    look, w, h = seen.look, seen.look.width, seen.look.height
    was, now, size = look.was, look.now, w * h
    grid = np.arange(size).reshape(h, w)
    mid = grid[4:h - 4, 4:w - 4].ravel()
    mid = mid[has_changed[mid]]
    found = []
    for turn, step in enumerate((-1, 1, -w, w)):
        q = mid[~has_changed[mid + step]]
        far = np.where(has_stayed[q + step * 2], q + step * 2, np.where(has_stayed[q + step * 3], q + step * 3, -1))
        q, far = q[far >= 0], far[far >= 0]
        near = np.where(has_changed[q - step], q - step, q)
        stood = step_on(was, near, far, step)
        found.append(np.stack([q, np.full(q.size, turn), near, far, (stood < EVEN) & (apart(now[near], now[far]) > np.maximum(EDGE, stood * TIMES))], axis=1))
    found = np.concatenate(found)
    found = found[np.lexsort((found[:, 1], found[:, 0]))]
    is_cut = found[:, 4] == 1
    cut, inner, outer = found[is_cut][:, 2:4], found[~is_cut, 2], found[~is_cut, 3]
    if inner.size < RUN or not len(cut):
        return []
    line = np.zeros(size, bool)
    for v in (-1, 0, 1):
        for u in (-1, 0, 1):
            line[cut + v * w + u] = True
    ids = Parts(seen.grid(line), 8).labels.ravel()[cut[:, 0]]
    stayed = Parts(seen.grid(has_stayed), 4)
    goes_on = np.concatenate([[False], stayed.touches | (stayed.pixels > seen.own * ANOTHER)])
    stayed_ids, least, faults = stayed.labels.ravel(), max(RUN, len(found) * RUN_SHARE), []
    for run_id in dict.fromkeys(ids.tolist()):
        run = cut[ids == run_id]
        if len(run) < least:
            continue
        x, y = middle(run[:, 1] % w), middle(run[:, 1] // w)
        is_color = np.array([middle(was[run[:, 1], c]) for c in range(3)])

        def to(rim):
            order = np.argsort(np.hypot(rim % w - x, rim // w - y), kind="stable")[:RIM]
            return middle(apart(was[rim[order]], is_color))
        to_thing, to_ground = to(inner), to(outer)
        is_missed = to_thing < to_ground * NEARER
        is_taken = to_ground < to_thing * AS_GROUND and np.count_nonzero(goes_on[stayed_ids[run[:, 1]]]) > len(run) / 2
        if (not is_missed and not is_taken) or is_color[0] < NIGHT:
            continue
        far = max(to_thing, to_ground)
        front = run[:, 1] if is_missed else run[:, 0]
        parts = Parts(seen.grid((has_stayed if is_missed else has_changed) & (apart(was, is_color) <= far * OF_IT)), 4)
        its = np.unique(parts.labels.ravel()[front])
        its = its[its > 0] - 1
        count = int(parts.pixels[its].sum())
        share = count / max(1, seen.own)
        if not count or share < PIECE or share > ANOTHER or count < len(run) * THICK or len(run) < math.sqrt(count) * CLOSE or far < CLEAR:
            continue
        boxes = parts.boxes[its]
        box = look.box(boxes[:, 0].min(), boxes[:, 1].min(), boxes[:, 2].max(), boxes[:, 3].max())
        sure = min(0.9, 0.5 + 0.2 * up_to_1(len(run) / 60) + 0.2 * up_to_1(share / 0.02))
        faults.append(Fault("old color" if is_missed else "spilled", _missed(box, seen.box, share) if is_missed else _taken_in(box, seen.box), box, up_to_1(math.sqrt(share / 0.05)), sure))
    return faults


def _spilled(seen, moved, way, came, has_stayed):
    """The new color far from the mask, stronger than any light that a thing throws; or on ground that the mask took in."""
    look, faults = seen.look, []
    strong = moved > max(THROWN, way * IN_OTHER)
    is_out = (look.cover < 0.02) & strong & (apart(look.now, came) < apart(look.was, came) * TOWARD)
    is_in = (look.cover > 0.5) & strong & (look.was[:, 0] >= NIGHT) & ~seen.like
    for one in _pieces(seen, is_out, has_stayed)[0]:
        sure = min(0.9, 0.55 + 0.35 * up_to_1(one["share"] / 0.02))
        if one["like"] > 0.5:
            faults.append(Fault("old color", _missed(one["box"], seen.box, one["share"]), one["box"], _strength(one), sure))
        else:
            faults.append(Fault("spilled", f"The new color lies outside of the thing {side_of(one['box'], seen.box)} too{at(one['box'])}: keep it inside the mask.", one["box"], _strength(one), sure))
    for one in _pieces(seen, is_in, (look.cover < 0.1) & has_stayed)[0]:
        if one["share"] < ANOTHER and one["cut"] >= CUT_OUTSIDE and one["long"] * one["cut"] >= LEAST / 2 and one["beside"] >= BESIDE:
            faults.append(Fault("spilled", _taken_in(one["box"], seen.box), one["box"], _strength(one), min(0.9, 0.4 + 0.3 * up_to_1(one["cut"]) + 0.2 * up_to_1(one["share"] / 0.02))))
    return faults


def _in_islands(seen, has_changed, has_stayed):
    """A part of several colors that took the new one in spots only."""
    look, w, h = seen.look, seen.look.width, seen.look.height
    was, main, size = look.was, seen.main, w * h
    on = (look.cover > 0.5) & has_changed
    all_on = np.count_nonzero(on)
    if all_on < LEAST * 4 or math.hypot(main[1], main[2]) < COLORED:
        return []
    parts = Parts(seen.grid(on), 8)
    if (parts.pixels > all_on * ONE_PIECE).any():
        return []
    q = np.arange(w, size - w)
    rim = np.count_nonzero(on[q] & ~(on[q - 1] & on[q + 1] & on[q - w] & on[q + w]))
    by = max(2, rounded(all_on / max(1, rim) * 2))
    far = nearest_set(seen.grid(on), by)[2].ravel()
    hull = far <= by * by
    out = nearest_set(seen.grid(~hull), by)[2].ravel()
    bins = (np.floor(was[:, 0] * 12 + 0.5) * 10_000 + np.floor(was[:, 1] * 25 + 50 + 0.5) * 100 + np.floor(was[:, 2] * 25 + 50 + 0.5)).astype(np.int64)
    ring = ~hull & (far <= (by * 3) ** 2)
    names, which = np.unique(bins, return_inverse=True)
    around = np.bincount(which[ring], minlength=names.size)[which]
    long = np.hypot(was[:, 1], was[:, 2])
    with np.errstate(all="ignore"):
        kin = (was[:, 1] * main[1] + was[:, 2] * main[2]) / long / math.hypot(main[1], main[2])
    between = ~on & hull & (out > (by - 1) ** 2) & has_stayed & (look.kept <= 0.5) & ~((long < COLORED) | (kin < KIN) | (around > np.count_nonzero(ring) * AROUND))
    many = np.count_nonzero(between)
    if many < all_on * BETWEEN or not many:
        return []
    box = look.box(*box_of(seen.grid(between)))
    why = f"The new color came out in {parts.count} spots, with others of a like color between them that kept theirs {side_of(box, seen.box)}{at(box)}: this part has several colors. Take all of it by its outline, and not by one color."
    return [Fault("patchy", why, box, up_to_1(many / all_on), min(0.9, 0.45 + 0.4 * up_to_1(many / all_on / 0.5)))]


def _off_color(seen, came, asked, color):
    if seen.own < LEAST:
        return []
    light, one, other = came[0] - asked[0], math.hypot(came[1], came[2]), math.hypot(asked[1], asked[2])
    hue = math.degrees(math.acos(max(-1, min(1, (came[1] * asked[1] + came[2] * asked[2]) / one / other)))) if one > COLORED and other > COLORED else 0
    pale = 1 - one / other if other > COLORED else 0
    much = max((abs(light) - OFF_LIGHT[0]) / (OFF_LIGHT[1] - OFF_LIGHT[0]), (hue - OFF_HUE[0]) / (OFF_HUE[1] - OFF_HUE[0]), (pale - 0.5) / 0.3)
    if much <= 0:
        return []
    is_so = ("much lighter" if light > 0 else "much darker") if abs(light) > OFF_LIGHT[0] else "nearly gray" if pale > 0.5 else "in another hue"
    return [Fault("wrong color", f"It was to be {color}, but the middle of the thing{at(seen.box)} came out {is_so}: if things of very different light are in one mask, recolor each by itself.", seen.box, up_to_1(much), min(0.9, 0.5 + 0.4 * up_to_1(much)))]


def _read_color(color):
    if isinstance(color, str):
        if not re.fullmatch(r"#[0-9a-fA-F]{6}", color):
            raise ValueError(f"{color!r} is not a color here: write it as '#rrggbb'.")
        return tuple(int(color[n:n + 2], 16) for n in (1, 3, 5)), color
    rgb = tuple(int(v) for v in color)
    return rgb, "#%02x%02x%02x" % rgb


def color(before, after, mask, asked, kept=None, kept_is_rough=False):
    """Whether a recolor took all of the thing, nothing beside it, and came out in the color asked for.
    `mask`: what was to change; `asked`: '#rrggbb'; `kept`: a mask of what was to stay, `kept_is_rough` where it was only drawn by eye.
    A real fold, a gleam or a shadow is no fault. Numbers: `way`, how far the new color is from the old one, and `off`, how far what came is from the one asked for."""
    before, after = on_gray(picture(before, "before")), on_gray(picture(after, "after"))
    same_size(before, after)
    cover, keeps = cover_of(mask, before), None if kept is None else cover_of(kept, before, "kept")
    good, box = "The thing has its new color, and nothing beside it does.", box_of(cover)
    rgb, name = _read_color(asked)
    seen = _Read(before, after, cover, keeps, box) if box else None
    if not seen or not seen.has:
        return result([], "There is too little in the mask to say anything of its color.", {"way": 0.0, "off": 0.0})
    want = oklab(*LINEAR[list(rgb)])
    way = float(apart(seen.main, want))
    if way < NEAR:
        return result([], "The thing had that color already, so nothing can be told.", {"way": way, "off": 0.0})
    look = seen.look
    moved = apart(look.was, look.now).astype(np.float32).astype(np.float64)
    has_changed, has_stayed = moved > way * CHANGED, moved < way * STAYED
    dyed = np.flatnonzero((look.cover > 0.5) & has_changed & seen.like)
    came = np.array([middle(look.now[dyed, c]) for c in range(3)])
    faults = _old_pieces(seen, moved, way, want, has_changed, has_stayed, dyed) + _cut_through(seen, has_changed, has_stayed)
    faults += _spilled(seen, moved, way, came, has_stayed) + _in_islands(seen, has_changed, has_stayed) + _off_color(seen, came, want, name)
    faults = [one for one in told(faults) if kept_is_rough or not mostly_in(one.box, keeps)]
    return result(faults, good, {"way": way, "off": float(apart(came, want))})
