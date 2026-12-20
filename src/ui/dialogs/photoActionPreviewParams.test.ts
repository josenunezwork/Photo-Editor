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
});
