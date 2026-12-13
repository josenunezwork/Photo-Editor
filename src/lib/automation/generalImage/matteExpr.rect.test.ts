import { describe, expect, it } from 'vitest';
import { countMatteTerms, normalizeMatteExpr, parseMatteExpr, resolveMatte } from './matteExpr';
import type { MatteExpr, PartAtlas } from './layerProgramTypes';

function atlas(work: number, native: number): PartAtlas {
  const product = new Uint8Array(work * work);
  for (let y = 0; y < work; y++) product.fill(255, y * work, y * work + work / 2);
  return {
    workingSize: { width: work, height: work },
    nativeSize: { width: native, height: native },
    getMask: (ref, grid, roi) => {
      if (!('part' in ref) || ref.part !== 'product') return null;
      if (grid === 'working' && !roi) return product;
      const size = grid === 'working' ? work : native;
      const r = roi ?? { x: 0, y: 0, width: size, height: size };
      const out = new Uint8Array(r.width * r.height);
      for (let y = 0; y < r.height; y++) for (let x = 0; x < r.width; x++) out[y * r.width + x] = r.x + x < size / 2 ? 255 : 0;
      return out;
    },
    isReliable: () => true,
    listPicks: () => [],
    listParts: () => ['product'],
  };
}

const rect: MatteExpr = { rect: { left: 1000, top: 2000, right: 5000, bottom: 6000 } };

function count(alpha: Uint8Array, value: number): number {
  let n = 0;
  for (const a of alpha) if (a === value) n++;
  return n;
}

describe('rect matte leaf', () => {
  it('resolves to a hard rectangle on the working grid', () => {
    const resolved = resolveMatte(rect, undefined, atlas(100, 100), 'working');
    expect(resolved.roi).toEqual({ x: 10, y: 20, width: 40, height: 40 });
    expect(count(resolved.alpha, 255)).toBe(1600);
    expect(count(resolved.alpha, 0)).toBe(100 * 100 - 1600);
    expect(resolved.reliable).toBe(true);
  });

  it('resolves the same place on the native grid', () => {
    const resolved = resolveMatte(rect, undefined, atlas(100, 400), 'native-roi');
    const { roi } = resolved;
    let inside = 0, outside = 0;
    for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
      const gx = roi.x + x, gy = roi.y + y;
      const value = resolved.alpha[y * roi.width + x]!;
      const want = gx >= 40 && gx < 200 && gy >= 80 && gy < 240;
      if (want && value === 255) inside++;
      if (!want && value !== 0) outside++;
    }
    expect(outside).toBe(0);
    expect(inside).toBe(160 * 160);
  });

  it('composes with set algebra and a protect expression', () => {
    const resolved = resolveMatte({ minus: [rect, { part: 'product' }] }, undefined, atlas(100, 100), 'working');
    expect(resolved.roi.width).toBe(0);
    expect(count(resolved.alpha, 255)).toBe(0);
    const protectedRect = resolveMatte(rect, { part: 'product' }, atlas(100, 100), 'working');
    expect(count(protectedRect.alpha, 255)).toBe(0);
    const united = resolveMatte({ union: [rect, { part: 'product' }] }, undefined, atlas(100, 100), 'working');
    expect(count(united.alpha, 255)).toBe(5000);
  });

  it('is a term, normalizes to itself and parses only when allowed', () => {
    expect(countMatteTerms(rect)).toBe(1);
    expect(normalizeMatteExpr(rect)).toEqual(rect);
    expect(parseMatteExpr(rect)).toBeNull();
    expect(parseMatteExpr(rect, undefined, undefined, { allowRect: true })).toEqual(rect);
    for (const bad of [{ left: 5000, top: 0, right: 5000, bottom: 10 }, { left: -1, top: 0, right: 10, bottom: 10 },
      { left: 0, top: 0, right: 10001, bottom: 10 }, { left: 0.5, top: 0, right: 10, bottom: 10 }]) {
      expect(parseMatteExpr({ rect: bad }, undefined, undefined, { allowRect: true })).toBeNull();
    }
  });
});
