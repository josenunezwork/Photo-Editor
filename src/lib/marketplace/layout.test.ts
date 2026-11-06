import { describe, expect, it } from 'vitest';

import { measureMarketplaceImage } from './checker';
import { encodeLinear, SRGB8_TO_LINEAR } from './color';
import { alphaBoundingBox, chooseExportCanvas, planLayout } from './layout';
import { MARKETPLACE_PROFILES, resolveProfile } from './profiles';
import { resampleComposite, resampleSourceOpaque } from './resample';
import { render, scene } from './testFixtures';

const AMAZON = MARKETPLACE_PROFILES['amazon-main'];

describe('marketplace layout', () => {
  it('scales the bbox longest side to the target fill and centres it exactly', () => {
    const layout = planLayout({ x: 10, y: 30, width: 200, height: 100 }, { width: 300, height: 300 }, AMAZON);
    expect(layout.scale).toBeCloseTo(0.875 * 2000 / 200, 12);
    expect(layout.placedBox.right - layout.placedBox.left).toBeCloseTo(1750, 9);
    expect((layout.placedBox.left + layout.placedBox.right) / 2).toBeCloseTo(1000, 9);
    expect((layout.placedBox.top + layout.placedBox.bottom) / 2).toBeCloseTo(1000, 9);
  });

  it('puts the bbox bottom on the groundline in groundline mode', () => {
    const layout = planLayout({ x: 0, y: 0, width: 100, height: 50 }, { width: 100, height: 50 }, AMAZON, { mode: 'groundline', groundline: 0.9 });
    expect(layout.placedBox.bottom).toBeCloseTo(1800, 9);
    expect((layout.placedBox.left + layout.placedBox.right) / 2).toBeCloseTo(1000, 9);
  });

  it('rejects a bbox outside the source and a groundline that pushes the subject off the top', () => {
    expect(() => planLayout({ x: 0, y: 0, width: 101, height: 10 }, { width: 100, height: 100 }, AMAZON)).toThrow(RangeError);
    expect(() => planLayout({ x: 0, y: 0, width: 10, height: 100 }, { width: 100, height: 100 }, AMAZON, { mode: 'groundline', groundline: 0.5 })).toThrow(RangeError);
  });

  it('pins the measured fill and centring of a resampled disk to within one canvas pixel', () => {
    const disk = scene(160, 120, [{ cx: 70.5, cy: 55.5, radius: 30 }], [200, 40, 40]);
    const rendered = render(disk, AMAZON, { canvas: { width: 400, height: 400 } });
    const metrics = measureMarketplaceImage({ output: rendered.output, alpha: rendered.alpha, resampledSource: rendered.resampledSource });
    expect(Math.abs(metrics.fillLongest - 0.875)).toBeLessThanOrEqual(1 / 400);
    expect(Math.abs(metrics.centreOffset.x)).toBeLessThanOrEqual(1 / 400);
    expect(Math.abs(metrics.centreOffset.y)).toBeLessThanOrEqual(1 / 400);
    expect(metrics.bbox).toEqual({ x: 25, y: 25, width: 350, height: 350 });
  });
});

describe('marketplace export canvas choice', () => {
  it('keeps the full canvas when the product needs at most 2x enlargement', () => {
    const choice = chooseExportCanvas({ x: 0, y: 0, width: 1000, height: 600 }, AMAZON);
    expect(choice).toMatchObject({ canvas: { width: 2000, height: 2000 }, reason: 'full' });
    expect(choice.scale).toBeCloseTo(1.75, 12);
  });

  it('shrinks the canvas so a 600 px product is enlarged at most 2x, and reports the full-canvas scale', () => {
    const choice = chooseExportCanvas({ x: 0, y: 0, width: 600, height: 400 }, AMAZON);
    // 2 x 600 / 0.875 = 1371.4 -> 1371, rounded down so the scale stays within the limit.
    expect(choice).toMatchObject({ canvas: { width: 1371, height: 1371 }, reason: 'reduced' });
    expect(choice.fullScale).toBeCloseTo(0.875 * 2000 / 600, 12);
    expect(choice.scale).toBeLessThanOrEqual(2);
    expect(choice.scale).toBeGreaterThan(1.998);
  });

  it('never goes below the marketplace minimum: a tiny product gets the minimum canvas', () => {
    const choice = chooseExportCanvas({ x: 0, y: 0, width: 100, height: 80 }, AMAZON);
    expect(choice).toMatchObject({ canvas: { width: 1000, height: 1000 }, reason: 'minimum' });
    expect(choice.scale).toBeCloseTo(8.75, 12);
    expect(chooseExportCanvas({ x: 0, y: 0, width: 100, height: 80 }, MARKETPLACE_PROFILES.ebay).canvas).toEqual({ width: 500, height: 500 });
    expect(chooseExportCanvas({ x: 0, y: 0, width: 100, height: 80 }, resolveProfile('walmart', { walmartMin: 1500 })).canvas).toEqual({ width: 1500, height: 1500 });
  });

  it('keeps an exact-size profile fixed whatever the enlargement', () => {
    expect(chooseExportCanvas({ x: 0, y: 0, width: 100, height: 80 }, MARKETPLACE_PROFILES.shopify)).toMatchObject({ canvas: { width: 2048, height: 2048 }, reason: 'fixed' });
  });
});

