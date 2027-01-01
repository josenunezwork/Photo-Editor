"""Drawings of lines and areas (SVG), such as logos: the app draws them, in a closed window outside of the lock."""
import os

import numpy as np

from .asked import asked, picture_of
from .told import WrongCall

# Of the longer side, and of the file; the app holds both, too (desktop/scripts/askHarness/svgFrames.ts).
MOST_SIDE = 10_000
MOST_BYTES = 32_000_000
# It goes up as a picture so many pixels wide, four bytes in each.
WIDE = 1024


def drawn(path, width):
    """The drawing in that file as a picture as wide as asked, see-through where nothing is drawn."""
    if width is not None and (isinstance(width, bool) or not isinstance(width, (int, float, np.integer, np.floating)) or not 1 <= width <= MOST_SIDE):
        raise WrongCall(f'width must be a number of pixels from 1 to {MOST_SIDE}, not {width!r}.')
    name = os.path.basename(path)
    with open(path, 'rb') as file:
        data = file.read()
    data = data.decode('utf-16' if data[:2] in (b'\xff\xfe', b'\xfe\xff') else 'utf-8-sig', 'replace').encode()
    if not 0 < len(data) <= MOST_BYTES:
        raise WrongCall(f'{name} is {"too large to be drawn" if data else "empty"}.')
    packed = np.frombuffer(data.ljust(-(-len(data) // (WIDE * 4)) * WIDE * 4, b' '), np.uint8).reshape(-1, WIDE, 4)
    value, blocks = asked('open', {'bytes': len(data), 'width': None if width is None else round(width)}, [packed])
    if value['why']:
        raise WrongCall(f'{name} cannot be drawn. {value["why"]}')
    for note in value['notes']:
        print(f'cg.open: {name}: {note}')
    return picture_of(blocks[0], value['width'], value['height'])
