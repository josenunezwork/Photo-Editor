"""Shadows, and a thing that stands with its shadow on a new ground."""
from numbers import Real

import cv2
import numpy as np
from PIL import Image

from . import lit_grounds, selfcheck
from .asked import asked, color_of, made, number, number_or_none, packed, spot
from .edges import box_of
from .known_cuts import is_cut_off
from .laying import _mixed, lay, say_if_round
from .pictures import mask as held
from .pictures import picture
from .seeing import NothingFound, cutout
from .told import WrongCall, told

KINDS = ('own', 'contact', 'floor', 'wall')
CHANGES = ('recolor', 'relight', 'match')
"""Tools that give a photo back in other colors, with its things where they were."""
ALL_ROUND = 8
"""Pixels of free room that a cut-out gets which was cropped at its foot. Only a photo that ends there hides the foot."""
SEEN = 1.5 / 255
"""Fainter than this nobody sees where it ends."""
SLOWLY = 8
"""Over so many heights of its thing a shadow dies out, for as dark as it still is where its picture ends. Half of that still shows an edge."""
ONE_SIDE = 0.35
"""From here on, of -1 to 1, the light comes from one side. Set on seven photos: six are at 0.7 or more."""
FALLS = {None: 0.8, 'floor': 0.8, 'wall': 0.3}
"""So far it falls to the side where others on its ground fall. The same as where the app reads it off a photo."""
SEEN_AS = {'floor': 'one of kind="floor"', 'contact': 'one of kind="contact"', 'floating': 'one below a thing that floats as in its photo, for it had no kind'}


