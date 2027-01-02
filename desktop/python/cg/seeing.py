"""What the app's own trained tools see. The work is done by the app, which keeps each answer by its content."""
from dataclasses import dataclass, field

import numpy as np

from . import check, edges, link, selfcheck
from .changes import remember_cut
from .fine_edge import finer
from .known_cuts import is_own_mask, remember, remember_mask
from .pictures import mask as held
from .pictures import picture, place
from .told import WrongCall, told

MOST_WORDS = 200


class NothingFound(Exception):
    pass


class NoFinder(Exception):
    """Nobody looked: this Mac has nothing that finds a thing by its name. That the thing is not there is NothingFound."""


def _plain(value):
    if isinstance(value, Cut):
        return value.view(np.ndarray)
    if isinstance(value, (list, tuple)):
        return type(value)(_plain(one) for one in value) if type(value) in (list, tuple) else value
    return {name: _plain(one) for name, one in value.items()} if type(value) is dict else value


class Cut(np.ndarray):
    """What cutout gives: the thing on clear ground, a picture like any other that also knows how it came out. What numpy works out from it, a part of it, too, is an ordinary array."""
    ok = None
    sure = None
    why = ''
    is_soft = None
    is_drawn = False
    _of = None
    _photo = None
    _has_good_rim = False

    def __array_ufunc__(self, work, way, *given, **named):
        return getattr(work, way)(*_plain(given), **_plain(named))

    def __array_function__(self, work, types, given, named):
        return work(*_plain(given), **_plain(named))

    def __getitem__(self, at):
        return self.view(np.ndarray)[at]

    @property
    def rgba(self):
        return self.view(np.ndarray)

    @property
    def mask(self):
        return self[..., 3] / np.float32(255)

    @property
    def box(self):
        return edges.box_of(self.mask)

    @property
    def soft(self):
        """The same thing with its rim worked out hair by hair, or None: at a hard edge there is nothing to gain, and it may find no answer."""
        if not self.is_soft:
            return None
        if self.is_drawn:
            # The networks worked it out hair by hair already, and better.
            return self
        photo, mask, spot, size = self._of
        fine = edges.fine_mask(photo, mask)
        if fine is None:
            print('cg.cutout: no finer rim was found, so .soft is None. Go on with the cut-out as it is.')
            return None
        finer = _cut(photo, fine, spot, size, self.sure, self.why, True)
        finer.ok, finer._photo, finer._has_good_rim = self.ok, self._photo, self._has_good_rim
        remember_cut(finer, finer._of, self._photo)
        if finer._has_good_rim:
            remember(finer)
        return finer


def _ordinary(name):
    def called(self, *given, **named):
        return getattr(self.view(np.ndarray), name)(*given, **named)
    return called


for _name in ('astype', 'copy', 'flatten', 'ravel', 'repeat', 'reshape', 'squeeze', 'swapaxes', 'take', 'transpose'):
    setattr(Cut, _name, _ordinary(_name))


def _cut(photo, mask, spot, size, sure, why, is_soft):
    """`photo` and `mask` are cut to the thing's place, `spot`; the cut-out is as large as the whole photo."""
    whole = np.zeros((*size, 4), np.uint8)
    whole[spot] = edges.own_colors(photo, mask)
    made = whole.view(Cut)
    made.ok, made.sure, made.why, made.is_soft, made._of = True, sure, why, is_soft, (photo, mask, spot, size)
    return made


@dataclass
class Thing:
    box: tuple
    color: str
    sure: bool
    why: str
    part_of: int | None
    mask: np.ndarray = field(repr=False)


def _asked(tool, img, args):
    said, blocks = link.here().call(tool, args, [img])
    if not said['ok']:
        raise RuntimeError(f'cg.{tool} did not work: {said["why"]}')
    if 'noFinder' in said['value']:
        raise NoFinder(said['value']['noFinder'])
    height, width = img.shape[:2]
    return said['value'], [np.frombuffer(one, np.uint8).reshape(height, width).astype(np.float32) / 255 for one in blocks]


