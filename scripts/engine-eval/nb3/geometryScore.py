"""Probe 2 scoring: NB3 normal and depth maps against ray-cast truth.

Normals are decoded with the documented encoding (R = (1-nx)/2, G = (1+ny)/2, B = (1+nz)/2). Depth is
decoded by nearest point on the documented rainbow ramp (anchor colours are read as the usual named RGB
values; the Cookbook decoder was not available, so depth numbers carry a decode caveat and are judged on
scale-free structure: plane orientation after back-projection, cylinder radius after median scale fit).

Per scene and run: plane tilt error (deg) from normals and from depth; cylinder axis error (deg) and axis
elevation (deg out of the image plane) from normals, radius error (%) from depth; box face errors; pixel
median normal error per object; repeat-to-repeat consistency. The orthographic baseline (cylinderSurface.ts)
always places the axis in the image plane, so its 3D axis error is at least the true elevation; the
measured 2D result of detectCylindricalSurface is read from local/cylinders.json when present.

  python3 scripts/engine-eval/nb3/geometryScore.py [root] [calls-subdir]   (calls = thinking high, calls-med = medium)
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from nb3common import DEFAULT_ROOT, load_rgb, read_ledger, sheet, write_json  # noqa: E402

RAMP = [  # (metres, rgb)
    (0.0, (0, 0, 0)), (0.38, (128, 0, 0)), (0.80, (255, 0, 0)), (1.28, (255, 165, 0)), (1.83, (255, 255, 0)),
    (2.47, (154, 205, 50)), (3.23, (0, 200, 0)), (4.14, (127, 255, 212)), (5.28, (0, 255, 255)), (6.73, (135, 206, 235)),
    (8.71, (0, 0, 255)), (11.6, (143, 0, 255)), (16.5, (255, 0, 255)), (27.4, (255, 192, 203)), (50.0, (255, 228, 235)),
]


def ramp_table(n_per=60):
    ds, cs = [], []
    for (d0, c0), (d1, c1) in zip(RAMP[:-1], RAMP[1:]):
        for t in np.linspace(0, 1, n_per, endpoint=False):
            ds.append(d0 + (d1 - d0) * t)
            cs.append(np.array(c0) * (1 - t) + np.array(c1) * t)
    ds.append(RAMP[-1][0]); cs.append(np.array(RAMP[-1][1]))
    return np.array(ds), np.array(cs, np.float32)


RAMP_D, RAMP_C = ramp_table()


def decode_depth(rgb: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    flat = rgb.reshape(-1, 3).astype(np.float32)
    # nearest ramp colour, chunked to bound memory
    idx = np.empty(len(flat), np.int64)
    dist = np.empty(len(flat), np.float32)
    for s in range(0, len(flat), 200_000):
        block = flat[s:s + 200_000]
        d2 = ((block[:, None, :] - RAMP_C[None]) ** 2).sum(-1)
        idx[s:s + 200_000] = d2.argmin(1)
        dist[s:s + 200_000] = np.sqrt(d2.min(1))
    return RAMP_D[idx].reshape(rgb.shape[:2]), dist.reshape(rgb.shape[:2])


def decode_normals(rgb: np.ndarray) -> np.ndarray:
    c = rgb.astype(np.float32) / 255
    n = np.stack([1 - 2 * c[..., 0], 2 * c[..., 1] - 1, 2 * c[..., 2] - 1], -1)
    return n / np.maximum(np.linalg.norm(n, axis=-1, keepdims=True), 1e-6)


def ang(a, b) -> float:
    a = np.asarray(a, float); b = np.asarray(b, float)
    return float(np.degrees(np.arccos(np.clip(abs(a @ b) / (np.linalg.norm(a) * np.linalg.norm(b)), -1, 1))))


def ang_signed(a, b) -> float:
    a = np.asarray(a, float); b = np.asarray(b, float)
    return float(np.degrees(np.arccos(np.clip(a @ b / (np.linalg.norm(a) * np.linalg.norm(b)), -1, 1))))


def backproject(depth: np.ndarray, fx: float, kind: str) -> np.ndarray:
    h, w = depth.shape
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float64)
    x = (xx + 0.5 - w / 2) / fx
    y = -(yy + 0.5 - h / 2) / fx
    d = np.stack([x, y, -np.ones_like(x)], -1)
    if kind == 'ray':
        d /= np.linalg.norm(d, axis=-1, keepdims=True)
    return d * depth[..., None]


def fit_plane(points: np.ndarray) -> np.ndarray:
    c = points - points.mean(0)
    _, _, vt = np.linalg.svd(c[:: max(1, len(c) // 20000)], full_matrices=False)
    n = vt[-1]
    return n if n[2] >= 0 else -n


def fit_circle(pts2: np.ndarray) -> float:
    x, y = pts2[:, 0], pts2[:, 1]
    A = np.stack([x, y, np.ones_like(x)], 1)
    b = x * x + y * y
    sol, *_ = np.linalg.lstsq(A, b, rcond=None)
    cx, cy = sol[0] / 2, sol[1] / 2
    return float(np.sqrt(max(sol[2] + cx * cx + cy * cy, 0)))


def eroded(mask: np.ndarray, k: int = 7) -> np.ndarray:
    return cv2.erode(mask.astype(np.uint8), np.ones((k, k), np.uint8)) > 0


def load_out(call_dir: Path, shape) -> np.ndarray | None:
    outs = sorted(call_dir.glob('out-*.*')) if call_dir.exists() else []
    outs = [o for o in outs if o.suffix in ('.png', '.jpg')]
    if not outs:
        return None
    img = load_rgb(outs[0])
    if img.shape[:2] != shape:
        img = cv2.resize(img, (shape[1], shape[0]), interpolation=cv2.INTER_AREA)
    return img


def score_scene(geo: dict, truth: dict, nrm: np.ndarray | None, dep: np.ndarray | None) -> dict:
    obj = truth['obj']
    tn = truth['normals']
    out: dict = {}
    if nrm is not None:
        pn = decode_normals(nrm)
        for o in geo['objects']:
            m = eroded(obj == o['id'])
            if m.sum() < 200:
                continue
            err = np.degrees(np.arccos(np.clip((pn[m] * tn[m]).sum(-1), -1, 1)))
            rec = {'pixelMedianDeg': round(float(np.median(err)), 1)}
            if o['kind'] == 'plane':
                mean_n = pn[m].mean(0)
                rec['tiltErrDeg'] = round(ang_signed(mean_n, o['normalCam']), 1)
            elif o['kind'] == 'cylinder':
                axis = np.array(o['axisCam'])
                side = m & (np.abs(tn @ axis) < 0.2)
                S = pn[side]
                _, vecs = np.linalg.eigh(S.T @ S)
                pa = vecs[:, 0]
                rec['axisErrDeg'] = round(ang(pa, axis), 1)
                rec['axisElevTruthDeg'] = round(float(np.degrees(np.arcsin(abs(axis[2])))), 1)
                rec['axisElevPredDeg'] = round(float(np.degrees(np.arcsin(min(1, abs(pa[2]))))), 1)
                rec['orthoAxisErrFloorDeg'] = rec['axisElevTruthDeg']
            elif o['kind'] == 'box':
                faces = []
                tq = np.round(tn[m], 2)
                u, cnt = np.unique(tq, axis=0, return_counts=True)
                for fn, c in zip(u, cnt):
                    if c < 2000:
                        continue
                    fm = m & (np.abs(tn - fn).sum(-1) < 0.05)
                    fm = eroded(fm)
                    if fm.sum() < 500:
                        continue
                    faces.append(round(ang_signed(pn[fm].mean(0), fn), 1))
                rec['faceErrDeg'] = faces
            out[f"n-{o['kind']}{o['id']}"] = rec
    if dep is not None:
        pd, resid = decode_depth(dep)
        out['depthRampResidualMedian'] = round(float(np.median(resid[obj > 0])), 1)
        for kind in ('z', 'ray'):
            tdep = truth['zdepth'] if kind == 'z' else truth['raydist']
            valid = (obj > 0) & np.isfinite(tdep) & (pd > 0)
            scale = float(np.median(pd[valid] / tdep[valid]))
            out[f'depthScale_{kind}'] = round(scale, 3)
            P = backproject(pd, geo['fx'], kind)
            for o in geo['objects']:
                m = eroded(obj == o['id']) & (pd > 0) & (pd < 49)
                if m.sum() < 500:
                    continue
                key = f"d{kind}-{o['kind']}{o['id']}"
                if o['kind'] == 'plane':
                    out[key] = {'tiltErrDeg': round(ang(fit_plane(P[m]), o['normalCam']), 1)}
                elif o['kind'] == 'cylinder':
                    axis = np.array(o['axisCam'])
                    side = m & (np.abs(tn @ axis) < 0.2)
                    pts = P[side] / scale
                    u = np.cross(axis, [1, 0, 0] if abs(axis[0]) < 0.9 else [0, 0, 1]); u /= np.linalg.norm(u)
                    v = np.cross(axis, u)
                    r = fit_circle(np.stack([pts @ u, pts @ v], 1))
                    out[key] = {'radiusErrPct': round(100 * (r - o['radius']) / o['radius'], 1)}
    return out


def main() -> None:
    root = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_ROOT
    d = root / 'geometry'
    sub = sys.argv[2] if len(sys.argv) > 2 else 'calls'
    geos = {g['id']: g for g in json.loads((d / 'geometry.json').read_text())}
    led = {r['id']: r for r in read_ledger(root / 'ledger.jsonl') if r.get('outDir') == str(d / sub) and 'status' in r}
    local = {}
    if (d / 'local' / 'cylinders.json').exists():
        local = {r['id']: r for r in json.loads((d / 'local' / 'cylinders.json').read_text())}
    rows, tiles = [], []
    for sid, geo in geos.items():
        t = dict(np.load(d / 'truth' / f'{sid}.npz'))
        shape = t['obj'].shape
        src = load_rgb(d / 'inputs' / f'{sid}.png')
        tiles.append((sid, src))
        tn = t['normals']
        vis = np.stack([(1 - tn[..., 0]) / 2, (1 + tn[..., 1]) / 2, (1 + tn[..., 2]) / 2], -1) * 255
        tiles.append(('truth normals', vis))
        for rep in ('r1', 'r2'):
            nrm = load_out(d / sub / f'{sid}-normals-{rep}', shape)
            dep = load_out(d / sub / f'{sid}-depth-{rep}', shape)
            if nrm is None and dep is None:
                continue
            row = {'id': sid, 'rep': rep, **score_scene(geo, t, nrm, dep)}
            for k in ('normals', 'depth'):
                L = led.get(f'{sid}-{k}-{rep}')
                if L:
                    row[f'{k}Seconds'] = L.get('seconds'); row[f'{k}Cost'] = round(L.get('costUsd', 0), 4)
                    row[f'{k}Thought'] = (L.get('usage') or {}).get('thoughtTokens')
            if sid in local:
                row['localOrtho'] = local[sid]
            rows.append(row)
            if nrm is not None:
                tiles.append((f'NB3 normals {rep}', nrm))
            if dep is not None:
                tiles.append((f'NB3 depth {rep}', dep))
        n1 = load_out(d / sub / f'{sid}-normals-r1', shape)
        n2 = load_out(d / sub / f'{sid}-normals-r2', shape)
        if n1 is not None and n2 is not None:
            a, b = decode_normals(n1), decode_normals(n2)
            m = t['obj'] > 0
            diff = np.degrees(np.arccos(np.clip((a[m] * b[m]).sum(-1), -1, 1)))
            rows.append({'id': sid, 'rep': 'r1-vs-r2', 'normalsRepeatMedianDeg': round(float(np.median(diff)), 1),
                         'normalsRepeatP90Deg': round(float(np.percentile(diff, 90)), 1)})
    write_json(d / f'scores-{sub}.json', rows)
    sheet(tiles, 6, 300, d / f'contact-sheet-{sub}.jpg')
    for r in rows:
        print(json.dumps(r))


if __name__ == '__main__':
    main()
