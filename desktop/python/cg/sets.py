"""Many photos as one set: what is usual among them and which stand apart, all of them in one look, and one sheet of them.

The app cuts each photo out and measures it as its own sets do, several side by side, and keeps what it found by the content of the photo."""
import hashlib
import os
import re
import zlib
from collections import OrderedDict
from dataclasses import dataclass

import numpy as np
from PIL import Image, ImageOps

from . import edges
from .asked import asked, color_of, number, packed, picture_of
from .laying import _mixed
from .layout import grid, in_it, set_words, sized
from .pictures import ENDINGS, GIVEN, names_here, picture
from .pictures import open as open_file
from .seeing import NothingFound, cutout
from .shadows import shadow
from .told import WrongCall, told

MOST_AT_ONCE, MOST_PHOTOS, MOST_OPEN, MADE_IN = 4, 1000, 400_000_000, '.set'
"""Photos that go up in one call; of a set; bytes of opened pictures that are held; and the folder for what is made."""
OWN_SHADOW, NO_SHADOW, FULL = 0.14, 0.02, 0.72
"""As it is measured beside a thing: the kit's own shadow at its full strength, and what is none; and that strength as cg.shadow takes it."""
SOFT = 1.8
"""Enlarged more than so many times a photo is softer than the others, which one sees."""
LIGHTEST, LEAST_LIGHT, MOST_LIGHT, SAME_LIGHT = 99.5, 200, 4, 1.12
"""A photo is as light as its lightest parts: this share of its pixels is darker. No set is taken for darker than the second, no photo gets more than so many
times its light, and what is less apart than the last is one light."""
SHEET, MOST_SHEET = 2400, 150_000_000
"""How wide a sheet is without a word, and the most pixels it may have."""

_open = OrderedDict()


def _opened(path):
    """Read only: what is painted on a picture that is opened anew each time would be lost without a word."""
    stat = os.stat(path)
    key = path, stat.st_mtime_ns, stat.st_size
    if key not in _open:
        img = np.load(path) if path.endswith('.npy') else open_file(path)
        img.flags.writeable = False
        _open[key] = img
        while len(_open) > 1 and sum(one.nbytes for one in _open.values()) > MOST_OPEN:
            _open.popitem(last=False)
    _open.move_to_end(key)
    return _open[key]


def _laid_down(img):
    """In a file under the print of its pixels: the pictures of a large set have no room in memory, and whoever goes back to an earlier stage finds them."""
    img = picture(img)
    os.makedirs(MADE_IN, exist_ok=True)
    path = os.path.join(MADE_IN, f'{hashlib.sha256(img).hexdigest()[:32]}-{img.shape[1]}.npy')
    if not os.path.exists(path):
        np.save(f'{path}.part.npy', img)
        os.replace(f'{path}.part.npy', path)
    return path


def _of_row(name):
    return property(lambda self: self._known()[name])


