"""Probe 4 scoring: NB3 `task: upscale` against the full-size truth and a Lanczos baseline.

Arms: lanczos (4x from the low-res input), nb3-1pass (the single call returned 2x; brought to full size
with Lanczos 2x), nb3-2pass (the 2x result upscaled again by a second call, native full size).
Per arm: registration shift (phase correlation), PSNR, gradient-magnitude correlation (edges), and on the
label photos: label-region PSNR and the tesseract OCR character error rate against the printed text
(OCR on the truth crop is reported too, as the reader's own ceiling).

  python3 scripts/engine-eval/nb3/upscaleScore.py [root] [upscale|upscale-hard]
"""
from __future__ import annotations

import json
import subprocess
import sys
import tempfile
from pathlib import Path

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from nb3common import DEFAULT_ROOT, load_rgb, read_ledger, save_png, sheet, write_json  # noqa: E402


def psnr(a, b) -> float:
    mse = np.mean((a.astype(np.float64) - b.astype(np.float64)) ** 2)
    return float(10 * np.log10(255 ** 2 / max(mse, 1e-9)))


def grad(img):
    g = cv2.cvtColor(img, cv2.COLOR_RGB2GRAY).astype(np.float32)
    return np.hypot(cv2.Sobel(g, cv2.CV_32F, 1, 0), cv2.Sobel(g, cv2.CV_32F, 0, 1))


def gcorr(a, b) -> float:
    ga, gb = grad(a).ravel(), grad(b).ravel()
    return float(np.corrcoef(ga, gb)[0, 1])


def shift(a, b):
    ga = cv2.cvtColor(a, cv2.COLOR_RGB2GRAY).astype(np.float32)
    gb = cv2.cvtColor(b, cv2.COLOR_RGB2GRAY).astype(np.float32)
    (dx, dy), _ = cv2.phaseCorrelate(ga, gb)
    return round(float(dx), 2), round(float(dy), 2)


def ocr(crop: np.ndarray) -> str:
    big = cv2.resize(crop, (crop.shape[1] * 2, crop.shape[0] * 2), interpolation=cv2.INTER_CUBIC)
    with tempfile.TemporaryDirectory() as tmp:
        p = Path(tmp) / 'c.png'
        save_png(p, big)
        out = subprocess.run(['tesseract', str(p), '-', '--psm', '6'], capture_output=True, text=True, timeout=60)
    return ' '.join(out.stdout.split())


def cer(pred: str, truth: str) -> float:
    a, b = pred.replace(' ', ''), truth.replace(' ', '')
    dp = list(range(len(b) + 1))
    for i in range(1, len(a) + 1):
        prev, dp[0] = dp[0], i
        for j in range(1, len(b) + 1):
            cur = min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] != b[j - 1]))
            prev, dp[j] = dp[j], cur
    return round(dp[len(b)] / max(1, len(b)), 3)


def main() -> None:
    root = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_ROOT
    d = root / (sys.argv[2] if len(sys.argv) > 2 else 'upscale')
    meta = json.loads((d / 'meta.json').read_text())
    led = {(r['outDir'], r['id']): r for r in read_ledger(root / 'ledger.jsonl') if 'status' in r}
    rows, tiles, label_tiles = [], [], []
    for m in meta:
        uid = m['id']
        truth = load_rgb(d / 'truth' / f'{uid}.png')
        h, w = truth.shape[:2]
        arms = {'lanczos': load_rgb(d / 'lanczos' / f'{uid}.png')}
        p1 = d / 'calls' / uid / 'out-0.png'
        if p1.exists():
            arms['nb3-1pass'] = cv2.resize(load_rgb(p1), (w, h), interpolation=cv2.INTER_LANCZOS4)
        p2 = d / 'calls-pass2' / uid / 'out-0.png'
        if p2.exists():
            arms['nb3-2pass'] = cv2.resize(load_rgb(p2), (w, h), interpolation=cv2.INTER_AREA) if load_rgb(p2).shape[:2] != (h, w) else load_rgb(p2)
        label = m.get('label')
        truth_text = ' '.join(label['text']) if label else ''
        if label:
            x, y, bw, bh = label['box']
            pad = 6
            crop = lambda im: im[max(0, y - pad):y + bh + pad, max(0, x - pad):x + bw + pad]  # noqa: E731
            truth_ocr = ocr(crop(truth))
            label_tiles.append((f'{uid} truth', crop(truth)))
        tiles.append((f'{uid} truth', truth))
        for arm, img in arms.items():
            row = {'id': uid, 'arm': arm, 'psnr': round(psnr(img, truth), 2), 'edgeCorr': round(gcorr(img, truth), 4), 'shift': shift(truth, img)}
            if arm != 'lanczos':
                L = led.get((str(d / ('calls' if arm == 'nb3-1pass' else 'calls-pass2')), uid), {})
                row['seconds'] = L.get('seconds'); row['costUsd'] = round(L.get('costUsd', 0), 4)
            if label:
                c = crop(img)
                row['labelPsnr'] = round(psnr(c, crop(truth)), 2)
                row['labelEdgeCorr'] = round(gcorr(c, crop(truth)), 4)
                text = ocr(c)
                row['ocr'] = text
                row['ocrCer'] = cer(text, truth_text)
                row['truthOcrCer'] = cer(truth_ocr, truth_text)
                label_tiles.append((f'{arm} CER {row["ocrCer"]}', c))
            rows.append(row)
            tiles.append((f'{arm} psnr {row["psnr"]}', img))
    write_json(d / 'scores.json', rows)
    sheet(tiles, 4, 380, d / 'contact-sheet.jpg')
    sheet(label_tiles, 4, 420, d / 'labels-sheet.jpg', quality=92)
    print(f'{"id":18} {"arm":10} {"psnr":>6} {"edge":>6} {"shift":>14} {"lblPSNR":>7} {"lblEdge":>7} {"CER":>5}  ocr')
    for r in rows:
        print(f'{r["id"]:18} {r["arm"]:10} {r["psnr"]:6.2f} {r["edgeCorr"]:6.3f} {str(r["shift"]):>14} {r.get("labelPsnr", ""):>7} {r.get("labelEdgeCorr", ""):>7} {r.get("ocrCer", ""):>5}  {r.get("ocr", "")[:60]}')


if __name__ == '__main__':
    main()
