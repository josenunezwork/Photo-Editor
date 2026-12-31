"""Color and light: a part in a new color, and one picture in the light of another."""
from .asked import asked, color_of, made, number, number_or_none, packed, picture_of
from .pictures import picture, place
from .told import WrongCall, told


@told
def recolor(img, mask, color, around=False):
    """cg.recolor(img, mask, "#1f3a8a") -> the picture with what the mask holds in that color.
    Light, folds and shine stay, and a print of another color on it. color: "#rrggbb", a name, or (red, green, blue).
    Leave out of the mask what is to keep its color. Outside the mask nothing changes;
    around=True lets the colored light follow, too, that the thing throws on the ground beside it."""
    img, color = picture(img), color_of(color)
    if not isinstance(around, bool):
        raise WrongCall(f'around must be True or False, not {around!r}.')
    height, width = img.shape[:2]
    _, (block,) = asked('recolor', {'color': color, 'around': around}, [img, packed(mask, (height, width))])
    return picture_of(block, width, height)


@told
def match(img, like, thing=None, light=1, color=1):
    """cg.match(img, like) -> img in the light and the tint of the picture like. light and color: how much of it, 0 none, 1 as it is.
    With thing=mask of what stands in img, that keeps its own colors, and the plain ground of like comes behind it, with its shadow.
    The result has .ok and .why: what could only be brought near."""
    img, like = picture(img), picture(like, 'like')
    if img.shape == like.shape and (img == like).all():
        raise WrongCall('img and like are the same picture.')
    height, width = img.shape[:2]
    args = {'light': number(light, 0, 4, 'light'), 'color': number(color, 0, 4, 'color'), 'thing': thing is not None}
    value, (block,) = asked('match', args, [img, like, *([] if thing is None else [packed(thing, (height, width), 'thing')])])
    return made(picture_of(block, width, height), not value['misfits'], ''.join(f'{one}. ' for one in value['misfits']).strip(), 'match')


@told
def relight(img, by=None, white=None, warmer=None):
    """cg.relight(img) -> a dark photo as light as photos usually are; nothing burns out and colors keep their hue.
    by: -1 to 1, 0.3 is a little lighter. warmer: -1 to 1, below 0 is cooler.
    white=(x0, y0, x1, y1): a place that is white in truth, such as paper or a wall; the color of the lamp goes with it."""
    img = picture(img)
    height, width = img.shape[:2]
    args = {'by': number_or_none(by, -1, 1, 'by'), 'warmer': number_or_none(warmer, -1, 1, 'warmer'), 'white': None if white is None else place(white, (height, width), 'white')}
    _, (block,) = asked('relight', args, [img])
    return picture_of(block, width, height)
