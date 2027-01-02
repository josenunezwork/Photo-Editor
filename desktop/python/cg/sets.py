"""Many photos as one set: each with what is known of the thing in it, what is usual among them, and which stand apart.

The app cuts each photo out and measures it as its own sets do, several side by side, and keeps what it found by the content of the photo."""
import hashlib
import os
import re
import zlib
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from copy import copy
from dataclasses import dataclass

import numpy as np
from PIL import Image, ImageOps

from . import check, edges, link, selfcheck
from .asked import asked, packed
from .fine_edge import Edge, finer
from .layout import in_it, seen_of
from .odd import drawings, standing_apart
from .pictures import GIVEN, LAYERED, PHOTOS, names_here, picture, read_picture, why_unreadable
from .rounds import asked_in_rounds
from .seeing import NothingFound, cut_along, said_if_soft
from .told import WrongCall, told

MOST_LETTERS = 700
"""Of a sentence for the report, a little less than the app lets through (faultsOf in kernelProcess.ts)."""
MOST_AT_ONCE, MOST_PHOTOS, MOST_OPEN, MADE_IN = 4, 1000, 400_000_000, '.set'
"""Photos that go up in one call; of a set; bytes of opened pictures that are held; and the folder for what is made."""
CLOSED = ('.avif', '.gif', '.bmp', '.jp2', '.jxl', '.dng', '.cr2', '.cr3', '.nef', '.arw', '.raf', '.orf', '.rw2')
"""Pictures that a person may give and that are not opened here."""
MOST_NAMED = 12
"""So many are named in one printed sentence. The note of cg.finish names all."""

hidden = {}
"""{file: (the photo it is of, where it lies now or None)} of what cg.each keeps from the person, for a later step stopped at that photo."""
_open = OrderedDict()
_covers, _lost, _unread, _file_notes = {}, {}, {}, {}
"""Where the thing lies in a picture that was made here, by its file: so who hands it on as an array need not have it cut out again. What seems to be left out of a cut-out. And why a given file cannot be read."""


def mark_of(path):
    """Another one after each time that the file is written."""
    stat = os.stat(path)
    return stat.st_mtime_ns, stat.st_size, stat.st_ino


def _print_of(path):
    stat = os.stat(path)
    return path, stat.st_mtime_ns, stat.st_size


def _opened(path):
    """Read only: what is painted on a picture that is opened anew each time would be lost without a word."""
    key = _print_of(path)
    if key not in _open:
        img = np.load(path) if path.endswith('.npy') else read_picture(path)
        img.flags.writeable = False
        _open[key] = img
        while len(_open) > 1 and sum(one.nbytes for one in _open.values()) > MOST_OPEN:
            _open.popitem(last=False)
    _open.move_to_end(key)
    return _open[key]


def laid_down(img, cover=None):
    """In a file under the print of its pixels: the pictures of a large set have no room in memory, and whoever goes back to an earlier stage finds them.
    `cover`: how much the thing in it covers, 8 bit, where that is known."""
    img = picture(img)
    os.makedirs(MADE_IN, exist_ok=True)
    path = os.path.join(MADE_IN, f'{hashlib.sha256(img).hexdigest()[:32]}-{img.shape[1]}.npy')
    if not os.path.exists(path):
        np.save(f'{path}.part.npy', img)
        os.replace(f'{path}.part.npy', path)
    if cover is not None:
        _covers[path] = zlib.compress(np.ascontiguousarray(cover), 1)
    return path


def _of_row(name):
    return property(lambda self: self._known()[name])


def _for_set(why, many):
    """A stayed-out edge sentence in the plural where it holds for a whole set of more than one photo."""
    if many < 2 or not why:
        return why
    return (why.replace('Its edge is that of the mask', 'Their edges are those of the masks')
               .replace('the networks that draw it', 'the networks that draw them')
               .replace('its edge is that of the mask', 'their edges are those of the masks'))


