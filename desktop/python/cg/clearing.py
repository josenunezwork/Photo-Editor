"""Something taken away, and its place filled."""
from .asked import asked, made, packed, picture_of
from .pictures import picture
from .told import WrongCall, told


@told
def clear(img, mask, shadow=True):
    """cg.clear(img, mask) -> the picture without the thing in the mask and without its soft shadow: the ground beside it goes on there,
    with its light and grain. The mask holds all of the thing. With shadow=False nothing changes farther than 4 pixels from the mask,
    for letters, a logo or a mark, or where the mask holds the shadow, too. The result has .ok and .why: .ok is False where the kit
    has no clean way, as on an uneven ground (boards, a pattern), and only filled the place softly.
    There take cv2.inpaint, or lay a patch of the ground over it."""
    img = picture(img)
    if not isinstance(shadow, bool):
        raise WrongCall(f'shadow must be True or False, not {shadow!r}.')
    height, width = img.shape[:2]
    value, (block,) = asked('clear', {'shadow': shadow}, [img, packed(mask, (height, width))])
    return made(picture_of(block, width, height), value['ok'], value['why'], 'clear')
