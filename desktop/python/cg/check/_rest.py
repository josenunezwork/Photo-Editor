import math

import numpy as np

from ._patches import CALM, HOLLOW, LOOK_SOFT, patches_in, place_look
from ._pixels import Parts, box_of, cover_of, on_gray, picture, rounded, same_size, squares_alike, up_to_1
from ._result import Fault, at, percent, result, side_of
from ._surface import ANOTHER, EDGE, EVEN, GROUND, HUE, LEAST, TIMES, apart, inside, is_other_ground, look_at, middle, mostly_in, step_on, told

PARTS, ALIKE, STEP, OVER = 16, 0.8, 0.014, 1.6
BREAK, RESEMBLES, SEEN = 8, 0.06, 0.04
SHADES, BESIDE, COMMON, AS_BEFORE, STANDS = 20, 3, 0.001, 0.6, 0.01
PLAIN, UNCHANGED, MORE, MOST = 4e-6, 0.8, 2, 0.98
AS_IT_WAS, CLEARED, ANOTHER_THING, PLAINLY, MAIN = 0.01, 0.01, 0.1, 0.05, 0.05
GONE = "What was to go is gone, and the ground goes on in its place."
SMEAR, SMOOTH = "It is not cleared", "only a smooth smear lies"
"""So the sentence begins that tells of a smooth smear or a dark hollow in the place; the other words are in that of the smear alone."""


def _step_round(look, near, far, step):
    """A filling that does not fit has one and the same step of light all the way round: how much, whether it is alike, whether it shows."""
    if not near.size:
        return 0.0, False, False
    x, y, light = near % look.width, near // look.width, look.now[:, 0]
    part = np.floor((np.arctan2(y - y.sum() / y.size, x - x.sum() / x.size) / math.pi / 2 + 0.5) * PARTS).astype(np.int64) % PARTS
    many = np.bincount(part, minlength=PARTS)
    full = many > 2
    steps = np.bincount(part, weights=light[near] - light[far], minlength=PARTS)[full] / many[full]
    beside = np.bincount(part, weights=light[far] - light[far + step * 2], minlength=PARTS)[full] / many[full]
    much, rough = middle(steps), middle(np.abs(beside))
    is_alike = steps.size >= PARTS / 2 and np.count_nonzero(steps * much > 0) >= steps.size * ALIKE
    return much, is_alike, is_alike and abs(much) >= max(STEP, rough * OVER)


def _runs_on(look, starts, is_out):
    """From each place where what went ran on over the mask's edge: how many cells it goes on for, their box, and whether it goes out of sight."""
    w, h = look.width, look.height
    light, green, blue = (look.was[:, 0]).tolist(), (look.was[:, 1] * HUE).tolist(), (look.was[:, 2] * HUE).tolist()
    is_open, near, like = is_out.tolist(), RESEMBLES ** 2, (RESEMBLES * 2) ** 2
    for start in starts:
        if not is_open[start]:
            continue
        l0, a0, b0 = light[start], green[start], blue[start]
        front, count, goes_on = [start], 0, False
        left, top, right, bottom = w, h, 0, 0
        is_open[start] = False
        while front:
            q = front.pop()
            y, x = divmod(q, w)
            count += 1
            left, right, top, bottom = min(left, x), max(right, x + 1), min(top, y), max(bottom, y + 1)
            if x == 0 or y == 0 or x == w - 1 or y == h - 1:
                goes_on = True
                continue
            l, a, b = light[q], green[q], blue[q]
            for p in (q - 1, q + 1, q - w, q + w):
                if is_open[p]:
                    m, c, d = light[p], green[p], blue[p]
                    if (m - l0) ** 2 + (c - a0) ** 2 + (d - b0) ** 2 < like and (m - l) ** 2 + (c - a) ** 2 + (d - b) ** 2 < near:
                        is_open[p] = False
                        front.append(p)
        yield count, (left, top, right, bottom), goes_on


def _shades(of):
    """One number for each shade of color, with room for the next one on each side."""
    return np.floor(of * np.array([1, HUE, HUE]) * SHADES + 0.5).astype(np.int64) @ np.array([10_000, 100, 1])


def _near(names, many, common):
    """The shades that are no strays, and the next ones to them."""
    steps = np.array([l * 10_000 + a * 100 + b for l in (-1, 0, 1) for a in (-1, 0, 1) for b in (-1, 0, 1)])
    return (names[many >= max(2, many.sum() * common)][:, None] + steps).ravel()


