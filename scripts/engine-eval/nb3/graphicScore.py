"""Probe 3 scoring: logo fidelity after homography alignment, colour, glyphs, and outside-mask change.

For each returned image: SIFT matches between the logo asset and the output near the mask give a RANSAC
homography (inlier count reported; < 12 inliers = logo not found / unrecognisable). The output is warped
back into the asset frame and compared there: edge F1 (Canny, 2 px tolerance), mean CIEDE2000 of the
navy and the orange parts against the HEX targets (also against the scene-lit asset colour is not known,
so the raw printed colour is reported), tesseract OCR of the wordmark, and the warp's distortion
(singular-value ratio of the affine part, 1 = no shear/anisotropy). Outside the mask (dilated 8 px):
mean |delta| and share of pixels changed by more than 8 levels.

  python3 scripts/engine-eval/nb3/graphicScore.py [root]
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


def de2000(lab1: np.ndarray, lab2: np.ndarray) -> np.ndarray:
    L1, a1, b1 = lab1[..., 0], lab1[..., 1], lab1[..., 2]
    L2, a2, b2 = lab2[..., 0], lab2[..., 1], lab2[..., 2]
    C1, C2 = np.hypot(a1, b1), np.hypot(a2, b2)
    Cb = (C1 + C2) / 2
    G = 0.5 * (1 - np.sqrt(Cb ** 7 / (Cb ** 7 + 25 ** 7)))
    a1p, a2p = (1 + G) * a1, (1 + G) * a2
    C1p, C2p = np.hypot(a1p, b1), np.hypot(a2p, b2)
    h1p, h2p = np.degrees(np.arctan2(b1, a1p)) % 360, np.degrees(np.arctan2(b2, a2p)) % 360
    dLp, dCp = L2 - L1, C2p - C1p
    dh = h2p - h1p
    dh = np.where(dh > 180, dh - 360, np.where(dh < -180, dh + 360, dh))
    dHp = 2 * np.sqrt(C1p * C2p) * np.sin(np.radians(dh / 2))
    Lbp, Cbp = (L1 + L2) / 2, (C1p + C2p) / 2
    hsum = h1p + h2p
    hbp = np.where(np.abs(h1p - h2p) > 180, (hsum + 360) / 2, hsum / 2)
    T = 1 - 0.17 * np.cos(np.radians(hbp - 30)) + 0.24 * np.cos(np.radians(2 * hbp)) + 0.32 * np.cos(np.radians(3 * hbp + 6)) - 0.2 * np.cos(np.radians(4 * hbp - 63))
    Sl = 1 + 0.015 * (Lbp - 50) ** 2 / np.sqrt(20 + (Lbp - 50) ** 2)
    Sc, Sh = 1 + 0.045 * Cbp, 1 + 0.015 * Cbp * T
    Rt = -2 * np.sqrt(Cbp ** 7 / (Cbp ** 7 + 25 ** 7)) * np.sin(np.radians(60 * np.exp(-((hbp - 275) / 25) ** 2)))
    return np.sqrt((dLp / Sl) ** 2 + (dCp / Sc) ** 2 + (dHp / Sh) ** 2 + Rt * (dCp / Sc) * (dHp / Sh))


def lab(rgb: np.ndarray) -> np.ndarray:
    return cv2.cvtColor(rgb.astype(np.float32) / 255, cv2.COLOR_RGB2LAB)


def ocr(img: np.ndarray) -> str:
    with tempfile.TemporaryDirectory() as tmp:
        p = Path(tmp) / 'c.png'
        save_png(p, img)
        out = subprocess.run(['tesseract', str(p), '-', '--psm', '7'], capture_output=True, text=True, timeout=60)
    return ' '.join(out.stdout.split())


def edge_f1(a: np.ndarray, b: np.ndarray, valid: np.ndarray) -> float:
    ea = cv2.Canny(cv2.cvtColor(a, cv2.COLOR_RGB2GRAY), 60, 160) > 0
    eb = cv2.Canny(cv2.cvtColor(b, cv2.COLOR_RGB2GRAY), 60, 160) > 0
    ea &= valid; eb &= valid
    da = cv2.distanceTransform((~ea).astype(np.uint8), cv2.DIST_L2, 3)
    db = cv2.distanceTransform((~eb).astype(np.uint8), cv2.DIST_L2, 3)
    prec = (da[eb] <= 2).mean() if eb.any() else 0
    rec = (db[ea] <= 2).mean() if ea.any() else 0
    return float(2 * prec * rec / max(prec + rec, 1e-9))


def main() -> None:
    root = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_ROOT
    d = root / 'graphic'
    meta = json.loads((d / 'meta.json').read_text())
    navy, orange = np.array(meta['navy'], np.float32), np.array(meta['orange'], np.float32)
    asset = load_rgb(d / 'inputs' / 'logo.png')
    ah, aw = asset.shape[:2]
    a_navy = (np.abs(asset.astype(int) - navy).sum(-1) < 60)
    a_orange = (np.abs(asset.astype(int) - orange).sum(-1) < 60)
    a_navy = cv2.erode(a_navy.astype(np.uint8), np.ones((3, 3), np.uint8)) > 0
    a_orange = cv2.erode(a_orange.astype(np.uint8), np.ones((3, 3), np.uint8)) > 0
    sift = cv2.SIFT_create()
    ka, da_ = sift.detectAndCompute(cv2.cvtColor(asset, cv2.COLOR_RGB2GRAY), None)
    led = {r['id']: r for r in read_ledger(root / 'ledger.jsonl') if r.get('outDir') == str(d / 'calls') and 'status' in r}
    rows, tiles = [], []
    for p in meta['products']:
        gid = p['id']
        src = load_rgb(d / 'inputs' / f'{gid}.png')
        mask = cv2.imread(str(d / 'inputs' / f'{gid}_mask.png'), cv2.IMREAD_GRAYSCALE) > 127
        x0, y0, x1, y1 = p['box']
        for rep in (1, 2):
            cid = f'{gid}-r{rep}'
            outs = sorted((d / 'calls' / cid).glob('out-*.*'))
            L = led.get(cid, {})
            row = {'id': cid, 'status': L.get('status'), 'seconds': L.get('seconds'), 'costUsd': round(L.get('costUsd', 0), 4)}
            if not outs:
                row['result'] = 'no-image'
                rows.append(row)
                continue
            out = load_rgb(outs[0])
            row['returnedSize'] = [out.shape[1], out.shape[0]]
            if out.shape[:2] != src.shape[:2]:
                out = cv2.resize(out, (src.shape[1], src.shape[0]), interpolation=cv2.INTER_AREA)
            outside = ~(cv2.dilate(mask.astype(np.uint8), np.ones((17, 17), np.uint8)) > 0)
            diff = np.abs(out.astype(int) - src.astype(int)).max(-1)
            row['outsideMeanAbs'] = round(float(diff[outside].mean()), 2)
            row['outsideChangedPct'] = round(float((diff[outside] > 8).mean() * 100), 2)
            inside_changed = (diff[mask] > 20).mean()
            row['insideChangedPct'] = round(float(inside_changed * 100), 1)
            # ink outside the mask: pixels that became logo-coloured outside the mask
            near = (cv2.dilate(mask.astype(np.uint8), np.ones((121, 121), np.uint8)) > 0) & ~mask
            row['logoInkOutsideMaskPx'] = int((near & (diff > 40)).sum())
            pad = 60
            cx0, cy0 = max(0, x0 - pad), max(0, y0 - pad)
            crop = out[cy0:y1 + pad, cx0:x1 + pad]
            kb, db_ = sift.detectAndCompute(cv2.cvtColor(crop, cv2.COLOR_RGB2GRAY), None)
            H, inl = None, 0
            if db_ is not None and len(kb) >= 8:
                matches = cv2.BFMatcher().knnMatch(da_, db_, k=2)
                good = [m for m, n in (mm for mm in matches if len(mm) == 2) if m.distance < 0.75 * n.distance]
                if len(good) >= 8:
                    pa = np.float32([ka[m.queryIdx].pt for m in good])
                    pb = np.float32([kb[m.trainIdx].pt for m in good]) + np.float32([cx0, cy0])
                    H, inmask = cv2.findHomography(pa, pb, cv2.RANSAC, 4.0)
                    inl = int(inmask.sum()) if inmask is not None else 0
            row['siftInliers'] = inl
            if H is None or inl < 12:
                row['result'] = 'logo-not-found'
                rows.append(row)
                tiles += [(f'{cid} NOT FOUND', out[cy0:y1 + pad, cx0:x1 + pad]), ('-', np.full((50, 50, 3), 255))]
                continue
            corners = cv2.perspectiveTransform(np.float32([[0, 0], [aw, 0], [aw, ah], [0, ah]])[None], H)[0]
            inside_mask = [bool(mask[int(np.clip(c[1], 0, mask.shape[0] - 1)), int(np.clip(c[0], 0, mask.shape[1] - 1))]) for c in corners]
            row['cornersInsideMask'] = sum(inside_mask)
            A = H[:2, :2] / H[2, 2]
            sv = np.linalg.svd(A, compute_uv=False)
            row['warpAnisotropy'] = round(float(sv[0] / sv[1]), 3)
            row['logoScale'] = round(float(np.sqrt(sv[0] * sv[1])), 3)
            back = cv2.warpPerspective(out, np.linalg.inv(H), (aw, ah), flags=cv2.INTER_AREA)
            valid = cv2.warpPerspective(np.ones(out.shape[:2], np.uint8), np.linalg.inv(H), (aw, ah)) > 0
            row['edgeF1'] = round(edge_f1(asset, back, valid), 3)
            lb = lab(back)
            row['navyDE00'] = round(float(de2000(lab(np.broadcast_to(navy, (1, 1, 3)).copy()), lb[a_navy & valid][None]).mean()), 1)
            row['orangeDE00'] = round(float(de2000(lab(np.broadcast_to(orange, (1, 1, 3)).copy()), lb[a_orange & valid][None]).mean()), 1)
            word = back[:, int(aw * 0.40):]
            row['ocr'] = ocr(cv2.resize(word, (word.shape[1] * 2, word.shape[0] * 2), interpolation=cv2.INTER_CUBIC))
            row['wordOk'] = row['ocr'].replace(' ', '').upper() == 'KITE'
            rows.append(row)
            vis = out[cy0:y1 + pad, cx0:x1 + pad].copy()
            tiles += [(f'{cid} F1 {row["edgeF1"]} dE {row["navyDE00"]}/{row["orangeDE00"]}', vis), ('rectified to asset', back)]
    write_json(d / 'scores.json', rows)
    sheet([('asset', asset), ('-', np.full((50, 50, 3), 255))] + tiles, 4, 380, d / 'contact-sheet.jpg', quality=92)
    for r in rows:
        print(json.dumps(r))


if __name__ == '__main__':
    main()
