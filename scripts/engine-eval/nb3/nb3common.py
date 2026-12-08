"""Shared helpers for the nb3 eval probes (eval-only; no product code imports this).

Every probe writes its inputs, truth, provider outputs and scores under the receipts root given on the
command line (default ~/.gimpshop-tools/paid-receipts/nb3probes), never inside the repository.
"""
from __future__ import annotations

import json
import os
from pathlib import Path

import numpy as np
from PIL import Image

DEFAULT_ROOT = Path(os.path.expanduser('~/.gimpshop-tools/paid-receipts/nb3probes'))
DEMO_ROOT = Path(os.path.expanduser('~/.gimpshop-tools/paid-receipts/showcase-video'))


def refuse_held_out(path: str | Path) -> Path:
    p = Path(path)
    if 'holdout' in str(p).lower() or 'heldout' in str(p).lower():
        raise SystemExit(f'refusing held-out path: {p}')
    return p


def load_rgb(path: str | Path) -> np.ndarray:
    return np.asarray(Image.open(refuse_held_out(path)).convert('RGB'))


def load_rgba(path: str | Path) -> np.ndarray:
    return np.asarray(Image.open(refuse_held_out(path)).convert('RGBA'))


def save_png(path: str | Path, arr: np.ndarray) -> None:
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8)).save(path, optimize=False)


def write_json(path: str | Path, data: object) -> None:
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    Path(path).write_text(json.dumps(data, indent=1))


def read_ledger(path: str | Path) -> list[dict]:
    p = Path(path)
    if not p.exists():
        return []
    rows = []
    for line in p.read_text().splitlines():
        if line.strip():
            try:
                rows.append(json.loads(line))
            except json.JSONDecodeError:
                pass
    return rows


def job(out_dir: Path, ledger: Path, cap_usd: float, calls: list[dict]) -> dict:
    return {'outDir': str(out_dir), 'ledger': str(ledger), 'capUsd': cap_usd, 'calls': calls}


def srgb_to_lin(x: np.ndarray) -> np.ndarray:
    x = x / 255.0
    return np.where(x <= 0.04045, x / 12.92, ((x + 0.055) / 1.055) ** 2.4)


def lin_to_srgb(x: np.ndarray) -> np.ndarray:
    x = np.clip(x, 0, 1)
    return 255.0 * np.where(x <= 0.0031308, 12.92 * x, 1.055 * x ** (1 / 2.4) - 0.055)


def sheet(tiles: list[tuple[str, np.ndarray]], cols: int, tile: int, path: str | Path, quality: int = 85) -> None:
    """Contact sheet of labelled tiles (each fitted into tile x tile), saved as JPEG to keep receipts small."""
    from PIL import ImageDraw
    rows = (len(tiles) + cols - 1) // cols
    canvas = Image.new('RGB', (cols * tile, rows * (tile + 18)), (255, 255, 255))
    draw = ImageDraw.Draw(canvas)
    for i, (label, arr) in enumerate(tiles):
        im = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8))
        if im.mode != 'RGB':
            im = im.convert('RGB')
        im.thumbnail((tile, tile))
        x, y = (i % cols) * tile, (i // cols) * (tile + 18)
        canvas.paste(im, (x, y + 18))
        draw.text((x + 3, y + 3), label[:48], fill=(0, 0, 0))
    canvas.save(path, quality=quality)