class Photo:
    """One photo of a set. Its picture is opened when it is asked for; what is known of its thing is found for the whole set at once, at the first question."""

    def __init__(self, name, path, doubt='', cover=None):
        self.name, self.doubt = name, doubt
        self._path, self._cover, self._row, self._among = path, cover, None, [self]

    def __repr__(self):
        return f'<photo {self.name}>'

    @property
    def img(self):
        return _opened(self._path)

    @img.setter
    def img(self, new):
        self._path, self._cover, self._row, self._among = _laid_down(new), None, None, [self]

    @property
    def size(self):
        if self._row:
            return self._row['width'], self._row['height']
        if self._path.endswith('.npy'):
            return self.img.shape[1], self.img.shape[0]
        with Image.open(self._path) as image:
            return ImageOps.exif_transpose(image).size if image.getexif().get(0x0112, 1) > 4 else image.size

    box, fills, foot, ground, light, shadow, sharp, kind, colors, why = (_of_row(name) for name in ('box', 'fills', 'foot', 'ground', 'light', 'shadow', 'sharp', 'kind', 'colors', 'why'))

    def _known(self):
        if self._row is None:
            look_at(self._among)
        return self._row

    def _mask(self):
        if self._cover is None:
            self._known()
        width, height = self.size
        mask = np.frombuffer(zlib.decompress(self._cover), np.uint8).reshape(height, width).astype(np.float32) / 255
        if not (mask >= 0.5).any():
            raise NothingFound(f'{self.name}: {self._row and self._row["why"] or "no thing was found in it"}.')
        return mask

    def thing(self, img=None):
        """What stands in it on clear ground, with its own colors at the rim, cut to its place; and that place, as two slices. `img`: the photo in another light."""
        mask = self._mask()
        spot = edges.around(mask)
        return edges.own_colors((self.img if img is None else img)[spot].copy(), mask[spot].copy()), spot

    @property
    def cut(self):
        """What stands in it, as cg.cutout gives it."""
        made = cutout(self.img, mask=self._mask())
        doubt = self._row and (self._row['why'] or self._row['doubt'])
        if doubt:
            made.sure, made.why = False, ' '.join(filter(None, [f'{doubt.rstrip(".")}.', made.why]))
        return made


class Several(list):
    """A list like any other. .left are those of which nothing was made, each with .name and .why."""

    def __init__(self, some=()):
        super().__init__(some)
        self.left = []


@dataclass(frozen=True)
class Named:
    name: str
    why: str


@dataclass(frozen=True)
class Usual:
    """None: they do not agree on one."""
    size: tuple
    fills: float | None
    foot: float | None
    ground: str | None
    light: float
    shadow: float | None
    odd: list
    twice: list


def look_at(photos):
    """Several go up at once, for the app cuts them out side by side. Where the thing lies in a picture that was made here is known, and it is only measured."""
    todo = [one for one in photos if one._row is None]
    for one in [one for one in todo if one._cover is not None]:
        value, _ = asked('measured', {}, [np.ascontiguousarray(one.img), packed(one._mask(), one.img.shape[:2])])
        one._row, = value['rows']
    todo = [one for one in todo if one._row is None]
    for start in range(0, len(todo), MOST_AT_ONCE):
        some = todo[start:start + MOST_AT_ONCE]
        value, covers = asked('photos', {}, [np.ascontiguousarray(one.img) for one in some])
        for one, row, cover in zip(some, value['rows'], covers):
            one._row, one._cover = row, zlib.compress(cover, 1)


def _in_order(name):
    return [int(part) if part.isdigit() else part.casefold() for part in re.split(r'(\d+)', name)]


def photos_in(folder):
    names = os.listdir(folder) if os.path.isdir(folder) else []
    return sorted((name for name in names if os.path.splitext(name)[1].lower() in ENDINGS and not name.startswith('.')), key=_in_order)


def path_of(name):
    """The given one before one of the same name that was saved here: a set is of the photos as they came."""
    path = next((path for path in (os.path.join(GIVEN, name), name) if os.path.isfile(path)), None)
    if not path or os.path.basename(name) != name:
        raise WrongCall(f'there is no photo {name!r}. Files here: {", ".join(names_here()) or "none"}.')
    return path


def _photo_of(one, name, n=1):
    if isinstance(one, Photo) and name in (None, one.name):
        return one
    if isinstance(one, str):
        return Photo(name or one, path_of(one))
    # A variant is a picture with a name, too, and lies in a file.
    if hasattr(one, '_path'):
        return Photo(name or one.name, one._path)
    img = in_it(one)
    if img is None:
        raise WrongCall(f'a set is made of photos, names or pictures, and this is a {type(one).__name__}.')
    return Photo(name or getattr(one, 'name', None) or f'picture {n}', _laid_down(img))