class _SetEdge:
    """Shared by the photos of one set so all edges come from one hand, and a stayed-out note is printed once."""

    def __init__(self, many=1, drawn=False, stayed=None, told=()):
        self.many, self.drawn, self.stayed, self.told = many, drawn, stayed, set(told)


def remember_notes(path, notes, told=()):
    if not path or not os.path.isfile(path):
        return
    key = _print_of(path)
    clean = tuple(dict.fromkeys(note for note in notes if note))
    if clean:
        _file_notes[key] = clean, set(told)
    else:
        _file_notes.pop(key, None)


def notes_of_file(path):
    if not _file_notes or not path or not os.path.isfile(path):
        return (), set()
    notes, told = _file_notes.get(_print_of(path), ((), ()))
    return tuple(notes), set(told)


class Photo:
    """One photo of a set. Its picture is opened when it is asked for; what is known of its thing is found for the whole set at once, at the first question."""

    def __init__(self, name, path, doubt='', nth=None, edge_notes=(), edge_told=()):
        """`nth`: of photos that are called alike, which of them it is."""
        self.name, self.doubt, self._nth, self._among = name, doubt, nth, [self]
        self._hand = _SetEdge(1, told=edge_told)
        self._edge_notes = tuple(dict.fromkeys(note for note in edge_notes if note))
        self._lies(path)

    def _lies(self, path):
        self._path, self._cover, self._row, self._fine = path, _covers.get(path), None, None

    @property
    def _edge_told(self):
        return self._hand.told

    @_edge_told.setter
    def _edge_told(self, value):
        self._hand.told = value

    def __repr__(self):
        return f'<photo {self.name}>'

    @property
    def label(self):
        """Its name, by which no other photo of its set goes."""
        return self.name if self._nth is None else f'{self.name} (number {self._nth} of that name)'

    def __array__(self, dtype=None, copy=None):
        return np.array(self.img, dtype) if copy or dtype else self.img

    @property
    def img(self):
        return _opened(self._path)

    @img.setter
    def img(self, new):
        self._among, self._hand, self._edge_notes = [self], _SetEdge(1), ()
        self._lies(laid_down(new))
        if self.img[..., 3].min() < 255:
            # Somebody cut it out anew, or says that the cut-out is right.
            self.doubt = ''
            selfcheck.heard.clear()
            keep_marks({self.label: ''})

    @property
    def size(self):
        if self._row:
            return self._row['width'], self._row['height']
        if self._path.endswith('.npy'):
            return self.img.shape[1], self.img.shape[0]
        if self._path.lower().endswith(LAYERED):
            return self.img.shape[1], self.img.shape[0]
        with Image.open(self._path) as image:
            return ImageOps.exif_transpose(image).size if image.getexif().get(0x0112, 1) > 4 else image.size

    box, fills, foot, ground, light, shadow, sharp, kind, colors, why = (_of_row(name) for name in ('box', 'fills', 'foot', 'ground', 'light', 'shadow', 'sharp', 'kind', 'colors', 'why'))

    def _known(self):
        if self._row is None:
            look_at(self._among)
        return self._row

    def mask(self):
        if self._cover is None:
            self._known()
        width, height = self.size
        mask = np.frombuffer(zlib.decompress(self._cover), np.uint8).reshape(height, width).astype(np.float32) / 255
        if not (mask >= 0.5).any():
            raise NothingFound(f'{self.name}: {self._row and self._row["why"] or "no thing was found in it"}.')
        return mask

    def _edge(self):
        """Its mask after the last step of each cut-out. What was said of the old edge counts no more where there is a new one that lies elsewhere; in a picture that was made here the edge is known."""
        if self._path in _covers:
            return Edge(self.mask())
        if self._fine is None:
            mask, row = self.mask(), self._row
            if self.img[..., 3].min() < 255:
                edge = Edge(mask)
            elif self._hand.stayed is not None:
                edge = Edge(mask, False, self._hand.stayed, True)
            else:
                edge = finer(self.img, mask, is_settled=row['isSettled'], waits=True, said=' '.join(row['rim']))
                if edge.is_drawn:
                    self._hand.drawn = True
                elif edge.is_passing and edge.why and not self._hand.drawn:
                    why = _for_set(edge.why, self._hand.many)
                    self._hand.stayed = why
                    edge = Edge(edge.mask, False, why, True)
            self._fine = zlib.compress(np.rint(edge.mask * 255).astype(np.uint8), 1), edge.is_drawn, edge.why, edge.is_passing
            if edge.is_passing and edge.why and edge.why not in self._edge_notes:
                self._edge_notes = (*self._edge_notes, edge.why)
            if edge.is_drawn:
                for one in set(row['rim']).difference(edge.still):
                    row['doubt'] = ' '.join(row['doubt'].replace(one, '').split())
        cover, is_drawn, why, is_passing = self._fine
        return Edge(np.frombuffer(zlib.decompress(cover), np.uint8).reshape(self.img.shape[:2]) / np.float32(255), is_drawn, why, is_passing)

    def thing(self, img=None):
        """What stands in it on clear ground, with its own colors at the rim, cut to its place; and that place, as two slices. `img`: the photo in another light."""
        mask = self._edge().mask
        spot = edges.around(mask)
        return edges.own_colors((self.img if img is None else img)[spot].copy(), mask[spot].copy()), spot

    @property
    def cut(self):
        """What stands in it, as cg.cutout gives it."""
        edge = self._edge()
        tell_edge = not (edge.is_passing and edge.why in self._edge_told)
        if edge.is_passing and edge.why:
            self._edge_told.add(edge.why)
        made = said_if_soft(cut_along(self.img, edge, True, '', False, False, tell_edge=tell_edge))
        if edge.is_passing and edge.why:
            made._edge_notes = (edge.why,)
        doubt = self._row and (self._row['why'] or self._row['doubt'])
        if doubt:
            made.ok, made.sure, made.why = False, False, ' '.join(filter(None, [f'{doubt.rstrip(".")}.', made.why]))
            print(f'{self.name}: look at its cut-out: {doubt.rstrip(".")}.')
            selfcheck.tell('cutout', [selfcheck.Doubt('parts', doubt, self.box, {}, False)], self.img, made)
            keep_marks({self.label: once_each(self.doubt, doubt)})
        return made


