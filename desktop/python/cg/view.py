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


def _drawn(img, at, zoom, over, has_ruler=True):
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
    if not has_ruler:
        return seen, scale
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
    """cg.show(img, at=None, zoom=None, over=None, beside=None): a view for your next look, with a ruler. at: a place; zoom=3: its pixels 3 wide; over: a mask in pink; beside: the same place of a second picture. Six a look.

    The ruler counts in the picture's own pixels. at=(x0, y0, x1, y1) is shown enlarged. The rim of the mask is drawn in light blue. A mask alone may be shown, too."""
    desk = link.here()
    if desk.views >= MOST_VIEWS:
        raise WrongCall(f'a cell has at most {MOST_VIEWS} views. Show the others in the next cell.')
    if zoom is not None and not (isinstance(zoom, (int, float)) and 0 < zoom <= 64):
        raise WrongCall(f'zoom must be a number from 0 to 64, not {zoom!r}.')

    def seen(one, name):
        return picture(one, name)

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
    _, scale, spot = pages[0]
    _put_up(page, scale, spot)


def _put_up(page, scale, spot):
    out = io.BytesIO()
    page.save(out, 'JPEG', quality=90, subsampling=0)
    link.here().view(out.getbuffer(), {'width': page.width, 'height': page.height, 'at': spot, 'scale': round(scale, 4)})


def show_bare(img):
    """All of a picture with no ruler, for who reads places off it in thousandths (`from_view`). On a view that is smaller than its picture, models read the pixels of the view and not the numbers of the ruler."""
    height, width = img.shape[:2]
    _put_up(*_drawn(img, (0, 0, width, height), None, None, has_ruler=False), (0, 0, width, height))


@told
def from_view(img, box):
    """cg.from_view(img, box) -> a place in pixels. box is what you read off a view that has no ruler, in thousandths of its width and height, such as (20, 60, 180, 140): 0 is the left or top edge, 1000 the right or bottom edge.

    box is (x0, y0, x1, y1), the order of every place. It goes wherever a place goes: cg.show(img, at=cg.from_view(img, box)), cg.cutout(img, box=cg.from_view(img, box)).
    A view of cg.show has a ruler in pixels: what is read off that one goes in as it is."""
    height, width = picture(img).shape[:2]
    try:
        x0, y0, x1, y1 = (float(one) for one in box)
    except (TypeError, ValueError):
        raise WrongCall(f'box must be (x0, y0, x1, y1) in thousandths, not {box!r}.') from None
    # One thousandth is no place: whoever gives such numbers means shares of 1.
    if not (0 <= x0 < x1 <= 1000 and 0 <= y0 < y1 <= 1000) or min(x1 - x0, y1 - y0) <= 1:
        raise WrongCall(f'box must be (x0, y0, x1, y1) in thousandths of the picture, each from 0 to 1000, not {box!r}. A place in pixels is used as it is.')
    return place((x0 * width / 1000, y0 * height / 1000, x1 * width / 1000, y1 * height / 1000), (height, width))
