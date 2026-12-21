import { describe, expect, it } from 'vitest';

import {
  downsamplePreviewRgba,
  scalePhotoActionPreviewParams,
} from './photoActionPreviewParams';

describe('scalePhotoActionPreviewParams', () => {
  it('leaves resolution-independent parameters untouched', () => {
    expect(scalePhotoActionPreviewParams('quantizeColors', { colors: 24 }, 6048, 256))
      .toEqual({ colors: 24 });
    expect(scalePhotoActionPreviewParams('adaptiveEqualize', { tiles: 8, clipLimit: 3 }, 6048, 256))
      .toEqual({ tiles: 8, clipLimit: 3 });
  });

  it('scales spatial parameters against the worker workingEdge when present', () => {
    // oilPaintImage caps at workingEdge = 1200, so 640 px is 0.533x of 1200 (not 640 / 6048).
    const refined = scalePhotoActionPreviewParams(
      'oilPaintImage',
      { radius: 6, tensorRadius: 4, anisotropy: 2.5 },
      6048,
      640,
    );
    expect(refined).toEqual({ radius: 3, tensorRadius: 2, anisotropy: 2.5 });

    const draft = scalePhotoActionPreviewParams(
      'oilPaintImage',
      { radius: 6, tensorRadius: 4, anisotropy: 2.5 },
      6048,
      256,
    );
    expect(draft).toEqual({ radius: 1, tensorRadius: 1, anisotropy: 2.5 });

    // lowPolyImage triangulates at workingEdge = 1600, so 640 px is 0.4x of 1600.
    const lowPolyRefined = scalePhotoActionPreviewParams(
      'lowPolyImage',
      { cellSize: 40, jitter: 0.5, edgePoints: 1, seed: 7 },
      6000,
      640,
    );
    expect(lowPolyRefined).toEqual({ cellSize: 16, jitter: 0.5, edgePoints: 1, seed: 7 });
  });

  it('scales uncapped spatial parameters against the full source long edge and clamps to safe floors', () => {
    const refined = scalePhotoActionPreviewParams(
      'halftoneImage',
      { cellSize: 30 },
      6000,
      600,
    );
    expect(refined).toEqual({ cellSize: 3 });

    const draft = scalePhotoActionPreviewParams(
      'halftoneImage',
      { cellSize: 6 },
      6000,
      256,
    );
    expect(draft.cellSize).toBe(2);
  });

  it('keeps parameters unscaled when the preview already covers the effective working resolution', () => {
    // stippleImage caps internally at workingEdge = 360, so a 640 px preview needs no downscaling.
    expect(scalePhotoActionPreviewParams(
      'stippleImage',
      { density: 0.08, iterations: 6, dotRadius: 2, seed: 3 },
      6048,
      640,
    )).toEqual({ density: 0.08, iterations: 6, dotRadius: 2, seed: 3 });
  });
});

describe('downsamplePreviewRgba', () => {
  it('preserves aspect ratio and averages 2x2 blocks cleanly', () => {
    const src = {
      width: 4,
      height: 2,
      data: Uint8Array.from([
        0, 0, 0, 255, 200, 0, 0, 255, 0, 200, 0, 255, 0, 0, 200, 255,
        0, 0, 0, 255, 200, 0, 0, 255, 0, 200, 0, 255, 0, 0, 200, 255,
      ]),
    };
    const out = downsamplePreviewRgba(src, 2);
    expect(out.width).toBe(2);
    expect(out.height).toBe(1);
    expect(Array.from(out.data)).toEqual([100, 0, 0, 255, 0, 100, 100, 255]);
  });

  it('weights colour by alpha so a cutout edge does not darken, and keeps hidden colour where all is clear', () => {
    const src = {
      width: 4,
      height: 2,
      data: Uint8Array.from([
        255, 255, 255, 255, 0, 0, 0, 0, 0, 0, 200, 0, 0, 0, 200, 0,
        255, 255, 255, 255, 0, 0, 0, 0, 0, 0, 200, 0, 0, 0, 200, 0,
      ]),
    };
    expect(Array.from(downsamplePreviewRgba(src, 2).data)).toEqual([255, 255, 255, 128, 0, 0, 200, 0]);
  });

  it('leaves fully opaque samples exactly as the plain average', () => {
    let seed = 7;
    const next = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % 256; };
    const data = new Uint8Array(37 * 23 * 4);
    for (let i = 0; i < data.length; i += 4) { data[i] = next(); data[i + 1] = next(); data[i + 2] = next(); data[i + 3] = 255; }
    const out = downsamplePreviewRgba({ width: 37, height: 23, data }, 10);
    const xRatio = 37 / out.width;
    const yRatio = 23 / out.height;
    for (let y = 0; y < out.height; y += 1) {
      for (let x = 0; x < out.width; x += 1) {
        const sy0 = Math.floor(y * yRatio);
        const sy1 = Math.max(sy0 + 1, Math.min(23, Math.ceil((y + 1) * yRatio)));
        const sx0 = Math.floor(x * xRatio);
        const sx1 = Math.max(sx0 + 1, Math.min(37, Math.ceil((x + 1) * xRatio)));
        for (let c = 0; c < 4; c += 1) {
          let sum = 0;
          for (let sy = sy0; sy < sy1; sy += 1) for (let sx = sx0; sx < sx1; sx += 1) sum += data[(sy * 37 + sx) * 4 + c];
          expect(out.data[(y * out.width + x) * 4 + c]).toBe(Math.round(sum / ((sy1 - sy0) * (sx1 - sx0))));
        }
      }
    }
  });
});