def _is_rest_of_the_cleared(was, now, inside, parts, own, w):
    """For each piece whether it is a rest of what was cleared: the photo ran on evenly from the one into the other, or both had one color. Where an edge stood between two colors, all of a thing went, and the piece is ground that a wide mask holds as well."""
    is_cleared = inside & (apart(was, now) > AS_IT_WAS)
    if np.count_nonzero(is_cleared) < own * CLEARED:
        return np.ones(parts.count, bool)
    labels, even, all_of = parts.labels.ravel(), np.zeros(parts.count + 1), np.zeros(parts.count + 1)
    for step in (-1, 1, -w, w):
        p = np.flatnonzero(labels)
        p = p[(p + step * 3 >= 0) & (p + step * 3 < labels.size)]
        p = p[is_cleared[p + step] & ~is_cleared[p]]
        stood = step_on(was, p, p + step * 3, step)
        all_of += np.bincount(labels[p], minlength=all_of.size)
        even += np.bincount(labels[p], weights=stood < EVEN, minlength=all_of.size)
    changed = np.bincount(labels[is_cleared & (labels > 0)], minlength=all_of.size) > np.bincount(labels, minlength=all_of.size) / 2
    of_cleared = _near(*np.unique(_shades(was[inside & (apart(was, now) > PLAINLY)]), return_counts=True), MAIN)
    alike = np.bincount(labels, weights=np.isin(_shades(was), of_cleared), minlength=all_of.size) > np.bincount(labels, minlength=all_of.size) / 2
    return ((even * 2 > all_of) | changed | alike)[1:]


def _still_there(look, own):
    """Pieces in the mask in which the light and dark of the photo is still to be seen, and that are no ground: they have a color that the ground around has nowhere, or far more light and dark than it has."""
    w, h, was, now = look.width, look.height, look.was, look.now
    near = np.zeros((h + 2 * BESIDE, w + 2 * BESIDE), bool)
    on = look.cover.reshape(h, w) > 0.02
    for v in range(2 * BESIDE + 1):
        for u in range(2 * BESIDE + 1):
            near[v:v + h, u:u + w] |= on
    ground = np.flatnonzero(~near[BESIDE:-BESIDE, BESIDE:-BESIDE].ravel())
    has_ground = ground.size >= GROUND
    is_strange = has_ground & ~np.isin(_shades(now), _near(*np.unique(_shades(now[ground]), return_counts=True), COMMON))
    usual = np.array([middle(now[ground, c]) for c in range(3)])
    inside, light = (look.cover > 0.5) & (look.kept < 0.5), (was[:, 0].reshape(h, w), now[:, 0].reshape(h, w))
    shows, much = (of.ravel() for of in squares_alike(*light, inside.reshape(h, w)))
    is_bare = np.zeros(w * h, bool)
    is_bare[ground] = True
    usually = np.sort(squares_alike(*light, is_bare.reshape(h, w))[1].ravel()[ground])[int(ground.size * MOST)] if has_ground else 0.0
    is_same = squares_alike(*light, inside.reshape(h, w), UNCHANGED)[0].ravel() & (much > max(PLAIN, usually * MORE))
    stands = inside & ((is_strange & (shows | (much < PLAIN)) & (apart(was, now) < apart(was, usual) * AS_BEFORE)) | is_same)
    parts = Parts(stands.reshape(h, w), 4)
    is_left = _is_rest_of_the_cleared(was, now, inside, parts, own, w)
    return [(int(parts.pixels[n]), look.box(*parts.boxes[n])) for n in np.argsort(-parts.pixels, kind="stable")
            if parts.pixels[n] >= max(LEAST, own * STANDS) and (is_left[n] or (parts.pixels[n] >= own * ANOTHER_THING and is_strange[parts.labels.ravel() == n + 1].mean() > 0.5))]


def rest(before, after, mask, kept=None):
    """Whether a thing that was taken away is gone: none of it still there, no patch that shows, no smear in its place.
    `mask`: what was to go; `kept`: a mask of what was to stay. A soft shade of the ground itself is no fault.
    Numbers: `step`, how much darker (below 0) or lighter the filled place is all around its rim; `pattern`, how much of the ground's own pattern it has, 1 as much as beside it."""
    before, after = on_gray(picture(before, "before")), on_gray(picture(after, "after"))
    same_size(before, after)
    return judged(before, after, cover_of(mask, before), None if kept is None else cover_of(kept, before, "kept"))


