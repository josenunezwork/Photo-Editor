"""A list for cg.variants: its rows, which of its columns goes to which layer, and what of both is left over, for a card with the price of the template looks right."""
import os
import re
import unicodedata
from dataclasses import dataclass, field
from difflib import SequenceMatcher

from .layered import asked_or_refused
from .layout import in_it
from .pictures import GIVEN, names_here
from .sets import listed, photo_of
from .told import WrongCall

LISTS, NEARLY = ('.csv', '.tsv', '.txt'), 0.75
"""The kinds of a list; and from here on two names are nearly the same, as "Titel" and "Title"."""
AMOUNT, CENTS = re.compile(r"[^\W\d_]{0,6}\.?\d[\d.,'’]*[^\W\d_]{0,4}[.–-]{0,2}"), re.compile(r'[.,]\d\d(?!\d)')
BARE = re.compile(r"[\d.,'’\s]+")
OF_MONEY = re.compile(r'price|retail|cost|amount|msrp|rrp|preis|prix|precio|prezzo|\b(?:was|now|sale|usd|eur|gbp|net|gross)\b')
OF_ELSE = re.compile(r'weight|width|height|length|depth|size|rating|score|stock|count|discount|percent|number|\b(?:qty|quantity|id|sku|ean|gtin|kg|g|cm|mm|in|lb|oz|ml|l|tax|vat)\b')
"""Heads of columns that hold money, and of those whose numbers are none, though they may have two places behind the point."""


class _Read(dict):
    """A row for a function of the program. It notes which columns that looks at."""

    def __init__(self, row, read):
        super().__init__(row)
        self._read = read

    def __getitem__(self, name):
        self._read.add(name)
        return super().__getitem__(name)

    def get(self, name, other=None):
        self._read.add(name)
        return super().get(name, other)

    def _all(name):
        def called(self):
            self._read.update(dict.keys(self))
            return getattr(dict, name)(self)
        return called

    keys, values, items, __iter__ = _all('keys'), _all('values'), _all('items'), _all('__iter__')


@dataclass
class Rows:
    """`wrong`: {number of a row: why nobody can read it}. `says`: how the rest was read, for the person. `read`: columns that functions of the program and the names of the files take."""
    columns: list
    rows: list
    pictures: dict = field(default_factory=dict)
    wrong: dict = field(default_factory=dict)
    says: list = field(default_factory=list)
    read: set = field(default_factory=set)

    @property
    def sound(self):
        return [row for n, row in enumerate(self.rows) if n not in self.wrong]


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
    made = Rows(value['columns'], value['rows'], wrong={one['row']: one['why'] for one in value['wrong']})
    if value['joined']:
        made.says.append(f'In {name} a comma stands in an amount without quotes around it. Read as one: {listed([one["text"] for one in value["joined"]])}.')
    if value['isCut']:
        made.says.append(f'Only the first {len(made.columns)} columns of {name} are read.')
    return made


def _cell(value):
    # What tables have in the place of an empty cell.
    if value is None or not isinstance(value, str) and str(value) in ('nan', 'NaN', '<NA>', 'NaT'):
        return ''
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value)


def rows_in(rows):
    """Of a list by its name, or of rows that the program made; pictures that stood in them go by the name that stands there now."""
    if isinstance(rows, str):
        return _list_in(rows)
    if not isinstance(rows, (list, tuple)) or not rows or not all(isinstance(one, dict) and one for one in rows):
        raise WrongCall('rows must be the name of a csv file, or a list with a {"column": value} for each result.')
    made = Rows(list(dict.fromkeys(str(key) for row in rows for key in row)), [])
    for n, row in enumerate(rows, 1):
        # A row without a column says nothing of its layer, which stays; an empty cell takes the words away.
        cells = {}
        for key, value in row.items():
            if in_it(value) is not None:
                name = f'row-{n}-{re.sub(r"[^A-Za-z0-9]+", "-", str(key))}.png'
                made.pictures[name] = photo_of(value, None if hasattr(value, 'name') else f'the picture in row {n}')
                value = name
            cells[str(key)] = _cell(value)
        made.rows.append(cells)
    return made