@dataclass(frozen=True)
class Named:
    name: str
    why: str
    path: str = ''
    """Where the picture lies that it was before the step that left it out."""


class Several(list):
    """A list like any other. .left are those of which nothing was made, each with .name and .why."""

    def __init__(self, some=()):
        super().__init__(some)
        self.left = list(getattr(some, 'left', ()))


def listed(some):
    return '; '.join(some[:MOST_NAMED]) + (f'; and {len(some) - MOST_NAMED} more' if len(some) > MOST_NAMED else '')


class Account:
    """What one call made, what it left out, what is to be looked at in the rest or is surely wrong there, and what the person hears of it. It lies among the steps
    of the desk (selfcheck.py), so that it is forgotten together with its cell. A program that is written in one go sees no line that is printed here.
    `marks`: {name: why} of what is to be looked at; `of`: {file: the photo it was made of}; `gave`: the results themselves, each a photo or the name of a file, where they are finished as they are; `files`: {file: its mark} of all that was saved for them, None where several photos wrote it."""

    def __init__(self, tool, made, looks, says=(), faults=(), marks=None, of=None, gave=(), files=None):
        self.tool, self.line, self.made, self.left, self.looks, self.says, self.faults = tool, selfcheck._line(), [_called(one) for one in made], list(getattr(made, 'left', ())), looks, says, faults
        begins = [(name, f'look at {name}: ') for name in self.made] if marks is None else []
        self.marks, self.of = {name: look[len(begin):] for look in looks for name, begin in begins if look.startswith(begin)} if marks is None else marks, of or {}
        self.gave, self.files = {_called(one): one for one in gave}, files or {}

    def went(self, results):
        # What was left out is in the note of cg.finish.
        return 'gone' if not (self.faults or self.looks) or self not in standing() else 'on' if self.faults else 'unknown', 0

    def told(self):
        # Without a sentence the desk takes it for no fault.
        said = [one.rstrip('.') for one in (*self.faults, *self.looks)]
        # The app cuts a long sentence, and no name may be behind the cut.
        first = f'Look at {", ".join(self.marks)}. ' if len(self.marks) > 1 and len(listed(said)) > MOST_LETTERS else ''
        return {'tool': self.tool, 'line': self.line, 'check': 'look', 'why': f'{first}{listed(said)}.', 'at': None, 'numbers': {}, 'certain': bool(self.faults)} if said else {}


