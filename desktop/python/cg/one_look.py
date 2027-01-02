"""A set of photos in one look: the same ground, the things equally large on one foot line, in one light. Each part changes only where it is named."""
from dataclasses import dataclass, replace

import cv2
import numpy as np

from . import edges
from .asked import asked, color_of, number, picture_of
from .each import Turns
from .layout import sized
from .laying import _mixed
from .seeing import NothingFound
from .odd import drawings
from .sets import DRAWING, Named, Photo, Several, carry_edge_notes, keep_account, laid_down, look_at, marks_now, once_each, reckoned, remember_notes, set_hand, set_of, tell_edge_notes
from .shadows import FALLS, lit_in_photo
from .shadows import shadow as shadow_of
from .told import WrongCall, told

OWN_SHADOW, NO_SHADOW, FULL = 0.2, 0.02, 0.72
"""As it is measured beside a thing: a new shadow at its full strength, and what is none; and that strength as cg.shadow takes it."""
SOFT, CARRIES, SEEN = 1.8, 0.02, 0.25
"""Enlarged more than so many times a photo is softer than the others, which one sees. And so much of its width must a line of the thing cover for it to stand on
that; fur or a foot in motion ends softly, and is seen down to where it covers as much as the last."""
LIGHTEST, LEAST_LIGHT, MOST_LIGHT, SAME_LIGHT = 99.5, 200, 4, 1.12
"""A photo is as light as its lightest parts: this share of its pixels is darker. No set is taken for darker than the second, no photo gets more than so many
times its light, and what is less apart than the last is one light."""
LINEAR = np.where(np.arange(256) <= 10, np.arange(256) / 255 / 12.92, ((np.arange(256) / 255 + 0.055) / 1.055) ** 2.4)


def _shown(light):
    return np.where(light <= 0.0031308, light * 12.92, 1.055 * np.maximum(light, 0) ** (1 / 2.4) - 0.055) * 255


