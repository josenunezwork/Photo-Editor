"""Probe 2 inputs: ray-cast scenes with exactly known geometry (planes, cylinders, a box).

Writes per scene: input PNG (1248x832, the 3:2 1K canvas), truth z-depth and ray distance (metres, .npy),
truth camera-space normals (+x right, +y up, +z toward the viewer, .npy), an object-id map and a
geometry record (plane normal, cylinder axis/radius/centre, box face normals, all in camera space).
Camera: pinhole, 55 deg horizontal field of view, principal point at the image centre.

  python3 scripts/engine-eval/nb3/geometrySynth.py [root]
"""
from __future__ import annotations

import sys
from pathlib import Path

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from nb3common import DEFAULT_ROOT, job, lin_to_srgb, save_png, sheet, write_json  # noqa: E402

W, H = 1248, 832
HFOV = np.deg2rad(55)
FX = (W / 2) / np.tan(HFOV / 2)
rng = np.random.default_rng(3)

DEPTH_PROMPT = (
    'Produce a metric depth map of this image using a continuous rainbow gradient: black at 0m, dark red at 0.38m, '
    'red at 0.80m, orange at 1.28m, yellow at 1.83m, yellow-green at 2.47m, green at 3.23m, aquamarine at 4.14m, '
    'cyan at 5.28m, sky blue at 6.73m, blue at 8.71m, violet at 11.6m, magenta at 16.5m, pink at 27.4m, pale pink at 50m, '
    'and white at infinity. Blend depth smoothly without original colors, textures, or shadows.'
)
NORMAL_PROMPT = (
    'Generate a camera-space 3D surface normal map aligned 1:1 with every pixel of this image (+x right, +y up, +z toward viewer; '
    'R = (1 - nx)/2 * 255, G = (1 + ny)/2 * 255, B = (1 + nz)/2 * 255): camera-facing (+Z) is light blue (128, 128, 255), '
    'left-facing (-X) is pinkish red (255, 128, 128), right-facing (+X) is teal (0, 128, 128), upward-facing (+Y) is light green '
    '(128, 255, 128), downward-facing (-Y) is purple (128, 0, 128), tilted up+camera is pale cyan (128, 218, 218), tilted '
    'left+camera is orchid pink (218, 128, 218), and tilted right+camera is medium blue (37, 128, 218), blending smoothly across '
    'curves while stripping away all lighting, shadows, and textures.'
)


def camera(pos, target):
    pos, target = np.array(pos, float), np.array(target, float)
    fwd = target - pos
    fwd /= np.linalg.norm(fwd)
    right = np.cross(fwd, [0, 1, 0])
    right /= np.linalg.norm(right)
    up = np.cross(right, fwd)
    # rows: camera x (right), y (up), z (toward viewer = -fwd)
    R = np.stack([right, up, -fwd])
    return pos, R


def rays(pos, R):
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float64)
    xc = (xx + 0.5 - W / 2) / FX
    yc = -(yy + 0.5 - H / 2) / FX
    dcam = np.stack([xc, yc, -np.ones_like(xc)], -1)
    dcam /= np.linalg.norm(dcam, axis=-1, keepdims=True)
    dworld = dcam @ R  # R rows are camera axes in world: world = cam @ R
    return np.broadcast_to(pos, dworld.shape), dworld


class Hit:
    def __init__(self):
        self.t = np.full((H, W), np.inf)
        self.n = np.zeros((H, W, 3))
        self.obj = np.zeros((H, W), np.int32)
        self.p = np.zeros((H, W, 3))

    def take(self, t, n, obj, o, d):
        sel = (t > 1e-6) & (t < self.t)
        self.t[sel] = t[sel]
        self.n[sel] = n[sel]
        self.obj[sel] = obj
        self.p[sel] = o[sel] + d[sel] * t[sel, None]


def plane(hit, o, d, normal, point, obj):
    normal = np.array(normal, float) / np.linalg.norm(normal)
    den = d @ normal
    t = np.where(np.abs(den) > 1e-9, ((np.array(point) - o) @ normal) / np.where(np.abs(den) > 1e-9, den, 1), np.inf)
    hit.take(t, np.broadcast_to(normal, d.shape), obj, o, d)


