"""Something taken away, and its place filled."""
from . import edges, selfcheck
from .asked import asked, made, packed, picture_of
from .pictures import mask as held
from .pictures import picture
from .told import WrongCall, told


@told
def clear(img, mask, shadow=True):
    """The mask holds all of the thing, and its mirror image or cast shadow where it throws one.
    cg.clear(img, mask) -> the picture without the thing in the mask and without its soft shadow: the ground beside it goes on there,
    with its light, lines and grain, also over boards or a pattern. With shadow=False nothing changes farther than 4 pixels from the mask,
    for letters, a logo or a mark, or where the mask holds the shadow, too. The result has .ok and .why, which says how it was filled.
    Where .ok is False the place shows. Fill it yourself from the ground on both sides, each row from its own row, and look at it enlarged
    before you build on it: cg.show(out, at=place, zoom=3), cg.look(...). cv2.inpaint smears all that is larger than a speck."""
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
    why = selfcheck.said(doubts, value['why'])
    return made(out, value['ok'] and not doubts, f'{why} {SHOWS}' if doubts or value['shows'] else why, 'clear')


_FROM = 'Where .ok is False the place shows.'
SHOWS = _FROM + ' '.join(clear.__doc__.split()).partition(_FROM)[2]
"""What is printed is said in the very words of the help."""