_said = set()


def _once(line):
    """What is so on this Mac whatever is cut out: a program hears it at its first cut."""
    if line and line not in _said:
        _said.add(line)
        print(f'cg.cutout: {line}')


def _words(words):
    if words is not None and (not isinstance(words, str) or not words.strip() or len(words) > MOST_WORDS):
        raise WrongCall(f'words are a short text such as "the mug", not {words!r}.')
    return words.strip() if words else None


@told
def find(img, words=None):
    """cg.find(img, words=None) -> what stands out, likeliest first; each has .box, .mask, .color, .sure. With words it needs a finder by words.

    cg.find(img, "the mug") -> the mugs, or cg.NoFinder: few Macs find by words. What is not there gives an empty list; cg.cutout(img, "the mug") raises cg.NothingFound then, and cg.NoFinder too.
    .box is (x0, y0, x1, y1), .mask float 0 to 1, as large as the picture. .part_of is the number in this list of the thing it is a part of, and there is .why.
    Where .sure is False, look before you act: cg.show(img, over=thing.mask)."""
    value, masks = _asked('find', picture(img), {'words': _words(words)})
    if words and not value['things']:
        print(f'cg.find: nothing in the picture was found as "{words}". If you see it there, call it by a plainer word.')
    elif not value['things'] and value.get('why'):
        print(f'cg.find: nothing was found. {value["why"]} So that does not say that nothing stands there.')
    return [Thing(tuple(one['box']), one['color'], one['sure'], one['why'], one['partOf'], mask) for one, mask in zip(value['things'], masks)]


@told
def cutout(img, words=None, box=None, mask=None):
    """cg.cutout(img, words=None, box=None, mask=None) -> the thing on clear ground, as large as img, with .mask, .box and .sure. box goes round all of the thing; mask is one of your own.
    .is_soft: a soft edge, as of fur or hair; then .soft is a second cut-out with a finer rim, not always the better: look at both.

    It is a picture (height, width, 4), RGBA, uint8, the old ground's color taken out of its rim. cg.cutout(img) takes what stands out, cg.cutout(img, box=(x0, y0, x1, y1)) the thing in that place.
    cg.lay(cut, ground) lays it on a new ground. cut.mask is float 0 to 1, and whatever asks for a mask takes the cut-out, too.
    Where two networks of this Mac drew its edge hair by hair, .is_drawn is True: no finer one is to be had, and .soft is the same cut-out.
    It has .ok and .why. Where .ok or .sure is False, look before you act: cg.show(img, over=cut, at=cut.box)."""
    return said_if_soft(cut_out(img, words, box, mask))


def said_if_soft(made):
    """For whoever gets the cut in hand. Of one whose edge the networks drew no finer rim is to be had."""
    if made.is_soft and not made.is_drawn:
        print(f'cg.cutout: {edges.soft_share(made._of[1]):.0%} of the edge is soft, as at fur or hair or where the cut-out was in doubt. .soft has a finer rim: look at both.')
    return made


