"""How the other parts of cg ask the app for work: masks and colors in the form that goes up, and pictures out of what comes back."""
import numpy as np
from PIL import ImageColor

from . import changes, link
from .pictures import mask, said_shape
from .told import WrongCall


def asked(tool, args, pictures):
    said, blocks = link.here().call(tool, args, pictures)
    if not said['ok']:
        raise RuntimeError(f'cg.{tool} did not work: {said["why"]}')
    return said['value'], blocks


def picture_of(block, width, height):
    """One that the cell may paint on: what comes over the pipe may only be read."""
    return np.frombuffer(bytearray(block), np.uint8).reshape(height, width, 4)


def packed(value, size, name='mask'):
    """A mask goes up as a picture a quarter as wide, four of its pixels in each of that one's."""
    cover = np.rint(mask(value, size, name) * 255).astype(np.uint8)
    if not cover.any():
        raise WrongCall(f'{name} is empty: nothing in it is above 0.')
    return np.ascontiguousarray(np.pad(cover, ((0, 0), (0, -size[1] % 4)))).reshape(size[0], -1, 4)


def color_of(value, name='color'):
    try:
        if isinstance(value, str):
            red, green, blue = ImageColor.getrgb(value)[:3]
        else:
            red, green, blue, *_ = (int(one) for one in value)
            if len(value) > 4:
                raise ValueError
        if not all(0 <= one <= 255 for one in (red, green, blue)):
            raise ValueError
    except (TypeError, ValueError):
        raise WrongCall(f'{name} must be "#rrggbb", a name such as "navy", or (red, green, blue) from 0 to 255, not {value!r}.') from None
    return f'#{red:02x}{green:02x}{blue:02x}'


def number(value, least, most, name):
    if isinstance(value, bool) or not isinstance(value, (int, float, np.integer, np.floating)) or not least <= value <= most:
        raise WrongCall(f'{name} must be a number from {least} to {most}, not {value!r}.')
    return float(value)


def number_or_none(value, least, most, name):
    return None if value is None else number(value, least, most, name)


def spot(value, name='at'):
    """(x, y) in whole pixels."""
    try:
        x, y = (int(round(float(one))) for one in value)
    except (TypeError, ValueError, OverflowError):
        raise WrongCall(f'{name} must be (x, y) in pixels, not {value!r}.') from None
    if max(abs(x), abs(y)) > 100_000:
        raise WrongCall(f'{name} {value!r} is too far away.')
    return [x, y]


def text_of(value, name, most=200):
    if not isinstance(value, str) or not value.strip() or len(value) > most:
        raise WrongCall(f'{name} must be a text of 1 to {most} letters, not {value!r}.' if isinstance(value, str) else f'{name} must be a text, not {said_shape(value)}.')
    return value


class Made(np.ndarray):
    """A picture like any other that also knows how it came out. What is worked out from it is a picture that knows nothing."""
    ok = None
    why = ''
    by = None
    box = None


def made(img, ok, why, name, of=None, gone=None):
    """What `why` says is printed, too, for the program may not ask. `of`: the picture that this is with its things where they were; `gone`: a mask of what was taken out of it."""
    out = img.view(Made)
    out.ok, out.why, out.by = ok, why, name
    if of is not None:
        changes.remember(img, of, gone)
    if why:
        print(f'cg.{name}: {why}')
    return out
