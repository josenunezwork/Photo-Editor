"""Places on a page: a grid that fills it to the pixel, and pictures and words made as large as a place holds."""
import cv2
import numpy as np
from PIL import Image

from .asked import asked, color_of, number, picture_of, text_of
from .layers import text
from .pictures import picture, said_shape
from .told import WrongCall, told

MOST_TRACKS, MOST_SIDE, LEAST_LETTER, MOST_LETTER, FAINT = 200, 30_000, 5, 4000, 4
WORDS = {'color': '#000000', 'font': 'Helvetica', 'bold': False, 'size': MOST_LETTER, 'lines': 1}
PLAIN_ENLARGED = 1.3
"""Past so many times a picture gets soft the plain way, and the app enlarges it with clean edges."""


def _whole(value, least, name):
    if isinstance(value, bool) or not isinstance(value, (int, float, np.integer, np.floating)) or not np.isfinite(value) or not least <= round(value) <= MOST_SIDE:
        raise WrongCall(f'{name} must be a whole number of pixels from {least} to {MOST_SIDE}, not {value!r}.')
    return int(round(value))


def area(page, name='page'):
    """A picture, (width, height) or a place, as the place it is."""
    if isinstance(page, np.ndarray) and page.ndim in (2, 3):
        return 0, 0, page.shape[1], page.shape[0]
    if isinstance(page, Image.Image):
        return 0, 0, *page.size
    try:
        sides = [int(round(float(one))) for one in page]
        x0, y0, x1, y1 = (0, 0, *sides) if len(sides) == 2 else sides
    except (TypeError, ValueError, OverflowError):
        raise WrongCall(f'{name} must be a picture, (width, height) or a place (x0, y0, x1, y1), not {said_shape(page) if isinstance(page, np.ndarray) else repr(page)}.') from None
    if x1 <= x0 or y1 <= y0 or max(abs(one) for one in (x0, y0, x1, y1)) > 1_000_000:
        raise WrongCall(f'{name} {(x0, y0, x1, y1)} holds nothing. The order is (x0, y0, x1, y1).')
    return x0, y0, x1, y1


def _tracks(value, name):
    """How many there are, or the share of each."""
    if isinstance(value, (int, np.integer)) and not isinstance(value, bool) and 1 <= value <= MOST_TRACKS:
        return np.ones(int(value))
    try:
        shares = np.array([float(one) for one in value])
    except (TypeError, ValueError):
        shares = np.zeros(0)
    if not 1 <= len(shares) <= MOST_TRACKS or not np.isfinite(shares).all() or shares.min() <= 0:
        raise WrongCall(f'{name} must be how many there are, or a list of their shares such as [2, 1, 1], not {value!r}.')
    return shares


def _pairs(value, name, least=0):
    """One number for both ways, or one for each."""
    both = value if isinstance(value, (list, tuple)) else (value, value)
    if len(both) != 2:
        raise WrongCall(f'{name} must be a number of pixels, or (across, down), not {value!r}.')
    return tuple(_whole(one, least, name) for one in both)


def _cells(start, end, shares, gutter, name):
    """Beside each other from start to end, with just so much between any two. What does not come out even is spread over them, a pixel each at most."""
    room = end - start - gutter * (len(shares) - 1)
    if room < len(shares):
        raise WrongCall(f'there is no room for {len(shares)} {name} in {end - start} pixels with {gutter} between them.')
    ends = np.rint(np.concatenate([[0], np.cumsum(shares)]) / shares.sum() * room).astype(int)
    return [(int(start + a + n * gutter), int(start + b + n * gutter)) for n, (a, b) in enumerate(zip(ends[:-1], ends[1:]))]


class Grid(list):
    """The cells row by row; .rows and .columns say how many there are."""
    rows = columns = 0

    def at(self, row, column):
        return self[row * self.columns + column]