@told
def shadow(img, mask=None, kind=None, ground=None, at=None, scale=1, to_right=None, softer=1, strength=None):
    """cg.shadow(img, cut, ground=ground, at=(x, y), scale=0.5) -> the finished picture: the cut-out thing stands on that ground, and its soft shadow falls as the light of its photo has it.
    The usual way to set a thing on a new ground: a shadow drawn by hand looks pasted. at and scale are those of cg.lay; ground is a picture or a color, and what comes back is the ground for the next thing.
    img is the photo that the thing stands in. What cg.cutout gave remembers it: cg.shadow(cut, ground=ground) is enough. A cut-out that was turned, mirrored or laid on a clear page goes in alone, too.
    Several things: a call for each, on what the last one gave, and the same kind for all. One call with a clear page on which they all lie does as well, unless one touches another: two that touch count as one thing.
    Each shadow begins at the foot of its own thing. On what cg.shadow gave all fall to one side, also when more was laid or written on it since. Of another ground it does not know the light, and .why says so.
    Two things that are lit from two sides never look like one photo: mirror one first, photo[:, ::-1] and cut[:, ::-1], unless words are on it. .ok and .why say it, and .why from where the light comes.
    Without ground -> the shadow alone, as a layer: black, see-through, as large as img. Layers do not know of each other: give those of one file the same to_right.
    kind: "floor"; "wall" for what hangs on one; "contact", only where it touches the ground; "own", the one in the photo, often faint, or cg.NothingFound is raised. Without a kind it is "floor", but what floats in its photo floats here, too, while it is alone.
    to_right -2 to 2, below 0 to the left; softer 0.1 to 10; strength 0 to 1, usually 0.72. Left out, they follow the photo."""
    if kind is not None and kind not in KINDS:
        raise WrongCall(f'kind must be one of {", ".join(KINDS)}, not {kind!r}.')
    if (to_right is not None and kind in ('own', 'contact')) or (strength is not None and kind == 'own') or (softer != 1 and kind in ('own', 'contact', 'wall')):
        raise WrongCall(f'to_right goes with "floor" and "wall", softer with "floor", strength with all but "own"; this is "{kind}".')
    how = {'softer': number(softer, 0.1, 10, 'softer'), 'strength': number_or_none(strength, 0, 1, 'strength'), 'toRight': number_or_none(to_right, -2, 2, 'to_right')}
    given, img = img, picture(img)
    if mask is not None and ground is None and _is_whole(mask) and not _is_whole(img):
        # cg.shadow(cut, page), as cg.lay is called.
        mask, ground = None, mask
    unclear, from_cut = None, ''
    if mask is not None and isinstance(mask, (np.ndarray, Image.Image)) and ground is not None:
        if picture_size(mask) != img.shape[:2]:
            given, img, mask = _of_other_size(given, img, mask, ground)
        elif _is_the_ground(given, img, ground):
            # Who gives the ground itself as the photo has the thing in the cut-out, and not in there.
            if not _has_pixels(mask):
                unclear = 'This mask says where the thing is and not what it looks like, and img is the ground itself, so the ground’s own colors were laid. Give the cut-out, which has its colors: cg.shadow(cut, ground=ground, at=(x, y)).'
            elif getattr(given, 'by', None) in CHANGES or _is_changed_photo(img, mask):
                unclear = 'img is the ground itself, and it may be the photo of this thing in other colors, so the thing was taken as img shows it. If it is that, cut the thing out of it: cg.shadow(cg.cutout(img, mask=cut.mask), ground=img). If it is a page for the thing, give the cut-out alone: cg.shadow(cut, ground=ground, at=(x, y)).'
            else:
                photo = getattr(mask, '_photo', None)
                from_cut = '' if photo is not None and np.array_equal(photo, img) else 'img is the ground itself, so the thing has the colors of its cut-out.'
                given, img, mask = mask, picture(mask), None
    if ground is None and (at is not None or scale != 1):
        raise WrongCall('at and scale go with ground. For the finished picture say on what the thing stands, a color or a picture: cg.shadow(img, mask=cut, ground="#dde6ec", at=(x, y), scale=0.5). '
                        'For the shadow alone leave both out: layer = cg.shadow(img, mask=cut). A layer is moved by where it is laid: doc.add(layer, "Shadow", at=(x, y)).')
    if isinstance(scale, bool) or not isinstance(scale, Real) or not 0 < scale <= 64:
        raise WrongCall(f'scale must be a number from 0 to 64, not {scale!r}.')
    if mask is None and _is_whole(img):
        raise WrongCall('nothing of this picture is see-through, so it is not told what throws the shadow. Give the cut-out, too: cg.shadow(photo, cg.cutout(photo), ground=page).')
    size, is_checked = img.shape[:2], getattr(given if mask is None else mask, 'is_soft', None) is not None
    cut, cover = (given, img[..., 3] / np.float32(255)) if mask is None else _cut_of(img, mask, size)
    box = box_of(cover)
    if not box:
        raise WrongCall('mask is empty: no pixel of it is half covered or more.')
    ground = _ground_of(ground, size)
    known = None if ground is None else lit_grounds.of(ground)
    lit_before, was_seen, before = (known.lit_from, known.is_seen, known.holds) if known else (None, False, None)
    if ground is not None and at is None and (scale != 1 or ground.shape[:2] != size):
        raise WrongCall('say at=(x, y), too: where on the ground the upper left corner of the thing comes to lie. Without it the thing stays where it stood in its photo, as large as it is there.')
    if at is not None:
        say_if_round('shadow', cut, box)
    if at is not None and scale == 1 and ground.shape[:2] == size and not any(spot(at)):
        # Meant as “not moved”: nobody sets a thing into the very corner of a page on which it lies already.
        at = None
    # Alone a thing may float as in its photo; beside others it stands as they do, or the picture has two kinds of shadow.
    kind = 'contact' if kind is None and before == 'contact' else kind
    photo, how['stands'] = _photo_of(given, img, mask), kind == 'floor' or before == 'floor'
    dark, told_so = _dark(photo, cover, box, kind, how)
    if dark is None and kind == 'own':
        raise NothingFound(told_so['why'])
    # Two-colored things can look lit from a side. Only what the photos show by their shadows is certain.
    said, doubts, lit, is_seen = [told_so['why']], [], _lit_from(told_so, how['toRight']), told_so['told'] == 'shadow'
    if dark is not None and lit_before and lit != lit_before and to_right is None:
        if kind in FALLS:
            # On one ground all shadows fall to one side, whatever the photos had.
            dark, _ = _dark(photo, cover, box, kind, {**how, 'toRight': FALLS[kind] * (1 if lit_before == 'left' else -1)})
        if lit:
            doubts.append(selfcheck.Doubt('light', f'The light on this thing comes from the {lit}, that on what stands on this ground already from the {lit_before}: they will not look like one photo. '
                                                   'Mirror one of the two before it is laid, photo[:, ::-1] and cut[:, ::-1], unless words are on it.', None, {}, was_seen and is_seen))
    if told_so.get('isSplit') and to_right is None:
        doubts.append(selfcheck.Doubt('light', f'Most of what one sees of these things is lit from the {lit}, and one of them from the other side: they will not look like one photo. '
                                               'Mirror that one before they are laid together, photo[:, ::-1] and cut[:, ::-1], unless words are on it.', None, {}, False))
    laid = None if dark is None or kind in ('own', 'wall') else 'floating' if told_so['floats'] else kind or 'floor'
    if before and laid and laid != before:
        doubts.append(selfcheck.Doubt('light', f'Two kinds of shadow lie on this ground, {SEEN_AS[before]} and {SEEN_AS[laid]}: give all its things the same kind.', None, {}, False))
    if ground is None:
        out, is_fine = _alone(dark, size), dark is not None
        falls = lit if kind != 'contact' and dark is not None else None
        one_before = lit_grounds.side_of_layer_before(falls)
        if falls and one_before and one_before != falls:
            said.append(f'The layer taken before this one falls to the {_far_from(one_before)}, this one to the {_far_from(falls)}: where both go into one file, give them the same to_right.')
    else:
        corner = box[:2] if at is None else spot(at)
        shaded, place = (ground, None) if dark is None else _darkened(ground, dark, corner, box, float(scale))
        out = lay(cut, shaded, at=corner, scale=scale)
        # What its photo cuts off at the foot is right where the new ground ends there, too.
        is_at_edge = corner[1] + (box[3] - box[1]) * scale >= ground.shape[0] - 1
        is_fine = bool(out.ok) and (dark is not None or is_at_edge)
        said = [from_cut, out.why, '' if dark is None and is_at_edge else told_so['why'] if dark is not None else f'{told_so["why"]} Let it end at the lower edge of the new ground, too, or take another photo.']
        doubts += [] if is_checked else selfcheck.rim(img, cover, False)
        if unclear:
            doubts.insert(0, selfcheck.Doubt('thing', unclear, None, {}))
        elif mask is not None and _vanished(out, ground, cover, box, corner, scale):
            doubts.insert(0, selfcheck.Doubt('thing', 'The thing is not to be seen on this ground: what was laid there has the ground’s own even color. img is the photo that the thing was cut out of; what cg.cutout gave goes in alone: cg.shadow(cut, ground=ground, at=(x, y)).', None, {}))
        now = lit_grounds.Ground(lit_before, was_seen, before or laid) if lit_before else lit_grounds.Ground(lit, is_seen, before or laid)
        if place:
            lit_grounds.remember(ground, shaded, np.asarray(out), place, now)
        if known is None and now.lit_from and kind != 'contact' and not lit_grounds.is_plain(ground):
            said.append(f'The light of the ground itself is not known: look whether other shadows on it fall to the {_far_from(now.lit_from)}, too, or say to_right.')
    selfcheck.tell('shadow', doubts, img if ground is None or out.shape != ground.shape else ground, out)
    return made(np.asarray(out), is_fine and not doubts, selfcheck.said(doubts, ' '.join(filter(None, said))), 'shadow')