def _notes_of(one):
    if isinstance(one, Photo):
        notes = list(one._edge_notes)
        if one._fine and one._fine[3] and one._fine[2] and one._fine[2] not in notes:
            notes.append(one._fine[2])
        return notes
    own = getattr(one, 'edge_notes', None)
    return list(own if own is not None else getattr(one, '_edge_notes', ()))


def edge_notes(photos):
    """What the edge networks said once for a set where they stayed out, not once per photo."""
    return list(dict.fromkeys(note for one in photos for note in _notes_of(one) if note))


def carry_edge_notes(photo, sources):
    """Keep stayed-out edge notes and what was already printed from earlier steps on a derived Photo."""
    notes = list(dict.fromkeys((*photo._edge_notes, *edge_notes(sources))))
    told = set(photo._edge_told)
    for one in sources:
        told.update(getattr(one, '_edge_told', ()))
    photo._edge_notes = tuple(notes)
    photo._edge_told.update(told)
    remember_notes(photo._path, notes, photo._edge_told)
    return photo


def tell_edge_notes(prefix, photos, extra=(), told=()):
    """Collect stayed-out edge notes once, print any not yet printed, and mark them told."""
    some = list(photos)
    notes = list(dict.fromkeys((*edge_notes(some), *(note for note in extra if note))))
    already = set(told)
    for one in some:
        already.update(getattr(one, '_edge_told', ()))
    for note in notes:
        if note not in already:
            print(f'{prefix}: {note}')
            already.add(note)
    for one in some:
        if hasattr(one, '_edge_told'):
            one._edge_told.update(notes)
    return notes, already


def set_hand(photos):
    """Give a set of photos one shared edge hand so all are made by one hand and told once."""
    some = [one for one in photos if isinstance(one, Photo)]
    if not some:
        return None
    drawn = any(one._fine and one._fine[1] for one in some)
    stayed = None if drawn else next((one._fine[2] for one in some if one._fine and one._fine[3] and one._fine[2]), None)
    if stayed is not None:
        stayed = _for_set(stayed, len(some))
    told = set().union(*(one._edge_told for one in some))
    hand = _SetEdge(len(some), drawn=drawn, stayed=stayed, told=told)
    for one in some:
        one._hand = hand
    return hand


def once_each(*whys):
    """Several reasons as one, each of them once."""
    said = []
    for why in whys:
        if why and not any(why.rstrip('.') in one for one in said):
            said.append(why.rstrip('.'))
    return '; '.join(said)


def _called(one):
    return one if isinstance(one, str) else getattr(one, 'label', None) or one.name


def keep_account(tool, made, looks, says=(), faults=(), marks=None, of=None, gave=(), files=None):
    if link.desk is not None:
        link.desk.steps.append((link.desk.cell, Account(tool, made, looks, says, faults, marks, of, gave, files)))


def keep_marks(marks):
    """What is to be looked at in photos of which nothing new was made; an empty reason takes the mark away."""
    keep_account('cutout', [], [], marks=marks)


