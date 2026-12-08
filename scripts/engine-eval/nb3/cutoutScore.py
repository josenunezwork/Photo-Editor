"""Probe 1 scoring: returned ALPHA only (RGB is discarded) against the truth alpha.

Per case: returned size, best integer registration shift (|dx|,|dy| <= 6), IoU at 0.5, mean boundary
distance (px, symmetric), alpha SAD (mean |a-t|*255) over the whole frame and inside a 6 px truth-edge
band, trace leakage (truly-background pixels >4 px from the object that get any alpha; and how many of
those are faint, 0 < a < 16/255), glass body alpha (mean returned vs truth inside the eroded object).

  python3 scripts/engine-eval/nb3/cutoutScore.py [root] [calls-subdir ...]
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from nb3common import DEFAULT_ROOT, load_rgb, load_rgba, read_ledger, sheet, write_json  # noqa: E402


def boundary(mask: np.ndarray) -> np.ndarray:
    m = mask.astype(np.uint8)
    return (m - cv2.erode(m, np.ones((3, 3), np.uint8))) > 0


def mean_boundary_distance(a: np.ndarray, b: np.ndarray) -> float:
    ba, bb = boundary(a), boundary(b)
    if not ba.any() or not bb.any():
        return float('inf')
    da = cv2.distanceTransform((~ba).astype(np.uint8), cv2.DIST_L2, 5)
    db = cv2.distanceTransform((~bb).astype(np.uint8), cv2.DIST_L2, 5)
    return float((db[ba].mean() + da[bb].mean()) / 2)


def shifted(a: np.ndarray, dx: int, dy: int) -> np.ndarray:
    return np.roll(np.roll(a, dy, 0), dx, 1)


def score(pred: np.ndarray, truth: np.ndarray) -> dict:
    t_bin = truth > 0.5
    best = (-1.0, 0, 0)
    for dy in range(-6, 7):
        for dx in range(-6, 7):
            p = shifted(pred, dx, dy) > 0.5
            inter = (p & t_bin).sum()
            iou = inter / max(1, (p | t_bin).sum())
            if iou > best[0]:
                best = (iou, dx, dy)
    p0 = pred > 0.5
    iou0 = (p0 & t_bin).sum() / max(1, (p0 | t_bin).sum())
    far_bg = cv2.distanceTransform((truth <= 0.0).astype(np.uint8), cv2.DIST_L2, 5) > 4
    edge_band = (cv2.dilate(boundary(t_bin).astype(np.uint8), np.ones((13, 13), np.uint8)) > 0)
    core = cv2.erode((truth > 0.02).astype(np.uint8), np.ones((9, 9), np.uint8)) > 0
    return {
        'iou': round(float(iou0), 4),
        'bestShift': [best[1], best[2]],
        'iouBestShift': round(float(best[0]), 4),
        'boundaryPx': round(mean_boundary_distance(p0, t_bin), 2),
        'sad': round(float(np.abs(pred - truth).mean() * 255), 2),
        'sadEdgeBand': round(float(np.abs(pred - truth)[edge_band].mean() * 255), 2),
        'leakPx': int((far_bg & (pred > 0)).sum()),
        'leakFaintPx': int((far_bg & (pred > 0) & (pred < 16 / 255)).sum()),
        'leakSolidPx': int((far_bg & (pred >= 0.5)).sum()),
        'missedPx': int((t_bin & (pred < 0.5)).sum()),
        'coreAlphaPred': round(float(pred[core].mean()), 3),
        'coreAlphaTruth': round(float(truth[core].mean()), 3),
    }


def main() -> None:
    root = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_ROOT
    subdirs = sys.argv[2:] or ['calls']
    d = root / 'cutout'
    meta = json.loads((d / 'meta.json').read_text())
    ledger = {(r['outDir'], r['id']): r for r in read_ledger(root / 'ledger.jsonl') if 'status' in r}
    local = {r['id']: r for r in json.loads((d / 'local' / 'local.json').read_text())} if (d / 'local' / 'local.json').exists() else {}
    rows, tiles = [], []
    for m in meta:
        cid = m['id']
        truth = cv2.imread(str(d / 'truth' / f'{cid}_alpha.png'), cv2.IMREAD_GRAYSCALE).astype(np.float32) / 255
        src = load_rgb(d / 'inputs' / f'{cid}.png')
        tiles.append((f'{cid} input', src))
        tiles.append(('truth alpha', truth * 255))
        for sub in subdirs:
            call_dir = d / sub / cid
            led = ledger.get((str(d / sub), cid), {})
            row = {'id': cid, 'run': sub, 'kind': m['kind'], 'status': led.get('status'), 'seconds': led.get('seconds'), 'costUsd': led.get('costUsd')}
            outs = sorted(call_dir.glob('out-*.png')) if call_dir.exists() else []
            if not outs:
                row['result'] = 'no-image'
                rows.append(row)
                tiles.append((f'{sub}: NO IMAGE', np.full((100, 150), 200)))
                continue
            rgba = load_rgba(outs[0])
            row['returnedSize'] = [rgba.shape[1], rgba.shape[0]]
            row['images'] = len(outs)
            a = rgba[..., 3].astype(np.float32) / 255
            if a.shape != truth.shape:
                a = cv2.resize(a, (truth.shape[1], truth.shape[0]), interpolation=cv2.INTER_AREA)
            row['opaqueOut'] = bool((rgba[..., 3] == 255).all())
            row.update(score(a, truth))
            rows.append(row)
            err = np.zeros((*truth.shape, 3))
            err[..., 0] = np.clip(a - truth, 0, 1) * 255   # red: extra alpha
            err[..., 2] = np.clip(truth - a, 0, 1) * 255   # blue: missing alpha
            err[..., 1] = np.minimum(a, truth) * 90
            comp = src * 0.25 + err * 0.75
            # alpha-only composite on a checker shows what the product path would deliver (original RGB)
            yy, xx = np.mgrid[0:truth.shape[0], 0:truth.shape[1]]
            checker = np.where(((yy // 16 + xx // 16) % 2)[..., None] == 0, 235.0, 180.0)
            deliver = src * a[..., None] + checker * (1 - a[..., None])
            tiles.append((f'{sub} IoU {row["iou"]} bd {row["boundaryPx"]}', comp))
            tiles.append(('original RGB x returned alpha', deliver))
        lr = local.get(cid)
        if lr is not None:
            rows.append({'id': cid, 'run': 'local-classical', 'kind': m['kind'], 'refused': lr['refused'], 'reason': lr.get('reason'), 'ms': lr.get('ms')})
    write_json(d / 'scores.json', rows)
    cols = 2 + 2 * len(subdirs)
    sheet(tiles, cols, 360, d / 'contact-sheet.jpg')
    print(json.dumps([r for r in rows if r.get('run') != 'local-classical'], indent=0)[:200])
    hdr = f'{"id":24} {"run":8} {"st":>3} {"s":>5} {"IoU":>6} {"IoUsh":>6} {"shift":>8} {"bdPx":>5} {"SAD":>5} {"SADe":>5} {"leak":>6} {"faint":>6} {"solid":>6} {"core p/t":>11}'
    print(hdr)
    for r in rows:
        if r['run'] == 'local-classical' or 'iou' not in r:
            if r['run'] != 'local-classical':
                print(f'{r["id"]:24} {r["run"]:8} {r.get("status")} NO IMAGE')
            continue
        print(f'{r["id"]:24} {r["run"][:8]:8} {r["status"]:>3} {r["seconds"]:5.1f} {r["iou"]:6.3f} {r["iouBestShift"]:6.3f} {str(r["bestShift"]):>8} {r["boundaryPx"]:5.2f} {r["sad"]:5.2f} {r["sadEdgeBand"]:5.1f} {r["leakPx"]:6d} {r["leakFaintPx"]:6d} {r["leakSolidPx"]:6d} {r["coreAlphaPred"]:5.2f}/{r["coreAlphaTruth"]:4.2f}')


if __name__ == '__main__':
    main()