@told
def grid(page, rows, columns, gutter=0, margin=0):
    """cg.grid(page, rows, columns, gutter=0, margin=0) -> the places of so many rows and columns: a list, row by row, each (x0, y0, x1, y1). With the gutters and margins they fill the page to the pixel.

    page: a picture, (width, height), or a place in one.
    rows and columns: how many, or their shares, as columns=[2, 1, 1] for a wide first one. gutter and margin: pixels, or (across, down);
    margin also (left, top, right, bottom). grid.at(row, column) counts from 0."""
    x0, y0, x1, y1 = area(page)
    if isinstance(margin, (list, tuple)) and len(margin) == 4:
        left, top, right, bottom = (_whole(one, 0, 'margin') for one in margin)
    else:
        (left, top), (right, bottom) = (_pairs(margin, 'margin'),) * 2
    if left + right >= x1 - x0 or top + bottom >= y1 - y0:
        raise WrongCall(f'the margins leave nothing of a page {x1 - x0} wide and {y1 - y0} high.')
    across, down = _pairs(gutter, 'gutter')
    lines = _cells(y0 + top, y1 - bottom, _tracks(rows, 'rows'), down, 'rows')
    row = _cells(x0 + left, x1 - right, _tracks(columns, 'columns'), across, 'columns')
    made = Grid((a, c, b, d) for c, d in lines for a, b in row)
    made.rows, made.columns = len(lines), len(row)
    return made


def sized(img, width, height):
    """The picture in that size, its clear parts weighed by how much they cover."""
    if (img.shape[1], img.shape[0]) == (width, height):
        return img.copy()
    if min(width / img.shape[1], height / img.shape[0]) > PLAIN_ENLARGED:
        _, (block,) = asked('enlarged', {'size': [int(width), int(height)]}, [np.ascontiguousarray(img)])
        return picture_of(block, width, height)
    way = cv2.INTER_AREA if width <= img.shape[1] and height <= img.shape[0] else cv2.INTER_CUBIC
    if img[..., 3].min() == 255:
        out = cv2.resize(img, (width, height), interpolation=way)
        out[..., 3] = 255
        return out
    part = img.astype(np.float32) / 255
    part[..., :3] *= part[..., 3:]
    part = np.clip(cv2.resize(part, (width, height), interpolation=way), 0, 1)
    part[..., :3] = np.minimum(part[..., :3], part[..., 3:]) / np.maximum(part[..., 3:], 1e-6)
    return np.rint(np.clip(part, 0, 1) * 255).astype(np.uint8)


def in_it(value):
    """The picture that something is or has, such as a photo of a set, a variant or a layer, or None."""
    value = getattr(value, 'img', value)
    return value if isinstance(value, (np.ndarray, Image.Image)) else None


def seen_of(what, name='what'):
    """The picture, or the thing of a cut-out, without the clear ground around it."""
    found = in_it(what)
    img = picture(what if found is None else found, name)
    x, y, wide, high = cv2.boundingRect((img[..., 3] > FAINT).astype(np.uint8))
    if not wide:
        raise WrongCall(f'{name} is empty: nothing in it covers.')
    return img[y:y + high, x:x + wide]


def _shares(at):
    try:
        across, down = (float(one) for one in at)
        if not (0 <= across <= 1 and 0 <= down <= 1):
            raise ValueError
    except (TypeError, ValueError):
        raise WrongCall(f'at must be two shares of the place, from (0, 0) for the upper left corner to (1, 1), not {at!r}.') from None
    return across, down


def _stood(size, place, at):
    (width, height), (x0, y0, x1, y1), (across, down) = size, place, at
    return x0 + int(round((x1 - x0 - width) * across)), y0 + int(round((y1 - y0 - height) * down))


def set_words(texts, width, height, *, lines, least, most, color, font, bold):
    """Each text as large as goes into that much room: (picture, the text with its line breaks, the size of its letters, where its ink begins from the top), or None where there is no room.
    lines=0: one line, shortened in the middle where it is too long."""
    args = {'texts': list(texts), 'width': int(width), 'height': int(height), 'lines': lines, 'least': float(least), 'most': float(most), 'color': color, 'font': font, 'bold': bold}
    value, blocks = asked('fit', args, [])
    blocks = iter(blocks)
    return [one and (picture_of(next(blocks), one['width'], one['height']), one['text'], one['size'], one['top']) for one in value['set']]


