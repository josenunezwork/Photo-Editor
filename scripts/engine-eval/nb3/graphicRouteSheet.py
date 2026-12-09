"""Contact sheet for a graphicRouteEval run: one row per reply; columns clean, local, raw reply, composite, label.

  python3 scripts/engine-eval/nb3/graphicRouteSheet.py <root>/<run> [rows-per-sheet] [accepted]

With `accepted`, only accepted replies, larger, as local and composite (the by-eye check of every accept).
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


def main() -> None:
    run = Path(sys.argv[1])
    per = int(sys.argv[2]) if len(sys.argv) > 2 else 12
    if any(word in str(run) for word in ('holdout', 'heldout')):
        raise SystemExit('refusing held-out path')
    only = len(sys.argv) > 3 and sys.argv[3] == 'accepted'
    rows = [r for r in json.loads((run / 'results.json').read_text()) if 'accepted' in r and (r['accepted'] or not only)]
    font = ImageFont.truetype('/System/Library/Fonts/Helvetica.ttc', 15)
    tile_h, label_w = (300, 250) if only else (200, 330)
    for page in range(0, len(rows), per):
        chunk = rows[page:page + per]
        strips = []
        for r in chunk:
            case = r['id'].rsplit('-r', 1)[0]
            names = [f'{case}_clean', f'{case}_local', f"{r['id']}_paid", f"{r['id']}_composite"][1 if only else 0::2 if only else 1]
            tiles = []
            for n in names:
                p = run / 'tiles' / f'{n}.png'
                if p.exists():
                    im = Image.open(p).convert('RGB')
                    tiles.append(im.resize((max(1, im.width * tile_h // im.height), tile_h), Image.LANCZOS))
            strip = Image.new('RGB', (sum(t.width + 6 for t in tiles) + label_w, tile_h + 6), 'white')
            x = 0
            for t in tiles:
                strip.paste(t, (x, 3))
                x += t.width + 6
            d = ImageDraw.Draw(strip)
            lines = [r['id'], ('ACCEPT' if r['accepted'] else 'reject: ' + r['reason']), ' '.join(r.get('failures', [])),
                     f"{r['surface']} F1 {r.get('edgeF1', '-')} out {r['outsideInk']}", f"scale {r.get('transform', {}).get('scale', '-')} gain {r['bendGain']}"]
            for k, line in enumerate(lines):
                d.text((x + 6, 8 + k * 22), str(line)[:44], fill=(0, 120, 0) if r['accepted'] else (170, 0, 0), font=font)
            strips.append(strip)
        sheet = Image.new('RGB', (max(s.width for s in strips), sum(s.height for s in strips)), 'white')
        y = 0
        for s in strips:
            sheet.paste(s, (0, y))
            y += s.height
        out = run / f"{'accepts' if only else 'sheet'}-{page // per + 1}.jpg"
        sheet.save(out, quality=88)
        print(out)


if __name__ == '__main__':
    main()
