"""One layered file, a list, and one result for each of its rows: a layered file whose words stay words, and the finished picture beside it."""
import os
import re
import unicodedata
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from PIL import Image

from .layered import IS_LAYERED, Layered, as_strip, asked_or_refused, bytes_of, lay_file, pictures_strip
from .layers import Doc
from .layout import in_it, sized
from .pictures import ENDINGS, GIVEN, finished_picture, names_here
from .rows import left_over, naming, put_in, rows_in
from .seeing import NothingFound
from .sets import Named, Photo, Several, edge_notes, keep_account, look_at, marks_now, notes_of_file, once_each, photo_of, photos_in, remember_notes, set_hand, standing_free, tell_edge_notes, unread
from .told import WrongCall, told

MOST_ROWS, MOST_IN_A_CALL, MOST_PIXELS, MOST_BYTES, MOST_TOLD, MOST_LETTERS = 1000, 60, 120_000_000, 400_000_000, 20, 4000
"""Rows of a list; and of one call the rows, the pixels of the photos that go up, and about how much comes back. Sentences that are printed of each kind.
And letters of a cell: no card has room for more, and a list of a shop may hold whole pages in one of its columns."""
KINDS = {'psd': None, 'jpg': {'quality': 92, 'subsampling': 0}, 'png': {'compress_level': 3}, 'webp': {'quality': 92}, 'tif': {'compression': 'tiff_lzw'}}
IS_NO_DOUBT = 'its cell is empty'
"""What the kit says of a layer that a row leaves out: that is as the list has it."""

_written = set()
"""Pictures saved from here. A row that is made again must not take one of them for the photo it names."""


class Variant:
    """One row, made. .files are its names in this folder, .row is its row of the list, .told what the kit says of it, and .doubt what of that is to be looked at."""

    def __init__(self, name, row, files, told, edge_notes=(), edge_told=()):
        self.name, self.row, self.files, self.told = name, row, files, told
        self._edge_notes, self._edge_told = tuple(edge_notes), set(edge_told)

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
    """Its bytes, its ending, what it is called, and where its file lies if given by name."""
    if isinstance(card, Doc):
        return bytes_of(card), 'psd', 'the page', None
    if isinstance(card, Layered):
        return card._data, os.path.splitext(card.name)[1][1:].lower(), card.name, None
    path = next((path for path in (card, os.path.join(GIVEN, card)) if os.path.isfile(path)), None) if isinstance(card, str) and IS_LAYERED.search(card) else None
    if not path:
        raise WrongCall(f'card must be the name of a layered file, what cg.layered gave, or a cg.doc page, not {card!r}. Files here: {", ".join(names_here()) or "none"}.')
    with open(path, 'rb') as file:
        return file.read(), os.path.splitext(path)[1][1:].lower(), card, path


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
    names = list(wanted)
    why = {names[n]: f'the photo {wanted[names[n]].name} {one}' for n, one in unread(list(wanted.values())).items()}
    wanted = {name: one for name, one in wanted.items() if name not in why}
    free_photos = [one for name, one in wanted.items() if name in free and one.img[..., 3].min() == 255]
    set_hand(free_photos)
    look_at([one for one in free_photos if one._cover is None])
    made, looks = {}, {}
    for name, one in wanted.items():
        img, doubt = one.img, once_each(one.doubt, marks_now().get(one.label))
        if name in free:
            try:
                img, unsure = standing_free(one)
                doubt = once_each(doubt, unsure)
            except NothingFound as error:
                why[name] = f'the photo {one.name} cannot be used: {str(error).rstrip(".")}'
                continue
        if doubt:
            looks[name] = f'Look at the cut-out of {one.name}: {doubt}'
        by = edge / max(img.shape[:2])
        made[name] = sized(img, max(1, round(img.shape[1] * by)), max(1, round(img.shape[0] * by))) if by < 1 else np.array(img)
    return made, why, looks, {name: one for name, one in wanted.items() if name not in why}