def picture_size(value):
    return value.shape[:2] if isinstance(value, np.ndarray) else value.size[::-1]


def _is_the_ground(given, img, ground):
    return isinstance(ground, (np.ndarray, Image.Image)) and (ground is given or np.array_equal(picture(ground, 'ground'), img))


def _is_changed_photo(img, cut):
    """Whether this is the photo of the cut-out, pixel for pixel, but for the thing itself."""
    photo = getattr(cut, '_photo', None)
    if photo is None or photo.shape != img.shape or np.array_equal(photo, img):
        return False
    around = np.asarray(cut)[..., 3] == 0
    return bool(around.any()) and np.array_equal(photo[around], img[around])


def _has_pixels(mask):
    """A cut-out, and not only where one is."""
    return (isinstance(mask, Image.Image) and 'A' in mask.mode or isinstance(mask, np.ndarray) and mask.ndim == 3 and mask.shape[2] == 4) and not _is_whole(mask)


def _vanished(out, ground, cover, box, corner, scale):
    """Whether where the thing was laid there is nothing but even ground."""
    part = (cover[box[1]:box[3], box[0]:box[2]] > 0.98).astype(np.uint8)
    part = cv2.resize(part, (max(1, round(part.shape[1] * scale)), max(1, round(part.shape[0] * scale))), interpolation=cv2.INTER_NEAREST)
    x, y = corner
    y0, x0, y1, x1 = max(0, y), max(0, x), min(out.shape[0], y + part.shape[0]), min(out.shape[1], x + part.shape[1])
    inside = part[y0 - y:y1 - y, x0 - x:x1 - x] > 0
    now, was = (np.asarray(of)[y0:y1, x0:x1, :3].astype(np.int16)[inside] for of in (out, ground))
    return len(now) > 0 and float((np.abs(now - was).max(-1) > 4).mean()) < 0.01 and float(now.std(0).max()) < 2


