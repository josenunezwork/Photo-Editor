"""Something taken away, and its place filled."""
import time
from dataclasses import dataclass, replace

import cv2
import numpy as np

from . import edges, groundfill, left_over, selfcheck, shades
from .asked import asked, made, packed, picture_of
from .check._cleared import Place, is_plain
from .check._patches import shows_bare
from .check._pixels import alike, strips
from .check._result import moved
from .pictures import mask as held
from .pictures import picture
from .told import WrongCall, told

RIM, SOME = 4, 0.15
"""The soft rim of what goes: so many pixels around all of the mask that is more than `SOME`."""
FAINT = 2.5
"""Nobody sees a light that differs by so many steps of 255 over a whole piece of ground."""
ENOUGH = 40
"""Seconds. After that no other way is begun, and the best so far is given."""
FAULT, HALF = 1, 0.5
"""From so much on what the app says of a filling is a fault. Less is a word about it, as that it is a guess: another way is still tried, and where nothing else is seen the place is fine.
How strong a fault is says how surely it shows, and not how much of the place is wrong. So less than half a fault between two fillings that show says nothing, and the one that came first stands. That of the fill model comes before all others, also before one that shows nothing: it was the nearer one to the ground that had lain there."""

ROOM, LEAST, WORTH = 2, 700, 0.5
"""So much of a photo has to do with a place: twice its length on every side, and so many pixels at least. Where that is less than such a share of the photo, the place is cleared in it, as if it were a photo by itself. That is quicker,
and it is seen better: the app holds its fillings against each other on a copy of 1400 pixels, and a small place in a large photo is a few spots there."""
BARE = 2.5
"""So much at least speaks against the light of the ground alone where that shows (`ONLY_LIGHT` in desktop/scripts/askHarness/pyDeskFill.ts)."""


@told
def clear(img, mask, shadow=True):
    """cg.clear(img, mask, shadow=True) -> the picture without what the mask holds and without its soft shadow: the ground goes on there, with its light, lines and grain, also over boards or a pattern.

    The mask holds all of the thing, and its mirror image or cast shadow where it throws one. Nothing changes but what the mask holds, its soft rim, 4 pixels wide, and the ground in a soft shadow
    around it. A dark shadow beside it stays where the mask does not hold it, and .ok is False then. With shadow=False each shadow stays: for letters, a logo or a mark, or where the mask holds the shadow.
    The result has .ok, .why, which says how it was filled, and .changed, a mask of all that is not as in the photo.
    Where .ok is False the place shows. Lay a piece of the same ground from beside it there, with a soft edge; only plain ground can be filled from both sides, each row from its own row,
    for specks, threads and any pattern smear in rows. Look at it enlarged before you build on it, with cg.show and zoom=3 or with cg.look. cv2.inpaint smears all that is larger than a speck."""
    img = picture(img)
    if not isinstance(shadow, bool):
        raise WrongCall(f'shadow must be True or False, not {shadow!r}.')
    mask = held(mask, img.shape[:2])
    part = _around(mask)
    top, left = (side.start for side in part)
    best = _Place(*(np.ascontiguousarray(one[part]) for one in (img, mask))).cleared(shadow)
    # All that is said of it names places in the photo.
    doubts = [replace(doubt, why=moved(doubt.why, left, top), box=doubt.box and tuple(side + by for side, by in zip(doubt.box, (left, top) * 2))) for doubt in best.doubts]
    if best.out.shape == img.shape:
        filled = best.out
    else:
        filled = img.copy()
        filled[part] = best.out
    selfcheck.tell('clear', doubts, img, filled)
    why = ' '.join(one for one in (moved(best.how, left, top), *(doubt.why for doubt in doubts[:2]), best.hint) if one)
    out = made(filled, not doubts, f'{why} {SHOWS}' if doubts else why, 'clear', img, mask >= 0.5)
    out.changed = ~alike(filled, img)
    return out


def _around(mask):
    """The part of the photo that has to do with the place, or all of it."""
    x, y, wide, high = cv2.boundingRect((mask > SOME).view(np.uint8))
    room = max(LEAST, ROOM * max(wide, high))
    part = np.s_[max(0, y - room):y + high + room, max(0, x - room):x + wide + room]
    return part if wide and mask[part].size < WORTH * mask.size else np.s_[0:, 0:]