def _words_in(said, place, at, how):
    wrong = sorted(set(how) - set(WORDS))
    if wrong:
        raise WrongCall(f'words take {", ".join(f"{name}=" for name in WORDS)} and not {", ".join(wrong)}.')
    how = {**WORDS, **how}
    lines = how['lines']
    if isinstance(lines, bool) or not isinstance(lines, (int, np.integer)) or not 1 <= lines <= 6:
        raise WrongCall(f'lines must be a whole number from 1 to 6, the most there may be, not {lines!r}.')
    x0, y0, x1, y1 = place
    most = number(how['size'], LEAST_LETTER, MOST_LETTER, 'size')
    look = {'color': color_of(how['color']), 'font': text_of(how['font'], 'font'), 'bold': bool(how['bold'])}
    found, = set_words([text_of(said, 'what', 400)], x1 - x0, y1 - y0, lines=int(lines), least=LEAST_LETTER, most=most, **look)
    if found is None:
        raise WrongCall(f'there is no room for these words in {x1 - x0} by {y1 - y0} pixels: the letters would be under {LEAST_LETTER} pixels high. Take a larger place, more lines=, or fewer words.')
    # As cg.text gives them, so that they stay text in a file.
    made = text(found[1], found[2], **look)
    return made, _stood((made.shape[1], made.shape[0]), place, at)


def _beside(things, place, at, gap):
    """All as high as each other, on one foot line, with the same room between any two."""
    x0, y0, x1, y1 = place
    seen = [seen_of(one) for one in things]
    shapes = np.array([one.shape[1] / one.shape[0] for one in seen])
    # Without a gap of its own there is a quarter of their height between them, and what is left over goes there, too.
    apart = 0.25 if gap is None else 0
    fixed = 0 if gap is None else _whole(gap, 0, 'gap') * (len(seen) - 1)
    high = min(y1 - y0, (x1 - x0 - fixed) / (shapes.sum() + apart * (len(seen) - 1)))
    if high < 1:
        raise WrongCall(f'there is no room for {len(seen)} things in {x1 - x0} by {y1 - y0} pixels with that gap.')
    height = int(high)
    widths = [max(1, int(round(height * one))) for one in shapes]
    room = x1 - x0 - sum(widths)
    between = _whole(gap, 0, 'gap') if gap is not None else min(room / max(1, len(seen) - 1), height) if len(seen) > 1 else 0
    start = x0 + (room - between * (len(seen) - 1)) * at[0]
    top = y0 + int(round((y1 - y0 - height) * at[1]))
    made = []
    for one, width in zip(seen, widths):
        made.append((sized(one, width, height), (int(round(start)), top)))
        start += width + between
    return made


@told
def fit(what, place, at=(0.5, 0.5), cover=False, gap=None, **words):
    """cg.fit(what, place, at=(0.5, 0.5), cover=False, gap=None) -> (picture, (x, y)): a picture, the thing of a cut-out, or words, as large as the place holds, and where its upper left corner goes; of a list of things a list, side by side.

    at: where it stands in the place, (0.5, 1) in the middle of the lower edge. cover=True fills the place and cuts off what reaches over.
    A text comes as words: cg.fit("Fresh today", place, font="Georgia", color="#ffffff", bold=True, lines=2, size=90); size is the most, lines too.
    Of a list of things you get a list: side by side, equally high, with the same space between any two, gap= pixels or what the place gives.
    doc.add(picture, name, at=corner) lays each into a file, where words stay text; on a flat page PIL's alpha_composite does."""
    spot, stands = area(place, 'place'), _shares(at)
    x0, y0, x1, y1 = spot
    if isinstance(what, str):
        if cover or gap is not None:
            raise WrongCall('cover and gap are for pictures. Words take color=, font=, bold=, size= and lines=.')
        return _words_in(what, spot, stands, words)
    if words:
        raise WrongCall(f'{", ".join(words)} goes with a text, and this is {said_shape(what)}.')
    if isinstance(what, (list, tuple)):
        if not what or cover:
            raise WrongCall('a list needs at least one thing, and takes no cover.')
        return _beside(what, spot, stands, gap)
    if gap is not None:
        raise WrongCall('gap goes with a list of things.')
    img = seen_of(what)
    height, width = img.shape[:2]
    wide, high = x1 - x0, y1 - y0
    by = (max if cover else min)(wide / width, high / height)
    size = max(1, int(round(width * by))), max(1, int(round(height * by)))
    if not cover:
        size = min(size[0], wide), min(size[1], high)
        return sized(img, *size), _stood(size, spot, stands)
    size = max(size[0], wide), max(size[1], high)
    large = sized(img, *size)
    left, top = int(round((size[0] - wide) * stands[0])), int(round((size[1] - high) * stands[1]))
    return large[top:top + high, left:left + wide].copy(), (x0, y0)
