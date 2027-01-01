"""Something taken away, and its place filled."""
import time
from dataclasses import dataclass

import cv2
import numpy as np

from . import edges, selfcheck, shades
from .asked import asked, made, packed, picture_of
from .pictures import mask as held
from .pictures import picture
from .told import WrongCall, told

RIM, SOME = 4, 0.15
"""The soft rim of what goes: so many pixels around all of the mask that is more than `SOME`."""
FAINT = 2.5
"""Nobody sees a light that differs by so many steps of 255 over a whole piece of ground."""
ENOUGH = 40
"""Seconds. After that no other way is begun, and the best so far is given."""


@told
def clear(img, mask, shadow=True):
    """The mask holds all of the thing, and its mirror image or cast shadow where it throws one.
    cg.clear(img, mask) -> the picture without the thing in the mask and without the shadow beside it: the ground goes on there, with its light,
    lines and grain, also over boards or a pattern. Nothing changes but what the mask holds, its soft rim, 4 pixels wide, and the ground in and right
    around the shadow, where the thing throws one. With shadow=False the shadow stays, too: for letters, a logo or a mark, or where the mask holds the shadow.
    The result has .ok, .why, which says how it was filled, and .changed, a mask of all that is not as in the photo.
    Where .ok is False the place shows. Fill it yourself from the ground on both sides, each row from its own row, and look at it enlarged
    before you build on it: cg.show(out, at=place, zoom=3), cg.look(...). cv2.inpaint smears all that is larger than a speck."""
    img = picture(img)
    if not isinstance(shadow, bool):
        raise WrongCall(f'shadow must be True or False, not {shadow!r}.')
    mask = held(mask, img.shape[:2])
    best = _Place(img, mask).cleared(shadow)
    selfcheck.tell('clear', best.doubts, img, best.out)
    why = ' '.join(one for one in (best.how, *(doubt.why for doubt in best.doubts[:2]), best.hint) if one)
    out = made(best.out, not best.doubts, f'{why} {SHOWS}' if best.doubts else why, 'clear')
    out.changed = (best.out != img).any(axis=-1)
    return out


_FROM = 'Where .ok is False the place shows.'
SHOWS = _FROM + ' '.join(clear.__doc__.split()).partition(_FROM)[2]
"""What is printed is said in the very words of the help."""
AROUND, LIGHT = 'The ground there is not even: it goes on out of what lies around the place.', 'Only the light of the ground was laid there.'
WITH_SHADOW, IN_ONE = 'The shadow beside it got its light back.', 'The shadow beside it was filled with it.'
HINTS = {'lacking': 'With the larger fill of the app such ground often comes out better: `npm run desk:models` brings it to this Mac.',
         'stuck': 'The larger fill of the app is on this Mac but did not run: `npm run desk:models` looks after it.', 'here': ''}
"""For the person: nothing is fetched from here."""


@dataclass
class _Try:
    """One way to fill the place, and all that speaks against it; `weight`: how much."""
    out: np.ndarray
    how: str
    hint: str
    doubts: list
    weight: float