def put_in(put, data, card):
    """Which layer takes which column, and the layers that stay as they are. A function of the row becomes a column of its own."""
    if put is None:
        return {}, set()
    if not isinstance(put, dict):
        raise WrongCall('put must be {"Layer": "column"}, or a function of the row in the place of a column, or None for a layer that stays.')
    known, made, stays = {one.strip().casefold(): one for one in data.columns}, {}, set()
    for layer, take in put.items():
        layer = card.find(layer).name
        if take is None:
            stays.add(layer)
            continue
        if callable(take):
            column = f'{layer} of put'
            for n, row in enumerate(data.rows, 1):
                try:
                    row[column] = _cell(take(_Read({key: value for key, value in row.items() if not key.endswith(' of put')}, data.read)))
                except Exception as error:
                    raise WrongCall(f'the function for “{layer}” stopped at row {n}: {type(error).__name__}: {error}.') from None
            data.columns.append(column)
        else:
            column = known.get(str(take).strip().casefold())
            if column is None:
                raise WrongCall(f'the list has no column {take!r} for “{layer}”. It has: {", ".join(data.columns)}.')
        made[layer] = column
    return made, stays


def naming(name, data):
    """How the files are called; None for the column that is another one in each row."""
    if name is None:
        return None
    if callable(name):
        return [str(name(_Read(row, data.read))) for row in data.rows]
    if isinstance(name, (list, tuple)):
        if len(name) != len(data.rows):
            raise WrongCall(f'name has {len(name)} names, and there are {len(data.rows)} rows.')
        return [str(one) for one in name]
    known = {one.strip().casefold(): one for one in data.columns}
    if isinstance(name, str) and '{' not in name and name.strip().casefold() in known:
        name = f'{{{name.strip()}}}'
    holes = re.findall(r'\{([^{}]+)\}', name) if isinstance(name, str) else []
    if not holes:
        raise WrongCall(f'name must be a column, a text with one in braces such as "card {{{data.columns[0]}}}" or {{number}}, a function of the row, or a list, not {name!r}.')
    lacks = [one for one in holes if one != 'number' and one.strip().casefold() not in known]
    if lacks:
        raise WrongCall(f'the list has no column {lacks[0]!r} for the name. It has: {", ".join(data.columns)}.')
    data.read.update(known[one.strip().casefold()] for one in holes if one != 'number')
    return name


def _plain(text):
    """Without capitals, accents and signs."""
    return ' '.join(re.findall(r'[^\W_]+', ''.join(one for one in unicodedata.normalize('NFKD', text.casefold()) if not unicodedata.combining(one))))


def _signs(text):
    return [one for one in text if unicodedata.category(one) == 'Sc']


def _is_amount(text):
    """A number with no more around it than a price has."""
    return bool(AMOUNT.fullmatch(''.join(one for one in text if not one.isspace() and unicodedata.category(one) != 'Sc')))


def _holds_money(name, texts):
    filled = [one for one in texts if one.strip()]
    if not filled or not all(map(_is_amount, filled)):
        return False
    own = _plain(name)
    return bool(OF_MONEY.search(own)) or any(map(_signs, filled)) or not OF_ELSE.search(own) and sum(bool(CENTS.search(one)) for one in filled) * 2 >= len(filled)


def _may_belong(column, cells, layer):
    return SequenceMatcher(None, _plain(column), _plain(layer.name)).ratio() >= NEARLY or _holds_money(layer.name, [layer.text]) and _holds_money(column, cells)


def _bare(text, cells):
    """The template has “$24” or “24 CHF” and the list “31.50”: then a card says “31.50”. Gives that number."""
    filled = [one.strip() for one in cells if one.strip()]
    return filled[0] if filled and _is_amount(text) and not BARE.fullmatch(text.strip()) and all(map(BARE.fullmatch, filled)) else None


