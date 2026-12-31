"""A layered file that is there already: its layers as a list, other words and pictures in them, and all else as it was, to the byte."""
import io
import os
import re
from dataclasses import dataclass, field
from functools import lru_cache

import numpy as np
from PIL import Image

from .asked import asked, color_of, spot
from .layers import Doc
from .pictures import GIVEN, _in_srgb, names_here, picture, said_shape
from .told import WrongCall, told

ACROSS, MOST_FILE, IS_LAYERED = 1024, 480 * 1024 * 1024, re.compile(r'\.ps[db]$', re.I)


def as_strip(data):
    """Bytes go up as a picture: four of them in each of its pixels, and nothing behind the last."""
    if len(data) > MOST_FILE:
        raise WrongCall(f'this file has {len(data) // 1_000_000} MB, and {MOST_FILE // 1_000_000} is the most.')
    whole = np.zeros(-(-len(data) // (ACROSS * 4)) * ACROSS * 4, np.uint8)
    whole[:len(data)] = np.frombuffer(data, np.uint8)
    return whole.reshape(-1, ACROSS, 4)


def pictures_strip(some):
    """Pictures of any size as one, for a call has room for only a few; with the name and size of each."""
    whole = np.concatenate([picture(img).reshape(-1, 4) for _, img in some])
    return [{'name': name, 'width': img.shape[1], 'height': img.shape[0]} for name, img in some], np.pad(whole, ((0, -len(whole) % ACROSS), (0, 0))).reshape(-1, ACROSS, 4)


def finished_picture(data):
    """The finished picture that lies in a layered file, in sRGB."""
    with Image.open(io.BytesIO(data)) as image:
        return np.array(_in_srgb(image).convert('RGBA'))


@dataclass(frozen=True)
class LayerSeen:
    """place: (x0, y0, x1, y1) on the page. hidden: its eye is off, or that of a group around it. size: of its letters in pixels."""
    name: str
    kind: str
    text: str | None
    place: tuple
    hidden: bool
    group: str | None
    opacity: float
    color: str | None
    font: str | None
    size: float | None
    _of: object = field(repr=False, compare=False, default=None)
    _n: int = field(repr=False, compare=False, default=0)

    @property
    def img(self):
        """Its own pixels, as large as its place, without what lies over or under them. Given back in card.set they go where they were, to the pixel."""
        return self._of._pixels(self._n)


@lru_cache(maxsize=2)
def _read(data):
    from psd_tools import PSDImage
    return PSDImage.open(io.BytesIO(data))


def _from_top(layers):
    for one in reversed(list(layers)):
        yield one
        if one.is_group():
            yield from _from_top(one)


def asked_or_refused(tool, args, pictures):
    """What the kit refuses, as words that have no room, is a wrong call and told with its help; anything else is a fault of this Mac."""
    try:
        return asked(tool, args, pictures)
    except RuntimeError as error:
        why = str(error).split(' did not work: ', 1)[-1]
        if why.startswith(('The tool ', 'The app ', 'The cell ')):
            raise
        raise WrongCall(why) from None


def _said(note):
    return note if note.endswith(('.', '!', '?')) else f'{note}.'


def _of_file(function):
    function.__name__ = f'layered.{function.__name__}'
    return told(function)


class Layered:
    """An existing layered file. What is done to it is done at once to a copy in memory; the file itself stays as it is."""

    def __init__(self, name, data):
        self.name, self._data = name, data
        value, _ = asked_or_refused('layered', {'bytes': len(data)}, [as_strip(data)])
        self._take(value)

    def __repr__(self):
        return f'<layered {self.name}, {self.width} x {self.height}, {len(self.layers)} layers>'

    def __deepcopy__(self, memo):
        # Its bytes are never changed, only exchanged.
        memo[id(self)] = made = object.__new__(Layered)
        made.name, made._data = self.name, self._data
        made._take({'width': self.width, 'height': self.height, 'layers': self._told})
        return made

    def _take(self, value):
        self.width, self.height, self._told = value['width'], value['height'], value['layers']
        self.layers = [LayerSeen(**{**one, 'place': tuple(one['place'])}, _of=self, _n=n) for n, one in enumerate(self._told)]
        for note in value.get('notes', []):
            print(f'{self.name}: {_said(note)}')

    def _pixels(self, n):
        layer = list(_from_top(_read(self._data)))[n]
        img = layer.composite() if layer.is_group() else layer.topil()
        if img is None:
            raise WrongCall(f'“{self.layers[n].name}” is a layer of the kind {self.layers[n].kind} and has no pixels of its own.')
        return np.array(img.convert('RGBA'))

    def find(self, name):
        """One layer by its name, or its group and name as "Offer/Badge"."""
        def key(text):
            return text.strip().casefold()
        if isinstance(name, LayerSeen):
            name = name.name
        if not isinstance(name, str):
            raise WrongCall(f'the name of a layer, not {said_shape(name)}.')
        exact = [one for one in self.layers if key(one.name) == key(name) or key(f'{one.group}/{one.name}') == key(name)]
        found = [one for one in exact if one.name == name] or exact
        if len(found) != 1:
            names = ', '.join(f'“{one.name}”' for one in (found or self.layers))
            raise WrongCall(f'{"several layers are" if found else "no layer is"} called {name!r}. {"Write which" if found else "There are"}: {names}.')
        return found[0]

    def _change(self, value, moves, pictures):
        """All or nothing: a refusal leaves the file in memory as it was."""
        facts, strip = pictures_strip(pictures) if pictures else ([], None)
        was = {one.name: one.hidden for one in self.layers}
        value, (data,) = asked_or_refused('layered.set', {'bytes': len(self._data), 'set': value, 'moves': moves, 'pictures': facts}, [as_strip(self._data), *([] if strip is None else [strip])])
        self._data = bytes(data)
        self._take(value)
        return was

    @_of_file
    def set(self, values):
        """card.set({"Title": "Clay bowl", "Photo": img, "Badge": None}) puts these into the layers of that name, in the look they have.
        A text layer takes words: they keep font, color and place, get smaller or a second line where they are too long, and are refused where they have
        no room. A layer with a picture takes another picture: a photo fills its frame, a cut-out thing stands where the old one stood.
        "#c0392b" is another color for words, a shape or a plate. None hides a layer, and what held only its words, and True shows it.
        Every other layer stays as it is, to the byte. What to look at is printed."""
        if not isinstance(values, dict) or not values:
            raise WrongCall('values must be {"Layer": what it is to have}.')
        names, sent, pictures = {}, [], []
        for name, value in values.items():
            layer = self.find(name)
            if layer.name in names:
                raise WrongCall(f'“{layer.name}” is named twice.')
            names[layer.name] = value
            thing = getattr(value, 'rgba', None)
            if isinstance(value if thing is None else thing, np.ndarray):
                img = picture(value if thing is None else thing, f'the picture for “{layer.name}”')
                pictures.append((f'picture-{len(pictures) + 1}.png', img))
                value = {'picture': pictures[-1][0]}
            elif isinstance(value, (int, float, np.integer, np.floating)) and not isinstance(value, (bool, np.bool_)):
                value = str(value)
            elif isinstance(value, np.bool_):
                value = bool(value)
            elif not (value is None or isinstance(value, (bool, str))):
                raise WrongCall(f'“{layer.name}” can take words, a picture, a color as "#c0392b", None or True, not a {type(value).__name__}.')
            sent.append([layer.name, value])
        was = self._change(sent, [], pictures)
        for one in self.layers:
            if one.name not in names and one.kind != 'group' and one.hidden != was.get(one.name, one.hidden):
                print(f'{self.name}: “{one.name}” is {"hidden" if one.hidden else "shown"}, too.')
        return self

    @_of_file
    def move(self, name, at):
        """card.move("Title", at=(x, y)) puts a layer with its upper left corner there; a group goes with all that is in it. Its size stays."""
        layer = self.find(name)
        x, y = spot(at)
        self._change([], [[layer._n, x, y]], [])
        return self

    @property
    def img(self):
        """The finished picture as it is now."""
        return finished_picture(self._data)

    @_of_file
    def save(self, name):
        """card.save("card-red.psd") -> the name. A plain name without a folder, as with cg.save; the ending stays that of the given file."""
        ending = os.path.splitext(self.name)[1].lower()
        if not isinstance(name, str) or not re.fullmatch(r'[^/\\\0.][^/\\\0]{0,150}', name) or not name.lower().endswith(ending):
            raise WrongCall(f'a plain name that ends in {ending}, such as "result{ending}", not {name!r}.')
        lay_file(name, self._data)
        return name


def lay_file(name, data):
    with open(f'.part-{name}', 'wb') as out:
        out.write(data)
    os.replace(f'.part-{name}', name)


@told
def layered(name):
    """cg.layered("card.psd") -> a layered file that is there, to be changed: .layers lists them from the top, each with .name, .kind ("text", "picture",
    "shape", "fill", "smart object", "adjustment", "group"), .text, .place, .hidden, .group and .img, its own pixels.
    card.set({"Title": "Clay bowl", "Photo": img, "Badge": None}) gives a layer other words, another picture, or hides it; True shows it, "#c0392b" colors it.
    card.move("Title", at=(x, y)). card.img is the finished picture. card.save("bowl.psd"): every layer that was not named is in it to the byte."""
    if isinstance(name, Doc):
        return Layered('page.psd', bytes_of(name))
    if not isinstance(name, str) or not IS_LAYERED.search(name):
        raise WrongCall(f'the name of a .psd or .psb file, not {name!r}. Files here: {", ".join(names_here()) or "none"}.')
    path = next((path for path in (name, os.path.join(GIVEN, name)) if os.path.isfile(path)), None)
    if not path:
        raise WrongCall(f'there is no file {name!r}. Files here: {", ".join(names_here()) or "none"}.')
    with open(path, 'rb') as file:
        return Layered(os.path.basename(name), file.read())


def bytes_of(page):
    """A page of cg.doc as the file it would be. None of it stays in the folder: whatever layered file lies there at the end goes to the person."""
    name = 'page-in-between.psd'
    page.save(name)
    try:
        with open(name, 'rb') as file:
            return file.read()
    finally:
        os.remove(name)
