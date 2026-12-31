"""One layered file, a list, and one result for each of its rows: a layered file whose words stay words, and the finished picture beside it."""
import os
import re
import unicodedata
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from PIL import Image

from .layered import IS_LAYERED, Layered, as_strip, asked_or_refused, bytes_of, finished_picture, lay_file, pictures_strip
from .layers import Doc
from .layout import in_it, sized
from .pictures import ENDINGS, GIVEN, names_here
from .seeing import NothingFound
from .sets import Named, Photo, Several, keep_account, look_at, photo_of, photos_in, standing_free
from .told import WrongCall, told

MOST_ROWS, MOST_IN_A_CALL, MOST_PIXELS, MOST_BYTES, MOST_TOLD = 1000, 60, 120_000_000, 400_000_000, 20
"""Rows of a list; and of one call the rows, the pixels of the photos that go up, and about how much comes back. Sentences that are printed of each kind."""
KINDS = {'psd': None, 'jpg': {'quality': 92, 'subsampling': 0}, 'png': {'compress_level': 3}, 'webp': {'quality': 92}, 'tif': {'compression': 'tiff_lzw'}}
LISTS = ('.csv', '.tsv', '.txt')
IS_NO_DOUBT = 'its cell is empty'
"""What the kit says of a layer that a row leaves out: that is as the list has it."""

_written = set()
"""Pictures saved from here. A row that is made again must not take one of them for the photo it names."""


class Variant:
    """One row, made. .files are its names in this folder, .row is its row of the list, .told what the kit says of it, and .doubt what of that is to be looked at."""

    def __init__(self, name, row, files, told):
        self.name, self.row, self.files, self.told = name, row, files, told

    @property
    def doubt(self):
        return ' '.join(one for one in self.told if IS_NO_DOUBT not in one)

    def __repr__(self):
        return f'<variant {self.name}: {", ".join(self.files)}>'

    @property
    def _path(self):
        return next((one for one in self.files if IS_LAYERED.search(one)), self.files[0])

    @property
    def img(self):
        """The finished picture."""
        return Photo(self.name, self._path).img


def _card_in(card):
    """Its bytes and its ending."""
    if isinstance(card, Doc):
        return bytes_of(card), 'psd'
    if isinstance(card, Layered):
        return card._data, os.path.splitext(card.name)[1][1:].lower()
    path = next((path for path in (card, os.path.join(GIVEN, card)) if os.path.isfile(path)), None) if isinstance(card, str) and IS_LAYERED.search(card) else None
    if not path:
        raise WrongCall(f'card must be the name of a layered file, what cg.layered gave, or a cg.doc page, not {card!r}. Files here: {", ".join(names_here()) or "none"}.')
    with open(path, 'rb') as file:
        return file.read(), os.path.splitext(path)[1][1:].lower()


def _list_in(name):
    path = next((path for path in (os.path.join(GIVEN, name), name) if os.path.isfile(path)), None)
    if not path or not name.lower().endswith(LISTS):
        raise WrongCall(f'rows must be the name of a list ({", ".join(LISTS)}), or a list of {{"column": value}}, not {name!r}. Files here: {", ".join(names_here()) or "none"}.')
    with open(path, 'rb') as file:
        data = file.read()
    for coding in ('utf-16',) if data[:2] in (b'\xff\xfe', b'\xfe\xff') else ('utf-8-sig', 'cp1252', 'latin-1'):
        try:
            text = data.decode(coding)
            break
        except UnicodeDecodeError:
            continue
    value, _ = asked_or_refused('rows', {'name': name, 'text': text}, [])
    return value['columns'], value['rows']


def _cell(value):
    if value is None:
        return ''
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value)