class _Place:
    """A thing in its photo, and the ways to fill its place. Each way is a whole fill, so the next one is begun only where the one before shows."""

    def __init__(self, img, mask):
        self.img, self.mask, self.tries, self.began = img, mask, [], time.monotonic()
        self.rim = cv2.dilate((mask > SOME).astype(np.uint8), np.ones((2 * RIM + 1, 2 * RIM + 1), np.uint8)) > 0

    def cleared(self, with_shadow):
        for way in self._ways() if with_shadow else self._as_marked():
            self.tries += [way] if way else []
            if way and not way.doubts or self.tries and time.monotonic() - self.began > ENOUGH:
                break
        # Of several that show the one that shows least, and the first of two that are as good.
        return min(self.tries, key=lambda one: one.weight)

    def _ways(self):
        """On even ground the kit's own way, which takes a soft shadow along. On any other the shadow is looked for: where nobody can doubt it, its ground gets its light back first.
        Else the app's chain tries, which knows soft shadows; it is believed only where the ground that it lit had lain in one. Where there is none, nothing beside the thing changes."""
        even = self._filled('even', self.img)
        if even:
            # Its way with a soft shadow goes over the ground beside anything, a flat mark, too.
            yield self._seen(even[0] if self._is_lit_beside(even[0]) else self._cut_to_rim(even[0], self.img), even[1], '')
            return
        shade = shades.find(self.img, self.mask)
        if shade and shade.is_plain:
            yield from self._lit_first(shade)
        around = self._filled('around', self.img)
        had_shade = bool(around) and shades.was_missing(self.img, around[0], self.mask)
        if had_shade:
            lit = self._only_beside(around[0])
            yield self._seen(lit, around[1], f'{AROUND} {WITH_SHADOW}')
            exact = self._filled('exact', np.where(self.rim[..., None], self.img, lit))
            yield exact and self._seen(*exact, f'{AROUND} {WITH_SHADOW}')
        elif around and not shade:
            yield self._seen(self._cut_to_rim(around[0], self.img), around[1], AROUND)
        if shade and not shade.is_plain:
            yield from self._lit_first(shade)
        # Filled as it is marked, a thing that had a shadow would leave it standing.
        if not shade and not had_shade:
            yield from self._as_marked()

    def _lit_first(self, shade):
        how = f'{AROUND} {WITH_SHADOW}'
        exact = self._filled('exact', shade.lit)
        yield exact and self._seen(*exact, how)
        around = self._filled('around', shade.lit)
        yield around and self._seen(self._cut_to_rim(around[0], shade.lit), around[1], how)
        for one in _Place(self.img, np.maximum(self.mask, shade.place.astype(np.float32)))._as_marked():
            yield one and _Try(one.out, f'{one.how} {IN_ONE}', one.hint, one.doubts, one.weight)

    def _as_marked(self):
        """What the mask holds and its soft rim, and not a pixel more: in the light of the ground where that has no pattern, and out of what lies around it where it has one."""
        yield self._seen(*self._filled('light', self.img), LIGHT)
        exact = self._filled('exact', self.img)
        yield exact and self._seen(*exact, AROUND)

    def _filled(self, way, img):
        """What the app makes of it in one of its ways (pyDeskFill.ts), or None where that way is none here."""
        height, width = img.shape[:2]
        value, blocks = asked('clear', {'way': way}, [img, packed(self.mask, (height, width))])
        return (picture_of(blocks[0], width, height), value) if value['isFilled'] else None

    def _seen(self, out, value, how):
        """That filling with all that speaks against it."""
        own, (doubts, weight) = value['against'], selfcheck.cleared(self.img, out, self.mask)
        if own:
            why = f'The filling shows: {own["why"]} at ({", ".join(map(str, own["at"]))}).' if own['at'] else f'{own["why"][0].upper()}{own["why"][1:]}.'
            doubts, weight = [selfcheck.Doubt('way', why, tuple(own['at'] or edges.box_of(self.mask) or ()) or None, {}), *doubts], weight + own['much']
        return _Try(out, how, HINTS[value['larger']] if how and how != LIGHT else '', doubts, weight)

    def _is_lit_beside(self, out):
        """Whether the ground beside the thing got a light that an eye can tell from the one it had."""
        x, y, wide, high = cv2.boundingRect(self.rim.astype(np.uint8))
        over = 2 * max(2, round(0.02 * max(wide, high))) + 1
        more = cv2.blur(out[..., :3].mean(axis=-1, dtype=np.float32) - self.img[..., :3].mean(axis=-1, dtype=np.float32), (over, over))
        return bool((np.abs(more)[cv2.dilate(self.rim.astype(np.uint8), np.ones((over, over), np.uint8)) == 0] > FAINT).any())

    def _only_beside(self, out):
        """What changed far from the thing stays as it was in the photo: a shadow hangs on its thing."""
        changed = np.abs(out.astype(np.int16) - self.img).max(axis=-1) > 1
        _, pieces = cv2.connectedComponents((changed | self.rim).astype(np.uint8), connectivity=8)
        return np.where(np.isin(pieces, np.unique(pieces[self.rim]))[..., None], out, self.img)

    def _cut_to_rim(self, out, ground):
        """That filling in the place of the mask and its soft rim alone."""
        return np.where(self.rim[..., None], out, ground)