def marks_now():
    """{name: why} of all photos that somebody has to look at. Who makes a photo anew says anew what is to be looked at in it."""
    marks = {}
    for _, step in link.desk.steps if link.desk else ():
        if isinstance(step, Account):
            for name in (*step.made, *(one.name for one in step.left)):
                marks.pop(name, None)
            marks.update(step.marks)
    return {name: why for name, why in marks.items() if why}


def files_of():
    """{file: the photo it was made of}, of all steps so far."""
    return {file: name for _, step in link.desk.steps if isinstance(step, Account) for file, name in step.of.items()}


def standing():
    """Of all calls the last for each name: what an earlier one said of it counts no more."""
    if link.desk is None:
        return []
    last = {name: step for _, step in link.desk.steps if isinstance(step, Account) for name in (*step.made, *(one.name for one in step.left))}
    return list(dict.fromkeys(last.values()))


def given_so_far():
    """What the sets of this program have given and no later one has gone on from, and {file: its mark} of what was saved for them."""
    gave, files = {}, {}
    for _, step in link.desk.steps if link.desk else ():
        if isinstance(step, Account) and (step.gave or step.left):
            for name in (*step.made, *(one.name for one in step.left)):
                gave.pop(name, None)
            gave.update(step.gave)
            files.update(step.files)
    return list(gave.values()), files


def left_now():
    """{name: what left it out} of all that no call has made so far. Of several calls the last word on a name counts."""
    left = {}
    for _, step in link.desk.steps:
        if isinstance(step, Account):
            for name in step.made:
                left.pop(name, None)
            left.update({one.name: one for one in step.left})
    return left


def stem_of(name):
    """Without the ending of a picture; a dot in a name of another kind is a part of it."""
    stem, ending = os.path.splitext(name)
    return stem if ending.lower() in PHOTOS else name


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


DRAWING = 'it is a drawing of flat colors, such as a logo, and not a photo like the others'


def _not_sure(row):
    """Only on a plain ground is what reaches the edge, or what runs on beside the cut-out, surely of the thing. In a room, on cloth or among other things it may be something else, so that is no reason to leave a photo out: somebody must look."""
    if row['isCutOff'] and row['why']:
        row['why'], row['isCutOff'] = '', False
        row['doubt'] = ' '.join(filter(None, ['What was cut out reaches the edge of the photo, so a part of the thing may be missing, or something beside it was cut out with it.', row['doubt']]))


def _looked_over(one):
    """Nobody looks at each cut-out of a large set. A photo of whose thing a part seems to be left out is not taken, unless a second finder saw the cut and the app
    has no doubt about it either, or other things are around it: then it is only told. One that came on clear ground is as somebody wanted it."""
    row = one._row
    if row['kind'] == 'scene':
        _not_sure(row)
    lost, name = '', 'why' if row['why'] else 'doubt'
    if row['box'] and not row['why']:
        key = _print_of(one._path), hash(one._cover)
        if key not in _lost:
            _lost[key] = '' if one.img[..., 3].min() < 255 else ' '.join(part.why for part in selfcheck.doubts_of('parts', check.parts(one.img, one.mask())))
        lost = _lost[key]
        if lost and row['kind'] != 'scene' and (row['doubt'] or not row['isSeenTwice']):
            name = 'why'
            # Where its thing stands and how large it is was measured on a part of it, and must not shape what is usual among the others.
            row['isPart'] = True
    said = [lost, row[name] or row['doubt']]
    if any(said):
        row[name] = ' '.join(f'{one.rstrip(".")}.' for one in [*said, row['later']] if one)


def look_at(photos):
    """Several go up at once, for the app cuts them out side by side. Where the thing lies in a picture that was made here is known, and it is only measured."""
    for one in photos:
        if one._row is None and one._cover is not None:
            value, _ = asked('measured', {}, [one.img, packed(one.mask(), one.img.shape[:2])])
            one._row, = value['rows']
    todo = [one for one in photos if one._row is None]
    for start in range(0, len(todo), MOST_AT_ONCE):
        some = todo[start:start + MOST_AT_ONCE]
        value, covers = asked_in_rounds('photos', {}, [one.img for one in some])
        for one, row, cover in zip(some, value['rows'], covers):
            one._row, one._cover = row, zlib.compress(cover, 1)
            _looked_over(one)


