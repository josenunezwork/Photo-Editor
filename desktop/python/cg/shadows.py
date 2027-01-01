"""Shadows, and a thing that stands with its shadow on a new ground."""
from numbers import Real

import cv2
import numpy as np
from PIL import Image

from . import selfcheck
from .asked import asked, color_of, made, number, number_or_none, packed, spot
from .edges import box_of
from .laying import _mixed, lay
from .pictures import mask as held
from .pictures import picture
from .seeing import NothingFound, cutout
from .told import WrongCall, told

KINDS = ('own', 'contact', 'floor', 'wall')
ALL_ROUND = 8
"""Pixels of free room that a thing gets which fills its whole picture. A photo that ends at a foot hides it; a cut-out that was cropped does not."""
FADES = 0.05
"""Where its photo ends a shadow would end in a straight line, so it runs out over this share of the shorter side."""
ONE_SIDE = 0.35
"""From here on, of -1 to 1, the light comes from one side. Set on seven photos: six are at 0.7 or more."""


@told
def shadow(img, mask=None, kind=None, ground=None, at=None, scale=1, to_right=None, softer=1, strength=None):
    """cg.shadow(photo, cut, ground=page, at=(x, y), scale=0.5) -> the finished picture: the cut-out thing stands on that ground with a soft shadow, thrown as the light of its photo falls.
    This is the usual way to set a thing on a new ground; a shadow drawn by hand looks pasted. at and scale are those of cg.lay; ground is a picture or a color, and what comes back is the ground for the next thing.
    A cut-out that was turned, mirrored or already laid on a clear page goes in alone: cg.shadow(cut, ground=page).
    Without ground -> the shadow alone, as a layer: black, see-through, as large as img.
    Things that are lit from two sides never look like one photo: mirror one of them first, photo[:, ::-1] and cut[:, ::-1], unless words are on it. .why says from where the light comes; .ok and .why say what is wrong.
    kind: "floor" is the usual one; "wall" for what hangs; "contact", only where it touches the ground; "own", the very one in the photo, often faint, or cg.NothingFound is raised.
    to_right -2 to 2, below 0 it falls to the left; softer 0.1 to 10; strength 0 to 1, 0.72 is usual. Leave them out, and the light of the photo says it."""
    if kind is not None and kind not in KINDS:
        raise WrongCall(f'kind must be one of {", ".join(KINDS)}, not {kind!r}.')
    if (to_right is not None and kind in ('own', 'contact')) or (strength is not None and kind == 'own') or (softer != 1 and kind in ('own', 'contact', 'wall')):
        raise WrongCall(f'to_right goes with "floor" and "wall", softer with "floor", strength with all but "own"; this is "{kind}".')
    how = {'softer': number(softer, 0.1, 10, 'softer'), 'strength': number_or_none(strength, 0, 1, 'strength'), 'toRight': number_or_none(to_right, -2, 2, 'to_right')}
    given, img = img, picture(img)
    if mask is not None and ground is None and _is_whole(mask) and not _is_whole(img):
        # cg.shadow(cut, page), as cg.lay is called.
        mask, ground = None, mask
    if ground is None and (at is not None or scale != 1):
        raise WrongCall('at and scale go with ground. A layer is moved by where it is laid: doc.add(layer, "Shadow", at=(x, y)).')
    if isinstance(scale, bool) or not isinstance(scale, Real) or not 0 < scale <= 64:
        raise WrongCall(f'scale must be a number from 0 to 64, not {scale!r}.')
    if mask is None and _is_whole(img):
        raise WrongCall('nothing of this picture is see-through, so it is not told what throws the shadow. Give the cut-out, too: cg.shadow(photo, cg.cutout(photo), ground=page).')
    size, is_checked = img.shape[:2], mask is None or getattr(mask, 'is_soft', None) is not None
    cut, cover = (given, img[..., 3] / np.float32(255)) if mask is None else _cut_of(img, mask, size)
    box = box_of(cover)
    if not box:
        raise WrongCall('mask is empty: no pixel of it is half covered or more.')
    lit_before, ground = getattr(ground, 'lit_from', None), _ground_of(ground, size)
    if ground is not None and at is None and (scale != 1 or ground.shape[:2] != size):
        raise WrongCall('say at=(x, y), too: where on the ground the upper left corner of the thing comes to lie. Without it the thing stays where it stood in its photo, as large as it is there.')
    if at is not None and scale == 1 and ground.shape[:2] == size and not any(spot(at)):
        # Meant as “not moved”: nobody sets a thing into the very corner of a page on which it lies already.
        at = None
    dark, told_so = _dark(img, cover, kind, how)
    if dark is None and kind == 'own':
        raise NothingFound(told_so['why'])
    said, doubts, lit = [told_so['why']], [], _lit_from(told_so, how['toRight'])
    if dark is not None and lit_before and lit and lit != lit_before and to_right is None and kind != 'own':
        # On one ground all shadows fall to one side, whatever the photos had.
        dark, _ = _dark(img, cover, kind, how, turned=True)
        doubts.append(selfcheck.Doubt('light', f'The light on this thing comes from the {lit}, that on what stands on this ground already from the {lit_before}: they will not look like one photo. '
                                               'Mirror one of the two before it is laid, photo[:, ::-1] and cut[:, ::-1], unless words are on it.', None, {}))
    if ground is None:
        out, is_fine = _alone(dark, size), dark is not None
    else:
        corner = box[:2] if at is None else spot(at)
        out = lay(cut, ground if dark is None else _darkened(ground, dark, corner, box, float(scale)), at=corner, scale=scale)
        # What its photo cuts off at the foot is right where the new ground ends there, too.
        is_at_edge = corner[1] + (box[3] - box[1]) * scale >= ground.shape[0] - 1
        is_fine = bool(out.ok) and (dark is not None or is_at_edge)
        said = [out.why, '' if dark is None and is_at_edge else told_so['why'] if dark is not None else f'{told_so["why"]} Let it end at the lower edge of the new ground, too, or take another photo.']
        doubts += [] if is_checked else selfcheck.rim(img, cover, False)
    selfcheck.tell('shadow', doubts, img if ground is None or out.shape != ground.shape else ground, out)
    out = made(np.asarray(out), is_fine and not doubts, selfcheck.said(doubts, ' '.join(filter(None, said))), 'shadow')
    out.lit_from = lit_before or lit
    return out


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
    """Whether the photo was changed, as by a new color, since this was cut out of it. Then the cut-out has the old colors."""
    if getattr(cut, '_of', None) is None:
        return False
    photo, _, spot, _ = cut._of
    return not np.array_equal(photo[..., :3], img[spot][..., :3])