def _dressed(text, column):
    """The column with what stands around the number in the template, as a program writes it."""
    at = [n for n, one in enumerate(text) if one.isdigit()]
    return 'lambda row: ' + ' + '.join(filter(None, [f'"{text[:at[0]]}"' if at[0] else '', f'row["{column}"]', f'"{text[at[-1] + 1:]}"' if text[at[-1] + 1:] else '']))


def _is_ground(layer, card):
    x0, y0, x1, y1 = layer.place
    return x0 <= card.width * 0.03 and y0 <= card.height * 0.03 and x1 >= card.width * 0.97 and y1 >= card.height * 0.97


def _short(text):
    text = ' '.join(text.split())
    return text if len(text) <= 40 else f'{text[:38].rstrip()} …'


@dataclass
class LeftOver:
    """`faults`: a column that went nowhere where the card seems to wait for it. `looks`: what may be meant so. `notes`: what only whoever wrote the program is told. `says`: for the person."""
    faults: list = field(default_factory=list)
    looks: list = field(default_factory=list)
    notes: list = field(default_factory=list)
    says: list = field(default_factory=list)


def left_over(data, pairs, found, card, template, stays):
    """What of the list is on no card, what of the template is on all of them, and which of these may belong together."""
    out, rows, taken = LeftOver(), data.sound, {one['layer'] for one in pairs} | stays
    used = {one['column'] for one in pairs} | data.read
    unused = [one for one in data.columns if one not in used]
    same = [one for one in card.layers if one.kind == 'text' and not one.hidden and (one.text or '').strip() and one.name not in taken]
    cells, placed = {one: [row.get(one, '') for row in rows] for one in unused}, set()
    for layer in list(same):
        may = [one for one in unused if one not in found['lost'] and _may_belong(one, cells[one], layer)]
        if may:
            placed.update(may)
            same.remove(layer)
            how = _dressed(layer.text, may[0]) if _bare(layer.text, cells[may[0]]) else f'"{may[0]}"'
            out.faults.append(f'no column goes to “{layer.name}”, so it says “{_short(layer.text)}” on every result. {" or ".join(f"“{one}”" for one in may)} of the list may belong there: put={{"{layer.name}": {how}}}. None for the column leaves it so')
            out.says.append(f'“{layer.name}” says “{_short(layer.text)}” on all of them, as in {template}. In the list {" or ".join(f"“{one}”" for one in may)} may belong there, and went nowhere.')
    # Photos and colors, where a layer is there that could take them.
    free = [one.name for one in card.layers if one.kind in ('picture', 'smart object', 'shape', 'fill') and not one.hidden and one.name not in taken and not _is_ground(one, card)]
    for column in (one for one in found['lost'] if one in unused and free):
        placed.add(column)
        out.faults.append(f'no layer takes the column “{column}”, so every result shows what the card has. put={{"{free[0]}": "{column}"}} says where it belongs{"" if len(free) == 1 else f", or another of: {listed(free)}"}')
        out.says.append(f'The column “{column}” of the list went nowhere, so all of them show what {template} has.')
    rest = [one for one in unused if one not in placed]
    if rest:
        out.says.append(f'Not used from the list: {listed([f"“{one}”" for one in rest])}.')
    if same:
        out.says.append(f'The same on all of them, as in {template}: {listed([f"“{one.name}” (“{_short(one.text)}”)" for one in same])}.')
    out.notes += out.says[len(out.faults):]
    for one in (one for one in pairs if one['kind'] == 'words' and one['layer'] not in stays):
        layer, own = card.find(one['layer']), [row[one['column']] for row in rows if one['column'] in row]
        number = _bare(layer.text or '', own)
        if number:
            out.looks.append(f'“{layer.name}” had “{_short(layer.text)}”, and the list has bare numbers, so it says “{number}” now. put={{"{layer.name}": {_dressed(layer.text, one["column"].removesuffix(" of put"))}}} says it as before')
            out.says.append(f'“{layer.name}” had “{_short(layer.text)}” in {template}, and the list has bare numbers, so it says “{number}”.')
    return out
