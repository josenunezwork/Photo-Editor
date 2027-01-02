"""One picture of many: in equal cells, each whole on the foot line of its row, with its name under it."""
import numpy as np

from .asked import color_of, number
from .layout import grid, set_words, sized
from .one_look import over, page_of
from .sets import edge_notes, keep_marks, marks_now, once_each, set_of, stem_of
from .told import WrongCall, told

WIDE, MOST, MOST_COLUMNS = 2400, 150_000_000, 60
"""How wide a sheet is without a word, the most pixels it may have, and the most pictures beside each other."""


class Sheet(np.ndarray):
    """A picture that knows which photos lie in it and what is to be looked at in them."""
    _of, doubt, _edge_notes = None, '', ()


def _names_of(some, names):
    if names is False:
        return None
    if names is True:
        stems = [stem_of(one.name) for one in some]
        return stems if len(set(stems)) == len(stems) else [one.name for one in some]
    many = len(some) + len(some.left)
    if not isinstance(names, (list, tuple)) or len(names) != many:
        raise WrongCall(f'names must be True, False, or a list with one text for each of the {many} pictures.')
    return [str(names[n]) for n in some.at]


def _labels(names, width, size, color):
    """The names, all with letters of one size, each a picture and how far its ink begins below that of the highest."""
    look = {'width': width, 'height': int(size * 2), 'lines': 0, 'least': size, 'most': size, 'color': color, 'bold': False}
    said = [one for one in names if one.strip()]
    try:
        made = set_words(said, font='Avenir Next', **look) if said else []
    except RuntimeError:
        made = set_words(said, font='Helvetica', **look)
    made = iter(made)
    each = [next(made) if one.strip() else None for one in names]
    first = min((one[3] for one in each if one), default=0)
    return [one and (one[0], int(one[3] - first)) for one in each]


def _lay_on(page, img, left, top):
    under = page[top:top + img.shape[0], left:left + img.shape[1]]
    img = img[:under.shape[0], :under.shape[1]]
    under[:] = img if img[..., 3].min() == 255 else over(img, under)


@told
def sheet(photos, columns=None, gutter=None, names=True, width=WIDE, ground='#ffffff'):
    """cg.sheet(photos, columns=4, gutter=24) -> one picture of them all: in equal cells, each whole, with its name under it.

    photos: what cg.photos, cg.same or cg.variants gave, or a list of names or pictures. names: True, False, or a list of texts, one for each.
    gutter: pixels between two pictures and around all of them. width: of the whole sheet in pixels; its height follows. ground: its color."""
    some = set_of(photos)
    count = len(some)
    if columns is None:
        # About as many as there are rows, and of two such numbers the one that leaves less of the last row empty.
        least = int(np.ceil(np.sqrt(count)))
        columns = min((least, least + 1), key=lambda many: (-count % many, many))
    if isinstance(columns, bool) or not isinstance(columns, (int, np.integer)) or not 1 <= columns <= MOST_COLUMNS:
        raise WrongCall(f'columns must be a whole number from 1 to {MOST_COLUMNS}, not {columns!r}.')
    width, paper = int(number(width, 100, 12_000, 'width')), color_of(ground, 'ground')
    gutter = max(4, round(width * 0.02)) if gutter is None else int(number(gutter, 0, 2000, 'gutter'))
    said, rows, sizes = _names_of(some, names), -(-count // columns), [one.size for one in some]
    cell = (width - gutter * (columns + 1)) / columns
    if cell < 16:
        raise WrongCall(f'{columns} columns have no room in {width} pixels with {gutter} between them.')
    letters = float(np.clip(cell * 0.055, 11, 44))
    under, high = int(round(letters * 2)) if said else 0, int(round(cell / float(np.median([wide / tall for wide, tall in sizes]))))
    height = rows * (high + under) + gutter * (rows + 1)
    if width * height > MOST:
        raise WrongCall(f'the sheet would be {width} wide and {height} high, which is too large. Take more columns, or a smaller width.')
    page = page_of(width, height, paper)
    ink = '#1c1b1a' if np.dot(page[0, 0, :3], (0.2126, 0.7152, 0.0722)) > 128 else '#faf9f7'
    marks = _labels(said, int(cell), letters, ink) if said else [None] * count
    for one, (wide, tall), (x0, y0, x1, y1), mark in zip(some, sizes, grid(page, rows, int(columns), gutter, gutter), marks):
        room = y1 - y0 - under
        by = min((x1 - x0) / wide, room / tall)
        # A pixel more or less is only the rounding of its shape.
        size = tuple(whole if whole - part * by < 1.5 else max(1, int(round(part * by))) for part, whole in ((wide, x1 - x0), (tall, room)))
        _lay_on(page, sized(one.img, *size), x0 + (x1 - x0 - size[0]) // 2, y0 + room - size[1])
        if mark:
            _lay_on(page, mark[0], x0 + (x1 - x0 - mark[0].shape[1]) // 2, y0 + room + int(letters * 0.6) + mark[1])
    page, marks = page.view(Sheet), marks_now()
    unsure = {one.label: once_each(one.doubt, marks.get(one.label)) for one in some}
    page._of, page.doubt, page._edge_notes = [one.label for one in some], '; '.join(f'{name}: {why}' for name, why in unsure.items() if why), tuple(edge_notes(some))
    keep_marks({name: why for name, why in unsure.items() if why})
    return page
