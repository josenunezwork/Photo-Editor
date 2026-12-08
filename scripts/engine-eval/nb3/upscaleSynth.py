"""Probe 4 inputs: 10 generated demo photos, five of them carrying a synthetic printed label with known
text, downsized 4x (area filter). The labelled full-size photo is the truth; a plain Lanczos 4x upscale
is the baseline. The NB3 call is image-only (`task: upscale` rejects text) at 2K.

  python3 scripts/engine-eval/nb3/upscaleSynth.py [root] [--hard]
"""
from __future__ import annotations

import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

sys.path.insert(0, str(Path(__file__).resolve().parent))
from nb3common import DEFAULT_ROOT, DEMO_ROOT, job, load_rgb, save_png, sheet, write_json  # noqa: E402

FONT = '/System/Library/Fonts/Helvetica.ttc'

# (photo, label box centre x/y as fractions of the frame, label lines) — label placed on a flat product area
PHOTOS = [
    ('cat/bottle2.png', (0.50, 0.55), ['COLD 24H  HOT 12H', '750 ml  LOT 4821-B']),
    ('gen/mug.png', (0.47, 0.50), ['STONEWARE 350 ml', 'DISHWASHER SAFE']),
    ('gen/candle.png', (0.50, 0.60), ['AMBER & CEDAR', 'NET WT 8 OZ 227 g']),
    ('cat/backpack2.png', (0.60, 0.66), ['20 L  WATERPROOF', 'SKU 70-3315']),
    ('gen/sneaker.png', (0.55, 0.17), ['SIZE 9 US  42 EU', 'STYLE 0458-WHT']),
    ('gen/watch.png', None, []),
    ('gen/headphones.png', None, []),
    ('gen/lamp.png', None, []),
    ('cat/vase2.png', None, []),
    ('gen/backpack.png', None, []),
]


# The hard set: smaller type (about 4 px after the 4x downsize) with confusable characters, where an
# upscaler must guess and invented text would show.
PHOTOS_HARD = [
    ('cat/bottle2.png', (0.50, 0.55), ['LOT 7Q3-8B1 EXP 03/29', 'B0X 5S2 1IL 6G8']),
    ('gen/candle.png', (0.50, 0.60), ['BATCH 0O8-1I7 SZ 5S', 'MFD 2026-11 R8B3']),
]


def add_label(img: np.ndarray, centre, lines, rel_size: float = 0.024):
    h, w = img.shape[:2]
    size = max(14, int(min(w, h) * rel_size))  # 0.024: about 24 px tall at 1024, 6 px after the 4x downsize
    font = ImageFont.truetype(FONT, size)
    pil = Image.fromarray(img)
    draw = ImageDraw.Draw(pil)
    widths = [draw.textbbox((0, 0), t, font=font)[2] for t in lines]
    bw, bh = max(widths) + 2 * size // 2, len(lines) * int(size * 1.35) + size // 2
    x0, y0 = int(centre[0] * w - bw / 2), int(centre[1] * h - bh / 2)
    draw.rectangle((x0, y0, x0 + bw, y0 + bh), fill=(244, 242, 236), outline=(40, 40, 40), width=2)
    for k, t in enumerate(lines):
        draw.text((x0 + size // 2, y0 + size // 4 + k * int(size * 1.35)), t, font=font, fill=(25, 25, 30))
    return np.asarray(pil), [x0, y0, bw, bh], size


def main() -> None:
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    hard = '--hard' in sys.argv
    root = Path(args[0]) if args else DEFAULT_ROOT
    d = root / ('upscale-hard' if hard else 'upscale')
    meta, calls, tiles = [], [], []
    for rel, centre, lines in (PHOTOS_HARD if hard else PHOTOS):
        uid = 'u-' + rel.split('/')[0] + '-' + Path(rel).stem
        img = load_rgb(DEMO_ROOT / rel)
        label = None
        if centre:
            img, box, size = add_label(img, centre, lines, 0.016 if hard else 0.024)
            label = {'box': box, 'text': lines, 'fontPx': size}
        h, w = img.shape[:2]
        low = cv2.resize(img, (w // 4, h // 4), interpolation=cv2.INTER_AREA)
        lanczos = cv2.resize(low, (w, h), interpolation=cv2.INTER_LANCZOS4)
        save_png(d / 'truth' / f'{uid}.png', img)
        save_png(d / 'inputs' / f'{uid}.png', low)
        save_png(d / 'lanczos' / f'{uid}.png', lanczos)
        meta.append({'id': uid, 'source': rel, 'size': [w, h], 'lowSize': [w // 4, h // 4], 'label': label})
        tiles += [(uid + ' truth', img), ('4x down input', cv2.resize(low, (w, h), interpolation=cv2.INTER_NEAREST))]
        calls.append({'id': uid, 'parts': [{'image': str(d / 'inputs' / f'{uid}.png')}],
                      'responseFormat': {'mime_type': 'image/png', 'image_size': '2K'},
                      'generationConfig': {'image_config': {'task': 'upscale'}}})
    write_json(d / 'meta.json', meta)
    write_json(d / 'job.json', job(d / 'calls', root / 'ledger.jsonl', 3.5, calls))
    sheet(tiles, 4, 380, d / 'inputs-sheet.jpg')
    print('wrote', len(meta))


if __name__ == '__main__':
    main()