def cut_out(img, words=None, box=None, mask=None):
    """cg.cutout for another tool, whose program never sees this cut and can look at no finer rim of it."""
    img = picture(img)
    size = img.shape[:2]
    if mask is not None:
        if words is not None:
            raise WrongCall('a mask says already what the thing is, so it goes without words: cg.cutout(img, mask=mask).')
        whole, sure, why, anew = held(mask, size), True, '', {}
        if box is not None:
            # A box round all of the mask says the same once more. One that leaves a part of it out could mean two things.
            x0, y0, x1, y1 = place(box, size)
            inside = np.zeros_like(whole)
            inside[y0:y1, x0:x1] = whole[y0:y1, x0:x1]
            if ((whole >= 0.5) & (inside < 0.5)).any():
                raise WrongCall(f'the mask reaches to {edges.box_of(whole)}, out of the box {(x0, y0, x1, y1)}. For all of the mask leave the box out: cg.cutout(img, mask=mask). '
                                f'For its part in the box alone: part = np.zeros_like(mask); part[{y0}:{y1}, {x0}:{x1}] = mask[{y0}:{y1}, {x0}:{x1}]; cg.cutout(img, mask=part).')
    else:
        box = None if box is None else place(box, size)
        value, masks = _asked('cutout', img, {'words': _words(words), 'box': box})
        _once(value.get('lacks'))
        if not masks:
            raise NothingFound(value['why'])
        whole, sure, why, anew = masks[0], value['sure'], value['why'], value.get('anew') or {}
    if not edges.box_of(whole):
        raise NothingFound('The mask is empty: no pixel of it is half covered or more.')
    is_ours = mask is None or is_own_mask(whole)
    edge = finer(img, whole, not is_ours, anew.get('isSettled', False), said=why, is_given=mask is not None)
    if anew and (edge.is_drawn or edge.is_unseen):
        said, still = anew['seenAlike' if edge.is_same else 'redrawn'], [one for one in edge.still if one in why]
        sure, why = said['sure'] and not still, ' '.join([*still, said['why']]).strip()
    return cut_along(img, edge, sure, why, mask is None, is_ours, words is not None, box)


def cut_along(img, edge, sure, why, is_found, is_ours, is_named=True, box=None):
    """The cut-out of `img` with a mask that is through the last step, looked over by its own checks. `is_found`: this call found the thing. `is_ours`: no program drew the mask. `is_named`: somebody said
    what it is, and if not, `box` is where it was looked for."""
    size, whole = img.shape[:2], edge.mask
    spot = edges.around(whole)
    photo, part = img[spot].copy(), np.array(whole[spot])
    soft = edges.soft_share(part)
    made = _cut(photo, part, spot, size, sure, why, soft >= edges.SOFT_SHARE)
    made._photo, made.is_drawn = img, edge.is_drawn
    remember_cut(made, made._of, img)
    # A mask of one's own may end where the photo shows no edge, and a thing may be cut off by the photo and still be laid rightly.
    stands = check.whole(img, whole)
    doubts = selfcheck.doubts_of('whole', stands, False, lambda one: one.kind != 'aside')
    if not edge.is_same:
        # Two that looked by themselves and drew one line: that is where it ends, also where the photo shows no step.
        doubts = selfcheck.rim(img, whole, is_ours) + doubts
    if is_found:
        remember_mask(whole)
        missing = [check.parts(img, whole)]
        if not is_named:
            # Beside a thing that was named anything else may lie.
            missing.append(check.apart(img, whole, box))
        # One warning in fifteen is false, so it is something to look at and never a fault that is certain.
        doubts = [doubt for one in missing for doubt in selfcheck.doubts_of('parts', one, False)] + doubts
    made._has_good_rim = not any(one.check == 'rim' for one in doubts)
    if made._has_good_rim:
        # Not before its rim was checked, or it would vouch for itself there.
        remember(made)
    if doubts:
        made.ok, made.why = False, selfcheck.said(doubts, why)
        selfcheck.tell('cutout', doubts, img, made)
        print(f'cg.cutout: {selfcheck.said(doubts)}')
    if not made.sure:
        selfcheck.heard.append(('cutout', why or 'the cut-out is not sure'))
        print(f'cg.cutout is not sure: {why}')
    for one in stands.faults:
        # No fault of the cut-out, but whoever gives it a shadow has to know.
        if one.kind == 'aside':
            made.why = f'{made.why} {one.why}'.strip()
            print(f'cg.cutout: {one.why}')
    if edge.why and (edge.is_passing or made.is_soft):
        made.why = f'{made.why} {edge.why}'.strip()
        print(f'cg.cutout: {edge.why}')
    return made