describe('marketplace resample and composite', () => {
  it('round-trips every sRGB8 code through linear light', () => {
    for (let code = 0; code < 256; code += 1) expect(encodeLinear(SRGB8_TO_LINEAR[code]!)).toBe(code);
  });

  it('copies byte-exactly at unit scale with an integer translation', () => {
    const disk = scene(40, 40, [{ cx: 20, cy: 20, radius: 12 }], [10, 120, 230]);
    const transform = { scale: 1, translateX: 5, translateY: 3, canvas: { width: 50, height: 50 }, placedBox: { left: 0, top: 0, right: 0, bottom: 0 }, mode: 'centre' as const };
    const opaque = resampleSourceOpaque(disk.source, transform);
    for (let y = 0; y < 40; y += 1) for (let x = 0; x < 40; x += 1) {
      const s = (y * 40 + x) * 4, d = ((y + 3) * 50 + x + 5) * 4;
      expect([opaque[d], opaque[d + 1], opaque[d + 2], opaque[d + 3]]).toEqual([disk.source.data[s], disk.source.data[s + 1], disk.source.data[s + 2], 255]);
    }
    expect(opaque[3]).toBe(0);
    const composite = resampleComposite({ foreground: disk.foreground, alpha: disk.alpha, transform });
    expect(composite.alpha[(20 + 3) * 50 + 20 + 5]).toBe(1);
  });

  it('makes alpha-0 pixels exactly 255 and alpha-1 pixels equal to the resampled source', () => {
    const disk = scene(120, 90, [{ cx: 60, cy: 45, radius: 30 }], [30, 140, 60], [90, 90, 90]);
    const rendered = render(disk, AMAZON, { canvas: { width: 300, height: 300 } });
    let opaque = 0, transparent = 0;
    for (let i = 0; i < rendered.alpha.length; i += 1) {
      const p = i * 4, a = rendered.alpha[i]!;
      if (a === 0) {
        transparent += 1;
        expect([rendered.output.data[p], rendered.output.data[p + 1], rendered.output.data[p + 2]]).toEqual([255, 255, 255]);
      } else if (a === 1) {
        let interior = true;
        for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) if (rendered.alpha[i + dy * 300 + dx] !== 1) interior = false;
        if (!interior) continue;
        opaque += 1;
        expect([rendered.output.data[p], rendered.output.data[p + 1], rendered.output.data[p + 2]])
          .toEqual([rendered.resampledSource[p], rendered.resampledSource[p + 1], rendered.resampledSource[p + 2]]);
      }
    }
    expect(opaque).toBeGreaterThan(1000);
    expect(transparent).toBeGreaterThan(10_000);
  });

  it('is deterministic', () => {
    const disk = scene(64, 64, [{ cx: 32, cy: 30, radius: 20 }], [200, 180, 20]);
    const a = render(disk, AMAZON, { canvas: { width: 128, height: 128 } }), b = render(disk, AMAZON, { canvas: { width: 128, height: 128 } });
    expect(Buffer.from(a.output.data).equals(Buffer.from(b.output.data))).toBe(true);
    expect(Buffer.from(a.alpha.buffer).equals(Buffer.from(b.alpha.buffer))).toBe(true);
  });

  it('finds the alpha bbox at the 0.5 threshold', () => {
    const alpha = new Float32Array(16);
    alpha[5] = 0.5; alpha[10] = 0.49; alpha[6] = 1;
    expect(alphaBoundingBox(alpha, { width: 4, height: 4 })).toEqual({ x: 1, y: 1, width: 2, height: 1 });
    expect(alphaBoundingBox(new Float32Array(4), { width: 2, height: 2 })).toBeNull();
  });
});
