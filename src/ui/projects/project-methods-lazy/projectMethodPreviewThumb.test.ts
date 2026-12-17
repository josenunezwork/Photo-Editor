import { describe, expect, it, vi } from 'vitest';

import * as pngWriter from '@/lib/export/pngWriter';
import { MAX_LIBRARY_THUMBNAIL_BYTES } from '@/lib/library/libraryDb';
import { isBoundedLocalLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import * as rgbaView from './RgbaView';
import { rgbaPreviewDataUrl } from './projectMethodPreviewThumb';

function detailedSyntheticPhoto(width: number, height: number): rgbaView.RgbaPixels {
  const rgba = new Uint8Array(width * height * 4);
  let seed = 0x12345678;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const noise = (seed >>> 24) & 0x3f;
      const p = (y * width + x) * 4;
      rgba[p] = ((x * 255) / width + noise) & 0xff;
      rgba[p + 1] = ((y * 255) / height + ((seed >>> 16) & 0x3f)) & 0xff;
      rgba[p + 2] = (100 + ((seed >>> 8) & 0x7f)) & 0xff;
      rgba[p + 3] = 255;
    }
  }
  return { width, height, rgba };
}

function highEntropyNoise(width: number, height: number, seedInit = 0x9e3779b9): rgbaView.RgbaPixels {
  const rgba = new Uint8Array(width * height * 4);
  let seed = seedInit;
  for (let i = 0; i < rgba.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    rgba[i] = seed >>> 24;
  }
  return { width, height, rgba };
}

function smoothGradient(width: number, height: number): rgbaView.RgbaPixels {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      rgba[p] = Math.round((x * 255) / Math.max(1, width - 1));
      rgba[p + 1] = Math.round((y * 255) / Math.max(1, height - 1));
      rgba[p + 2] = 128;
      rgba[p + 3] = 255;
    }
  }
  return { width, height, rgba };
}

/** Reference copy of main's original box-average downscale for byte-identity tests. */
function referenceDownscaleRgba(pixels: rgbaView.RgbaPixels, maxEdge: number): rgbaView.RgbaPixels {
  const scale = Math.min(1, maxEdge / Math.max(pixels.width, pixels.height));
  const width = Math.max(1, Math.round(pixels.width * scale));
  const height = Math.max(1, Math.round(pixels.height * scale));
  if (width === pixels.width && height === pixels.height) return pixels;
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor((x * pixels.width) / width);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * pixels.width) / width));
      const y0 = Math.floor((y * pixels.height) / height);
      const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * pixels.height) / height));
      const sum = [0, 0, 0, 0];
      for (let sy = y0; sy < y1; sy++) {
        for (let sx = x0; sx < x1; sx++) {
          for (let c = 0; c < 4; c++) sum[c]! += pixels.rgba[(sy * pixels.width + sx) * 4 + c]!;
        }
      }
      const count = (x1 - x0) * (y1 - y0);
      for (let c = 0; c < 4; c++) out[(y * width + x) * 4 + c] = Math.round(sum[c]! / count);
    }
  }
  return { width, height, rgba: out };
}

function referenceFirstEdgeDataUrl(pixels: rgbaView.RgbaPixels): string {
  const scaled = referenceDownscaleRgba(pixels, 160);
  const png = pngWriter.encodeRgba8Png({ width: scaled.width, height: scaled.height, data: scaled.rgba });
  return `data:image/png;base64,${Buffer.from(png).toString('base64')}`;
}

