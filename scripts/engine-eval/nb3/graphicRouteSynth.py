"""Inputs for the add-a-graphic route evaluation: a second synthetic test mark ('FERN', drawn here; no real brand).

Writes <root>/inputs/logo-fern.png (opaque on white) and <root>/inputs/logos.json with both marks' inks.
The first mark ('KITE') is the nb3 probe's, copied from its saved inputs.

  python3 scripts/engine-eval/nb3/graphicRouteSynth.py <root> <probe-graphic-inputs>
"""
from __future__ import annotations

import json
import shutil
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

GREEN = (0x1F, 0x6F, 0x4A)
CRIMSON = (0xC2, 0x27, 0x4B)
FONT = '/System/Library/Fonts/Supplemental/Georgia Bold.ttf'


def draw_fern(scale: int = 4) -> Image.Image:
    w, h = 560 * scale, 200 * scale
    im = Image.new('RGB', (w, h), (255, 255, 255))
    d = ImageDraw.Draw(im)
    # A crimson triangle over a green bar, then the word.
    d.polygon([(30 * scale, 150 * scale), (95 * scale, 30 * scale), (160 * scale, 150 * scale)], fill=CRIMSON)
    d.rectangle((30 * scale, 160 * scale, 160 * scale, 178 * scale), fill=GREEN)
    font = ImageFont.truetype(FONT, 118 * scale)
    d.text((190 * scale, 36 * scale), 'FERN', font=font, fill=GREEN)
    return im.resize((560, 200), Image.LANCZOS)


def main() -> None:
    root, probe = Path(sys.argv[1]), Path(sys.argv[2])
    if any(word in str(root) + str(probe) for word in ('holdout', 'heldout')):
        raise SystemExit('refusing held-out path')
    (root / 'inputs').mkdir(parents=True, exist_ok=True)
    draw_fern().save(root / 'inputs' / 'logo-fern.png')
    shutil.copyfile(probe / 'logo.png', root / 'inputs' / 'logo-kite.png')
    (root / 'inputs' / 'logos.json').write_text(json.dumps({
        'kite': {'file': 'logo-kite.png', 'inks': [[0x1B, 0x2A, 0x4A], [0xF2, 0x8C, 0x28]]},
        'fern': {'file': 'logo-fern.png', 'inks': [list(GREEN), list(CRIMSON)]},
    }, indent=1))


if __name__ == '__main__':
    main()