def _rows_in(rows):
    """Columns, rows of texts, and the pictures that stood in them, by the name that stands there now."""
    if isinstance(rows, str):
        return *_list_in(rows), {}
    if not isinstance(rows, (list, tuple)) or not rows or not all(isinstance(one, dict) and one for one in rows):
        raise WrongCall('rows must be the name of a csv file, or a list with a {"column": value} for each result.')
    columns, pictures, made = list(dict.fromkeys(str(key) for row in rows for key in row)), {}, []
    for n, row in enumerate(rows, 1):
        # A row without a column says nothing of its layer, which stays; an empty cell takes the words away.
        cells = {}
        for key, value in row.items():
            if in_it(value) is not None:
                name = f'row-{n}-{re.sub(r"[^A-Za-z0-9]+", "-", str(key))}.png'
                pictures[name] = photo_of(value, None if hasattr(value, 'name') else f'the picture in row {n}')
                value = name
            cells[str(key)] = _cell(value)
        made.append(cells)
    return columns, made, pictures


def _key(name):
    return unicodedata.normalize('NFC', os.path.basename(name.strip().replace('\\', '/')).casefold())


def _photos_here():
    """The photos that a cell may name, by their names without capitals, with their ending and without."""
    given = photos_in(GIVEN)
    here = [name for name in photos_in('.') if name not in _written and name not in given]
    by = {}
    for name in [*given, *here]:
        by.setdefault(os.path.splitext(_key(name))[0], name)
    # A whole name counts before one without its ending.
    by.update({_key(name): name for name in [*here, *given]})
    return by


def _put_in(put, columns, rows, layers):
    """Which layer takes which column. A function of the row becomes a column of its own."""
    if put is None:
        return {}
    if not isinstance(put, dict):
        raise WrongCall('put must be {"Layer": "column"}, or a function of the row in the place of a column.')
    known, made = {one.strip().casefold(): one for one in columns}, {}
    for layer, take in put.items():
        layer = layers.find(layer).name
        if callable(take):
            column = f'{layer} of put'
            for n, row in enumerate(rows, 1):
                try:
                    row[column] = _cell(take({key: value for key, value in row.items() if not key.endswith(' of put')}))
                except Exception as error:
                    raise WrongCall(f'the function for “{layer}” stopped at row {n}: {type(error).__name__}: {error}.') from None
            columns.append(column)
        else:
            column = known.get(str(take).strip().casefold())
            if column is None:
                raise WrongCall(f'the list has no column {take!r} for “{layer}”. It has: {", ".join(columns)}.')
        made[layer] = column
    return made


def _naming(name, columns, rows):
    if name is None:
        return None
    if callable(name):
        return [str(name(row)) for row in rows]
    if isinstance(name, (list, tuple)):
        if len(name) != len(rows):
            raise WrongCall(f'name has {len(name)} names, and there are {len(rows)} rows.')
        return [str(one) for one in name]
    known = {one.strip().casefold() for one in columns}
    if isinstance(name, str) and '{' not in name and name.strip().casefold() in known:
        name = f'{{{name.strip()}}}'
    holes = re.findall(r'\{([^{}]+)\}', name) if isinstance(name, str) else []
    if not holes:
        raise WrongCall(f'name must be a column, a text with one in braces such as "card {{{columns[0]}}}" or {{number}}, a function of the row, or a list, not {name!r}.')
    lacks = [one for one in holes if one != 'number' and one.strip().casefold() not in known]
    if lacks:
        raise WrongCall(f'the list has no column {lacks[0]!r} for the name. It has: {", ".join(columns)}.')
    return name


def _sizes_in(sizes):
    made = []
    for one in sizes or ():
        found = re.fullmatch(r'\s*(\d{2,5})\s*[x×]\s*(\d{2,5})\s*', one) if isinstance(one, str) else None
        try:
            width, height = (int(side) for side in (found.groups() if found else one))
        except (TypeError, ValueError):
            raise WrongCall(f'sizes must be a list of (width, height), not {one!r}.') from None
        made.append(f'{width}x{height}')
    return made


