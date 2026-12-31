"""A look at a picture, with a ruler in the picture's own pixels along two sides."""
import io
import math

import numpy as np
from PIL import Image, ImageDraw, ImageFont

from . import link
from .pictures import mask, picture, place
from .told import WrongCall, told

FITS, MOST, MOST_VIEWS, RULER = 1000, 1500, 6, 30


def _step(length, scale):
    """The distance between two numbers of the ruler: 1, 2 or 5 and noughts, never closer than 60 pixels of the view."""
    least = 60 / scale
    ten = 10 ** math.floor(math.log10(max(1, least)))
    return next(int(ten * by) for by in (1, 2, 5, 10) if ten * by >= least)


def _drawn(img, at, zoom, over):
    left, top, right, bottom = at
    wide, high = right - left, bottom - top
    scale = min(zoom or FITS / max(wide, high), MOST / max(wide, high))
    size = max(1, round(wide * scale)), max(1, round(high * scale))
    part = Image.fromarray(img[top:bottom, left:right])
    way = Image.Resampling.NEAREST if scale >= 3 else Image.Resampling.LANCZOS
    small = part.resize(size, way)
    # Squares behind what is see-through.
    ys, xs = np.mgrid[0:size[1], 0:size[0]]
    squares = np.where((xs // 10 + ys // 10) % 2, 205, 245).astype(np.uint8)
    seen = Image.merge('RGB', [Image.fromarray(squares)] * 3)
    seen.paste(small, mask=small.getchannel('A'))
    if over is not None:
        cover = np.asarray(Image.fromarray(np.ascontiguousarray(over[top:bottom, left:right])).resize(size, way if scale >= 3 else Image.Resampling.BILINEAR))
        colors = np.asarray(seen, np.float32)
        colors = colors + (np.array([255, 0, 160], np.float32) - colors) * (0.45 * cover[..., None])
        inside = np.pad(cover >= 0.5, 1, mode='edge')
        rim = inside[1:-1, 1:-1] & ~(inside[:-2, 1:-1] & inside[2:, 1:-1] & inside[1:-1, :-2] & inside[1:-1, 2:])
        colors[rim] = (0, 255, 255)
        seen = Image.fromarray(np.clip(colors, 0, 255).astype(np.uint8))
    page = Image.new('RGB', (size[0] + RULER + 14, size[1] + RULER), (255, 255, 255))
    page.paste(seen, (RULER + 14, RULER))
    draw, font = ImageDraw.Draw(page), ImageFont.load_default(12)
    for start, length, is_across in ((left, wide, True), (top, high, False)):
        step = _step(length, scale)
        for value in range(math.ceil(start / step) * step, start + length, step):
            to = (value - start) * scale
            if is_across:
                draw.line([(to + RULER + 14, RULER - 7), (to + RULER + 14, RULER)], (0, 0, 0))
                draw.text((to + RULER + 14, 3), str(value), (0, 0, 0), font, anchor='ma')
            else:
                draw.line([(RULER + 7, to + RULER), (RULER + 14, to + RULER)], (0, 0, 0))
                draw.text((RULER + 5, to + RULER), str(value), (0, 0, 0), font, anchor='rm')
    return page, scale


@told
def show(img, at=None, zoom=None, over=None, beside=None):
    """cg.show(img) lets you see a picture after this cell, with a ruler in the picture's own pixels.
    at=(x0, y0, x1, y1) shows that place, enlarged; zoom=4 draws each of its pixels 4 wide;
    over=mask lays the mask over it in pink, its rim in light blue; beside=other shows the same place of a second picture next to it.
    A mask alone may be shown, too. At most 6 views a cell."""
    desk = link.here()
    if desk.views >= MOST_VIEWS:
        raise WrongCall(f'a cell has at most {MOST_VIEWS} views. Show the others in the next cell.')
    if zoom is not None and not (isinstance(zoom, (int, float)) and 0 < zoom <= 64):
        raise WrongCall(f'zoom must be a number from 0 to 64, not {zoom!r}.')

    def seen(one, name):
        if not (isinstance(one, np.ndarray) and one.ndim == 2):
            return picture(one, name)
        grey = np.rint(mask(one, one.shape, name) * 255).astype(np.uint8)
        return np.dstack([grey, grey, grey, np.full_like(grey, 255)])

    first = seen(img, 'img')
    pages = []
    for one in (first,) if beside is None else (first, seen(beside, 'beside')):
        size = one.shape[:2]
        spot = place(at, size, 'at') if at is not None else (0, 0, size[1], size[0])
        cover = mask(over, size, 'over') if over is not None and one is first else None
        pages.append((*_drawn(one, spot, zoom, cover), spot))
    page = Image.new('RGB', (sum(one.width for one, _, _ in pages) + 12 * (len(pages) - 1), max(one.height for one, _, _ in pages)), (255, 255, 255))
    left = 0
    for one, _, _ in pages:
        page.paste(one, (left, 0))
        left += one.width + 12
    out = io.BytesIO()
    page.save(out, 'JPEG', quality=90, subsampling=0)
    _, scale, spot = pages[0]
    desk.view(out.getbuffer(), {'width': page.width, 'height': page.height, 'at': spot, 'scale': round(scale, 4)})
