"""Something taken away, and its place filled."""
from . import edges, selfcheck
from .asked import asked, made, packed, picture_of
from .pictures import mask as held
from .pictures import picture
from .told import WrongCall, told


@told
def clear(img, mask, shadow=True):
    """cg.clear(img, mask) -> the picture without the thing in the mask and without its soft shadow: the ground beside it goes on there,
    with its light and grain. The mask holds all of the thing. With shadow=False nothing changes farther than 4 pixels from the mask,
    for letters, a logo or a mark, or where the mask holds the shadow, too. The result has .ok and .why: .ok is False where a piece,
    a patch or a smear is left, or the ground is uneven (boards, a pattern) and the place was only filled softly.
    There take cv2.inpaint, or lay a patch of the ground over it."""
    img = picture(img)
    if not isinstance(shadow, bool):
        raise WrongCall(f'shadow must be True or False, not {shadow!r}.')
    height, width = img.shape[:2]
    mask = held(mask, (height, width))
    value, (block,) = asked('clear', {'shadow': shadow}, [img, packed(mask, (height, width))])
    out = picture_of(block, width, height)
    doubts = selfcheck.cleared(img, out, mask)
    own = [] if value['ok'] else [selfcheck.Doubt('way', value['why'], edges.box_of(mask), {})]
    selfcheck.tell('clear', doubts or own, img, out)
    return made(out, value['ok'] and not doubts, selfcheck.said(doubts, value['why']), 'clear')