def _of_other_size(given, img, cut, ground):
    """A cut-out of another size than `img` was not cut out of it. Where `img` is the ground itself, only one thing can be meant: this cut-out, whose photo it knows, on that ground."""
    size, its = (f'{one[1]} wide and {one[0]} high' for one in (img.shape[:2], picture_size(cut)))
    if getattr(cut, 'by', None) == 'lay':
        raise WrongCall(f'img is {size}, the mask {its}: it is a page on which cg.lay put the thing already, at its place and in its size. So it goes in alone, without at and scale: cg.shadow(small, ground=ground). '
                        'Or the cut-out as cg.cutout gave it, with them: cg.shadow(cut, ground=ground, at=(x, y), scale=0.5).')
    if getattr(cut, '_photo', None) is None or not _is_the_ground(given, img, ground):
        raise WrongCall(f'mask must be as large as img, which is {size}; this is {its}. img is the photo that the thing was cut out of, and the new ground goes in as ground. '
                        'What cg.cutout gave remembers its photo and goes in alone: cg.shadow(cut, ground=ground, at=(x, y), scale=0.5).')
    return cut, picture(cut), None


def _is_whole(value):
    """A picture with nothing see-through."""
    if isinstance(value, Image.Image):
        return value.mode not in ('1', 'L', 'RGBA', 'LA', 'PA') or 'A' in value.mode and value.getchannel('A').getextrema()[0] == 255
    return isinstance(value, np.ndarray) and value.ndim == 3 and (value.shape[2] == 3 or value.shape[2] == 4 and value[..., 3].min() >= (255 if value.dtype.kind in 'ui' else 1))


def _cut_of(img, mask, size):
    """The thing with its own colors at its rim, and how much it covers."""
    cover = held(mask, size)
    is_picture = isinstance(mask, np.ndarray) and mask.ndim == 3 and mask.shape[2] == 4 or isinstance(mask, Image.Image) and mask.mode == 'RGBA'
    return (mask if is_picture and not _is_older(mask, img) else cutout(img, mask=cover)), cover


def _is_older(cut, img):
    """Whether the thing in the photo was changed, as by a new color, since this was cut out of it. Then the cut-out has the old colors."""
    if getattr(cut, '_of', None) is None:
        return False
    photo, _, spot, _ = cut._of
    inside = np.asarray(cut)[spot][..., 3] == 255
    return not np.array_equal(photo[inside][:, :3], img[spot][inside][:, :3])


def _photo_of(given, img, mask):
    """What tells of the light: for a cut-out that came alone the photo that it was cut from."""
    photo = getattr(given, '_photo', None) if mask is None or not _is_whole(img) else None
    return img if photo is None or photo.shape != img.shape else photo


def _ground_of(ground, size):
    if ground is None:
        return None
    if isinstance(ground, Image.Image) or isinstance(ground, np.ndarray) and ground.ndim > 1:
        return picture(ground, 'ground')
    color = color_of(ground, 'ground')
    return np.dstack([np.full(size, int(color[n:n + 2], 16), np.uint8) for n in (1, 3, 5)] + [np.full(size, 255, np.uint8)])


def _dark(img, cover, box, kind, how):
    """How dark the ground gets, 0 to 1, with its corner in the pixels of img and from where to where the thing stands there, and what the tool says of the light; None for a thing without a foot in its photo."""
    height, width = cover.shape
    room = 0
    if (cover[-1] > 0.5).any() and not _is_whole(img) and not is_cut_off(img):
        room = ALL_ROUND
        img, cover = np.pad(img, ((room, room), (room, room), (0, 0))), np.pad(cover, room)
        height, width = cover.shape
    value, blocks = asked('shadow', {'kind': kind or 'floor', **how}, [np.ascontiguousarray(img), packed(cover, (height, width))])
    if not blocks:
        return None, {'why': value['why'], 'toRight': 0, 'told': None}
    layer = np.frombuffer(blocks[0], np.uint8).reshape(value['height'], value['width']).astype(np.float32) / 255
    first, last = (at - room for at in value['foot']) if value['foot'] else (box[0], box[2])
    dark = layer, value['left'] - room, value['top'] - room, (first, box[1], last, box[3])
    if kind == 'own':
        # Past the end of its photo nobody knows it, wherever it is laid.
        return _inside(*dark, (height, width)), {**value, 'why': '', 'floats': False}
    side = 'left' if value['toRight'] > 0 else 'right'
    is_one_side, floats = abs(value['toRight']) >= ONE_SIDE * 0.8, value['above'] > 0 and not how['stands']
    if kind == 'contact' or how['toRight'] is not None:
        why = ''
    elif floats:
        why = 'In its photo the thing floats above the ground, and so does it here. With kind="floor" its shadow begins at its foot.'
    elif is_one_side:
        why = f'The light comes from the {side}, as {"the shadow in the photo" if value["told"] == "shadow" else "the thing itself"} shows.'
    else:
        why = '' if value['told'] else 'Nothing shows from where the light comes, so the shadow lies right around the foot.'
    return dark, {**value, 'why': why, 'floats': floats}