describe('rgbaPreviewDataUrl', () => {
  it('downscales a 2000x2000 source raster at most once and retries from the 160px base', () => {
    const photo = detailedSyntheticPhoto(2000, 2000);
    const downscaleSpy = vi.spyOn(rgbaView, 'downscaleRgba');
    const pngSpy = vi.spyOn(pngWriter, 'encodeRgba8Png');

    const t0 = performance.now();
    const url = rgbaPreviewDataUrl(photo);
    const elapsedMs = performance.now() - t0;

    const calls = downscaleSpy.mock.calls.map(([px, edge]) => ({ width: px.width, height: px.height, edge }));
    const fullResScans = calls.filter(call => call.width === 2000 && call.height === 2000).length;
    const retryCalls = calls.slice(1);
    const pngEncodes = pngSpy.mock.calls.length;

    downscaleSpy.mockRestore();
    pngSpy.mockRestore();

    const urlBytes = url ? new TextEncoder().encode(url).byteLength : 0;
    console.log(
      `[rec-perfthumb] 2000x2000 detailed photo: elapsed=${elapsedMs.toFixed(1)}ms, fullResScans=${fullResScans}, calls=${calls.map(c => `${c.width}x${c.height}->${c.edge}`).join(',')}, pngEncodes=${pngEncodes}, dataUrlBytes=${urlBytes}`,
    );

    expect(url).not.toBeNull();
    expect(isBoundedLocalLibraryThumbnail(url)).toBe(true);
    expect(urlBytes).toBeLessThanOrEqual(MAX_LIBRARY_THUMBNAIL_BYTES);
    expect(fullResScans).toBe(1);
    // Every retry must downscale from the first-edge 160x160 raster, never from 2000x2000 or a chained retry.
    expect(retryCalls.length).toBeGreaterThan(0);
    for (const retry of retryCalls) {
      expect(retry.width).toBe(160);
      expect(retry.height).toBe(160);
    }
  });

  it('keeps first-edge output byte-identical to main across square, wide, tall and small inputs', () => {
    const cases = [
      smoothGradient(400, 300),
      smoothGradient(300, 500),
      smoothGradient(160, 160),
      smoothGradient(120, 90),
      smoothGradient(1, 200),
      smoothGradient(200, 1),
    ];
    for (const input of cases) {
      const expected = referenceFirstEdgeDataUrl(input);
      expect(isBoundedLocalLibraryThumbnail(expected)).toBe(true);
      expect(rgbaPreviewDataUrl(input)).toBe(expected);
    }
  });

  it('enforces the 48 KiB cap on noisy rasters that require multiple edge retries', () => {
    const noisy = highEntropyNoise(640, 480);
    const downscaleSpy = vi.spyOn(rgbaView, 'downscaleRgba');

    const url = rgbaPreviewDataUrl(noisy);
    const calls = downscaleSpy.mock.calls.map(([px, edge]) => ({ width: px.width, height: px.height, edge }));
    downscaleSpy.mockRestore();

    expect(url).not.toBeNull();
    expect(isBoundedLocalLibraryThumbnail(url)).toBe(true);
    expect(new TextEncoder().encode(url!).byteLength).toBeLessThanOrEqual(MAX_LIBRARY_THUMBNAIL_BYTES);
    expect(calls[0]).toEqual({ width: 640, height: 480, edge: 160 });
    expect(calls.length).toBeGreaterThan(1);
    for (const retry of calls.slice(1)) {
      expect(retry.width).toBe(160);
      expect(retry.height).toBe(120);
    }
  });

  it('does not rescan small inputs for skipped edges >= max(width, height)', () => {
    const small = highEntropyNoise(120, 120);
    const downscaleSpy = vi.spyOn(rgbaView, 'downscaleRgba');
    const url = rgbaPreviewDataUrl(small);
    const edges = downscaleSpy.mock.calls.map(([, edge]) => edge);
    downscaleSpy.mockRestore();

    expect(url).not.toBeNull();
    expect(isBoundedLocalLibraryThumbnail(url)).toBe(true);
    // 120x120 noisy PNG exceeds 48 KiB so it retries; 128 >= 120 must be skipped without calling downscaleRgba.
    expect(edges).toContain(160);
    expect(edges).not.toContain(128);
    expect(edges).toContain(96);
  });

  it('returns null for invalid inputs', () => {
    expect(rgbaPreviewDataUrl(null)).toBeNull();
    expect(rgbaPreviewDataUrl(undefined)).toBeNull();
    expect(rgbaPreviewDataUrl({ width: 0, height: 10, rgba: new Uint8Array(0) })).toBeNull();
    expect(rgbaPreviewDataUrl({ width: 10, height: 0, rgba: new Uint8Array(0) })).toBeNull();
    expect(rgbaPreviewDataUrl({ width: 4, height: 4, rgba: new Uint8Array(12) })).toBeNull();
  });
});

describe('downscaleRgba', () => {
  it('matches the reference box-averaging loop byte for byte without mutating input', () => {
    const shapes = [
      [512, 384, 160],
      [199, 137, 64],
      [97, 3, 48],
      [3, 97, 48],
      [1, 160, 128],
      [160, 1, 128],
      [100, 80, 160],
      [160, 160, 128],
      [160, 160, 96],
    ] as const;

    for (const [width, height, edge] of shapes) {
      const input = highEntropyNoise(width, height, width * 997 + height * 31 + edge);
      const snapshot = new Uint8Array(input.rgba);
      const actual = rgbaView.downscaleRgba(input, edge);
      const expected = referenceDownscaleRgba(input, edge);

      expect([actual.width, actual.height]).toEqual([expected.width, expected.height]);
      expect(Buffer.from(actual.rgba).equals(Buffer.from(expected.rgba))).toBe(true);
      expect(Buffer.from(input.rgba).equals(Buffer.from(snapshot))).toBe(true);
      if (width === expected.width && height === expected.height) {
        expect(actual).toBe(input);
      }
    }
  });
});
