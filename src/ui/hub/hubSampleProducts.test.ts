import { describe, expect, it, vi } from 'vitest';

import { createSampleProductFiles, drawSampleProduct, type SampleCanvasFactory } from './hubSampleProducts';
import { SAMPLE_PRODUCT_FOLDER_NAME, SAMPLE_PRODUCT_SPECS } from './hubSampleProductSpecs';

/** A 2D context that records the fill colours it was given, enough to see what was drawn. */
function recordingContext() {
  const fills: string[] = [];
  const target = { fillStyle: '' as unknown, strokeStyle: '' as unknown, lineWidth: 1, globalAlpha: 1, filter: 'none' };
  const handler: ProxyHandler<typeof target> = {
    get(object, key) {
      if (key in object) return object[key as keyof typeof object];
      if (key === 'createLinearGradient' || key === 'createRadialGradient') return () => ({ addColorStop: vi.fn() });
      if (key === 'fill' || key === 'fillRect') return () => { fills.push(String(object.fillStyle)); };
      return () => undefined;
    },
    set(object, key, value) { (object as Record<string, unknown>)[key as string] = value; return true; },
  };
  return { ctx: new Proxy(target, handler) as unknown as CanvasRenderingContext2D, fills };
}

describe('built-in sample product photos', () => {
  it('describes a small, deliberately uneven set drawn in code (no bundled photos)', () => {
    expect(SAMPLE_PRODUCT_SPECS.length).toBeGreaterThanOrEqual(4);
    expect(SAMPLE_PRODUCT_SPECS.length).toBeLessThanOrEqual(8);
    expect(new Set(SAMPLE_PRODUCT_SPECS.map(spec => spec.file)).size).toBe(SAMPLE_PRODUCT_SPECS.length);
    // Uneven on purpose, so making them consistent has something to do.
    expect(new Set(SAMPLE_PRODUCT_SPECS.map(spec => spec.background)).size).toBeGreaterThan(2);
    expect(new Set(SAMPLE_PRODUCT_SPECS.map(spec => spec.exposure)).size).toBeGreaterThan(2);
    expect(SAMPLE_PRODUCT_SPECS.every(spec => spec.file.endsWith('.jpg'))).toBe(true);
  });

  it('paints the background and the product for every spec', () => {
    for (const spec of SAMPLE_PRODUCT_SPECS) {
      const { ctx, fills } = recordingContext();
      drawSampleProduct(ctx, spec, 400, 400);
      expect(fills[0]).toBe(spec.background);
      expect(fills).toContain(spec.color);
    }
  });

  it('turns each spec into a named JPEG file through the given canvas', async () => {
    const sizes: number[][] = [];
    const factory: SampleCanvasFactory = (width, height) => {
      sizes.push([width, height]);
      const { ctx } = recordingContext();
      return { context: ctx, toBlob: async () => new Blob(['jpeg'], { type: 'image/jpeg' }) };
    };
    const files = await createSampleProductFiles(factory);
    expect(files.map(file => file.name)).toEqual(SAMPLE_PRODUCT_SPECS.map(spec => spec.file));
    expect(files.every(file => file.type === 'image/jpeg' && file.size > 0)).toBe(true);
    expect(sizes.every(([width, height]) => width >= 800 && height >= 800)).toBe(true);
    expect(SAMPLE_PRODUCT_FOLDER_NAME).toBe('Sample products');
  });
});
