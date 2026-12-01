import { describe, expect, it } from 'vitest';

import type { ReadbackPixels } from '@/engine/CompositorReadback';
import { beginBrushStroke, extendBrushStroke, strokeDirtyRect, type BrushOptions } from '@/tools/paint/brush';
import type { CloneSession } from '@/ui/canvas/hooks/interactionTypes';

import { CLONE_SOURCE_TILE_SIZE, createCloneSourceTileCache, type CloneSourceRect } from './cloneSourceTileCache';
import { cloneFramePixels } from './strokeSamples';

/** A source whose every byte is a function of its coordinates, so any misplaced copy shows. */
function patternReader(width: number, height: number) {
  const reads: CloneSourceRect[] = [];
  const byte = (x: number, y: number, c: number) => (x * 7 + y * 13 + c * 61) & 0xff;
  const readRegion = (rect: CloneSourceRect): ReadbackPixels | null => {
    if (rect.x < 0 || rect.y < 0 || rect.x + rect.w > width || rect.y + rect.h > height || rect.w <= 0 || rect.h <= 0) return null;
    reads.push({ ...rect });
    const data = new Uint8Array(rect.w * rect.h * 4);
    for (let y = 0; y < rect.h; y += 1) {
      for (let x = 0; x < rect.w; x += 1) {
        for (let c = 0; c < 4; c += 1) data[(y * rect.w + x) * 4 + c] = byte(rect.x + x, rect.y + y, c);
      }
    }
    return { width: rect.w, height: rect.h, data };
  };
  return { reader: { width, height, readRegion }, reads, readPixels: () => reads.reduce((sum, r) => sum + r.w * r.h, 0) };
}

describe('createCloneSourceTileCache', () => {
  it('returns the same bytes as a direct read, including ragged edge tiles', () => {
    const { reader } = patternReader(700, 530);
    const cache = createCloneSourceTileCache(reader);
    const rects: CloneSourceRect[] = [
      { x: 0, y: 0, w: 1, h: 1 },
      { x: 250, y: 250, w: 12, h: 9 },
      { x: 3, y: 200, w: 690, h: 77 },
      { x: 500, y: 400, w: 200, h: 130 },
      { x: 0, y: 0, w: 700, h: 530 },
      { x: 511, y: 255, w: 2, h: 2 },
    ];
    for (const rect of rects) {
      expect(cache.readRegion(rect)).toEqual(reader.readRegion(rect));
    }
  });

  it('reads each tile from the source once however often a region is asked for', () => {
    const { reader, reads, readPixels } = patternReader(1024, 1024);
    const cache = createCloneSourceTileCache(reader);
    cache.readRegion({ x: 10, y: 10, w: 100, h: 100 });
    cache.readRegion({ x: 10, y: 10, w: 100, h: 100 });
    cache.readRegion({ x: 20, y: 30, w: 40, h: 40 });
    expect(reads).toHaveLength(1);
    expect(readPixels()).toBe(CLONE_SOURCE_TILE_SIZE * CLONE_SOURCE_TILE_SIZE);

    // Growing the rect into a neighbouring tile reads only that tile.
    cache.readRegion({ x: 10, y: 10, w: 400, h: 100 });
    expect(reads).toHaveLength(2);
    expect(reads[1]).toEqual({ x: 256, y: 0, w: 256, h: 256 });
  });

  it('returns null when the source cannot be read', () => {
    const cache = createCloneSourceTileCache({ width: 64, height: 64, readRegion: () => null });
    expect(cache.readRegion({ x: 0, y: 0, w: 8, h: 8 })).toBeNull();
  });
});

describe('cloneFramePixels with a GPU source snapshot', () => {
  const options: BrushOptions = { size: 24, hardness: 80, opacity: 100, flow: 100, spacing: 25, kind: 'brush' };

  function session(width: number, height: number) {
    const source = patternReader(width, height);
    const stroke = beginBrushStroke(width, height, { x: 0, y: 0 }, { x: 300, y: 300, pressure: 1 }, options, null);
    const value = {
      stroke,
      sourceSnapshot: { width, height, readRegion: source.reader.readRegion, dispose: () => {} },
      sourcePixels: { width, height, data: new Uint8Array(0) },
      sampleOffset: { x: -200, y: -150 },
      sampleSpace: 'layer',
      layerGeometry: { offset: { x: 0, y: 0 }, rotation: 0, size: { w: width, h: height }, sourceSize: { w: width, h: height } },
    } as unknown as CloneSession;
    return { value, source };
  }

  it('samples a growing stroke without re-reading the source on every frame', () => {
    const { value, source } = session(1600, 1200);
    const frames: Uint8Array[] = [];
    for (let step = 1; step <= 40; step += 1) {
      extendBrushStroke(value.stroke, { x: 300 + step * 20, y: 300 + step * 5, pressure: 1 }, options, null);
      const rect = strokeDirtyRect(value.stroke);
      if (!rect) throw new Error('stroke has no dirty rect');
      frames.push(cloneFramePixels(value, rect).slice());
    }

    // Uncached, every frame read the whole cumulative source rect again (over 2.5 M pixels
    // for this stroke). Cached, each 256-pixel tile under the stroke is read once.
    const tilePixels = CLONE_SOURCE_TILE_SIZE * CLONE_SOURCE_TILE_SIZE;
    expect(source.readPixels()).toBeLessThanOrEqual(12 * tilePixels);

    // The last frame is byte-identical to sampling the same rect from an uncached read.
    const { value: reference } = session(1600, 1200);
    reference.stroke = value.stroke;
    reference.sourceSnapshot = { ...value.sourceSnapshot!, readRegion: patternReader(1600, 1200).reader.readRegion };
    reference.sourceTileCache = { readRegion: reference.sourceSnapshot.readRegion };
    const rect = strokeDirtyRect(value.stroke)!;
    expect(cloneFramePixels(reference, rect)).toEqual(frames.at(-1));
  });
});
