"""Shadows, and a thing with its shadow on a new ground."""
import numpy as np
from PIL import Image

from . import selfcheck
from .asked import asked, color_of, made, number, number_or_none, packed, picture_of, spot
from .laying import lay
from .pictures import mask as held
from .pictures import picture
from .seeing import NothingFound, cutout
from .told import WrongCall, told

KINDS = ('own', 'contact', 'floor', 'wall')


@told
def shadow(img, mask, kind=None, ground=None, at=(0, 0), to_right=None, softer=1, strength=None):
    """cg.shadow(img, cut) -> the shadow of the cut-out thing, or of what a mask holds, as a layer: black, see-through, as large as img. With ground=a color or a
    picture -> the finished picture: ground, shadow, thing; at=(x, y): where the upper left corner of img comes to lie on it.
    Without kind it is the one that the thing has in the photo, and where the photo shows no clean one, a soft cast one; .why says which. The result has .ok, too.
    kind: "own", the one in the photo, or cg.NothingFound is raised; "contact", only where it touches the ground; "floor" or "wall", a new cast one.
    For those two: to_right -2 to 2, below 0 it falls to the left; softer 0.1 to 10 (floor). strength 0 to 1, not for "own"."""
    img = picture(img)
    if kind is not None and kind not in KINDS:
        raise WrongCall(f'kind must be one of {", ".join(KINDS)}, not {kind!r}.')
    is_shaped = to_right is not None or strength is not None or softer != 1
    ways = [kind] if kind else ['floor'] if is_shaped else ['own', 'floor']
    if kind and ((to_right is not None and kind not in ('floor', 'wall')) or (strength is not None and kind == 'own') or (softer != 1 and kind != 'floor')):
        raise WrongCall(f'to_right goes with "floor" and "wall", softer with "floor", strength with all but "own"; this is "{kind}".')
    at = spot(at)
    if ground is None and at != [0, 0]:
        raise WrongCall('at goes with ground. A layer is moved by where it is laid: doc.add(layer, "Shadow", at=(x, y)).')
    height, width = img.shape[:2]
    is_checked, mask = getattr(mask, 'is_soft', None) is not None, held(mask, (height, width))
    pictures, under = [img, packed(mask, (height, width))], None
    if isinstance(ground, Image.Image) or isinstance(ground, np.ndarray) and ground.ndim > 1:
        ground = picture(ground, 'ground')
        pictures.append(ground)
        under, (high, wide) = 'picture', ground.shape[:2]
    else:
        under, high, wide = None if ground is None else color_of(ground, 'ground'), height, width
    args = {'ground': under, 'at': at, 'toRight': number_or_none(to_right, -2, 2, 'to_right'), 'softer': number(softer, 0.1, 10, 'softer'), 'strength': number_or_none(strength, 0, 1, 'strength')}
    why, blocks = [], []
    for way in ways:
        value, blocks = asked('shadow', {'kind': way, **args}, pictures)
        if blocks:
            break
        why.append(value['why'])
    if not blocks and kind:
        raise NothingFound(why[0])
    doubts = [] if ground is None or is_checked else selfcheck.rim(img, mask, False)
    if blocks:
        out = picture_of(blocks[0], wide, high)
        told_so = '' if kind else 'It is the shadow that the thing has in the photo.' if way == 'own' else 'It is a new soft shadow, cast on a floor.'
    else:
        out = _without(img, mask, ground, under, at, (high, wide))
        told_so = 'It has no shadow.'
    selfcheck.tell('shadow', doubts, img if out.shape == img.shape else out, out)
    return made(out, bool(blocks) and not doubts, selfcheck.said(doubts, ' '.join(dict.fromkeys([*why, told_so])).strip()), 'shadow')


def _without(img, mask, ground, under, at, size):
    """Neither way gave one, as where the photo ends at the foot of the thing: the same picture, or the empty layer."""
    if ground is None:
        return np.zeros((*size, 4), np.uint8)
    if not isinstance(under, str) or under != 'picture':
        ground = np.full((*size, 4), 255, np.uint8)
        ground[..., :3] = [int(under[n:n + 2], 16) for n in (1, 3, 5)]
    cut = cutout(img, mask=mask)
    return np.array(lay(cut, ground, at=(cut.box[0] + at[0], cut.box[1] + at[1])))