def _lightest(photo):
    """The value that hardly a pixel of it passes, on its ground or on its thing, with the tint of the lamp off already. So a dark thing makes no dark photo."""
    hop = max(1, max(photo.img.shape[:2]) // 400)
    small = photo.img[::hop, ::hop]
    colors = small[small[..., 3] > 250][:, :3]
    return float(np.percentile(np.minimum(255, colors * np.array(photo._row['even'])).max(1), LIGHTEST)) if len(colors) else 255.0


def _lights(photos):
    """What each photo needs to be in one light with the others: the tint of its lamp off, where a pale ground tells it, and a dark one as light as is usual.
    None gets less light. By the ground alone a colored paper would be taken for the dark, and good photos would get darker."""
    own = [_lightest(one) for one in photos]
    usual = LINEAR[int(max(LEAST_LIGHT, np.median(own)))]
    more = [usual / max(1e-3, LINEAR[int(one)]) for one in own]
    return [(np.array(one._row['even']), min(MOST_LIGHT, by) if by > SAME_LIGHT else 1) for one, by in zip(photos, more)]


def _lit(img, tint, more):
    """As under a neutral lamp, and as a longer exposure would have it."""
    if more == 1 and (tint == 1).all():
        return img
    tables = [np.rint(np.clip(_shown(np.minimum(1, LINEAR[np.rint(np.minimum(255, np.arange(256) * by)).astype(int)] * more)), 0, 255)).astype(np.uint8) for by in tint]
    return np.dstack([*(tables[n][img[..., n]] for n in range(3)), img[..., 3]])


def page_of(width, height, color):
    page = np.full((height, width, 4), 255, np.uint8)
    page[..., :3] = [int(color[at:at + 2], 16) for at in (1, 3, 5)]
    return page


def over(top, under):
    """Two pictures of one size, the first over the second. Nothing is reckoned where the first is clear, which on a page is most of it."""
    top, made = np.asarray(top), under.copy()
    x, y, wide, high = cv2.boundingRect(top[..., 3])
    if wide:
        spot = np.s_[y:y + high, x:x + wide]
        part = top[spot].astype(np.float32) / 255
        part[..., :3] *= part[..., 3:]
        made[spot] = _mixed(part, under[spot].astype(np.float32) / 255)
    return made


def _lowest(mask):
    """The line below what the thing stands on. A thread, a tag or a few stray pixels do not carry it."""
    x0, _, x1, y1 = edges.box_of(mask)
    carries = np.flatnonzero((mask >= SEEN).sum(1) >= max(2, (x1 - x0) * CARRIES))
    return int(carries[-1]) + 1 if len(carries) else y1


def _stood(thing, by, page, middle, foot):
    """The thing so many times as large on a clear page: the middle of its box at `middle`, and the line that it stands on just at `foot`."""
    width, height = page
    large = sized(thing, max(1, int(round(thing.shape[1] * by))), max(1, int(round(thing.shape[0] * by))))
    cover = large[..., 3] / np.float32(255)
    x0, _, x1, _ = edges.box_of(cover)
    left, top = int(round(middle - (x0 + x1) / 2)), foot - _lowest(cover)
    out = np.zeros((height, width, 4), np.uint8)
    ys, xs = slice(max(0, top), min(height, top + large.shape[0])), slice(max(0, left), min(width, left + large.shape[1]))
    if ys.stop > ys.start and xs.stop > xs.start:
        out[ys, xs] = large[ys.start - top:ys.stop - top, xs.start - left:xs.stop - left]
    return out


@dataclass(frozen=True)
class Target:
    """What all are brought to; None: each keeps its own. `center`: the line of their middles, where they agree on that and on no foot line."""
    ground: str | None = None
    size: list | None = None
    fills: float | None = None
    foot: float | None = None
    center: float | None = None
    light: float | None = None
    shadow: float | None = None
    lit: dict | None = None
    """From where the light comes in each photo that is made; under None from where it comes for all."""

    @property
    def is_framed(self):
        return any(one is not None for one in (self.size, self.fills, self.foot, self.center))


def _shade(photo, img, laid, target, strength):
    """The shadow on the new ground, to the same side for all: the photo's own where its thing stays in its place and that falls there, and else a new one, as strong as was asked or as is usual among them."""
    side = target.lit[None] if target.lit else None
    if strength is None and not target.is_framed:
        try:
            if side and target.lit[photo] not in (None, side):
                raise NothingFound('its own shadow falls to the other side')
            return shadow_of(img, photo.mask(), 'own')
        except NothingFound:
            strength = photo.shadow
        strength = None if strength is None else strength / OWN_SHADOW if strength >= NO_SHADOW else 0
    elif strength is None and target.shadow is not None:
        strength = target.shadow / OWN_SHADOW if target.shadow >= NO_SHADOW else 0
    if strength == 0:
        return None
    try:
        return shadow_of(laid, laid[..., 3] / np.float32(255), 'floor', to_right=None if side is None else FALLS['floor'] * (1 if side == 'left' else -1), strength=FULL * min(1, 1 if strength is None else strength))
    except NothingFound:
        return None


def _in_look(photo, target, strength, light):
    """One photo as the target has it: the picture, what is still to be said of it, and how much its thing covers there, if that is known."""
    row, img = photo._row, photo.img if light is None else _lit(photo.img, *light)
    if target.ground is None and not target.is_framed:
        return img, '', None if row['box'] is None else np.rint(photo.mask() * 255).astype(np.uint8)
    (width, height), (x0, y0, x1, y1) = target.size or (row['width'], row['height']), row['box']
    share = target.fills if target.fills is not None else min(1, row['fills'])
    by = min(share * width / (x1 - x0), share * height / (y1 - y0)) if target.is_framed else 1
    tall, own = (y1 - y0) * by / height, row['foot']
    stands = target.foot if target.foot is not None else min(1, target.center + tall / 2) if target.center is not None else (1 + tall) / 2 if own < tall else own
    # Raised or lowered alone, it does not go sideways.
    middle = 0.5 if target.size or target.fills is not None else (x0 + x1) / 2 / row['width']
    soft = ['the photo is small, so it looks softer than the others'] if by > SOFT else []
    if target.ground is None:
        # So much of the photo is to be seen, and where that is more than there is, its own ground goes on.
        left, top = (x0 + x1) / 2 - middle * width / by, _lowest(photo.mask()) - stands * height / by
        value, blocks = asked('same', {'box': row['box'], 'size': [width, height], 'window': [left, top, left + width / by, top + height / by]}, [np.ascontiguousarray(img)])
        if value['why']:
            raise NothingFound(f'{value["why"]}. Name a ground for all, or leave out what moves it')
        return picture_of(blocks[0], width, height), '; '.join(soft), None
    thing, spot = photo.thing(img)
    if target.is_framed:
        laid = _stood(thing, by, (width, height), middle * width, int(round(stands * height)))
    else:
        laid = np.zeros((height, width, 4), np.uint8)
        laid[spot] = thing
    page, shade = page_of(width, height, target.ground), _shade(photo, img, laid, target, strength)
    other = target.lit and target.lit[photo] not in (None, target.lit[None]) and shade is not None
    against = [f'its photo is lit from the {target.lit[photo]}, and the shadows of this set fall as by light from the {target.lit[None]}: mirror the photo first, unless words are on it'] if other else []
    return over(laid, page if shade is None else over(shade, page)), '; '.join([*filter(None, [row['doubt'].rstrip('.')]), *soft, *against]), laid[..., 3]


def _not_made(row, target):
    """Why not, or ''. What the photo itself cuts off may stay on the edge where it is, and stand nowhere else."""
    return '' if target.ground is None and not target.is_framed or row['isCutOff'] and not target.is_framed else row['why']


def _one_light(photos):
    """From where the light comes in most of the photos. One that shows its shadow counts before all that only look lit from a side; of as many the left one, for so most shops light."""
    lit, votes = {}, {True: [], False: []}
    for one in photos:
        try:
            side, is_seen = lit_in_photo(one.img, one.mask())
        except Exception:
            # It has no vote. What stops here stops again where this photo is made, and is told there.
            side, is_seen = None, False
        lit[one] = side if is_seen else None
        if side:
            votes[is_seen].append(side)
    sides = votes[True] or votes[False]
    return {**lit, None: 'right' if sides.count('right') * 2 > len(sides) else 'left'} if sides else None


def _asked_for(ground, size, fills, foot, shadow):
    how = {}
    if ground is not None:
        how['ground'] = True if ground is True else color_of(ground, 'ground')
    if size is not None:
        sides = (size, size) if isinstance(size, (int, np.integer)) else size
        if size is not True and not (isinstance(sides, (tuple, list)) and len(sides) == 2):
            raise WrongCall(f'size must be (width, height) in pixels, one number for a square, or True for the usual, not {size!r}.')
        how['size'] = True if size is True else [int(number(one, 16, 12_000, 'size')) for one in sides]
    for name, value in (('fills', fills), ('foot', foot)):
        if value is not None:
            how[name] = True if value is True else number(value, 0.01, 1, name)
    if shadow is not None:
        number(shadow, 0, 1, 'shadow')
        if ground is None and how:
            raise WrongCall('shadow lies on a new ground, so name that, too: ground=True for the usual one, or a color.')
    return how


def _agreed(target, photos):
    """One size and one foot line also for photos that have none in common: the middle one of all, and for the foot at least as much room under the largest as over it.
    Where they agree on the line of their middles alone, that would leave a flat thing in the air beside a tall one."""
    told = [one._row for one in photos if one._row['fills'] is not None and not one._row['why']]
    if not told or target.fills is not None and target.foot is not None:
        return target
    if target.fills is None:
        target = replace(target, fills=round(float(np.median([min(1, one['fills']) for one in told])), 3))
        print(f'cg.same: the photos have no size in common, so each thing takes {target.fills} of its picture, which is the middle one of all. fills= says another.')
    if target.foot is None:
        target = replace(target, center=None, foot=round(min(1, max(float(np.median([one['foot'] for one in told])), (1 + target.fills) / 2)), 3))
    return target


@told
def same(photos, ground=None, size=None, fills=None, foot=None, light=None, shadow=None):
    """cg.same(photos, ground="#f4f1ec", size=(1200, 1200), fills=0.7, foot=0.86, light=None, shadow=None) -> the photos in one look, a list like that of cg.photos. Only what you name gets the same; True takes what is usual among them; with nothing named they get one ground, one size and one foot line. What cannot be done rightly is not made and stands in .left, with .name and .why.

    fills: how much of the picture each thing takes, along the side that it fills most. foot: the share of the height at which all stand.
    On a new ground their shadows all fall to one side, the one that most photos show; a doubt names a thing that is lit from the other. Without ground each keeps its own ground and its own shadow.
    light=True makes dark photos as light as the others and takes the tint of a lamp off. shadow: 0 none to 1 dark; left out, as it is usual among them.
    What cannot be done rightly is not made: made.left has it with .name and .why, and one.doubt says what to look at in one that was made.
    cg.finish(made, note) hands them over under their own names and tells the person what was left out."""
    some = set_of(photos)
    if light not in (None, True, False):
        raise WrongCall(f'light must be True or left out, not {light!r}. One photo gets lighter or darker with cg.relight(one.img, by=0.3).')
    how, target, alone = _asked_for(ground, size, fills, foot, shadow), Target(), {}
    look_at(some)
    drawn = drawings(some)
    if how or not (light or shadow is not None):
        # A drawing shapes nothing of what is usual; its own number stays, for the plan goes by numbers.
        plan = reckoned(some, how, drawn)
        if fills is True and plan['usual']['fills'] is None:
            raise WrongCall('fills=True takes the size that these photos have in common, and they have none. Say a share, as fills=0.7.')
        target, alone = Target(**plan['plan']['target']), {one['n']: one['why'] for one in plan['plan']['alone']}
        target = target if how else _agreed(target, [one for one in some if one not in drawn])
    turns = Turns(len(some))
    # A drawing keeps its own colors, and its light says nothing of that of the photos.
    shot = [one for one in some if one not in drawn]
    if target.ground is not None and shadow != 0:
        target = replace(target, lit=_one_light([one for one in shot if one._row['box'] and not _not_made(one._row, target)]))
    if target.ground is not None:
        set_hand([one for n, one in enumerate(some) if one not in drawn and not _not_made(one._row, target) and n not in alone])
    done, left, marks, lit = {}, [], marks_now(), dict(zip(map(id, shot), _lights(shot))) if light else {}
    for n in turns:
        one = some[n]
        is_moved = target.ground is not None or target.is_framed
        why = DRAWING if one in drawn and is_moved else _not_made(one._row, target) or alone.get(n)
        try:
            if why:
                raise NothingFound(why)
            img, doubt, cover = _in_look(one, target, None if shadow is None else float(shadow), lit.get(id(one)))
        except NothingFound as error:
            left.append(Named(one.label, str(error).rstrip('.'), one._path))
            continue
        except Exception as error:
            # A tool that fails at this photo says nothing of the others.
            turns.stop(one.label, error, one._path)
            left.append(turns.left[-1])
            continue
        turns.finish()
        done[n] = carry_edge_notes(Photo(one.name, laid_down(img, cover), once_each(doubt, one.doubt, marks.get(one.label)), one._nth), [one])
    turns.end()
    made, place = Several(done[n] for n in sorted(done)), {one.label: n for n, one in enumerate(some)}
    made.left = sorted(left, key=lambda one: place[one.name])
    for one in made:
        one._among = made
    notes, told = tell_edge_notes('cg.same', [some[n] for n in sorted(done)])
    for one in made:
        one._edge_told.update(told)
        remember_notes(one._path, one._edge_notes, one._edge_told)
    looks = [f'look at {one.label}: {one.doubt}' for one in made if one.doubt]
    for one in (*(f'{one.name} is left as it was: {one.why}' for one in made.left), *looks):
        print(f'cg.same: {one}.')
    made.left = [*getattr(photos, 'left', ()), *some.left, *made.left]
    keep_account('same', made, looks, says=notes, gave=made)
    return made