_FROM = 'Where .ok is False the place shows.'
SHOWS = _FROM + ' '.join(clear.__doc__.split()).partition(_FROM)[2]
"""What is printed is said in the very words of the help."""
AROUND, LIGHT = 'The ground there is not even: it goes on out of what lies around the place.', 'Only the light of the ground was laid there.'
DREW = 'The ground there is not even: the fill model of the app drew how it goes on.'
WITH_SHADOW = 'The soft shadow around it got its light back.'
HINTS = {'lacking': 'With the larger fill of the app such ground often comes out better: `npm run desk:models` brings it to this Mac.',
         'stuck': 'The larger fill of the app is on this Mac but did not run: `npm run desk:models` looks after it.', 'here': '', 'none': ''}
"""For the person: nothing is fetched from here. Inside the Mac app there is none, and no command could bring it."""


@dataclass
class _Try:
    """One way to fill the place, what is to be said of it, and the faults that it has; `weight`: how much speaks against it in all."""
    out: np.ndarray
    how: str
    hint: str
    doubts: list
    weight: float


class _Place:
    """A thing in its photo, and the ways to fill its place. Each way is a whole fill, so the next one is begun only where the one before shows.
    Right after the first that shows, the fill model of the app draws the place by itself. Where that shows, too, the others are tried after it. On plain ground it is not asked: there it draws the shadow beside a thing on into its place."""

    def __init__(self, img, mask):
        self.img, self.mask, self.place, self.tries, self.began = img, mask, Place(img, mask), [], time.monotonic()
        self.rim = cv2.dilate((mask > SOME).astype(np.uint8), np.ones((2 * RIM + 1, 2 * RIM + 1), np.uint8)) > 0
        self.ground, self.left, self.larger = img, None, 'here'
        """The photo, with its light where a soft shadow beside the thing was believed; the box of a piece of the thing that its mask left out; and whether the app has its fill model here, as it said last."""

    def cleared(self, with_shadow):
        is_drawn = False
        for way in self._ways() if with_shadow else self._as_marked():
            if way:
                shows = way.weight > 0
                if self.tries and (shows or is_drawn):
                    self._with_left(way).weight += HALF
                self.tries.append(way)
                is_drawn = is_drawn or len(self.tries) == 1 and shows and self._is_drawn()
                if not shows or is_drawn and not self._best().doubts:
                    break
            if self.tries and time.monotonic() - self.began > ENOUGH:
                break
        return self._best()

    def _best(self):
        """The one that shows least, and the first of two that are as good. That a filling has no doubt is no reason of its own: the looks do not see all that an eye sees."""
        return min(self.tries, key=lambda one: one.weight)

    def _ways(self):
        """On even ground the kit's own way, which takes a soft shadow along; on any other the app's chain, which knows soft shadows, too. It is believed only where the ground that it lit had lain in one.
        Any other shadow stays and is told: what is dark beside a thing may be another thing, and only who marked the one can say."""
        out, said = self._filled('around', self.img) or (None, {})
        if said.get('isEven'):
            # Its way with a soft shadow goes over the ground beside anything, a flat mark, too.
            if self._is_lit_beside(out):
                self.ground = np.where(self.rim[..., None], self.img, out)
            yield self._seen(self._cut_to_rim(out, self.ground), said, '')
            return
        if said and shades.was_missing(self.img, out, self.mask):
            lit = self._only_beside(out)
            # Filled as it is marked it would be filled out of its shadow.
            self.ground = np.where(self.rim[..., None], self.img, lit)
            yield self._seen(lit, said, f'{AROUND} {WITH_SHADOW}')
            exact = self._filled('exact', self.ground)
            yield exact and self._seen(*exact, f'{AROUND} {WITH_SHADOW}')
            return
        if said:
            yield self._seen(self._cut_to_rim(out, self.img), said, AROUND)
        yield from self._as_marked()

    def _as_marked(self):
        """What the mask holds and its soft rim, and not a pixel more: in the light of the ground where that has no pattern, and out of what lies around it where it has one.
        There the light alone shows over all of the place, so it is the last resort: it is laid only where whatever else there is shows more."""
        is_last = bool(self.tries) and shows_bare(self.img, self.mask)
        if not is_last:
            yield self._seen(*self._filled('light', self.img), LIGHT)
        exact = self._filled('exact', self.img)
        yield exact and self._seen(*exact, AROUND)
        if is_last and self._best().weight > BARE + HALF:
            yield self._seen(*self._filled('light', self.img), LIGHT)

    def _is_drawn(self):
        """Whether the fill model of the app drew the place by itself (groundfill.py). That is a try like the first one, and goes through the same looks."""
        # Before it is asked the whole photo is searched for what it must not see.
        made = None if self.larger in ('lacking', 'none') or is_plain(self.img, self.mask) else groundfill.filled(self.ground, self.mask)
        if not made:
            return False
        value, _ = asked('judge', {}, [self.ground, packed(self.mask, self.mask.shape), made.out])
        drawn = self._seen(made.out, {**value, 'larger': 'here'}, DREW if self.ground is self.img else f'{DREW} {WITH_SHADOW}')
        drawn.weight -= HALF
        self.tries.insert(0, drawn)
        self.left = made.left
        for one in self.tries:
            self._with_left(one)
        return True

    def _with_left(self, one):
        """A piece of the thing stands beside the mask whichever filling is taken, so it speaks against each."""
        if self.left and not any(doubt.why.startswith(left_over.STANDS) for doubt in one.doubts):
            one.doubts, one.weight = [selfcheck.Doubt('rest', left_over.said(self.left), self.left, {}), *one.doubts], one.weight + 1
        return one

    def _filled(self, way, img):
        """What the app makes of it in one of its ways (pyDeskFill.ts), or None where that way is none here."""
        height, width = img.shape[:2]
        value, blocks = asked('clear', {'way': way}, [img, packed(self.mask, (height, width))])
        self.larger = value['larger']
        return (picture_of(blocks[0], width, height), value) if value['isFilled'] else None

    def _seen(self, out, value, how):
        """That filling with all that speaks against it."""
        own, (doubts, weight) = value['against'], selfcheck.cleared(self.place, out)
        if own:
            why = f'The filling shows: {own["why"]} at ({", ".join(map(str, own["at"]))}).' if own['at'] else f'{own["why"][0].upper()}{own["why"][1:]}.'
            weight += own['much']
            if own['much'] < FAULT:
                how = f'{how} {why}'
            else:
                doubts = [selfcheck.Doubt('way', why, tuple(own['at'] or edges.box_of(self.mask) or ()) or None, {}), *doubts]
        return _Try(out, how, HINTS[value['larger']] if how and how != LIGHT else '', doubts, weight)

    def _is_lit_beside(self, out):
        """Whether the ground beside the thing got a light that an eye can tell from the one it had. Light lies over a whole piece of it: where a joint of a wall was wiped away there is none."""
        x, y, wide, high = cv2.boundingRect(self.rim.astype(np.uint8))
        over = 2 * max(2, round(0.02 * max(wide, high))) + 1
        is_more = np.zeros(self.rim.shape, np.uint8)
        for first, end in strips(len(is_more)):
            is_more[first:end] = np.abs(out[first:end, :, :3].mean(axis=-1, dtype=np.float32) - self.img[first:end, :, :3].mean(axis=-1, dtype=np.float32)) > FAINT
        return bool(cv2.medianBlur(is_more, over)[cv2.dilate(self.rim.astype(np.uint8), np.ones((over, over), np.uint8)) == 0].any())

    def _only_beside(self, out):
        """What changed far from the thing stays as it was in the photo, for a shadow hangs on its thing; and so does whatever else stands there."""
        changed = ~shades.things_beside(self.img, self.mask)
        for first, end in strips(len(changed)):
            changed[first:end] &= cv2.absdiff(out[first:end], self.img[first:end]).max(axis=-1) > 1
        changed |= self.rim
        _, pieces = cv2.connectedComponents(changed.astype(np.uint8), connectivity=8)
        return np.where(np.isin(pieces, np.unique(pieces[self.rim]))[..., None], out, self.img)

    def _cut_to_rim(self, out, ground):
        """That filling in the place of the mask and its soft rim alone."""
        return np.where(self.rim[..., None], out, ground)
