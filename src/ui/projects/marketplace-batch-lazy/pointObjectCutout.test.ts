import { describe, expect, it, vi } from 'vitest';
import { isolatePointedProductMask } from '@/lib/marketplace/pointProductBackdrop';
import { isolatePointedObjectMask } from './pointObjectCutout';

describe('isolatePointedObjectMask on busy shelves', () => {
  it.each([false, true])('preserves fuzzy detail marks and recovers whole-product confirmations (%s)', async preferWholeSubject => {
    const width = 260;
    const height = 180;
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const rail = y >= 152 && y < 164;
        const rgb = rail ? [158, 142, 118] : y < 22 ? [84, 68, 48] : [38, 34, 30];
        data.set([rgb[0]!, rgb[1]!, rgb[2]!, 255], (y * width + x) * 4);
      }
    }
    // Left product: red bottle with white enclosed label
    for (let y = 36; y < 150; y += 1) {
      for (let x = 36; x < 84; x += 1) data.set([210, 42, 38, 255], (y * width + x) * 4);
    }
    for (let y = 68; y < 116; y += 1) {
      for (let x = 44; x < 76; x += 1) data.set([242, 240, 234, 255], (y * width + x) * 4);
    }
    // Right product: blue box with yellow enclosed badge
    for (let y = 36; y < 150; y += 1) {
      for (let x = 168; x < 224; x += 1) data.set([28, 118, 212, 255], (y * width + x) * 4);
    }
    for (let y = 70; y < 112; y += 1) {
      for (let x = 178; x < 214; x += 1) data.set([238, 196, 36, 255], (y * width + x) * 4);
    }

    const mask = await isolatePointedObjectMask({
      sample: { width, height, data },
      docWidth: width,
      docHeight: height,
      docX: 174,
      docY: 50,
      documentId: 'shelf-click',
      preferWholeSubject,
      signal: new AbortController().signal,
      defaultFeatherRadiusPx: 1,
      computeCutout: vi.fn(async () => null),
      featherMask: raw => raw,
      fallbackSpot: () => new Float32Array(width * height),
    });

    expect(mask).not.toBeNull();
    // Only whole-product confirmation includes the differently coloured badge.
    expect(mask![50 * width + 174]).toBeGreaterThan(0.8);
    if (preferWholeSubject) expect(mask![90 * width + 196]).toBeGreaterThan(0.8);
    else expect(mask![90 * width + 196]).toBeLessThan(0.1);
    // Neighbouring red bottle and shelf background remain unselected
    expect(mask![90 * width + 60]).toBeLessThan(0.1);
    expect(mask![158 * width + 120]).toBeLessThan(0.1);
  });

  it.each([false, true])('distinguishes a detail mark from whole-subject confirmation (%s)', async preferWholeSubject => {
    const width = 220;
    const height = 180;
    const data = new Uint8Array(width * height * 4);
    const bowlAlpha = new Uint8Array(width * height);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const dx = (x - 110) / 72;
        const dy = (y - 92) / 56;
        const inBowl = dx * dx + dy * dy <= 1;
        const inNoodles = (x - 110) ** 2 / 34 ** 2 + (y - 94) ** 2 / 24 ** 2 <= 1;
        const rgb = inNoodles
          ? [196, 146, 62]
          : inBowl
            ? [240, 240, 242]
            : [112, 86, 62];
        data.set([rgb[0]!, rgb[1]!, rgb[2]!, 255], (y * width + x) * 4);
        bowlAlpha[y * width + x] = inBowl ? 255 : 0;
      }
    }

    const mask = await isolatePointedObjectMask({
      sample: { width, height, data },
      docWidth: width,
      docHeight: height,
      docX: 110,
      docY: 94,
      documentId: 'container',
      preferWholeSubject,
      signal: new AbortController().signal,
      defaultFeatherRadiusPx: 1,
      computeCutout: vi.fn(async () => ({ alpha: bowlAlpha, method: 'contrast' as const })),
      featherMask: raw => raw,
      fallbackSpot: () => new Float32Array(width * height),
    });

    expect(mask).not.toBeNull();
    expect(mask![94 * width + 110]).toBeGreaterThan(0.9);
    if (preferWholeSubject) {
      expect(mask![92 * width + 52]).toBeGreaterThan(0.9);
      expect(mask![92 * width + 168]).toBeGreaterThan(0.9);
    } else {
      expect(mask![92 * width + 52]).toBeLessThan(0.1);
      expect(mask![92 * width + 168]).toBeLessThan(0.1);
    }
    // Wooden table outside the bowl stays unselected
    expect(mask![16 * width + 16]).toBeLessThan(0.05);
  });
});

function display(touching: boolean) {
  const width = 400, height = 320;
  const data = new Uint8Array(width * height * 4);
  const products = touching ? [[135, 65], [249, 65], [350, 39]] : [[70, 46], [200, 48], [330, 45]];
  const palette = [[210, 24, 26, 255], [30, 45, 195, 255], [30, 120, 95, 255]];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const product = products.findIndex(([cx, r]) => (x - cx!) ** 2 + (y - 150) ** 2 < r! ** 2);
    data.set(palette[product] ?? [246, 246, 246, 255], (y * width + x) * 4);
  }
  return { width, height, data };
}

it('keeps the pointed product and excludes the others', () => {
  const source = display(false);
  const alpha = isolatePointedProductMask(source, { x: 200 / 399, y: 150 / 319 });
  expect(alpha?.[150 * source.width + 200]).toBe(255);
  expect(alpha?.[150 * source.width + 70]).toBe(0);
  expect(alpha?.[150 * source.width + 330]).toBe(0);
});

it('refuses a point whose matte spans touching products', () => {
  expect(isolatePointedProductMask(display(true), { x: 200 / 399, y: 150 / 319 })).toBeNull();
});
