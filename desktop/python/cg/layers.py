"""Words, and layered files in which they stay words."""
import hashlib
import os
import re

import numpy as np

from .asked import asked, color_of, number, picture_of, spot, text_of
from .pictures import picture
from .told import WrongCall, told

MOST_SIDE, MOST_LAYERS, ACROSS = 30_000, 200, 1024
BLENDS = ('normal', 'multiply', 'screen', 'overlay', 'soft light', 'hard light', 'darken', 'lighten', 'color', 'hue', 'saturation', 'luminosity')


class Words(np.ndarray):
    """The ink of some words. As long as nobody paints on it, a layered file has them as text."""
    said = None
    print = None
    parts = ()
    """Of words on a plate each layer by itself, the lowest first: its name, its picture, and where that lies on this one."""
    is_round = False
    """Round a circle: the middle of its picture is the middle of that. A copy of it is so, too, and a part of it is not."""
    why = 'a plate and its words cannot share an opacity or a blend'
    """Why it goes into a file as a picture although nobody painted on it."""

    @property
    def base(self):
        """How far below its upper edge the letters of its first line stand; None where that is not known any more."""
        if self.said:
            return round(self.said['size'] * 1.25 - self.said['top'])
        return next((y + own.base for _, own, (_, y) in self.parts if isinstance(own, Words)), None)

    def __array_finalize__(self, of):
        self.is_round = getattr(of, 'is_round', False) and of.shape == self.shape


def _print(img):
    return hashlib.sha256(np.ascontiguousarray(img)).hexdigest()


@told
def text(words, size, color='#000000', font='Helvetica', bold=False):
    """cg.text(words, size, color="#000000", font="Helvetica", bold=False) -> the words as a picture as large as their ink. size: the height of the letters in pixels; "\\n" breaks a line.
    .base: how far below its upper edge the (first) line of letters stands, so at=(x, y - words.base) sets any words on the line y.
    In a layered file only what cg.text, cg.paragraph and cg.plate gave stays text.

    size is 4 to 4000. font is a family name of this Mac, such as "Avenir Next".
    Lay it on a picture by its alpha, or into a file with doc.add: there the words stay text as long as nobody changed what came."""
    args = {'text': text_of(words, 'words', 2000), 'size': number(size, 4, 4000, 'size'), 'color': color_of(color), 'font': text_of(font, 'font'), 'bold': bool(bold)}
    value, (block,) = asked('text', args, [])
    out = picture_of(block, value['width'], value['height']).view(Words)
    out.said, out.print = {key: value[key] for key in (*args, 'left', 'top')}, _print(out)
    return out


def _of_doc(function):
    """In what a wrong call is told the function has the name by which it was called."""
    function.__name__ = f'doc.{function.__name__}'
    return told(function)


class Layer:
    """What doc.add and doc.group give back, for doc.group."""

    def __init__(self, of, number, name):
        self.of, self.number, self.name = of, number, name

    def __repr__(self):
        return f'<layer "{self.name}">'