def standing_free(photo):
    """The thing of a photo without its ground, for a place on a card where a thing stands free, and what is to be looked at in it. What is cut out already stays."""
    if photo.img[..., 3].min() < 255:
        return seen_of(photo), photo.doubt.rstrip('.')
    if photo._cover is None:
        look_at([photo])
    if photo._row and photo._row['why']:
        raise NothingFound(photo._row['why'])
    return seen_of(photo.thing()[0]), photo._row['doubt'].rstrip('.') if photo._row else photo.doubt


def _in_order(name):
    return [int(part) if part.isdigit() else part.casefold() for part in re.split(r'(\d+)', name)]


def photos_in(folder):
    names = os.listdir(folder) if os.path.isdir(folder) else []
    return sorted((name for name in names if os.path.splitext(name)[1].lower() in PHOTOS and not name.startswith('.')), key=_in_order)


def path_of(name):
    """The given one before one of the same name that was saved here: a set is of the photos as they came."""
    path = next((path for path in (os.path.join(GIVEN, name), name) if os.path.isfile(path)), None)
    if not path or os.path.basename(name) != name:
        raise WrongCall(f'there is no photo {name!r}. Files here: {", ".join(names_here()) or "none"}.')
    return path


def photo_of(one, name=None, n=1):
    if isinstance(one, Photo) and name in (None, one.name):
        return one
    if isinstance(one, str):
        path = path_of(one)
        notes, told = notes_of_file(path)
        return Photo(name or one, path, edge_notes=notes, edge_told=told)
    notes, told = _notes_of(one), set(getattr(one, '_edge_told', ()))
    # A variant lies in a file, too, and need not be opened for its name.
    if hasattr(one, '_path'):
        saved, saved_told = notes_of_file(one._path)
        return Photo(name or one.name, one._path, getattr(one, 'doubt', ''), edge_notes=(*notes, *saved), edge_told=told | saved_told)
    img = in_it(one)
    if img is None:
        raise WrongCall(f'a set is made of photos, names or pictures, and this is a {type(one).__name__}.')
    path = laid_down(img)
    saved, saved_told = notes_of_file(path)
    return Photo(name or getattr(one, 'name', None) or f'picture {n}', path, edge_notes=(*notes, *saved), edge_told=told | saved_told)


def unread(photos):
    """{number: why} of those whose given file cannot be read, looked through side by side. What was made here can."""
    asked = {n: _print_of(one._path) for n, one in enumerate(photos) if os.path.dirname(one._path) == GIVEN}
    new = [key for key in dict.fromkeys(asked.values()) if key not in _unread]
    if new:
        with ThreadPoolExecutor(MOST_AT_ONCE) as side_by_side:
            _unread.update(zip(new, side_by_side.map(lambda key: why_unreadable(key[0]), new)))
    return {n: _unread[key] for n, key in asked.items() if _unread[key]}


def set_of(some):
    """Whatever was given for a set, as a list of photos: photos, names, pictures, or names with their pictures. Files that cannot be read stand in .left, and .at has the place of each of the others in what was given."""
    if isinstance(some, dict):
        made = [photo_of(one, str(name)) for name, one in some.items()]
    else:
        made = [photo_of(one, n=n) for n, one in enumerate(some if isinstance(some, (list, tuple)) else [some], 1)]
    if not made or len(made) > MOST_PHOTOS:
        raise WrongCall(f'a set has 1 to {MOST_PHOTOS} photos, and this has {len(made)}.')
    closed = unread(made)
    left = [Named(made[n].name, f'it {why}') for n, why in closed.items()]
    if len(left) == len(made):
        raise WrongCall(f'none of these can be read: {listed([f"{one.name}: {one.why}" for one in left])}.')
    names = [one.name for one in made]
    for n, one in enumerate(made):
        if names.count(one.name) > 1 and one._nth is None:
            # The same photo given twice is two in the list.
            made[n] = copy(one)
            made[n]._nth = names[:n + 1].count(one.name)
    at, made = [n for n in range(len(made)) if n not in closed], Several(one for n, one in enumerate(made) if n not in closed)
    made.at, made.left = at, left
    if left:
        print(f'Left out of the set: {listed([f"{one.name}: {one.why}" for one in left])}.')
        # It says nothing of the others, or what another call left of them would be forgotten.
        none = Several()
        none.left = left
        keep_account('photos', none, [])
    fresh = [one for one in made if len(one._among) == 1]
    for one in fresh:
        one._among = made
    if fresh:
        set_hand(fresh)
    return made