def set_of(some):
    """Whatever was given for a set, as a list of photos: photos, names, pictures, or names with their pictures."""
    if isinstance(some, dict):
        made = [_photo_of(one, str(name)) for name, one in some.items()]
    else:
        made = [_photo_of(one, None, n) for n, one in enumerate(some if isinstance(some, (list, tuple)) else [some], 1)]
    if not made or len(made) > MOST_PHOTOS:
        raise WrongCall(f'a set has 1 to {MOST_PHOTOS} photos, and this has {len(made)}.')
    for one in made:
        if len(one._among) == 1:
            one._among = made
    return made


@told
def photos(names=None):
    """cg.photos() -> the given photos as a set: a list, each with .name and .img, its picture. cg.photos(["a.jpg", "b.jpg"]) takes only these.
    Each knows of its thing .box, .fills (the share of its picture that it takes, 0 to 1), .foot (the share of the height at which it stands) and .cut
    (as cg.cutout gives it); of itself .size, .ground, .light and .why, which says why it has no place in a set. All are looked at together, once.
    .img is read only: paint on one.img.copy(); one.img = new puts another picture there."""
    if names is None and not photos_in(GIVEN):
        raise WrongCall('no photo was given.')
    return Several(set_of(photos_in(GIVEN) if names is None else names))


def _reckoned(photos, how):
    look_at(photos)
    value, _ = asked('usual', {'how': how, 'rows': [{**one._row, 'name': one.name} for one in photos]}, [])
    return value


@told
def usual(photos):
    """cg.usual(photos) -> what most of them have in common: .size (width, height), .fills (how much of its picture the thing takes, None where they do
    not agree), .foot (at which share of the height it stands), .ground ("#rrggbb"), .light and .shadow (0 to 1).
    .odd names those that stand apart, each with .name and .why. .twice has lists of names that are the same photo at another size or saved again."""
    some = set_of(photos)
    value = _reckoned(some, None)
    own = value['usual']
    return Usual((own['width'], own['height']), own['fills'], own['foot'], own['ground'], round(own['brightness'], 3), own['shadow'],
                 [Named(some[one['n']].name, one['why']) for one in value['odd']], [[some[n].name for n in all_one] for all_one in value['twice']])


# ── One look ──

LINEAR = np.where(np.arange(256) <= 10, np.arange(256) / 255 / 12.92, ((np.arange(256) / 255 + 0.055) / 1.055) ** 2.4)


def _shown(light):
    return np.where(light <= 0.0031308, light * 12.92, 1.055 * np.maximum(light, 0) ** (1 / 2.4) - 0.055) * 255