def lit_in_photo(img, cover):
    """From where the light comes in a photo, 'left', 'right' or None, and whether a shadow shows it or only the thing itself."""
    _, told_so = _dark(img, cover, box_of(cover), 'floor', {'softer': 1, 'strength': None, 'toRight': None, 'stands': True})
    return _lit_from(told_so, None), told_so['told'] == 'shadow'


def _lit_from(told_so, asked_for):
    way = told_so['toRight'] if asked_for is None else asked_for
    return None if not way or abs(way) < ONE_SIDE * 0.8 else 'left' if way > 0 else 'right'


def _far_from(side):
    return 'left' if side == 'right' else 'right'


def _inside(layer, left, top, stands, size):
    """What of a shadow lies in a picture of this size, and its corner there. Where it would go on past the border it gets fainter from far in and has died out when the picture ends:
    else one sees a line there as soon as the picture lies on a larger page. It begins no farther in than where the thing stands, or that would float."""
    x, y = max(0, left), max(0, top)
    part = layer[y - top:max(0, size[0] - top), x - left:max(0, size[1] - left)]
    if not part.size:
        return None
    for axis, rooms in ((1, (stands[0] - x, x + part.shape[1] - stands[2])), (0, (stands[1] - y, y + part.shape[0] - stands[3]))):
        for end, room in zip((0, -1), rooms):
            dark = float(part.take(end, axis).max())
            if dark > SEEN and room > 0:
                share = np.clip((np.arange(part.shape[axis], dtype=np.float32) + 0.5) / min(room, max(1, SLOWLY * dark * (stands[3] - stands[1]))), 0, 1)
                share = (share * share * (3 - 2 * share))[::-1 if end else 1]
                part = part * (share if axis else share[:, None])
    return part, x, y, stands


def _alone(dark, size):
    """As large as what came in."""
    out = np.zeros((*size, 4), np.uint8)
    lies = dark and _inside(*dark, size)
    if lies:
        part, x, y, _ = lies
        out[y:y + part.shape[0], x:x + part.shape[1], 3] = np.rint(part * 255)
    return out


def _darkened(ground, dark, corner, box, scale):
    """And in what place of it the shadow lies."""
    layer, left, top, stands = dark
    if scale != 1:
        layer = cv2.resize(layer, (max(1, round(layer.shape[1] * scale)), max(1, round(layer.shape[0] * scale))), interpolation=cv2.INTER_AREA if scale < 1 else cv2.INTER_LINEAR)
    lies = _inside(layer, corner[0] + round((left - box[0]) * scale), corner[1] + round((top - box[1]) * scale), [corner[n % 2] + (at - box[n % 2]) * scale for n, at in enumerate(stands)], ground.shape[:2])
    if lies is None:
        return ground, None
    part, x0, y0, _ = lies
    y1, x1 = y0 + part.shape[0], x0 + part.shape[1]
    out, under = ground.copy(), ground[y0:y1, x0:x1]
    if under[..., 3].min() < 255:
        out[y0:y1, x0:x1] = np.where(part[..., None] > 0, _mixed(np.dstack([np.zeros((*part.shape, 3), np.float32), part]), under.astype(np.float32) / 255), under)
        return out, (x0, y0, x1, y1)
    # Of a soft shadow on an even ground one would see the steps from one value to the next, and each color steps at another place: so all three are rounded by one fine grain.
    grain = np.random.default_rng(1).random(part.shape, np.float32)[..., None]
    out[y0:y1, x0:x1, :3] = np.where(part[..., None] > 0, np.minimum(255, np.floor(under[..., :3] * (1 - part[..., None]) + grain)), under[..., :3]).astype(np.uint8)
    return out, (x0, y0, x1, y1)