def _calls(rows, columns, photos, size, wrong):
    """So many rows a call that neither the photos going up nor the files coming back are too much for one, and none of the `wrong` ones."""
    most = max(1, min(MOST_IN_A_CALL, MOST_BYTES // max(1, size)))
    start, held = 0, {}
    for n, row in enumerate(rows):
        if n in wrong:
            if n > start:
                yield start, n, held
            start, held = n + 1, {}
            continue
        own = {row[column]: photos[row[column]] for column in columns if row.get(column) in photos}
        if n > start and (n - start >= most or sum(one.shape[0] * one.shape[1] for one in {**held, **own}.values()) > MOST_PIXELS):
            yield start, n, held
            start, held = n, {}
        held = {**held, **own}
    if start < len(rows):
        yield start, len(rows), held


def _without_cell(layer, kind, template):
    """A row that has no such column says nothing of the layer, so that a card for one thing still shows the price or the photo of another."""
    return f'“{layer.name}” {f"says “{layer.text}”" if kind == "words" else "shows its old picture"} there, as in {template}, for the row has nothing for it'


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
    """cg.variants(card, rows, put=None, name=None, sizes=None) -> one result for each row of a list: each has .name, .files (a layered file and a picture, saved here) and .img. card: a layered file; rows: a csv file, or a list of {"column": value}. A column goes to the layer that is called like it. What went nowhere is printed: read that, for a wrong price looks right. Rows that cannot be made are in .left, with .name and .why.

    card: a layered file by its name, what cg.layered gave, or a cg.doc page. rows: a csv file, or a list of {"column": value}, where one may be a picture.
    A column goes to the layer that is called like it or holds its words; put={"Title": "product"} says it yourself, as does a function of the row, and None keeps a layer
    as it is. What went nowhere, and words that are the same on all, are printed: read that, for a wrong price looks right. A cell names a photo for a picture layer,
    "#c0392b" is a color, an empty one hides its words. name="{sku}" names the files; sizes=[(1080, 1080)] lays it out anew. Each is checked: words that have no room,
    a photo that is not there. Rows that cannot be made are in .left, with .name and .why; one.doubt says what to look at. cg.finish(made, note) hands over all files."""
    data, ending, template, card_path = _card_in(card)
    kinds = [str(one).lower().lstrip('.').replace('jpeg', 'jpg') for one in ((files,) if isinstance(files, str) else files)]
    if not kinds or set(kinds) - set(KINDS):
        raise WrongCall(f'files must be some of {", ".join(KINDS)}, not {files!r}.')
    table, layers = rows_in(rows), Layered(card if isinstance(card, str) else f'card.{ending}', data)
    rows, given = table.rows, [dict(row) for row in table.rows]
    for row in rows:
        row.update({column: cell[:MOST_LETTERS] for column, cell in row.items() if len(cell) > MOST_LETTERS})
    if len(rows) > MOST_ROWS:
        raise WrongCall(f'the list has {len(rows)} rows, and {MOST_ROWS} at a time are the most: rows[:{MOST_ROWS}] first.')
    if len(table.wrong) == len(rows):
        raise WrongCall(f'no row of the list can be read for certain. Of the first {table.wrong[0]}.')
    (put, stays), formats, called_by = put_in(put, table, layers), _sizes_in(sizes), naming(name, table)
    found, _ = asked_or_refused('pairs', {'bytes': len(data), 'names': [*table.pictures, *sorted(set(_photos_here().values()))], 'put': put, 'rows': table.sound}, [as_strip(data)])
    pairs = [one for one in found['pairs'] if one['layer'] not in stays]
    if not pairs:
        raise WrongCall(f'no column goes to a layer by its name or its words. Say which: put={{"Title": "{table.columns[0]}"}}. Columns: {", ".join(table.columns)}. Layers: {", ".join(one.name for one in layers.layers)}.')
    if called_by is None and found['named']:
        table.read.add(found['named'])
    over = left_over(table, pairs, found, layers, template, stays)
    for one in [*table.says, *over.notes, *(f'{one}.' for one in [*over.faults, *over.looks])]:
        print(f'cg.variants: {one}')
    edge = 2 * max([found['width'], found['height'], *(int(side) for one in formats for side in one.split('x'))])
    photos, why, looks, used_photos = _photos_of(table.sound, pairs, table.pictures, edge)
    takes, plan = [one['column'] for one in pairs if one['kind'] == 'photo'], {one['layer']: one['column'] for one in pairs}
    if isinstance(card, Layered):
        card_notes = list(dict.fromkeys(note for layer, own in card._edge_notes.items() if layer not in plan and not any(one.name == layer and one.hidden for one in card.layers) for note in own))
        card_told = set(card._edge_told)
    else:
        card_notes, card_told = notes_of_file(card_path)
    # Without a picture of each, the layered files can be made of a card that only Photoshop can draw.
    layered = [one['layer'] for one in pairs if one['kind'] == 'photo'] if found['undrawn'] and kinds == ['psd'] and not formats else None
    made, left, notes, names, stayed, undrawn, cannot = [], [], [], [], {}, 0, '; '.join(found['undrawn'][:4])
    with ThreadPoolExecutor() as side_by_side:
        for start, end, some in _calls(rows, takes, photos, len(data), table.wrong):
            facts, strip = pictures_strip(list(some.items())) if some else ([], None)
            args = {'bytes': len(data), 'from': start, 'to': end, 'layered': layered, 'naming': called_by, 'pictures': facts, 'put': plan, 'rows': rows, 'sizes': formats}
            value, blocks = asked_or_refused('variants', args, [as_strip(data), *([] if strip is None else [strip])])
            names = value['names']

            def called(one):
                own = names[one['row']] + (f'-{one["size"]}' if one['size'] else '')
                return f'{own}-new' if any(os.path.exists(os.path.join(GIVEN, f'{own}.{kind}')) for kind in (ending, *kinds)) else own
            said = {}
            for one in value['doubts']:
                said.setdefault((one['row'], one['size']), []).append(one['say'])
            for one in value['made']:
                row, own = rows[one['row']], said.setdefault((one['row'], one['size']), [])
                own.extend(looks[cell] for cell in map(row.get, takes) if cell in looks)
                if isinstance(card, Layered):
                    own.extend(f'Look at {why}' for layer, why in card._unsure.items() if why and layer not in plan)
                for pair in pairs:
                    if pair['column'] not in row and pair['kind'] != 'color':
                        own.append(_without_cell(layers.find(pair['layer']), pair['kind'], template))
                        stayed.setdefault(own[-1], []).append(called(one))
            saved = list(side_by_side.map(lambda each: (each[0], called(each[0]), _save(called(each[0]), ending, each[1], kinds)), zip(value['made'], blocks)))
            made += [((one['row'], one['size']), Variant(own, given[one['row']], files, said.get((one['row'], one['size']), []),
                      edge_notes=list(dict.fromkeys((*card_notes, *edge_notes([used_photos[cell] for cell in map(rows[one['row']].get, takes) if cell in used_photos])))))) for one, own, files in saved]
            undrawn += sum(not one['isDrawn'] for one in value['made'])
            for one in value['left']:
                own = next((why[cell] for cell in map(rows[one['row']].get, takes) if cell in why), None)
                left.append(((one['row'], one['size']), Named(called(one), own or one['why']), own is None and one['isUndrawn']))
            notes += [one for one in value['notes'] if one not in notes]
    if left and not made and all(is_undrawn for _, _, is_undrawn in left):
        raise WrongCall(f'the app cannot draw this card, so there is no picture of it to give: {cannot}. files="psd" makes the layered file of each row alone, and Photoshop draws those.')
    left += [((n, size), Named(called({'row': n, 'size': size}), one), False) for n, one in table.wrong.items() for size in (formats if len(formats) > 1 else [''])]
    out = Several(one for _, one in sorted(made, key=lambda each: each[0]))
    out.left = [one for _, one, _ in sorted(left, key=lambda each: each[0])]
    print(f'cg.variants: {len(out)} of {len(out) + len(out.left)} are made.')
    edges_said, edges_told = tell_edge_notes('cg.variants', used_photos.values(), extra=card_notes, told=card_told)
    for one in out:
        one._edge_told.update(edges_told)
        if one._edge_notes:
            for file in one.files:
                remember_notes(file, one._edge_notes, one._edge_told)
    if undrawn:
        notes.append(f'{undrawn} of the {len(out)} layered files have no finished picture in them, for the app cannot draw {template}: {cannot}. Photoshop draws it when it opens the file.')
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
    doubts = [*over.looks, *_listed({sentence: names for sentence, names in sentences.items() if IS_NO_DOUBT not in sentence})]
    keep_account('variants', out, doubts, [*table.says, *over.says, *(f'{one}.' for one in _listed(stayed)), *edges_said, *(notes[-1:] if undrawn else [])], over.faults,
                 {one.name: once_each(*(why for why in one.told if IS_NO_DOUBT not in why and why not in stayed)) for one in out}, {file: one.name for one in out for file in one.files})
    return out