def _photos_of(rows, pairs, pictures, edge):
    """The photos that the rows name, each once and no larger than it can be seen; why some cannot be had; and what is to be looked at in others.
    Where the card has a thing that stands free, the thing of the photo is cut out."""
    here, wanted, free = _photos_here(), {}, set()
    for pair in pairs:
        if pair['kind'] != 'photo':
            continue
        for row in rows:
            cell = row.get(pair['column'], '')
            name = cell if cell in pictures else here.get(_key(cell)) or here.get(os.path.splitext(_key(cell))[0])
            if cell.strip() and name:
                row[pair['column']] = name
                wanted[name] = wanted.get(name) or pictures.get(name) or photo_of(name)
                if pair['isLoose']:
                    free.add(name)
    look_at([one for name, one in wanted.items() if name in free and one._cover is None and one.img[..., 3].min() == 255])
    made, why, looks = {}, {}, {}
    for name, one in wanted.items():
        img, doubt = one.img, ''
        if name in free:
            try:
                img, doubt = standing_free(one)
            except NothingFound as error:
                why[name] = f'the photo {one.name} cannot be used: {str(error).rstrip(".")}'
                continue
        if doubt:
            looks[name] = f'Look at the cut-out of {one.name}: {doubt}'
        by = edge / max(img.shape[:2])
        made[name] = sized(img, max(1, round(img.shape[1] * by)), max(1, round(img.shape[0] * by))) if by < 1 else np.array(img)
    return made, why, looks