def frame_from_axis(axis):
    a = np.array(axis, float) / np.linalg.norm(axis)
    helper = np.array([1, 0, 0]) if abs(a[0]) < 0.9 else np.array([0, 0, 1])
    u = np.cross(a, helper); u /= np.linalg.norm(u)
    v = np.cross(a, u)
    return np.stack([u, a, v])  # local x, y(axis), z


def cylinder(hit, o, d, base, axis, radius, height, obj):
    F = frame_from_axis(axis)
    lo = (o - np.array(base)) @ F.T
    ld = d @ F.T
    a = ld[..., 0] ** 2 + ld[..., 2] ** 2
    b = 2 * (lo[..., 0] * ld[..., 0] + lo[..., 2] * ld[..., 2])
    c = lo[..., 0] ** 2 + lo[..., 2] ** 2 - radius ** 2
    disc = b * b - 4 * a * c
    ok = (disc > 0) & (a > 1e-12)
    sq = np.sqrt(np.where(ok, disc, 0))
    best = np.full(d.shape[:2], np.inf)
    nl = np.zeros(d.shape)
    for t in ((-b - sq) / np.where(ok, 2 * a, 1), (-b + sq) / np.where(ok, 2 * a, 1)):
        y = lo[..., 1] + t * ld[..., 1]
        valid = ok & (t > 1e-6) & (y >= 0) & (y <= height) & (t < best)
        best = np.where(valid, t, best)
        px = lo[..., 0] + t * ld[..., 0]
        pz = lo[..., 2] + t * ld[..., 2]
        side = np.stack([px, np.zeros_like(px), pz], -1) / radius
        nl = np.where(valid[..., None], side, nl)
    for cap_y, ny in ((height, 1.0), (0.0, -1.0)):
        t = (cap_y - lo[..., 1]) / np.where(np.abs(ld[..., 1]) > 1e-12, ld[..., 1], 1e-12)
        px = lo[..., 0] + t * ld[..., 0]
        pz = lo[..., 2] + t * ld[..., 2]
        valid = (t > 1e-6) & (px ** 2 + pz ** 2 <= radius ** 2) & (t < best)
        best = np.where(valid, t, best)
        nl = np.where(valid[..., None], np.array([0, ny, 0]), nl)
    hit.take(best, nl @ F, obj, o, d)


def box(hit, o, d, centre, size, yaw, obj):
    c, s = np.cos(yaw), np.sin(yaw)
    F = np.array([[c, 0, -s], [0, 1, 0], [s, 0, c]])
    lo = (o - np.array(centre)) @ F.T
    ld = d @ F.T
    half = np.array(size) / 2
    inv = 1 / np.where(np.abs(ld) > 1e-12, ld, 1e-12)
    t1 = (-half - lo) * inv
    t2 = (half - lo) * inv
    tmin = np.minimum(t1, t2)
    tmax = np.maximum(t1, t2)
    tn = tmin.max(-1)
    tf = tmax.min(-1)
    valid = (tn <= tf) & (tn > 1e-6)
    axis = tmin.argmax(-1)
    nl = np.zeros(d.shape)
    for k in range(3):
        sel = axis == k
        nl[sel, k] = -np.sign(ld[sel, k])
    hit.take(np.where(valid, tn, np.inf), nl @ F, obj, o, d)


