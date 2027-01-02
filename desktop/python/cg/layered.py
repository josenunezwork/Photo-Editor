"""A layered file that is there already: its layers as a list, other words and pictures in them, and all else as it was, to the byte."""
import io
import os
import re
from dataclasses import dataclass, field
from functools import lru_cache

import numpy as np
from PIL import Image

from .asked import color_of, spot
from .layers import Doc
from .layout import in_it
from .pictures import GIVEN, PHOTOS, Unreadable, finished_picture, names_here, picture, said_shape, save
from .rounds import asked_in_rounds
from .seeing import NothingFound
from .sets import Named, Several, keep_account, look_at, marks_now, once_each, photo_of, standing, standing_free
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
        return asked_in_rounds(tool, args, pictures)
    except RuntimeError as error:
        why = str(error).split(' did not work: ', 1)[-1]
        if why.startswith(('The tool ', 'The app ', 'The cell ', 'This Mac is ', 'It took longer ')):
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
        self.name, self._data, self._saved, self._unsure = name, data, (None, None), {}
        if not data:
            raise Unreadable(name, 'is empty')
        try:
            value, _ = asked_or_refused('layered', {'bytes': len(data)}, [as_strip(data)])
        except WrongCall as error:
            raise WrongCall(f'{name!r}: {error}') from None
        self._take(value)

    def __repr__(self):
        kinds = {}
        for one in self.layers:
            kinds[one.kind] = kinds.get(one.kind, 0) + 1
        summary = ', '.join(f'{count} {kind}' for kind, count in kinds.items())
        return f'<layered {self.name}, {self.width} x {self.height}, {len(self.layers)} layers ({summary})>' if summary else f'<layered {self.name}, {self.width} x {self.height}, 0 layers>'

    def __deepcopy__(self, memo):
        # Its bytes are never changed, only exchanged.
        memo[id(self)] = made = object.__new__(Layered)
        made.name, made._data, made._saved, made._unsure = self.name, self._data, self._saved, dict(self._unsure)
        made._take({'width': self.width, 'height': self.height, 'layers': self._told, 'undrawn': self._undrawn, 'twins': self._twins})
        return made

    def _take(self, value):
        self.width, self.height, self._told, self._undrawn = value['width'], value['height'], value['layers'], value['undrawn']
        # By number: these the app cannot find by the name that they have here.
        self._twins = value['twins']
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

    def _standing_free(self, names):
        """Of these layers with a picture those whose thing stands free on the page, without a ground of its own."""
        files = [f'picture-{n}.png' for n in range(len(names))]
        value, _ = asked_or_refused('pairs', {'bytes': len(self._data), 'names': files, 'put': {name: name for name in names}, 'rows': [dict(zip(names, files))]}, [as_strip(self._data)])
        return {one['layer'] for one in value['pairs'] if one['isLoose']}

    def _photos(self, given):
        """{layer: its new picture}. Where a thing stands free, the thing of a photo comes without its ground, cut out as for a set."""
        photos = {name: photo_of(one, name if isinstance(in_it(one), (np.ndarray, Image.Image)) and not hasattr(one, 'name') else None) for name, one in given.items()}
        whole = [name for name, one in photos.items() if self.find(name).kind == 'picture' and one.img[..., 3].min() == 255]
        free = self._standing_free(whole) if whole else ()
        look_at([photos[name] for name in free if photos[name]._cover is None])
        made = {}
        for name, one in photos.items():
            made[name], doubt = one.img, once_each(one.doubt, marks_now().get(one.label))
            if name in free:
                try:
                    made[name], unsure = standing_free(one)
                    doubt = once_each(doubt, unsure)
                except NothingFound as error:
                    raise WrongCall(f'the photo for “{name}” has no thing that can stand there free: {str(error).rstrip(".")}. Give what cg.cutout made of it.') from None
            self._unsure[name] = f'{one.name}: {doubt}' if doubt else ''
            if doubt:
                print(f'{self.name}: look at “{name}”: {_said(doubt)}')
        return made

    def _change(self, value, moves, pictures, eyes=()):
        """All or nothing: a refusal leaves the file in memory as it was."""
        facts, strip = pictures_strip(pictures) if pictures else ([], None)
        was, was_undrawn = {one.name: one.hidden for one in self.layers}, self._undrawn
        value, (data,) = asked_or_refused('layered_set', {'bytes': len(self._data), 'set': value, 'eyes': list(eyes), 'moves': moves, 'pictures': facts}, [as_strip(self._data), *([] if strip is None else [strip])])
        self._data = bytes(data)
        self._take(value)
        if self._undrawn and self._undrawn != was_undrawn:
            print(self._not_drawn())
        return was

    @property
    def doubt(self):
        """What is to be looked at in the photos that were put into it and are still seen."""
        return once_each(*(why for name, why in self._unsure.items() if not any(one.name == name and one.hidden for one in self.layers)))

    def _not_drawn(self):
        """For the person as well. The old picture would show the old words, so nobody gets that."""
        return f'There is no finished picture of {self.name} as it is now, for the app cannot draw it: {self._undrawn}. What was set is in the layers, and Photoshop draws them when it opens the file.'

    @_of_file
    def set(self, values):
        """card.set({"Title": "Clay bowl", "Photo": img, "Badge": None}) puts these into the layers of that name, in the look they have.
        A text layer takes words: they keep font, color and place, get smaller or a second line where they are too long, and are refused where they have
        no room. A layer with a picture takes another one or its name, "mug.jpg": a photo fills its frame, a thing stands free where the old one did.
        "#c0392b" is another color for words, a shape or a plate. None hides a layer, and what held only its words, and True shows it.
        Every other layer stays as it is, to the byte. What to look at is printed."""
        if not isinstance(values, dict) or not values:
            raise WrongCall('values must be {"Layer": what it is to have}.')
        names, given, eyes = {}, {}, []
        for name, value in values.items():
            layer = self.find(name)
            if layer.name in names:
                raise WrongCall(f'“{layer.name}” is named twice.')
            if layer._n in self._twins:
                if not (value is None or isinstance(value, (bool, np.bool_))):
                    raise WrongCall(f'“{layer.name}” is a layer of the kind {layer.kind}: None hides it, and True shows it.')
                names[layer.name] = value
                eyes.append([layer._n, not value])
                continue
            if in_it(value) is not None or isinstance(value, str) and layer.kind != 'text' and os.path.splitext(value)[1].lower() in PHOTOS:
                given[layer.name] = value
            elif isinstance(value, (int, float, np.integer, np.floating)) and not isinstance(value, bool) and layer.kind == 'text':
                value = str(value)
            elif isinstance(value, np.bool_):
                value = bool(value)
            elif isinstance(value, (tuple, list)) or isinstance(value, str) and layer.kind != 'text':
                try:
                    value = color_of(value)
                except WrongCall:
                    raise WrongCall(f'“{layer.name}” takes a picture, the name of one such as "mug.jpg", or a color such as "#c0392b", not {value!r}.') from None
            elif not (value is None or isinstance(value, (bool, str))):
                raise WrongCall(f'“{layer.name}” can take words, a picture, a color as "#c0392b", None or True, not a {type(value).__name__}.')
            names[layer.name] = value
        pictures = [(f'picture-{n}.png', name, img) for n, (name, img) in enumerate(self._photos(given).items())] if given else []
        sent = {**{name: value for name, value in names.items() if self.find(name)._n not in self._twins}, **{name: {'picture': file} for file, name, _ in pictures}}
        was = self._change(list(sent.items()), [], [(file, img) for file, _, img in pictures], eyes)
        for one in self.layers:
            if one.name not in names and one.kind != 'group' and one.hidden != was.get(one.name, one.hidden):
                print(f'{self.name}: “{one.name}” is {"hidden" if one.hidden else "shown"}, too.')
        return self

    @_of_file
    def take(self, name):
        """part = kit.take("Pricing") -> a layer or whole group as a layered file of its own, cropped to its bounds.
        Its words, shapes, groups, masks, clipping, blend modes, opacity and effects stay live; anything that cannot be kept becomes pixels and is named.
        part.set({...}) edits its words or colors, and page.add(part, at=(x, y), width=...) lays it into a cg.doc. The source file is never changed."""
        layer = name if isinstance(name, LayerSeen) and name._of is self else self.find(name)
        value, (data,) = asked_or_refused('layered_take', {'bytes': len(self._data), 'at': layer._n}, [as_strip(self._data)])
        label = re.sub(r'[/\\\0]+', '-', layer.name.rsplit('/', 1)[-1]).strip(' .') or 'part'
        made = object.__new__(Layered)
        made.name, made._data, made._saved, made._unsure = f'{label}.psd', bytes(data), (None, None), {}
        made._take(value)
        if made._undrawn:
            print(made._not_drawn())
        return made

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
        if self._undrawn:
            raise WrongCall(f'{self._not_drawn()} So .img is not there, and cg.finish(card, note) hands over the layered file alone.')
        return finished_picture(self._data)

    @_of_file
    def save(self, name):
        """card.save("card-red.psd") -> the name. A plain name without a folder, as with cg.save; the ending stays that of the given file."""
        ending = os.path.splitext(self.name)[1].lower()
        if not isinstance(name, str) or not re.fullmatch(r'[^/\\\0.][^/\\\0]{0,150}', name) or not name.lower().endswith(ending):
            raise WrongCall(f'a plain name that ends in {ending}, such as "result{ending}", not {name!r}.')
        lay_file(name, self._data)
        self._saved = name, self._data
        if self._undrawn or self.doubt or any(name in one.made for one in standing()):
            keep_account('layered', Several([Named(name, '')]), [f'look at {name}: {self.doubt}'] if self.doubt else [], [self._not_drawn()] if self._undrawn else [])
        return name

    def files(self):
        """For cg.finish, which asks for them: the file as it is now, saved under its own name where it was not saved since its last change, and beside it its picture, if it has one."""
        name = self._saved[0] if self._saved[1] is self._data else self.save(self.name)
        return [name] if self._undrawn else [name, save(self.img, f'{os.path.splitext(name)[0]}.png')]


def lay_file(name, data):
    with open(f'.part-{name}', 'wb') as out:
        out.write(data)
    os.replace(f'.part-{name}', name)


@told
def layered(name):
    """cg.layered(name) -> a layered file that is there, to be changed: card.set({"Title": "Clay bowl", "Photo": img, "Badge": None}) gives its layers other words, another picture, or hides them; .layers names them, card.save(name) keeps every other one to the byte.

    card = cg.layered("card.psd"): .layers lists them from the top, each with .name, .kind ("text", "picture",
    "shape", "fill", "smart object", "adjustment", "group"), .text, .place, .hidden, .group and .img, its own pixels.
    card.set({"Title": "Clay bowl", "Photo": img, "Badge": None}) gives a layer other words, another picture, or hides it; True shows it, "#c0392b" colors it.
    card.take("Pricing") takes a layer or group as a layered file of its own (part.set(...) edits it); out.add(part, at=(x, y), width=...) lays its live layers into a cg.doc.
    card.move("Title", at=(x, y)). card.img is the finished picture. card.save("bowl.psd"): every layer that was not named is in it to the byte.
    cg.finish(card, note) hands over the file and its picture."""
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
