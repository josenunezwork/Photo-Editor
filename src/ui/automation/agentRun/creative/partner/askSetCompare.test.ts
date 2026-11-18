import { describe, expect, it } from 'vitest';
import { compareDraftSet, measureDraftPixels, type DraftMeasure } from './askSetCompare';

function frame(width: number, height: number, backdrop: readonly [number, number, number]): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    rgba[i * 4] = backdrop[0];
    rgba[i * 4 + 1] = backdrop[1];
    rgba[i * 4 + 2] = backdrop[2];
    rgba[i * 4 + 3] = 255;
  }
  return rgba;
}

function paintRect(rgba: Uint8Array, width: number, rect: { x: number; y: number; w: number; h: number }, value: number): void {
  for (let y = rect.y; y < rect.y + rect.h; y += 1) {
    for (let x = rect.x; x < rect.x + rect.w; x += 1) {
      const p = (y * width + x) * 4;
      rgba[p] = value; rgba[p + 1] = value; rgba[p + 2] = value; rgba[p + 3] = 255;
    }
  }
}

function product(fillLongest: number, lightness: number): DraftMeasure {
  return {
    plainBackdrop: true,
    product: { fillLongest, centreX: 0, centreY: 0, groundline: 0.9 },
    lightness,
    lightnessOf: 'product',
  };
}

describe('measureDraftPixels', () => {
  it('measures a product on a plain backdrop: its share of the frame, its centre and its own lightness', () => {
    const rgba = frame(200, 100, [255, 255, 255]);
    paintRect(rgba, 200, { x: 50, y: 20, w: 100, h: 60 }, 119);
    const measure = measureDraftPixels(rgba, 200, 100);
    expect(measure.plainBackdrop).toBe(true);
    expect(measure.lightnessOf).toBe('product');
    expect(measure.product?.fillLongest).toBeCloseTo(0.6, 5);
    expect(measure.product?.centreX).toBeCloseTo(0, 5);
    expect(measure.product?.centreY).toBeCloseTo(0, 5);
    expect(measure.product?.groundline).toBeCloseTo(0.8, 5);
    // sRGB 119 is CIE L* 50.
    expect(measure.lightness).toBeGreaterThan(49);
    expect(measure.lightness).toBeLessThan(51);
  });

  it('treats a transparent backdrop as plain and the opaque pixels as the product', () => {
    const rgba = new Uint8Array(100 * 100 * 4);
    paintRect(rgba, 100, { x: 10, y: 10, w: 40, h: 40 }, 255);
    const measure = measureDraftPixels(rgba, 100, 100);
    expect(measure.plainBackdrop).toBe(true);
    expect(measure.product?.fillLongest).toBeCloseTo(0.4, 5);
    expect(measure.lightness).toBeGreaterThan(99);
  });

  it('does not invent a product size for a busy scene and judges its whole frame lightness instead', () => {
    const width = 120, height = 80;
    const rgba = new Uint8Array(width * height * 4);
    let seed = 7;
    for (let i = 0; i < width * height; i += 1) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      const v = seed % 256;
      rgba[i * 4] = v; rgba[i * 4 + 1] = (v * 3) % 256; rgba[i * 4 + 2] = 255 - v; rgba[i * 4 + 3] = 255;
    }
    const measure = measureDraftPixels(rgba, width, height);
    expect(measure.plainBackdrop).toBe(false);
    expect(measure.product).toBeNull();
    expect(measure.lightnessOf).toBe('frame');
  });

  it('reports no product when nothing stands out from the backdrop', () => {
    const measure = measureDraftPixels(frame(64, 64, [240, 240, 240]), 64, 64);
    expect(measure.plainBackdrop).toBe(true);
    expect(measure.product).toBeNull();
    expect(measure.lightnessOf).toBe('frame');
  });
});

describe('compareDraftSet', () => {
  it('flags a product much smaller or larger than the rest of the set', () => {
    const result = compareDraftSet([
      { tileId: 'a', measure: product(0.7, 60) },
      { tileId: 'b', measure: product(0.72, 61) },
      { tileId: 'c', measure: product(0.71, 59) },
      { tileId: 'd', measure: product(0.7, 60) },
      { tileId: 'small', measure: product(0.35, 60) },
      { tileId: 'large', measure: product(0.98, 60) },
    ]);
    expect(result.badges.get('small')?.map(b => b.kind)).toEqual(['smaller']);
    expect(result.badges.get('large')?.map(b => b.kind)).toEqual(['larger']);
    expect(result.badges.has('a')).toBe(false);
    expect(result.sizeCompared).toBe(6);
    expect(result.badges.get('small')?.[0]?.setValue).toBeCloseTo(0.705, 5);
  });

  it('flags a draft whose brightness is off from the set', () => {
    const result = compareDraftSet([
      { tileId: 'a', measure: product(0.7, 60) },
      { tileId: 'b', measure: product(0.7, 62) },
      { tileId: 'c', measure: product(0.7, 58) },
      { tileId: 'dark', measure: product(0.7, 30) },
      { tileId: 'bright', measure: product(0.7, 92) },
    ]);
    expect(result.badges.get('dark')?.map(b => b.kind)).toEqual(['darker']);
    expect(result.badges.get('bright')?.map(b => b.kind)).toEqual(['brighter']);
    expect(result.badges.size).toBe(2);
  });

  it('stays quiet about small differences a person would not see', () => {
    const result = compareDraftSet([
      { tileId: 'a', measure: product(0.70, 60) },
      { tileId: 'b', measure: product(0.70, 60) },
      { tileId: 'c', measure: product(0.70, 60) },
      { tileId: 'd', measure: product(0.76, 66) },
    ]);
    expect(result.badges.size).toBe(0);
  });

  it('compares nothing with fewer than three measured drafts', () => {
    const result = compareDraftSet([
      { tileId: 'a', measure: product(0.2, 20) },
      { tileId: 'b', measure: product(0.9, 90) },
    ]);
    expect(result.badges.size).toBe(0);
    expect(result.sizeCompared).toBe(0);
  });

  it('compares product sizes only across plain backdrops and brightness only like for like', () => {
    const scene = (lightness: number): DraftMeasure => ({ plainBackdrop: false, product: null, lightness, lightnessOf: 'frame' });
    const result = compareDraftSet([
      { tileId: 'a', measure: product(0.7, 60) },
      { tileId: 'b', measure: product(0.7, 60) },
      { tileId: 'c', measure: product(0.7, 60) },
      { tileId: 's1', measure: scene(20) },
      { tileId: 's2', measure: scene(21) },
    ]);
    expect(result.badges.size).toBe(0);
    expect(result.sizeCompared).toBe(3);
    expect(result.sizeSkipped).toBe(2);
  });
});
