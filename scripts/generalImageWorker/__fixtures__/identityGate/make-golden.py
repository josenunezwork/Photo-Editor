#!/usr/bin/env python3 -I
"""Regenerates the identityGate golden fixture (128 px synthetic scene + candidates) and golden.json.

  /opt/anaconda3/bin/python3 -I make-golden.py <path to the runner's eval/pool/identity_score.py>

golden.json holds identity_score.py's output for each candidate against source.png with products=[product.png] and
people=[person.png]; identityGate.test.ts requires the TS port to match it (de within 0.05, ssim and edge_f1 within 0.01).
"""
import json, os, subprocess, sys
import numpy as np
from PIL import Image
from scipy import ndimage as ndi

HERE = os.path.dirname(os.path.abspath(__file__))
S = 128
rng = np.random.default_rng(20261106)
yy, xx = np.mgrid[0:S, 0:S]
src = np.zeros((S, S, 3), np.float64)
src[..., 0] = 60 + 0.5 * xx; src[..., 1] = 80 + 0.4 * yy; src[..., 2] = 100
src += rng.normal(0, 3, src.shape)
product = (xx >= 8) & (xx < 80) & (yy >= 8) & (yy < 72)
src[product] = np.array([40, 90, 160]) + rng.normal(0, 4, (product.sum(), 3))
# lettering: white plate with dark glyph strokes on a 6 px grid
plate = (xx >= 14) & (xx < 74) & (yy >= 22) & (yy < 58)
src[plate] = 235
glyph = plate & (((xx - 14) % 6 < 2) & (rng.random((S, S)) < 0.9) | ((yy - 22) % 9 < 2) & ((xx - 14) % 12 < 8))
src[glyph] = 30
person = (xx >= 88) & (xx < 122) & (yy >= 16) & (yy < 124)
src[person] = np.array([200, 150, 120]) + rng.normal(0, 5, (person.sum(), 3))
src[person] += (12 * np.sin(yy[person] / 3.0))[:, None]
eyes = person & (yy >= 30) & (yy < 34) & (((xx >= 96) & (xx < 100)) | ((xx >= 110) & (xx < 114)))
src[eyes] = 40
src = np.clip(np.round(src), 0, 255).astype(np.uint8)


def hue_rotate(rgb, deg):
    a = np.deg2rad(deg); c, s = np.cos(a), np.sin(a)
    m = np.array([[0.213 + c * 0.787 - s * 0.213, 0.715 - c * 0.715 - s * 0.715, 0.072 - c * 0.072 + s * 0.928],
                  [0.213 - c * 0.213 + s * 0.143, 0.715 + c * 0.285 + s * 0.140, 0.072 - c * 0.072 - s * 0.283],
                  [0.213 - c * 0.213 - s * 0.787, 0.715 - c * 0.715 + s * 0.715, 0.072 + c * 0.928 + s * 0.072]])
    return np.clip(np.round(rgb.astype(np.float64) @ m.T), 0, 255).astype(np.uint8)


cands = {'identical': src.copy()}
c = src.copy(); c[product] = hue_rotate(src[product], 60); cands['hue'] = c
outside = (xx >= 8) & (xx < 80) & (yy >= 84) & (yy < 124)
c = src.copy(); c[outside] = hue_rotate(src[outside], 60); cands['hue-outside'] = c
c = src.copy(); blurred = np.clip(np.round(ndi.gaussian_filter(src.astype(np.float64), (1.6, 1.6, 0))), 0, 255).astype(np.uint8); c[plate] = blurred[plate]; cands['lettering-blur'] = c
c = src.copy(); other = np.array([90, 60, 50]) + rng.normal(0, 25, (person.sum(), 3)); c[person] = np.clip(np.round(other), 0, 255).astype(np.uint8); cands['person-swap'] = c


def save(name, rgb):
    Image.fromarray(np.dstack([rgb, np.full((S, S), 255, np.uint8)]), 'RGBA').save(os.path.join(HERE, name + '.png'))


def save_mask(name, m):
    v = np.where(m, 255, 0).astype(np.uint8)
    Image.fromarray(np.dstack([v, v, v, np.full((S, S), 255, np.uint8)]), 'RGBA').save(os.path.join(HERE, name + '.png'))


save('source', src); save_mask('product', product); save_mask('person', person)
for k, v in cands.items(): save('cand-' + k, v)
jobs = [dict(id=k, source=os.path.join(HERE, 'source.png'), candidate=os.path.join(HERE, 'cand-' + k + '.png'),
             products=[os.path.join(HERE, 'product.png')], people=[os.path.join(HERE, 'person.png')]) for k in cands]
tmp_in, tmp_out = os.path.join(HERE, '.jobs.json'), os.path.join(HERE, '.out.json')
json.dump(jobs, open(tmp_in, 'w'))
subprocess.run([sys.executable, '-I', sys.argv[1], tmp_in, tmp_out], check=True)
rows = json.load(open(tmp_out)); os.remove(tmp_in); os.remove(tmp_out)
for r in rows: r.pop('alpha_equal', None)
json.dump({'scorer': 'eval/pool/identity_score.py (salsbury-pool X5, 2026-11-05)', 'rows': {r['id']: r for r in rows}}, open(os.path.join(HERE, 'golden.json'), 'w'), indent=1)
print(json.dumps({r['id']: dict(p=r['products'], q=r['people']) for r in rows}, indent=0))
