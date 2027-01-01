"""Drawings of lines and areas (SVG), such as logos: the app draws them, in a closed window outside of the lock."""
import json
import os

import numpy as np

from .asked import asked, picture_of
from .told import WrongCall

# Of the longer side, and of the file; the app holds both, too (desktop/scripts/askHarness/svgFrames.ts).
MOST_SIDE = 10_000
MOST_LETTERS = 2_000_000


def drawn(path, width):
    """The drawing in that file as a picture as wide as asked, see-through where nothing is drawn."""
    if width is not None and (isinstance(width, bool) or not isinstance(width, (int, float, np.integer, np.floating)) or not 1 <= width <= MOST_SIDE):
        raise WrongCall(f'width must be a number of pixels from 1 to {MOST_SIDE}, not {width!r}.')
    name = os.path.basename(path)
    with open(path, 'rb') as file:
        data = file.read()
    text = data.decode('utf-16' if data[:2] in (b'\xff\xfe', b'\xfe\xff') else 'utf-8-sig', 'replace')
    if len(json.dumps(text)) > 1.5 * MOST_LETTERS:
        raise WrongCall(f'{name} is too large to be drawn.')
    value, blocks = asked('open', {'drawing': text, 'width': None if width is None else round(width)}, [])
    if value['why']:
        raise WrongCall(f'{name} cannot be drawn. {value["why"]}')
    for note in value['notes']:
        print(f'cg.open: {name}: {note}')
    return picture_of(blocks[0], value['width'], value['height'])
