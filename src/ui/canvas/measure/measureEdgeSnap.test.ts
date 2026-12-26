import { afterEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';

import { makeSizeLine } from './makeSizeLine';
import { clearMeasureEdgeCache, followEdgeInLuma, snapMeasuredEndpoint, strongestEdgeNear, type MeasurePhotoSource } from './measureEdgeSnap';

afterEach(() => {
  clearMeasureEdgeCache();
});

const patch = (width: number, height: number, value: (x: number, y: number) => number) => {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) data.fill(value(x, y), (y * width + x) * 4, (y * width + x) * 4 + 3);
  return data;
};

describe('an end of a measured line feels for the edge', () => {
  it('settles on the step between a dark box and a light wall', () => {
    const edge = strongestEdgeNear(patch(13, 13, (x) => (x < 8 ? 30 : 220)), 13, 13, 4, 6);
    expect(edge && Math.abs(edge.x - 7.5) <= 1).toBe(true);
  });

  it('stays put on an even ground', () => {
    expect(strongestEdgeNear(patch(13, 13, (x, y) => 120 + ((x + y) % 2)), 13, 13, 6, 6)).toBeNull();
  });

  it('follows a receding diagonal box edge in perspective when the pointer drifts slightly', () => {
    const width = 180, height = 140;
    const luma = new Float32Array(width * height);
    // True box edge runs from (20, 100) to (140, 40) (slope -0.5, ~26.6° upward).
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const edgeY = 100 - 0.5 * (x - 20);
        luma[y * width + x] = y > edgeY ? 45 : 215;
      }
    }
    // Pointer drifts 6 px below the true far corner (140, 40) -> (140, 46).
    const guided = followEdgeInLuma(luma, width, height, { x: 20, y: 100 }, { x: 140, y: 46 }, 14);
    expect(guided).not.toBeNull();
    const expectedY = 100 - 0.5 * (guided!.x - 20);
    expect(Math.abs(guided!.y - expectedY)).toBeLessThan(2);

    // Over flat ground with no edge, returns null so the pointer moves freely.
    const flat = new Float32Array(width * height).fill(140);
    expect(followEdgeInLuma(flat, width, height, { x: 20, y: 100 }, { x: 140, y: 46 }, 14)).toBeNull();
  });

  it('reads one bounded downscaled sample per photo across 30 moves on a 24 MP document, even after adding size lines', () => {
    const doc = createBlankDocument(6000, 4000);
    // Downscaled sample (1280x853) with a horizontal contrast edge at y = 50% (doc y = 2000).
    const sampleW = 1280, sampleH = 853;
    const sampleData = patch(sampleW, sampleH, (_x, y) => (y < Math.floor(sampleH / 2) ? 220 : 35));
    const captureCompositeSample = vi.fn(() => ({ width: sampleW, height: sampleH, data: sampleData }));
    const source: MeasurePhotoSource = {
      renderer: {
        getSourceRevision: () => 1,
        resources: { getTexture: () => undefined, getMaskGeneration: () => 0 },
        captureCompositeSample,
        createDraftThumbnailSampler: () => null,
      },
    };

    for (let i = 1; i <= 30; i += 1) {
      const snapped = snapMeasuredEndpoint(doc, { x: 1200, y: 2000 }, { x: 1200 + i * 110, y: 2012 }, 30, [], source);
      expect(Math.abs(snapped.point.y - 2000)).toBeLessThan(15);
    }
    expect(captureCompositeSample).toHaveBeenCalledTimes(1);

    // Adding a live Size line does not invalidate the cached photo-only luma map.
    const added = makeSizeLine(doc, { x: 1200, y: 2000 }, { x: 4500, y: 2000 }, '210 cm', { ends: 'bars', ink: 'dark' }, 8192)!;
    const withLine = { ...doc, revision: doc.revision + 1, layers: [...doc.layers, added.group, added.shape, added.text] };
    snapMeasuredEndpoint(withLine, { x: 1200, y: 2000 }, { x: 4200, y: 2010 }, 30, [], source);
    expect(captureCompositeSample).toHaveBeenCalledTimes(1);
  });

  it('never calls synchronous captureCompositeSample on a cold cache when async PBO readback is available', async () => {
    const doc = createBlankDocument(6000, 4000);
    const syncRead = vi.fn(() => ({ width: 1280, height: 853, data: new Uint8Array(1280 * 853 * 4) }));
    const asyncRead = vi.fn(() => new Promise<null>(() => undefined));
    const source: MeasurePhotoSource = {
      renderer: {
        getSourceRevision: () => 1,
        resources: { getTexture: () => undefined, getMaskGeneration: () => 0 },
        captureCompositeSample: syncRead,
        captureCompositeSampleAsync: asyncRead,
        createDraftThumbnailSampler: () => null,
      },
    };
    const snapped = snapMeasuredEndpoint(doc, { x: 1200, y: 2000 }, { x: 3000, y: 2010 }, 30, [], source);
    expect(snapped.point).toEqual({ x: 3000, y: 2010 });
    expect(syncRead).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(asyncRead).toHaveBeenCalledTimes(1);
  });
});