class Doc:
    def __init__(self, width, height):
        self.width, self.height, self._layers, self._groups = width, height, [], []

    def __repr__(self):
        return f'<doc {self.width} x {self.height}, {len(self._layers)} layers>'

    def _layer(self, number, name):
        return Layer(self, number, name)

    @_of_doc
    def add(self, img, name, at=(0, 0), opacity=1, blend='normal'):
        """doc.add(img, "Mug", at=(x, y)) -> a layer on top of the others, its upper left corner at that place. opacity 0 to 1.
        blend: "normal", "multiply", "screen", "overlay", "soft light" and so on, as Photoshop names them.
        What cg.text gave, as it gave it, becomes a text layer, and words on their plate a group of the two; any other picture a layer of pixels."""
        given, img, name = img, picture(img), text_of(name, 'name')
        if blend not in BLENDS:
            raise WrongCall(f'blend must be one of {", ".join(BLENDS)}, not {blend!r}.')
        if len(self._layers) >= MOST_LAYERS:
            raise WrongCall(f'a file has at most {MOST_LAYERS} layers here.')
        if max(img.shape[:2]) > MOST_SIDE:
            raise WrongCall(f'img has a side of more than {MOST_SIDE} pixels.')
        (x, y), opacity, said = spot(at), number(opacity, 0, 1, 'opacity'), None
        if isinstance(given, Words):
            is_as_set = given.print == _print(img)
            if is_as_set and given.parts and opacity == 1 and blend == 'normal':
                return self.group([self.add(part, own, at=(x + dx, y + dy)) for own, part, (dx, dy) in given.parts], name)
            said = given.said if is_as_set else None
            if said is None:
                print(f'doc.add: "{name}" ' + (f'goes in as one picture and no text: {given.why}.' if is_as_set else 'was changed after cg gave it, so it is a picture and no text.'))
        if said is None:
            rows, columns = np.flatnonzero(img[..., 3].any(1)), np.flatnonzero(img[..., 3].any(0))
            if not len(rows):
                raise WrongCall('img is empty: all of it is see-through.')
            img = img[rows[0]:rows[-1] + 1, columns[0]:columns[-1] + 1]
            x, y = x + int(columns[0]), y + int(rows[0])
        # What is painted on the array later is not in the layer.
        self._layers.append(({'name': name, 'at': [x, y], 'size': [img.shape[1], img.shape[0]], 'opacity': opacity, 'blend': blend, 'words': said}, np.array(img, copy=True, subok=False)))
        return self._layer(('layer', len(self._layers) - 1), name)

    @_of_doc
    def group(self, layers, name):
        """doc.group([mug, shadow], "Mug") -> a group of these layers, in the place of the topmost of them.
        layers: a list of what doc.add and doc.group gave back."""
        if not isinstance(layers, (list, tuple)) or not layers or not all(isinstance(one, Layer) and one.of is self for one in layers):
            raise WrongCall('layers must be a list of what doc.add and doc.group of this same doc gave back.')
        if len(self._groups) >= MOST_LAYERS:
            raise WrongCall(f'a file has at most {MOST_LAYERS} groups here.')
        self._groups.append({'name': text_of(name, 'name'), 'of': [one.number for one in layers]})
        return self._layer(('group', len(self._groups) - 1), name)

    @_of_doc
    def save(self, name):
        """doc.save("poster.psd") -> the name. A layered file that Photoshop opens: the layers, the groups, words as text, and the finished picture.
        A plain name without a folder, as with cg.save. cg.finish takes it."""
        if not isinstance(name, str) or not re.fullmatch(r'[^/\\\0.][^/\\\0]{0,150}\.[pP][sS][dD]', name):
            raise WrongCall(f'a plain name such as "result.psd", not {name!r}.')
        if not self._layers:
            raise WrongCall('there is no layer in it yet: doc.add(img, "Ground").')
        # All pixels go up as one picture, for a call has room for only a few.
        whole = np.concatenate([img.reshape(-1, 4) for _, img in self._layers])
        strip = np.pad(whole, ((0, -len(whole) % ACROSS), (0, 0))).reshape(-1, ACROSS, 4)
        many = len(self._layers)
        groups = [{'name': one['name'], 'of': [at + (many if kind == 'group' else 0) for kind, at in one['of']]} for one in self._groups]
        value, (file,) = asked('doc', {'width': self.width, 'height': self.height, 'layers': [layer for layer, _ in self._layers], 'groups': groups}, [strip])
        with open(f'.part-{name}', 'wb') as out:
            out.write(file)
        os.replace(f'.part-{name}', name)
        for note in value['notes']:
            print(f'doc.save: {note}')
        return name


@told
def doc(width, height):
    """cg.doc(width, height) -> a layered file. page.add(img, name, at=(0, 0), opacity=1, blend="normal") lays a layer on top; the first lies lowest, and at is the corner of the whole picture.
    What cg.text gave, unchanged, becomes a text layer. page.group([a, b], name). page.save("poster.psd").

    page = cg.doc(1200, 800); page.add(ground, "Ground"); mug = page.add(cut, "Mug", at=(300, 120)); page.save("page.psd")
    page.group([one, two], "Name") puts layers into a group. Say help(page.add) for opacity and blend."""
    for side in (width, height):
        if isinstance(side, bool) or not isinstance(side, (int, np.integer)) or not 1 <= side <= MOST_SIDE:
            raise WrongCall(f'width and height are whole numbers from 1 to {MOST_SIDE}, not {side!r}.')
    return Doc(int(width), int(height))