def judged(before, after, cover, keeps):
    """What `rest` says, of pictures without clear ground and of masks from 0 to 255."""
    good, numbers, box = GONE, {"step": 0.0, "pattern": None}, box_of(cover)
    if not box:
        return result([], "The mask is empty: nothing was to go.", numbers)
    look = look_at(before, after, cover, keeps, box)
    w, h, was, now = look.width, look.height, look.was, look.now
    is_in, is_out = look.cover > 0.5, (look.cover < 0.05) & (apart(was, now) < 0.02)
    if is_other_ground(look):
        return result([Fault("left over", f"The ground around the place{at(box)} is not that of the photo any more, so nothing can be told of what was taken away: give the picture just before the clearing and the one just after it.", box, 1.0, 0.95)], good, numbers)
    own = np.count_nonzero(is_in)
    faults = [Fault("left over", f"What was to go still stands {side_of(where, box)}{at(where)}, {percent(count / own)} of all that the mask holds: it was not taken away there. Clear that place once more.",
                    where, up_to_1(math.sqrt(count / own / 0.03)), 0.95) for count, where in _still_there(look, own)]
    q = np.arange(w * h).reshape(h, w)[4:h - 4, 4:w - 4].ravel()
    q = q[is_in[q]]
    found = []
    for turn, step in enumerate((-1, 1, -w, w)):
        p = q[~is_in[q + step]]
        far = np.full(p.size, -1)
        for n in (4, 3, 2):
            far = np.where(is_out[p + step * n], p + step * n, far)
        p, far = p[far >= 0], far[far >= 0]
        found.append(np.stack([p, np.full(p.size, turn), p - step, far, np.full(p.size, step)], axis=1))
    found = np.concatenate(found)
    found = found[np.lexsort((found[:, 1], found[:, 0]))]
    near, far, step = found[:, 2], found[:, 3], found[:, 4]
    beyond = far + step * 2
    is_round = (beyond >= 0) & (beyond < w * h)
    is_round[is_round] = is_out[beyond[is_round]]
    stood = np.zeros(near.size)
    for one in (-1, 1, -w, w):
        on = step == one
        stood[on] = step_on(was, near[on], far[on], one)
    is_start = (stood < EVEN) & (apart(now[near], now[far]) > np.maximum(EDGE, stood * TIMES)) & (apart(was[near], now[near]) > EDGE)
    starts = far[is_start]
    for count, (left, top, right, bottom), goes_on in _runs_on(look, starts.tolist(), is_out):
        share = count / max(1, own)
        if goes_on or share > ANOTHER:
            continue
        along = np.count_nonzero((starts % w >= left) & (starts % w < right) & (starts >= top * w) & (starts < bottom * w))
        if along < BREAK:
            continue
        place = look.box(left, top, right, bottom)
        faults.append(Fault("left over", f"A piece of what went still stands {side_of(place, box)}{at(place)}: it ran on over the edge of the mask and breaks off there now. Draw the mask wider there, and clear once more.",
                            place, up_to_1(math.sqrt(share / 0.03)), min(0.95, 0.45 + 0.25 * up_to_1(along / 30) + 0.25 * up_to_1(share / 0.01))))
    much, is_alike, shows = _step_round(look, near[is_round], far[is_round], step[is_round])
    numbers["step"] = much

    def patch(where, by, sure):
        what = "take its shadow into the mask too" if by < 0 else "draw the mask closer, so that less of the ground is made anew"
        return Fault("left over", f"The filled place{at(where)} is {'darker' if by < 0 else 'lighter'} than the ground around it, by about {percent(abs(by))}, so its edge shows: {what}.", where, up_to_1(abs(by) / 0.2), sure)
    if shows:
        faults.append(patch(box, much, min(0.95, 0.5 + 0.4 * up_to_1((abs(much) - STEP) / 0.04))))
    else:
        height, width = before.shape[:2]
        room = math.ceil(max(box[2] - box[0], box[3] - box[1]) * 0.55) + 12 + look.by
        l, t, r, b = max(0, box[0] - room), max(0, box[1] - room), min(width, box[2] + room), min(height, box[3] + room)
        for one in patches_in(before[t:b, l:r], after[t:b, l:r]):
            if one.share is not None:
                is_sure = is_alike and one.share * much > 0 and abs(one.share) > SEEN
                faults.append(patch(tuple(v + (l, t, l, t)[n] for n, v in enumerate(one.place)), one.share, min(0.75, 0.5 + abs(one.share)) if is_sure else 0.45))
            if one.piece:
                piece = tuple(v + (l, t, l, t)[n] for n, v in enumerate(one.piece))
                if not any(inside(other.box, piece) > 0 for other in faults):
                    faults.append(Fault("left over", f"Something is cut off {side_of(piece, box)}{at(piece)}: if it is a piece of what went, take it into the mask.", piece, 0.4, 0.45))
    soft = place_look(before, after, cover, box, keeps)
    if soft:
        has, pattern, dark = soft
        numbers["pattern"] = has
        why = None
        if has < LOOK_SOFT and pattern >= CALM:
            why = f"{SMEAR}: where it stood{at(box)} {SMOOTH}, with {max(1, rounded(has * 100))} % of the pattern that the ground has around it. Fill that place from the ground beside it."
        elif has < LOOK_SOFT and dark >= HOLLOW:
            why = f"{SMEAR}: a dark hollow stays where it stood{at(box)}, for the filling began in its shadow. Take the shadow at its foot into the mask too."
        if why:
            faults.append(Fault("left over", why, box, up_to_1(1.2 - has), min(0.95, 1.1 - has)))
    return result([one for one in told(faults) if not mostly_in(one.box, keeps)], good, numbers)