def shade(hit, pos, R, materials):
    light = np.array([0.4, 0.8, 0.5]); light /= np.linalg.norm(light)
    lam = np.clip(hit.n @ light, 0, 1)
    col = np.zeros((H, W, 3))
    for obj, (kind, base) in materials.items():
        sel = hit.obj == obj
        if not sel.any():
            continue
        p = hit.p[sel]
        base = np.array(base, float)
        if kind == 'wood':
            g = 0.5 + 0.5 * np.sin(p[:, 0] * 40 + 3 * np.sin(p[:, 2] * 7))
            tex = base * (0.8 + 0.25 * g)[:, None]
        elif kind == 'tiles':
            gx = (np.floor(p[:, 0] / 0.2) + np.floor(p[:, 2] / 0.2) + np.floor(p[:, 1] / 0.2)) % 2
            grout = ((np.abs((p[:, 0] / 0.2) % 1 - 0.5) > 0.47) | (np.abs((p[:, 2] / 0.2) % 1 - 0.5) > 0.47) | (np.abs((p[:, 1] / 0.2) % 1 - 0.5) > 0.47))
            tex = base * (0.9 + 0.1 * gx)[:, None]
            tex[grout] *= 0.6
        elif kind == 'label':
            ang = np.arctan2(p[:, 2], p[:, 0])
            band = (np.abs(p[:, 1] - 0.12) < 0.05)
            tex = np.where(band[:, None], np.array([0.9, 0.85, 0.75]), base) * (0.95 + 0.05 * np.sin(ang * 30))[:, None]
        else:
            tex = np.broadcast_to(base, (p.shape[0], 3))
        col[sel] = tex * (0.35 + 0.75 * lam[sel])[:, None]
    sky = hit.obj == 0
    col[sky] = np.array([0.75, 0.78, 0.82])
    img = lin_to_srgb(col) + rng.normal(0, 1.2, col.shape)
    return np.clip(img, 0, 255)


def render(spec):
    pos, R = camera(spec['cam'], spec['target'])
    o, d = rays(pos, R)
    hit = Hit()
    geom = {'objects': []}
    for obj in spec['objects']:
        k = obj['kind']
        if k == 'plane':
            plane(hit, o, d, obj['normal'], obj['point'], obj['id'])
            n = np.array(obj['normal'], float); n /= np.linalg.norm(n)
            geom['objects'].append({'id': obj['id'], 'kind': 'plane', 'normalCam': (R @ n).tolist()})
        elif k == 'cylinder':
            cylinder(hit, o, d, obj['base'], obj['axis'], obj['radius'], obj['height'], obj['id'])
            a = np.array(obj['axis'], float); a /= np.linalg.norm(a)
            centre = np.array(obj['base']) + a * obj['height'] / 2
            geom['objects'].append({'id': obj['id'], 'kind': 'cylinder', 'axisCam': (R @ a).tolist(), 'radius': obj['radius'],
                                    'height': obj['height'], 'centreCam': (R @ (centre - pos)).tolist()})
        elif k == 'box':
            box(hit, o, d, obj['centre'], obj['size'], obj['yaw'], obj['id'])
            geom['objects'].append({'id': obj['id'], 'kind': 'box', 'size': obj['size'], 'yawDeg': float(np.rad2deg(obj['yaw']))})
    img = shade(hit, pos, R, spec['materials'])
    ncam = hit.n @ R.T
    pcam = (hit.p - pos) @ R.T
    zdepth = np.where(np.isfinite(hit.t), -pcam[..., 2], np.inf)
    return img, ncam, zdepth, hit.t, hit.obj, geom


FLOOR = {'kind': 'plane', 'normal': [0, 1, 0], 'point': [0, 0, 0], 'id': 1}
WALL = {'kind': 'plane', 'normal': [0, 0, 1], 'point': [0, 0, -2.5], 'id': 2}
MATS = {1: ('wood', [0.45, 0.28, 0.15]), 2: ('flat', [0.7, 0.68, 0.62]), 3: ('label', [0.15, 0.35, 0.6]), 4: ('flat', [0.75, 0.3, 0.2]), 5: ('tiles', [0.8, 0.8, 0.78])}


def cam_at(pitch_deg, dist, yaw_deg=0.0, target=(0, 0.1, 0)):
    p, y = np.deg2rad(pitch_deg), np.deg2rad(yaw_deg)
    t = np.array(target)
    return (t + dist * np.array([np.sin(y) * np.cos(p), np.sin(p), np.cos(y) * np.cos(p)])).tolist(), list(target)