@told
def photos(names=None):
    """cg.photos(names=None) -> the given photos as a set: a list, each with .name and .img, its picture; of its thing .box, .fills, .foot and .cut, of itself .size, .ground, .light, and .why, which says why it has no place in a set.

    cg.photos(["a.jpg", "b.jpg"]) takes only these. Each knows of its thing .box, .fills (the share of its picture that it takes, 0 to 1), .foot (the share of the height at which it stands) and .cut
    (as cg.cutout gives it); of itself .size, .ground, .light and .why, which says why it has no place in a set. All are looked at together, once.
    .img is read only: paint on one.img.copy(). one.img = cg.cutout(one.img, mask=mask) puts a better cut-out there, and one.img = one.cut says that it is right."""
    if names is not None:
        return Several(set_of(names))
    here, closed = photos_in(GIVEN), [name for name in names_here() if name.lower().endswith(CLOSED)]
    if not here:
        raise WrongCall(f'no photo was given{f" that can be opened here: {listed(closed)} must be saved as jpg or png first" if closed else ""}.')
    made = Several(set_of(here))
    if closed:
        made.left += [Named(name, 'a file of this kind cannot be opened here: save it as jpg or png') for name in closed]
        print(f'cg.photos: not in the set, for files of this kind cannot be opened here: {listed(closed)}. As jpg or png they can.')
        keep_account('photos', made, [])
    return made


def reckoned(photos, how, without=()):
    look_at(photos)
    unknown = {'facts': None, 'box': None, 'fills': None, 'foot': None}
    value, _ = asked('usual', {'how': how, 'rows': [{**one._row, **(unknown if one._row.get('isPart') or one in without else {}), 'name': one.name} for one in photos]}, [])
    return value


@told
def usual(photos):
    """cg.usual(photos) -> what most of them have in common: .size, .fills, .foot, .ground, .light and .shadow; .odd names those that stand apart, .twice those that are the same photo.

    .size is (width, height), .fills (how much of its picture the thing takes, None where they do
    not agree), .foot (at which share of the height it stands), .ground ("#rrggbb"), .light and .shadow (0 to 1).
    .odd names those that stand apart, each with .name and .why; one that says "look at this one" is not sure. .twice has lists of names that are the same photo at another size or saved again."""
    some = set_of(photos)
    look_at(some)
    drawn = drawings(some)
    alike = [one for one in some if one not in drawn]
    value, (apart, dark) = reckoned(alike, None), standing_apart(alike)
    own, said = value['usual'], {one['n']: one['why'] for one in value['odd']}
    # Ground, shadow and tint of a much darker photo follow from its light.
    why = {n: '; '.join(filter(None, [apart.get(n), None if n in dark else said.get(n)])) for n in {**said, **apart}}
    odd = {id(alike[n]): text for n, text in why.items()} | {id(one): DRAWING for one in drawn}
    return Usual((own['width'], own['height']), own['fills'], own['foot'], own['ground'], round(own['brightness'], 3), own['shadow'],
                 [Named(one.name, odd[id(one)]) for one in some if id(one) in odd], [[alike[n].name for n in all_one] for all_one in value['twice']])