def _ground_of(ground, size):
    if ground is None:
        return None
    if isinstance(ground, Image.Image) or isinstance(ground, np.ndarray) and ground.ndim > 1:
        return picture(ground, 'ground')
    color = color_of(ground, 'ground')
    return np.dstack([np.full(size, int(color[n:n + 2], 16), np.uint8) for n in (1, 3, 5)] + [np.full(size, 255, np.uint8)])


def _dark(img, cover, kind, how, turned=False):
    """How dark the ground gets, 0 to 1, with its corner in the pixels of img, and what the tool says of the light; None for a thing without a foot in its photo."""
    height, width = cover.shape
    room = 0
    if not _is_whole(img) and min((one > 0.5).any() for one in (cover[0], cover[-1], cover[:, 0], cover[:, -1])):
        room = ALL_ROUND
        img, cover = np.pad(img, ((room, room), (room, room), (0, 0))), np.pad(cover, room)
        height, width = cover.shape
    value, blocks = asked('shadow', {'kind': kind or 'floor', 'turned': turned, **how}, [np.ascontiguousarray(img), packed(cover, (height, width))])
    if not blocks:
        return None, {'why': value['why'], 'toRight': 0, 'told': None}
    layer = np.frombuffer(blocks[0], np.uint8).reshape(value['height'], value['width']).astype(np.float32) / 255
    left, top = value['left'] - room, value['top'] - room
    if kind == 'own':
        _run_out(layer, left, top, height, width)
        return (layer, left, top), {**value, 'why': ''}
    side = 'left' if value['toRight'] > 0 else 'right'
    is_one_side = abs(value['toRight']) >= ONE_SIDE * 0.8
    if kind == 'contact' or how['toRight'] is not None:
        why = ''
    elif value['above'] > 0:
        why = 'In its photo the thing hangs above the ground, and so does it here.'
    elif is_one_side:
        why = f'The light comes from the {side}, as {"the shadow in the photo" if value["told"] == "shadow" else "the thing itself"} shows.'
    else:
        why = '' if value['told'] else 'Nothing shows from where the light comes, so the shadow lies right around the foot.'
    return (layer, left, top), {**value, 'why': why}


def _lit_from(told_so, asked_for):
    way = told_so['toRight'] if asked_for is None else asked_for
    return None if not way or abs(way) < ONE_SIDE * 0.8 else 'left' if way > 0 else 'right'


def _run_out(layer, left, top, height, width):
    """In place."""
    wide = max(1, round(FADES * min(height, width)))
    for axis, begin, size in ((1, left, width), (0, top, height)):
        at = np.arange(layer.shape[axis], dtype=np.float32) + begin + 0.5
        share = np.clip(np.minimum(at, size - at) / wide, 0, 1)
        layer *= share[None, :] if axis else share[:, None]


def _alone(dark, size):
    out = np.zeros((*size, 4), np.uint8)
    if dark is None:
        return out
    layer, left, top = dark[0].copy(), *dark[1:]
    y0, x0, y1, x1 = max(0, top), max(0, left), min(size[0], top + layer.shape[0]), min(size[1], left + layer.shape[1])
    if y1 > y0 and x1 > x0:
        _run_out(layer, left, top, *size)
        out[y0:y1, x0:x1, 3] = np.rint(layer[y0 - top:y1 - top, x0 - left:x1 - left] * 255)
    return out


def _darkened(ground, dark, corner, box, scale):
    layer, left, top = dark
    if scale != 1:
        layer = cv2.resize(layer, (max(1, round(layer.shape[1] * scale)), max(1, round(layer.shape[0] * scale))), interpolation=cv2.INTER_AREA if scale < 1 else cv2.INTER_LINEAR)
    x, y = corner[0] + round((left - box[0]) * scale), corner[1] + round((top - box[1]) * scale)
    y0, x0, y1, x1 = max(0, y), max(0, x), min(ground.shape[0], y + layer.shape[0]), min(ground.shape[1], x + layer.shape[1])
    if y1 <= y0 or x1 <= x0:
        return ground
    out, part = ground.copy(), layer[y0 - y:y1 - y, x0 - x:x1 - x]
    under = ground[y0:y1, x0:x1]
    if under[..., 3].min() < 255:
        out[y0:y1, x0:x1] = np.where(part[..., None] > 0, _mixed(np.dstack([np.zeros((*part.shape, 3), np.float32), part]), under.astype(np.float32) / 255), under)
        return out
    # Of a soft shadow on an even ground one would see the steps from one value to the next, and each color steps at another place: so all three are rounded by one fine grain.
    grain = np.random.default_rng(1).random(part.shape, np.float32)[..., None]
    out[y0:y1, x0:x1, :3] = np.where(part[..., None] > 0, np.minimum(255, np.floor(under[..., :3] * (1 - part[..., None]) + grain)), under[..., :3]).astype(np.uint8)
    return out
