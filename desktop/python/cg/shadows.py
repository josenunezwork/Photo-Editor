"""Shadows, and a thing with its shadow on a new ground."""
import numpy as np

from .asked import asked, color_of, number, number_or_none, packed, picture_of, spot
from .pictures import picture
from .seeing import NothingFound
from .told import WrongCall, told

KINDS = ('own', 'contact', 'floor', 'wall')


@told
def shadow(img, mask, kind='own', ground=None, at=(0, 0), to_right=None, softer=1, strength=None):
    """cg.shadow(img, mask) -> the shadow of what the mask holds as a layer: black, see-through, as large as img. With ground=a color or a
    picture -> the finished picture: ground, shadow, thing; at=(x, y): where the upper left corner of img comes to lie on it.
    kind: "own", the one it has in the photo; "contact", only where it touches the ground; "floor" or "wall", a new cast one.
    For those two: to_right -2 to 2, below 0 it falls to the left; softer 0.1 to 10 (floor). strength 0 to 1, not for "own".
    Where the photo shows no clean shadow, "own" raises cg.NothingFound: take "floor"."""
    img = picture(img)
    if kind not in KINDS:
        raise WrongCall(f'kind must be one of {", ".join(KINDS)}, not {kind!r}.')
    if (to_right is not None and kind not in ('floor', 'wall')) or (strength is not None and kind == 'own') or (softer != 1 and kind != 'floor'):
        raise WrongCall(f'to_right goes with "floor" and "wall", softer with "floor", strength with all but "own"; this is "{kind}".')
    at = spot(at)
    if ground is None and at != [0, 0]:
        raise WrongCall('at goes with ground. A layer is moved by where it is laid: doc.add(layer, "Shadow", at=(x, y)).')
    height, width = img.shape[:2]
    pictures, under = [img, packed(mask, (height, width))], None
    if isinstance(ground, np.ndarray) and ground.ndim == 3:
        ground = picture(ground, 'ground')
        pictures.append(ground)
        under, (high, wide) = 'picture', ground.shape[:2]
    else:
        under, high, wide = None if ground is None else color_of(ground, 'ground'), height, width
    args = {'kind': kind, 'ground': under, 'at': at, 'toRight': number_or_none(to_right, -2, 2, 'to_right'), 'softer': number(softer, 0.1, 10, 'softer'), 'strength': number_or_none(strength, 0, 1, 'strength')}
    value, blocks = asked('shadow', args, pictures)
    if not blocks:
        raise NothingFound(value['why'])
    return picture_of(blocks[0], wide, high)
