"""A given layered file in words, for whoever writes a program for it: its size, and its layers from the top, indented under their groups."""
import contextlib
import io
import json
import os

import cg
from cg.pictures import GIVEN, LAYERED, NoPicture, read_picture

# In letters as the app reads them, of all given files together, and of one of them at least. What a cell prints is cut in the middle over 8,000 (scripts/pydesk/pyDesk.ts), and then nothing of it can be read.
MOST_OUTLINE, LEAST_OUTLINE, MOST_TEXT = 7000, 2000, 80


def has_picture(name):
    """False for a given layered file that can be read and holds no finished picture of its layers: no result can be held against it. Any other file says for itself what is wrong with it."""
    if not name.lower().endswith(LAYERED):
        return True
    try:
        read_picture(os.path.join(GIVEN, name), is_told=False)
    except NoPicture:
        return False
    except Exception:
        pass
    return True


def in_json(value):
    """Plain letters, for each that is written by its number is six."""
    return json.dumps(value, ensure_ascii=False).encode('utf-8', 'replace').decode()


def _room_of(line):
    return len(in_json(line).encode('utf-16-le')) // 2


def _short(text):
    text = ' '.join(text.split())
    return text if len(text) <= MOST_TEXT else f'{text[:MOST_TEXT - 1]}…'


def _line(one, deep):
    return f"{'  ' * deep}- {in_json(one.name)}, {one.kind}" + ('' if one.text is None else f' {in_json(_short(one.text))}') + f', ({", ".join(map(str, one.place))})' + (', hidden' if one.hidden else '')


def outline(card, most=MOST_OUTLINE):
    """Lines with the names that card.set takes, and how many layers had no room any more."""
    lines, groups, room = [], [], most
    for one in card.layers:
        while groups and groups[-1] != one.group:
            groups.pop()
        line = _line(one, len(groups))
        room -= _room_of(line)
        if room < 0:
            break
        lines.append(line)
        if one.kind == 'group':
            groups.append(one.name)
    return lines, len(card.layers) - len(lines)


def of_file(name, most=MOST_OUTLINE):
    """Its finished picture, or None; its size and how many layers it has; and the outline. What can be opened neither as a picture nor as layers raises."""
    # What is printed on the way would stand before the line that the app reads.
    with contextlib.redirect_stdout(io.StringIO()):
        img = cg.open(name) if has_picture(name) else None
        try:
            card = cg.layered(name)
        except (cg.WrongCall, RuntimeError) as error:
            if img is None:
                raise
            return img, f'{img.shape[1]} wide, {img.shape[0]} high; a layered file', f'cg.layered cannot open its layers, and cg.open gives its finished picture: {str(error).splitlines()[0][:300]}'
    lines, missing = outline(card, most)
    told = [*(['It holds no finished picture of its layers as they are now, so none is shown.'] if img is None else []), 'Its layers from the top, each under its group: name, kind, words, place (x0, y0, x1, y1). cg.layered opens it, and .set and .move take these names.', *lines]
    if missing:
        told.append(f'{missing} more layer{" is" if missing == 1 else "s are"} not told here: .layers has all {len(card.layers)}.')
    return img, f'{card.width} wide, {card.height} high; a layered file with {len(card.layers)} layer{"" if len(card.layers) == 1 else "s"}', '\n'.join(told)
