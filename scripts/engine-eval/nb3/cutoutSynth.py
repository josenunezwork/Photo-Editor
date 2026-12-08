"""Probe 1 inputs: products with an exactly known alpha composited over grey, tinted and dark sweeps.

Truth is by construction: the composite is F*a + B*(1-a) with the alpha written to truth/. Three products
are lifted from generated demo photos (their alpha is whatever this script extracts; the composite then
shows exactly that object, decontaminated against the source backdrop), five are procedural (a near-black
speaker, a dried-grass bouquet and a fur pompom for fine edges, two glass objects with coverage alpha).
Each sweep carries a soft contact shadow that belongs to the BACKGROUND (truth alpha 0 there).

  python3 scripts/engine-eval/nb3/cutoutSynth.py [root]
"""
from __future__ import annotations

import sys
from pathlib import Path

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from nb3common import DEFAULT_ROOT, DEMO_ROOT, job, load_rgb, save_png, sheet, write_json  # noqa: E402

W, H = 1248, 832  # the 3:2 1K canvas, so a canvas-aligned 1K reply needs no resampling
rng = np.random.default_rng(7)


def bg_field_lab(lab: np.ndarray) -> np.ndarray:
    h, w, _ = lab.shape
    b = max(8, min(h, w) // 25)
    m = np.zeros((h, w), bool)
    m[:b] = m[-b:] = True
    m[:, :b] = m[:, -b:] = True
    ys, xs = np.nonzero(m)
    def basis(x, y):
        return np.stack([np.ones_like(x), x, y, x * x, y * y, x * y], -1).astype(float)
    X = basis(xs / w, ys / h)
    yy, xx = np.mgrid[0:h, 0:w]
    A = basis(xx / w, yy / h)
    out = np.zeros_like(lab)
    for c in range(3):
        coef, *_ = np.linalg.lstsq(X, lab[ys, xs, c], rcond=None)
        out[..., c] = A @ coef
    return out


def photo_product(name: str, t0: float, t1: float, clip_x: int | None = None,
                  shadow_zones: tuple[tuple[int, int, float, float, float], ...] = (), solid_rows: bool = False):
    """Returns (F rgb float 0..255, alpha 0..1) cropped to the product box."""
    im = load_rgb(DEMO_ROOT / 'cat' / f'{name}.png').astype(np.float32)
    lab = cv2.cvtColor(im / 255, cv2.COLOR_RGB2LAB)
    bg = bg_field_lab(lab)
    d = lab - bg
    dE = np.sqrt(d[..., 0] ** 2 + d[..., 1] ** 2 + d[..., 2] ** 2)
    a = np.clip((dE - t0) / (t1 - t0), 0, 1)
    for y0, x0, max_da, max_db, min_dl in shadow_zones:  # inside (y >= y0, x >= x0): darker, near-backdrop chroma = cast shade
        zone = np.zeros(a.shape, bool)
        zone[y0:, x0:] = True
        a[zone & (d[..., 0] < 0) & (d[..., 0] > min_dl) & (np.abs(d[..., 1]) < max_da) & (np.abs(d[..., 2]) < max_db)] = 0
    if clip_x is not None:
        a[:, clip_x:] = 0
    hard = (a > 0.5).astype(np.uint8)
    n, lbl, st, _ = cv2.connectedComponentsWithStats(hard)
    comp = (lbl == 1 + int(np.argmax(st[1:, 4]))).astype(np.uint8)
    if solid_rows:  # a convex body (steel bottle): reflections that match the backdrop are still product
        for y in np.nonzero(comp.any(1))[0]:
            xs = np.nonzero(comp[y])[0]
            comp[y, xs.min():xs.max() + 1] = 1
            a[y, xs.min() + 2:xs.max() - 1] = 1
    # fill only small holes (texture dropouts); real openings such as a mug handle stay open
    inv = (1 - comp).astype(np.uint8)
    n2, l2, s2, _ = cv2.connectedComponentsWithStats(inv)
    for k in range(1, n2):
        x, y, w, h, area = s2[k]
        if area < 0.0003 * comp.sum() and x > 0 and y > 0 and x + w < comp.shape[1] and y + h < comp.shape[0]:
            comp[l2 == k] = 1
    a = np.where(cv2.dilate(comp, np.ones((5, 5))) > 0, a, 0)
    a = np.maximum(a, cv2.erode(comp, np.ones((3, 3))).astype(np.float32))
    a = cv2.GaussianBlur(a, (0, 0), 0.6)
    a[a < 0.02] = 0
    bg_rgb = cv2.cvtColor(bg.astype(np.float32), cv2.COLOR_LAB2RGB) * 255
    F = im.copy()
    soft = (a > 0.05) & (a < 0.98)
    F[soft] = np.clip((im[soft] - (1 - a[soft, None]) * bg_rgb[soft]) / a[soft, None], 0, 255)
    core = (a >= 0.98).astype(np.uint8)
    holes = (core == 0).astype(np.uint8)
    F = cv2.inpaint(np.clip(F, 0, 255).astype(np.uint8), holes & (a <= 0.05).astype(np.uint8), 3, cv2.INPAINT_TELEA).astype(np.float32)
    ys, xs = np.nonzero(a > 0)
    y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
    return F[y0:y1, x0:x1], a[y0:y1, x0:x1]


def supersample(draw, h: int, w: int, s: int = 4) -> np.ndarray:
    big = np.zeros((h * s, w * s), np.uint8)
    draw(big, s)
    return cv2.resize(big.astype(np.float32) / 255, (w, h), interpolation=cv2.INTER_AREA)


def speaker():
    h, w = 470, 330
    a = supersample(lambda img, s: _rounded(img, s, w, h, 38), h, w)
    yy, xx = np.mgrid[0:h, 0:w]
    base = 26 + 10 * (1 - yy / h) + 6 * np.cos((xx / w - 0.4) * np.pi)
    F = np.stack([base, base, base * 1.06], -1)
    for cy, r in ((150, 92), (350, 58)):
        ring = np.abs(np.hypot(xx - w / 2, yy - cy) - r) < 5
        F[ring] *= 0.55
        inner = np.hypot(xx - w / 2, yy - cy) < r - 6
        F[inner] *= 0.8
    F[:, :4] += 25  # rim highlight
    return np.clip(F, 0, 255), a


def _rounded(img, s, w, h, r):
    W2, H2, R = w * s, h * s, r * s
    cv2.rectangle(img, (R, 0), (W2 - R, H2 - 1), 255, -1)
    cv2.rectangle(img, (0, R), (W2 - 1, H2 - R), 255, -1)
    for cx, cy in ((R, R), (W2 - R, R), (R, H2 - R), (W2 - R, H2 - R)):
        cv2.circle(img, (cx, cy), R, 255, -1)


def grass_bouquet():
    h, w = 600, 520
    s = 4
    strands = []
    for _ in range(70):
        ang = rng.uniform(-0.75, 0.75)
        length = rng.uniform(300, 470)
        curve = rng.uniform(-0.35, 0.35)
        strands.append((ang, length, curve, rng.uniform(0.7, 1.8)))
    def draw(img, s):
        base = (w // 2 * s, (h - 150) * s)
        for ang, length, curve, width in strands:
            pts = []
            for t in np.linspace(0, 1, 40):
                a = ang + curve * t
                pts.append((base[0] + np.sin(a) * length * t * s, base[1] - np.cos(a) * length * t * s))
            pts = np.array(pts, np.int32)
            cv2.polylines(img, [pts], False, 255, max(1, int(width * s)), cv2.LINE_AA)
            tip = pts[-1]
            for k in range(6):  # seed head: short spikelets
                d = rng.uniform(-1, 1, 2) * 14 * s
                cv2.line(img, tuple(int(v) for v in tip), (int(tip[0] + d[0]), int(tip[1] + d[1])), 255, max(1, s // 2), cv2.LINE_AA)
        # pot
        cv2.ellipse(img, (w // 2 * s, (h - 75) * s), (80 * s, 75 * s), 0, 0, 360, 255, -1)
    a = supersample(draw, h, w, s)
    yy, xx = np.mgrid[0:h, 0:w]
    straw = np.stack([205 - 0.05 * yy, 182 - 0.05 * yy, 128 - 0.04 * yy], -1)
    pot = np.hypot((xx - w / 2) / 80, (yy - (h - 75)) / 75) <= 1.02
    F = straw.copy()
    shade = 0.75 + 0.25 * np.clip((xx - w / 2 + 80) / 160, 0, 1)
    F[pot] = (np.array([60, 66, 74]) * shade[pot, None])
    return np.clip(F, 0, 255), a


def pompom():
    h, w = 360, 360
    s = 4
    hairs = [(rng.uniform(0, 2 * np.pi), rng.uniform(95, 165), rng.uniform(-0.25, 0.25)) for _ in range(1400)]
    def draw(img, s):
        c = (w // 2 * s, h // 2 * s)
        cv2.circle(img, c, 110 * s, 255, -1)
        for ang, length, bend in hairs:
            p0 = (c[0] + np.cos(ang) * 90 * s, c[1] + np.sin(ang) * 90 * s)
            a2 = ang + bend
            p1 = (c[0] + np.cos(a2) * length * s, c[1] + np.sin(a2) * length * s)
            cv2.line(img, (int(p0[0]), int(p0[1])), (int(p1[0]), int(p1[1])), 255, max(1, int(0.8 * s)), cv2.LINE_AA)
    a = supersample(draw, h, w, s)
    yy, xx = np.mgrid[0:h, 0:w]
    r = np.hypot(xx - w / 2, yy - h / 2) / 165
    F = np.stack([235 - 30 * r, 205 - 40 * r, 215 - 35 * r], -1) + rng.normal(0, 6, (h, w, 1))
    return np.clip(F, 0, 255), a


def glass(kind: str):
    if kind == 'tumbler':
        h, w = 420, 300
        prof = lambda y: 1.0 - 0.12 * (1 - y)  # slightly wider at the top  # noqa: E731
        tint = np.array([225, 238, 240])
        body_alpha = 0.16
    else:
        h, w = 560, 220
        prof = lambda y: np.where(y < 0.3, 0.32 + 0.68 * np.clip((y - 0.12) / 0.18, 0, 1) ** 0.7, 1.0)  # noqa: E731
        tint = np.array([110, 165, 115])
        body_alpha = 0.38
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    yn = yy / h
    half = prof(yn) * (w / 2 - 2)
    u = (xx - w / 2) / np.maximum(half, 1)
    inside = np.clip((half - np.abs(xx - w / 2)) + 0.5, 0, 1)  # 1 px antialiased silhouette
    if kind == 'bottle':
        inside[yn < 0.02] = 0
    fres = np.clip(np.abs(u), 0, 1) ** 6
    a = inside * np.clip(body_alpha + 0.6 * fres, 0, 1)
    F = np.broadcast_to(tint, (h, w, 3)).astype(np.float32).copy()
    streak = np.exp(-((u + 0.55) / 0.06) ** 2) * inside
    F = F * (1 - streak[..., None]) + 255 * streak[..., None]
    a = np.maximum(a, 0.85 * streak)
    base = (yn > 0.93) & (inside > 0)
    a[base] = np.maximum(a[base], 0.55)
    if kind == 'bottle':  # an opaque white paper label
        lab = (yn > 0.5) & (yn < 0.75) & (np.abs(u) < 0.97) & (inside > 0.99)
        F[lab] = np.array([238, 236, 228]) * (0.75 + 0.25 * np.cos(u[lab] * 1.3))[:, None]
        a[lab] = 1.0
        F[(yn > 0.58) & (yn < 0.66) & (np.abs(u) < 0.5) & lab] = (40, 60, 120)
    return np.clip(F, 0, 255), np.clip(a, 0, 1)


def sweep(top, bottom, vignette=0.18):
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    t = (yy / H) ** 1.4
    col = np.array(top, np.float32) * (1 - t[..., None]) + np.array(bottom, np.float32) * t[..., None]
    r = np.hypot((xx - W / 2) / W, (yy - H * 0.45) / H)
    col *= (1 - vignette * r ** 2 * 2)[..., None]
    return col


def compose(F, a, bg, scale_h, cx=0.5, base_y=0.86):
    h0, w0 = a.shape
    s = scale_h * H / h0
    nh, nw = int(round(h0 * s)), int(round(w0 * s))
    Fs = cv2.resize(F.astype(np.float32), (nw, nh), interpolation=cv2.INTER_AREA)
    As = cv2.resize(a.astype(np.float32), (nw, nh), interpolation=cv2.INTER_AREA)
    alpha = np.zeros((H, W), np.float32)
    FF = np.zeros((H, W, 3), np.float32)
    x0 = int(cx * W - nw / 2)
    y0 = int(base_y * H - nh)
    alpha[y0:y0 + nh, x0:x0 + nw] = As
    FF[y0:y0 + nh, x0:x0 + nw] = Fs
    # contact shadow on the sweep (background, alpha 0 truth)
    sh = np.zeros((H, W), np.float32)
    cv2.ellipse(sh, (int(cx * W + nw * 0.08), int(base_y * H)), (int(nw * 0.55), max(6, int(nh * 0.05))), 0, 0, 360, 1.0, -1)
    sh = cv2.GaussianBlur(sh, (0, 0), max(4.0, nw * 0.04))
    bgs = bg * (1 - 0.45 * sh[..., None])
    out = FF * alpha[..., None] + bgs * (1 - alpha[..., None])
    out += rng.normal(0, 1.6, out.shape)
    return np.clip(out, 0, 255), alpha


def main() -> None:
    root = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_ROOT
    d = root / 'cutout'
    products = {
        'backpack': photo_product('backpack2', 12, 22, shadow_zones=((860, 0, 3.0, 6.0, -45.0),)),
        'mug': photo_product('mug2', 10, 20, shadow_zones=((650, 0, 10.0, 14.0, -50.0),)),
        'bottle': photo_product('bottle2', 8, 16, clip_x=690, solid_rows=True),
        'speaker': speaker(),
        'grass': grass_bouquet(),
        'pompom': pompom(),
        'tumbler': glass('tumbler'),
        'glassbottle': glass('bottle'),
    }
    charcoal = sweep((58, 58, 60), (34, 34, 36))
    midgrey = sweep((150, 150, 152), (118, 118, 120))
    lightgrey = sweep((200, 200, 202), (172, 172, 175))
    teal = sweep((40, 70, 72), (22, 44, 46))
    blue = sweep((120, 140, 175), (92, 110, 145))
    beige = sweep((214, 196, 172), (186, 166, 140))
    green = sweep((150, 175, 150), (118, 142, 118))
    cases = [
        ('c01-backpack-charcoal', 'backpack', charcoal, 0.72, 'the backpack', 'dark'),
        ('c02-backpack-midgrey', 'backpack', midgrey, 0.72, 'the backpack', 'grey'),
        ('c03-mug-teal', 'mug', teal, 0.5, 'the mug', 'dark tinted'),
        ('c04-mug-midgrey', 'mug', midgrey, 0.5, 'the mug', 'grey'),
        ('c05-bottle-midgrey', 'bottle', midgrey, 0.78, 'the metal bottle', 'grey'),
        ('c06-bottle-blue', 'bottle', blue, 0.78, 'the metal bottle', 'tinted'),
        ('c07-speaker-charcoal', 'speaker', charcoal, 0.66, 'the black speaker', 'dark'),
        ('c08-speaker-beige', 'speaker', beige, 0.66, 'the black speaker', 'tinted'),
        ('c09-grass-charcoal', 'grass', charcoal, 0.8, 'the dried grass bouquet in its pot', 'dark fine-edge'),
        ('c10-pompom-blue', 'pompom', blue, 0.55, 'the fluffy pompom', 'tinted fine-edge'),
        ('c11-tumbler-lightgrey', 'tumbler', lightgrey, 0.6, 'the drinking glass', 'grey glass'),
        ('c12-glassbottle-green', 'glassbottle', green, 0.8, 'the glass bottle', 'tinted glass'),
    ]
    meta, tiles, calls = [], [], []
    for cid, prod, bg, sc, noun, kind in cases:
        F, a = products[prod]
        img, alpha = compose(F, a, bg, sc, base_y=0.9 if prod != 'pompom' else 0.8)
        save_png(d / 'inputs' / f'{cid}.png', img)
        save_png(d / 'truth' / f'{cid}_alpha.png', alpha * 255)
        meta.append({'id': cid, 'product': prod, 'noun': noun, 'kind': kind})
        tiles.append((cid, img))
        prompt = (f'Segment and extract only {noun} onto a transparent background. '
                  'Keep the object at its original canvas position, scale, lighting, and edge detail. '
                  'Remove all other objects, shadows on the floor, and background.')
        calls.append({'id': cid, 'parts': [{'image': str(d / 'inputs' / f'{cid}.png')}, {'text': prompt}],
                      'responseFormat': {'background': 'transparent', 'mime_type': 'image/png', 'image_size': '1K', 'aspect_ratio': '3:2'},
                      'generationConfig': {'thinking_level': 'medium'}})
    write_json(d / 'meta.json', meta)
    write_json(d / 'job.json', job(d / 'calls', root / 'ledger.jsonl', 3.5, calls))
    sheet(tiles, 4, 400, d / 'inputs-sheet.jpg')
    print('wrote', len(cases), 'cases to', d)


if __name__ == '__main__':
    main()