SCENES = [
    ('g01-floor-pitch30', 30, 1.6, 0, [FLOOR, WALL], 'floor plane, camera pitched 30 deg down'),
    ('g02-floor-pitch55', 55, 1.4, 0, [FLOOR, WALL], 'floor plane, camera pitched 55 deg down'),
    ('g03-tiledwall-yaw35', 8, 1.6, 35, [FLOOR, {'kind': 'plane', 'normal': [0, 0, 1], 'point': [0, 0, -0.4], 'id': 5}], 'tiled wall seen 35 deg off-axis'),
    ('g04-can-pitch15', 15, 0.9, 0, [FLOOR, WALL, {'kind': 'cylinder', 'base': [0, 0, 0], 'axis': [0, 1, 0], 'radius': 0.07, 'height': 0.24, 'id': 3}], 'upright can r=7cm, pitch 15'),
    ('g05-can-pitch40', 40, 0.9, 0, [FLOOR, WALL, {'kind': 'cylinder', 'base': [0, 0, 0], 'axis': [0, 1, 0], 'radius': 0.07, 'height': 0.24, 'id': 3}], 'upright can r=7cm, pitch 40'),
    ('g06-lyingcan-yaw30', 25, 0.9, 0, [FLOOR, WALL, {'kind': 'cylinder', 'base': [-0.13, 0.06, 0.075], 'axis': [0.866, 0, -0.5], 'radius': 0.06, 'height': 0.3, 'id': 3}], 'can lying on its side, axis yawed 30'),
    ('g07-box-yaw30', 28, 1.0, 0, [FLOOR, WALL, {'kind': 'box', 'centre': [0, 0.1, 0], 'size': [0.3, 0.2, 0.22], 'yaw': np.deg2rad(30), 'id': 4}], 'box yawed 30 deg, pitch 28'),
    ('g08-box-and-can', 35, 1.1, 20, [FLOOR, WALL, {'kind': 'box', 'centre': [-0.15, 0.08, 0], 'size': [0.22, 0.16, 0.18], 'yaw': np.deg2rad(-20), 'id': 4},
                                      {'kind': 'cylinder', 'base': [0.15, 0, 0.02], 'axis': [0, 1, 0], 'radius': 0.06, 'height': 0.2, 'id': 3}], 'box and can, pitch 35, yaw 20'),
]


def main() -> None:
    root = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_ROOT
    d = root / 'geometry'
    tiles, calls, records = [], [], []
    for sid, pitch, dist, yaw, objects, desc in SCENES:
        cam, target = cam_at(pitch, dist, yaw)
        spec = {'cam': cam, 'target': target, 'objects': objects, 'materials': MATS}
        img, ncam, zdepth, raydist, objmap, geom = render(spec)
        save_png(d / 'inputs' / f'{sid}.png', img)
        (d / 'truth').mkdir(parents=True, exist_ok=True)
        np.savez_compressed(d / 'truth' / f'{sid}.npz', normals=ncam.astype(np.float32), zdepth=zdepth.astype(np.float32),
                            raydist=raydist.astype(np.float32), obj=objmap.astype(np.uint8))
        for o in geom['objects']:  # binary masks for the on-device cylinder detector (localCylinder.ts)
            if o['kind'] == 'cylinder':
                save_png(d / 'truth' / f"{sid}_obj{o['id']}.png", (objmap == o['id']) * 255.0)
        geom.update({'id': sid, 'desc': desc, 'pitchDeg': pitch, 'yawDeg': yaw, 'camDist': dist, 'fx': FX, 'width': W, 'height': H})
        records.append(geom)
        vis_n = np.stack([(1 - ncam[..., 0]) / 2, (1 + ncam[..., 1]) / 2, (1 + ncam[..., 2]) / 2], -1) * 255
        vis_n[objmap == 0] = 0
        tiles += [(sid, img), ('truth normals (doc encoding)', vis_n)]
        for rep in (1, 2):
            for kind, prompt in (('normals', NORMAL_PROMPT), ('depth', DEPTH_PROMPT)):
                calls.append({'id': f'{sid}-{kind}-r{rep}', 'parts': [{'image': str(d / 'inputs' / f'{sid}.png')}, {'text': prompt}],
                              'responseFormat': {'mime_type': 'image/png', 'image_size': '1K', 'aspect_ratio': '3:2'},
                              'generationConfig': {'thinking_level': 'high'}})
    write_json(d / 'geometry.json', records)
    write_json(d / 'job.json', job(d / 'calls', root / 'ledger.jsonl', 3.5, calls))
    sheet(tiles, 4, 400, d / 'inputs-sheet.jpg')
    print('wrote', len(SCENES), 'scenes,', len(calls), 'possible calls')


if __name__ == '__main__':
    main()
