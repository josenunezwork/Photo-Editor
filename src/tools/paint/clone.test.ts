import { describe, expect, it } from 'vitest';

import { clonePreviewSourcePoint, cloneSampleOffset } from './clone';

describe('cloneSampleOffset', () => {
  it('restarts fixed-source strokes from the sampled point', () => {
    expect(cloneSampleOffset({ x: 10, y: 20 }, { x: 2, y: 5 }, { x: 100, y: 100 }, false)).toEqual({
      offset: { x: 8, y: 15 },
      nextAlignedOffset: null,
    });
  });

  it('captures the first aligned offset and reuses it for later strokes', () => {
    const first = cloneSampleOffset({ x: 10, y: 20 }, { x: 2, y: 5 }, null, true);

    expect(first).toEqual({
      offset: { x: 8, y: 15 },
      nextAlignedOffset: { x: 8, y: 15 },
    });

    expect(cloneSampleOffset({ x: 10, y: 20 }, { x: 30, y: 40 }, first.nextAlignedOffset, true)).toEqual({
      offset: { x: 8, y: 15 },
      nextAlignedOffset: { x: 8, y: 15 },
    });
  });
});

describe('clonePreviewSourcePoint', () => {
  it('shows the fixed source point for fixed clone previews', () => {
    expect(clonePreviewSourcePoint(
      { x: 40, y: 50 },
      { x: 90, y: 80 },
      { aligned: false, alignedOffset: null, sampleMerged: true, targetOffset: { x: 0, y: 0 } },
    )).toEqual({ x: 40, y: 50 });
  });

  it('moves the preview source with the brush after aligned offset is captured', () => {
    expect(clonePreviewSourcePoint(
      { x: 40, y: 50 },
      { x: 90, y: 80 },
      { aligned: true, alignedOffset: { x: 8, y: 15 }, sampleMerged: true, targetOffset: { x: 0, y: 0 } },
    )).toEqual({ x: 98, y: 95 });
  });

  it('converts layer-source previews back to document coordinates', () => {
    expect(clonePreviewSourcePoint(
      { x: 30, y: 35 },
      { x: 70, y: 75 },
      { aligned: true, alignedOffset: { x: 4, y: 6 }, sampleMerged: false, targetOffset: { x: 10, y: 20 } },
    )).toEqual({ x: 74, y: 81 });
  });

  it('follows the point a stroke in progress samples from, even in Fixed mode', () => {
    const during = (brushPoint: { x: number; y: number }) => clonePreviewSourcePoint(
      { x: 150, y: 100 },
      brushPoint,
      { aligned: false, alignedOffset: null, sampleMerged: true, targetOffset: { x: 0, y: 0 }, activeStrokeOffset: { x: -100, y: 0 } },
    );
    expect(during({ x: 250, y: 100 })).toEqual({ x: 150, y: 100 });
    expect(during({ x: 300, y: 140 })).toEqual({ x: 200, y: 140 });
  });

  it('reads a layer offset in the pixels of a resized layer', () => {
    const layer = { sampleMerged: false, targetOffset: { x: 20, y: 30 }, targetSize: { w: 100, h: 100 }, targetSourceSize: { w: 400, h: 400 } };
    expect(clonePreviewSourcePoint({ x: 0, y: 0 }, { x: 70, y: 80 }, { ...layer, aligned: true, alignedOffset: { x: -40, y: 0 } }))
      .toEqual({ x: 60, y: 80 });
    expect(clonePreviewSourcePoint({ x: 0, y: 0 }, { x: 70, y: 80 }, { ...layer, aligned: false, alignedOffset: null, activeStrokeOffset: { x: 0, y: -80 } }))
      .toEqual({ x: 70, y: 60 });
    expect(clonePreviewSourcePoint({ x: 45, y: 55 }, { x: 70, y: 80 }, { ...layer, aligned: false, alignedOffset: null }))
      .toEqual({ x: 45, y: 55 });
  });
});