def _calls(rows, columns, photos, size):
    """So many rows a call that neither the photos going up nor the files coming back are too much for one."""
    most = max(1, min(MOST_IN_A_CALL, MOST_BYTES // max(1, size)))
    start, held = 0, {}
    for n, row in enumerate(rows):
        own = {row[column]: photos[row[column]] for column in columns if row.get(column) in photos}
        if n > start and (n - start >= most or sum(one.shape[0] * one.shape[1] for one in {**held, **own}.values()) > MOST_PIXELS):
            yield start, n, held
            start, held = n, {}
        held = {**held, **own}
    yield start, len(rows), held


def _listed(sentences):
    """Each sentence once, with all it is said of: {sentence: names}."""
    said = [f'{sentence.rstrip(".")}: {", ".join(names[:MOST_TOLD])}{f" and {len(names) - MOST_TOLD} more" if len(names) > MOST_TOLD else ""}' for sentence, names in sentences.items()]
    return [*said[:MOST_TOLD], *([f'and {len(said) - MOST_TOLD} more like that'] if len(said) > MOST_TOLD else [])]


def _save(name, ending, data, kinds):
    """The files of one row, side by side with those of others: writing a picture leaves the other rows room to go on."""
    files = []
    for kind in kinds:
        file = f'{name}.{ending if kind == "psd" else kind}'
        if kind == 'psd':
            lay_file(file, data)
        else:
            image = Image.fromarray(finished_picture(data))
            if kind == 'jpg':
                page = Image.new('RGB', image.size, (255, 255, 255))
                page.paste(image, mask=image.getchannel('A'))
                image = page
            image.save(f'.part-{file}', ENDINGS[f'.{kind}'], **KINDS[kind])
            os.replace(f'.part-{file}', file)
            _written.add(file)
        files.append(file)
    return files


@told
def variants(card, rows, put=None, name=None, sizes=None, files=('psd', 'jpg')):
    """cg.variants("card.psd", "prices.csv") -> one result for each row of the list: each has .name, .files (a layered file and a picture, saved here) and .img.
    card: a layered file by its name, what cg.layered gave, or a cg.doc page. rows: a csv file, or a list of {"column": value}, where one may be a picture.
    A column goes to the layer that is called like it or holds its words; put={"Title": "product"} says it yourself, a function of the row does, too.
    A cell names a photo for a picture layer, "#c0392b" is a color, an empty one hides its words. name="{sku}" names the files; sizes=[(1080, 1080)] lays it out anew.
    Each is checked: words that have no room, a photo that is not there, words that can hardly be told from their ground. Rows that cannot be made
    are not in what comes back: .left has each with .name and .why. one.doubt says what to look at. cg.finish(made, note) hands over all their files."""
    data, ending = _card_in(card)
    kinds = [str(one).lower().lstrip('.').replace('jpeg', 'jpg') for one in ((files,) if isinstance(files, str) else files)]
    if not kinds or set(kinds) - set(KINDS):
        raise WrongCall(f'files must be some of {", ".join(KINDS)}, not {files!r}.')
    columns, rows, pictures = _rows_in(rows)
    if len(rows) > MOST_ROWS:
        raise WrongCall(f'the list has {len(rows)} rows, and {MOST_ROWS} at a time are the most: rows[:{MOST_ROWS}] first.')
    given, layers = [dict(row) for row in rows], Layered(f'card.{ending}', data)
    put, formats = _put_in(put, columns, rows, layers), _sizes_in(sizes)
    naming = _naming(name, columns, rows)
    found, _ = asked_or_refused('pairs', {'bytes': len(data), 'names': [*pictures, *sorted(set(_photos_here().values()))], 'put': put, 'rows': rows}, [as_strip(data)])
    pairs = found['pairs']
    if not pairs:
        raise WrongCall(f'no column goes to a layer by its name or its words. Say which: put={{"Title": "{columns[0]}"}}. Columns: {", ".join(columns)}. Layers: {", ".join(one.name for one in layers.layers)}.')
    for column in found['lost']:
        print(f'cg.variants: no layer takes the column “{column}”, so every result shows what the card has. put={{"Layer": "{column}"}} says where it belongs.')
    edge = 2 * max([found['width'], found['height'], *(int(side) for one in formats for side in one.split('x'))])
    photos, why, looks = _photos_of(rows, pairs, pictures, edge)
    takes, plan = [one['column'] for one in pairs if one['kind'] == 'photo'], {one['layer']: one['column'] for one in pairs}
    made, left, notes = [], [], []
    with ThreadPoolExecutor() as side_by_side:
        for start, end, some in _calls(rows, takes, photos, len(data)):
            facts, strip = pictures_strip(list(some.items())) if some else ([], None)
            args = {'bytes': len(data), 'from': start, 'to': end, 'naming': naming, 'pictures': facts, 'put': plan, 'rows': rows, 'sizes': formats}
            value, blocks = asked_or_refused('variants', args, [as_strip(data), *([] if strip is None else [strip])])
            def called(one):
                own = value['names'][one['row']] + (f'-{one["size"]}' if one['size'] else '')
                return f'{own}-new' if any(os.path.exists(os.path.join(GIVEN, f'{own}.{kind}')) for kind in (ending, *kinds)) else own
            said = {}
            for one in value['doubts']:
                said.setdefault((one['row'], one['size']), []).append(one['say'])
            for one in value['made']:
                said.setdefault((one['row'], one['size']), []).extend(looks[cell] for cell in (rows[one['row']].get(column) for column in takes) if cell in looks)
            saved = list(side_by_side.map(lambda each: (each[0], called(each[0]), _save(called(each[0]), ending, each[1], kinds)), zip(value['made'], blocks)))
            made += [((one['row'], one['size']), Variant(own, given[one['row']], files, said.get((one['row'], one['size']), []))) for one, own, files in saved]
            for one in value['left']:
                cells = [rows[one['row']].get(column) for column in takes]
                own = next((why[cell] for cell in cells if cell in why), one['why'])
                left.append(((one['row'], one['size']), Named(called(one), own)))
            notes += [one for one in value['notes'] if one not in notes]
    out = Several(one for _, one in sorted(made, key=lambda each: each[0]))
    out.left = [one for _, one in sorted(left, key=lambda each: each[0])]
    print(f'cg.variants: {len(out)} of {len(out) + len(out.left)} are made.')
    for note in notes:
        print(f'cg.variants: {note}')
    for one in out.left[:MOST_TOLD]:
        print(f'cg.variants: {one.name} is not made: {one.why}.')
    sentences = {}
    for one in out:
        for sentence in one.told:
            sentences.setdefault(sentence, []).append(one.name)
    for one in _listed(sentences):
        print(f'cg.variants: {one}.')
    keep_account('variants', out, _listed({sentence: names for sentence, names in sentences.items() if IS_NO_DOUBT not in sentence}))
    return out
