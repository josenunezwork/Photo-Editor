"""Probe 3 inputs: 'add a graphic' (parked A02) re-test on NB3 with the tagged hard mask.

A simple two-colour mark (navy #1B2A4A ring + orange #F28C28 kite, wordmark 'KITE') is drawn here; it is
sent as a reference image with the exact HEX colours in the prompt, and a binary mask marks the placement
region on each of 6 generated demo product photos. 2 repeats per product.

  python3 scripts/engine-eval/nb3/graphicSynth.py [root]
"""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

sys.path.insert(0, str(Path(__file__).resolve().parent))
from nb3common import DEFAULT_ROOT, DEMO_ROOT, job, load_rgb, save_png, sheet, write_json  # noqa: E402

NAVY = (0x1B, 0x2A, 0x4A)
ORANGE = (0xF2, 0x8C, 0x28)
FONT = '/System/Library/Fonts/Helvetica.ttc'

# product photo, placement region x0, y0, x1, y1 (source pixels), surface words for the prompt
PRODUCTS = [
    ('gen/sneaker.png', (580, 100, 900, 250), 'the cardboard shoe box side'),
    ('cat/backpack2.png', (760, 260, 1150, 480), 'the front of the backpack'),
    ('cat/mug2.png', (360, 400, 660, 650), 'the side of the mug'),
    ('cat/bottle2.png', (400, 650, 630, 950), 'the metal bottle body'),
    ('gen/candle.png', (600, 500, 960, 800), 'the amber glass candle jar'),
    ('cat/lamp2.png', (420, 540, 610, 680), 'the fabric lamp shade'),
]


def draw_logo(scale: int = 4) -> Image.Image:
    w, h = 520 * scale, 200 * scale
    im = Image.new('RGB', (w, h), (255, 255, 255))
    d = ImageDraw.Draw(im)
    cx, cy, r = 100 * scale, 100 * scale, 88 * scale
    d.ellipse((cx - r, cy - r, cx + r, cy + r), outline=NAVY, width=18 * scale)
    kite = [(cx, cy - 58 * scale), (cx + 38 * scale, cy - 6 * scale), (cx, cy + 62 * scale), (cx - 38 * scale, cy - 6 * scale)]
    d.polygon(kite, fill=ORANGE)
    font = ImageFont.truetype(FONT, 120 * scale, index=1)  # Helvetica Bold
    d.text((215 * scale, 38 * scale), 'KITE', font=font, fill=NAVY)
    return im.resize((520, 200), Image.LANCZOS)


def main() -> None:
    root = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_ROOT
    d = root / 'graphic'
    logo = draw_logo()
    (d / 'inputs').mkdir(parents=True, exist_ok=True)
    logo.save(d / 'inputs' / 'logo.png')
    meta, calls, tiles = [], [], [('logo asset', np.asarray(logo))]
    for rel, box, surface in PRODUCTS:
        gid = 'a-' + Path(rel).stem
        img = load_rgb(DEMO_ROOT / rel)
        mask = np.zeros(img.shape[:2], np.uint8)
        x0, y0, x1, y1 = box
        mask[y0:y1, x0:x1] = 255
        save_png(d / 'inputs' / f'{gid}.png', img)
        save_png(d / 'inputs' / f'{gid}_mask.png', mask)
        vis = img.copy()
        vis[mask > 0] = (vis[mask > 0] * 0.5 + np.array([255, 255, 0]) * 0.5)
        tiles.append((gid + ' mask', vis))
        meta.append({'id': gid, 'source': rel, 'box': list(box), 'surface': surface})
        prompt = (f'Print the logo shown in the untagged reference image onto {surface}, inside the editable masked area only, '
                  'centred in that area and as large as fits, following the surface shape and lighting like a real printed '
                  'graphic. Reproduce the logo exactly: a navy ring with an orange kite shape inside it, and the word KITE '
                  'in bold capitals to its right. Use exactly these colours: navy #1B2A4A and orange #F28C28. '
                  'Do not add any other text or shapes, and change nothing else in the photo.')
        for rep in (1, 2):
            calls.append({'id': f'{gid}-r{rep}', 'parts': [
                {'image': str(d / 'inputs' / f'{gid}.png'), 'role': 'base_image'},
                {'image': str(d / 'inputs' / f'{gid}_mask.png'), 'role': 'mask'},
                {'image': str(d / 'inputs' / 'logo.png')},
                {'text': prompt}],
                'responseFormat': {'mime_type': 'image/png', 'image_size': '2K'},
                'generationConfig': {'thinking_level': 'minimal'}})
    write_json(d / 'meta.json', {'navy': NAVY, 'orange': ORANGE, 'products': meta})
    write_json(d / 'job.json', job(d / 'calls', root / 'ledger.jsonl', 3.5, calls))
    sheet(tiles, 4, 380, d / 'inputs-sheet.jpg')
    print('wrote', len(meta), 'products', len(calls), 'calls')


if __name__ == '__main__':
    main()
