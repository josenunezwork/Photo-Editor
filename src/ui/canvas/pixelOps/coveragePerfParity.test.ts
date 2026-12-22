import { afterEach, describe, expect, it, vi } from 'vitest';

import { sourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { coverageToTextureBytes } from '@/tools/paint/brush';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { createSelectionFromMask, type Selection } from '@/model/Selection';

import { coverageFromSelection, selectionValue, type DrawableTarget } from './coverage';
import { fillSelectionRegion } from './selectionRegionFill';

/** The previous per-pixel implementation, kept as the reference. */
function referenceCoverage(
  target: DrawableTarget,
  region: Selection,
  documentSelection: Selection | null,
  documentSized: boolean,
): Uint8Array {
  const data = new Float32Array(target.width * target.height);
  for (let y = 0; y < target.height; y += 1) {
    for (let x = 0; x < target.width; x += 1) {
      const p = sourceToDocumentPoint(target.layer, { x: x + 0.5, y: y + 0.5 });
      const r = documentSized ? selectionValue(region, p.x, p.y) : selectionValue(region, x, y);
      data[y * target.width + x] = r * selectionValue(documentSelection, p.x, p.y);
    }
  }
  return coverageToTextureBytes(data);
}

function noisySelection(width: number, height: number, seed: number): Selection {
  const data = new Float32Array(width * height);
  let s = seed;
  for (let i = 0; i < data.length; i += 1) {
    s = (s * 1664525 + 1013904223) >>> 0;
    const v = s / 0xffffffff;
    data[i] = v < 0.2 ? 0 : v > 0.8 ? 1 : v;
  }
  return createSelectionFromMask(width, height, data);
}

function layerWith(w: number, h: number, patch: Partial<Layer> = {}): Layer {
  return { ...createRasterLayer({ id: 'l', name: 'L', width: w, height: h, offset: { x: 0, y: 0 } }), ...patch } as Layer;
}

const cases: Array<[string, Partial<Layer>]> = [
  ['identity', {}],
  ['integer translation', { offset: { x: 5, y: -3 } }],
  ['fractional offset', { offset: { x: 2.5, y: 1.25 } }],
  ['rotated', { offset: { x: 4, y: 3 }, rotation: 0.4 }],
  ['scaled', { size: { w: 60, h: 40 } } as Partial<Layer>],
];

describe('coverageFromSelection matches the per-pixel reference', () => {
  for (const [name, patch] of cases) {
    for (const documentSized of [false, true]) {
      it(`${name}, documentSized=${documentSized}`, () => {
        const layer = layerWith(37, 23, patch);
        const target: DrawableTarget = { layer, kind: 'layer', width: 37, height: 23, offset: layer.offset };
        const region = noisySelection(documentSized ? 64 : 37, documentSized ? 48 : 23, 7);
        const doc = noisySelection(64, 48, 11);
        for (const d of [doc, null]) {
          expect(coverageFromSelection(target, region, d, documentSized))
            .toEqual(referenceCoverage(target, region, d, documentSized));
        }
      });
    }
  }
});

describe('coverageFromSelection allocation guard', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('does not build an intermediate Float32Array plane', () => {
    const layer = layerWith(64, 48);
    const target: DrawableTarget = { layer, kind: 'layer', width: 64, height: 48, offset: layer.offset };
    const region = noisySelection(64, 48, 3);
    const Native = Float32Array;
    let planes = 0;
    vi.stubGlobal('Float32Array', new Proxy(Native, {
      construct(ctor, args, newTarget) {
        const made = Reflect.construct(ctor, args, newTarget) as Float32Array;
        if (made.length >= 64 * 48) planes += 1;
        return made;
      },
    }));
    const bytes = coverageFromSelection(target, region, null, false);
    expect(bytes.length).toBe(64 * 48 * 4);
    expect(planes).toBe(0);
  });
});

describe('fillSelectionRegion on a rotated layer', () => {
  it('fills the same pixels as the full-scan reference', () => {
    const layer = layerWith(40, 30, { offset: { x: 6, y: 4 }, rotation: 0.3 });
    const doc = createSelectionFromMask(80, 60, (() => {
      const d = new Float32Array(80 * 60);
      for (let y = 15; y < 35; y += 1) for (let x = 20; x < 45; x += 1) d[y * 80 + x] = 1;
      return d;
    })());
    const data = new Uint8Array(40 * 30 * 4);
    for (let i = 0; i < 40 * 30; i += 1) data.set([i % 251, 100, 50, 255], i * 4);
    const result = fillSelectionRegion(layer, { data, width: 40, height: 30 }, doc,
      { margin: () => 3, cap: 100 }, (img) => ({ ...img, data: new Uint8ClampedArray(img.data.length).fill(9) }));
    if (!('output' in result)) throw new Error('expected output');
    let x0 = 99, y0 = 99, x1 = -1, y1 = -1;
    for (let y = 0; y < 30; y += 1) for (let x = 0; x < 40; x += 1) {
      const p = sourceToDocumentPoint(layer, { x: x + 0.5, y: y + 0.5 });
      if (selectionValue(doc, p.x, p.y) > 0.5) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    }
    expect(result.rect).toEqual({ x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 });
  });
});