def _lightest(photo):
    """The value that hardly a pixel of it passes, on its ground or on its thing, with the tint of the lamp off already. So a dark thing makes no dark photo."""
    hop = max(1, max(photo.img.shape[:2]) // 400)
    small = photo.img[::hop, ::hop]
    colors = small[small[..., 3] > 250][:, :3]
    return float(np.percentile(np.minimum(255, colors * np.array(photo._row['even'])).max(1), LIGHTEST)) if len(colors) else 255.0


def _lights(photos):
    """What each photo needs to be in one light with the others: the tint of its lamp off, where a pale ground tells it, and a dark one as light as is usual.
    None gets darker. By the ground alone, as the kit does it for one line, a colored paper is taken for the dark, and good photos get darker."""
    own = [_lightest(one) for one in photos]
    usual = LINEAR[int(max(LEAST_LIGHT, np.median(own)))]
    more = [usual / max(1e-3, LINEAR[int(one)]) for one in own]
    return [(np.array(one._row['even']), min(MOST_LIGHT, by) if by > SAME_LIGHT else 1) for one, by in zip(photos, more)]


def _lit(img, tint, more):
    """As under a neutral lamp, and as a longer exposure would have it."""
    if more == 1 and (tint == 1).all():
        return img
    tables = [np.rint(np.clip(_shown(np.minimum(1, LINEAR[np.rint(np.minimum(255, np.arange(256) * by)).astype(int)] * more)), 0, 255)).astype(np.uint8) for by in tint]
    return np.dstack([*(tables[n][img[..., n]] for n in range(3)), img[..., 3]])


def _page(width, height, color):
    page = np.full((height, width, 4), 255, np.uint8)
    page[..., :3] = [int(color[at:at + 2], 16) for at in (1, 3, 5)]
    return page


def _over(top, under):
    """Two pictures of one size, the first over the second."""
    top = top.astype(np.float32) / 255
    top[..., :3] *= top[..., 3:]
    return _mixed(top, under.astype(np.float32) / 255)


def _stood(thing, by, page, middle, foot):
    """The thing so many times as large on a clear page: the middle of its box at `middle`, and its lowest line, where half a pixel is covered, just at `foot`."""
    width, height = page
    large = sized(thing, max(1, int(round(thing.shape[1] * by))), max(1, int(round(thing.shape[0] * by))))
    x0, _, x1, y1 = edges.box_of(large[..., 3] / np.float32(255))
    left, top = int(round(middle - (x0 + x1) / 2)), foot - y1
    out = np.zeros((height, width, 4), np.uint8)
    ys, xs = slice(max(0, top), min(height, top + large.shape[0])), slice(max(0, left), min(width, left + large.shape[1]))
    if ys.stop > ys.start and xs.stop > xs.start:
        out[ys, xs] = large[ys.start - top:ys.stop - top, xs.start - left:xs.stop - left]
    return out


@dataclass(frozen=True)
class Target:
    """What all are brought to; None: each keeps its own. `center`: the line of their middles, where they agree on that and on no foot line."""
    ground: str | None = None
    size: list | None = None
    fills: float | None = None
    foot: float | None = None
    center: float | None = None
    light: float | None = None
    shadow: float | None = None

    @property
    def is_framed(self):
        return any(one is not None for one in (self.size, self.fills, self.foot, self.center))


def _shade(photo, img, laid, target, strength):
    """The shadow on the new ground: the photo's own where its thing stays in its place, and else a new one, as strong as was asked or as is usual among them."""
    if strength is None and not target.is_framed:
        try:
            return shadow(img, photo._mask(), 'own')
        except NothingFound:
            strength = photo.shadow
        strength = None if strength is None else strength / OWN_SHADOW if strength >= NO_SHADOW else 0
    elif strength is None and target.shadow is not None:
        strength = target.shadow / OWN_SHADOW if target.shadow >= NO_SHADOW else 0
    if strength == 0:
        return None
    try:
        return shadow(laid, laid[..., 3] / np.float32(255), 'floor', strength=FULL * min(1, 1 if strength is None else strength))
    except NothingFound:
        return None


def _in_look(photo, target, strength, light):
    """One photo as the target has it: the picture, what is still to be said of it, and where its thing lies now if that is known."""
    row, img = photo._row, photo.img if light is None else _lit(photo.img, *light)
    if target.ground is None and not target.is_framed:
        return img, '', photo._cover
    (width, height), (x0, y0, x1, y1) = target.size or (row['width'], row['height']), row['box']
    share = target.fills if target.fills is not None else min(1, row['fills'])
    by = min(share * width / (x1 - x0), share * height / (y1 - y0)) if target.is_framed else 1
    tall, own = (y1 - y0) * by / height, row['foot']
    stands = target.foot if target.foot is not None else min(1, target.center + tall / 2) if target.center is not None else (1 + tall) / 2 if own < tall else own
    # Raised or lowered alone, it does not go sideways.
    middle = 0.5 if target.size or target.fills is not None else (x0 + x1) / 2 / row['width']
    soft = ['the photo is small, so it looks softer than the others'] if by > SOFT else []
    if target.ground is None:
        # So much of the photo is to be seen, and where that is more than there is, its own ground goes on.
        left, top = (x0 + x1) / 2 - middle * width / by, y1 - stands * height / by
        value, blocks = asked('same', {'box': row['box'], 'size': [width, height], 'window': [left, top, left + width / by, top + height / by]}, [np.ascontiguousarray(img)])
        if value['why']:
            raise NothingFound(f'{value["why"]}. Name a ground for all, or leave out what moves it')
        return picture_of(blocks[0], width, height), '; '.join(soft), None
    thing, spot = photo.thing(img)
    if target.is_framed:
        laid = _stood(thing, by, (width, height), middle * width, int(round(stands * height)))
    else:
        laid = np.zeros((height, width, 4), np.uint8)
        laid[spot] = thing
    page, shade = _page(width, height, target.ground), _shade(photo, img, laid, target, strength)
    return _over(laid, page if shade is None else _over(shade, page)), '; '.join([*filter(None, [row['doubt'].rstrip('.')]), *soft]), zlib.compress(laid[..., 3].tobytes(), 1)


def _asked_for(ground, size, fills, foot, shadow):
    how = {}
    if ground is not None:
        how['ground'] = True if ground is True else color_of(ground, 'ground')
    if size is not None:
        sides = (size, size) if isinstance(size, (int, np.integer)) else size
        if size is not True and not (isinstance(sides, (tuple, list)) and len(sides) == 2):
            raise WrongCall(f'size must be (width, height) in pixels, one number for a square, or True for the usual, not {size!r}.')
        how['size'] = True if size is True else [int(number(one, 16, 12_000, 'size')) for one in sides]
    for name, value in (('fills', fills), ('foot', foot)):
        if value is not None:
            how[name] = True if value is True else number(value, 0.01, 1, name)
    if shadow is not None:
        number(shadow, 0, 1, 'shadow')
        if ground is None and how:
            raise WrongCall('shadow lies on a new ground, so name that, too: ground=True for the usual one, or a color.')
    return how


@told
def same(photos, ground=None, size=None, fills=None, foot=None, light=None, shadow=None):
    """cg.same(photos, ground="#f4f1ec", size=(1200, 1200), fills=0.7, foot=0.86) -> the photos in one look: a list like that of cg.photos.
    Only what you name gets the same, and True takes what is usual among them. With nothing named they get the usual ground, size, share and foot line.
    fills: how much of the picture each thing takes, along the side that it fills most. foot: the share of the height at which all stand.
    light=True makes dark photos as light as the others and takes the tint of a lamp off. shadow: 0 none to 1 dark; left out, as it is usual among them.
    What cannot be done rightly is not made: .left has each of these with .name and .why. one.doubt says what to look at in one that was made."""
    some = set_of(photos)
    if light not in (None, True, False):
        raise WrongCall(f'light must be True or left out, not {light!r}. One photo gets lighter or darker with cg.relight(one.img, by=0.3).')
    how, target, alone = _asked_for(ground, size, fills, foot, shadow), Target(), {}
    look_at(some)
    if how or not (light or shadow is not None):
        if fills is True and usual(some).fills is None:
            raise WrongCall('fills=True takes the size that these photos have in common, and they have none: a small thing and a large one. Say a share, as fills=0.7.')
        plan = _reckoned(some, how)['plan']
        target, alone = Target(**plan['target']), {one['n']: one['why'] for one in plan['alone']}
    made, lights = Several(), _lights(some) if light else [None] * len(some)
    for n, one in enumerate(some):
        row = one._row
        # What the photo itself cuts off may stay on the edge where it is, and stand nowhere else.
        why = alone.get(n) or ('' if target.ground is None and not target.is_framed or row['isCutOff'] and not target.is_framed else row['why'])
        try:
            if why:
                raise NothingFound(why)
            img, doubt, cover = _in_look(one, target, None if shadow is None else float(shadow), lights[n])
        except NothingFound as error:
            made.left.append(Named(one.name, str(error).rstrip('.')))
            continue
        made.append(Photo(one.name, _laid_down(img), doubt, cover))
    for one in made:
        one._among = made
    for one in made.left:
        print(f'cg.same: {one.name} is left as it was: {one.why}.')
    for one in made:
        if one.doubt:
            print(f'cg.same: look at {one.name}: {one.doubt}.')
    return made


# ── One sheet ──

def _names_of(some, names):
    if names is False:
        return None
    if names is True:
        stems = [os.path.splitext(one.name)[0] for one in some]
        return stems if len(set(stems)) == len(stems) else [one.name for one in some]
    if not isinstance(names, (list, tuple)) or len(names) != len(some):
        raise WrongCall(f'names must be True, False, or a list with one text for each of the {len(some)} pictures.')
    return [str(one) for one in names]


def _labels(names, width, size, color):
    """The names, all with letters of one size, each a picture and how far its ink begins below the line of the others."""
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
    under[:] = img if img[..., 3].min() == 255 else _over(img, under)


@told
def sheet(photos, columns=None, gutter=None, names=True, width=SHEET, ground='#ffffff'):
    """cg.sheet(photos, columns=4, gutter=24) -> one picture of them all: in equal cells, each whole, with its name under it.
    photos: what cg.photos, cg.same or cg.variants gave, or a list of names or pictures. names: True, False, or a list of texts, one for each.
    gutter: pixels between two pictures and around all of them. width: of the whole sheet in pixels; its height follows. ground: its color."""
    some = set_of(photos)
    count = len(some)
    if columns is None:
        columns = count if count <= 3 else 2 if count == 4 else int(np.ceil(np.sqrt(count * 1.1)))
    if isinstance(columns, bool) or not isinstance(columns, (int, np.integer)) or not 1 <= columns <= 60:
        raise WrongCall(f'columns must be a whole number from 1 to 60, not {columns!r}.')
    width, paper = int(number(width, 100, 12_000, 'width')), color_of(ground, 'ground')
    gutter = max(4, round(width * 0.02)) if gutter is None else int(number(gutter, 0, 2000, 'gutter'))
    said, rows, sizes = _names_of(some, names), -(-count // columns), [one.size for one in some]
    cell = (width - gutter * (columns + 1)) / columns
    if cell < 16:
        raise WrongCall(f'{columns} columns have no room in {width} pixels with {gutter} between them.')
    letters = float(np.clip(cell * 0.055, 11, 44))
    under, high = int(round(letters * 2)) if said else 0, int(round(cell / float(np.median([wide / tall for wide, tall in sizes]))))
    height = rows * (high + under) + gutter * (rows + 1)
    if width * height > MOST_SHEET:
        raise WrongCall(f'the sheet would be {width} wide and {height} high, which is too large. Take more columns, or a smaller width.')
    page = _page(width, height, paper)
    ink = '#1c1b1a' if np.dot(page[0, 0, :3], (0.2126, 0.7152, 0.0722)) > 128 else '#faf9f7'
    marks = _labels(said, int(cell), letters, ink) if said else [None] * count
    for one, (wide, tall), (x0, y0, x1, y1), mark in zip(some, sizes, grid(page, rows, int(columns), gutter, gutter), marks):
        room = y1 - y0 - under
        by = min((x1 - x0) / wide, room / tall)
        # A pixel more or less is only the rounding of its shape.
        size = tuple(whole if whole - part * by < 1.5 else max(1, int(round(part * by))) for part, whole in ((wide, x1 - x0), (tall, room)))
        # Its foot on the line of the others, over its name.
        _lay_on(page, sized(one.img, *size), x0 + (x1 - x0 - size[0]) // 2, y0 + room - size[1])
        if mark:
            _lay_on(page, mark[0], x0 + (x1 - x0 - mark[0].shape[1]) // 2, y0 + room + int(letters * 0.6) + mark[1])
    return page
