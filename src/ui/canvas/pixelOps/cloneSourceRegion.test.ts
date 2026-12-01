import { describe, expect, it, vi } from 'vitest';

import { createRasterLayer } from '@/model/Layer';
import { beginBrushStroke, extendBrushStroke, strokeDirtyRect } from '@/tools/paint/brush';
import { createSmoother } from '@/tools/paint/strokeSmoothing';
import type { CloneSession } from '@/ui/canvas/hooks/interactionTypes';
import { CLONE_SOURCE_TILE_SIZE } from './cloneSourceTileCache';
import { cloneFramePixels, clonePixelsFromStroke, cloneSourceRegion } from './strokeSamples';

const brush = { size: 8, hardness: 75, opacity: 100, flow: 65, spacing: 20, kind: 'brush' as const };
const pattern = (x: number, y: number, c: number) => (x * 17 + y * 31 + c * 47) % 256;
function pixels(x: number, y: number, width: number, height: number) {
  return { width, height, data: Uint8Array.from({ length: width * height * 4 }, (_, i) =>
    pattern(x + Math.floor(i / 4) % width, y + Math.floor(i / 4 / width), i % 4)) };
}

function session(width: number, height: number): CloneSession {
  const initial = { x: width / 2, y: height / 2, pressure: 1 };
  const layer = createRasterLayer({ id: 'photo', name: 'Photo', width, height });
  return {
    pointerId: 1, layerId: layer.id, mode: 'clone', width, height, backupId: 'before',
    stroke: beginBrushStroke(width, height, layer.offset, initial, brush, null, layer),
    sourcePixels: pixels(0, 0, 1, 1), destPixels: null, outputPixels: new Uint8Array(0),
    sampleOffset: { x: -9.3, y: 5.7 }, sampleSpace: 'layer', layerGeometry: layer,
    smoother: createSmoother(initial), lastRaw: initial,
  };
}

describe('regional Clone source sampling', () => {
  it.each(['layer', 'document'] as const)('matches full-source bytes for %s samples across corners, overlaps, and clipped edges', (space) => {
    const s = session(64, 48);
    s.sampleSpace = space;
    s.layerGeometry = { ...s.layerGeometry, offset: { x: -3, y: 2 }, rotation: 27, size: { w: 78, h: 33 } };
    const full = pixels(0, 0, 64, 48);
    s.sourcePixels = full;
    s.sourceSnapshot = { width: 64, height: 48, readRegion: (r) => pixels(r.x, r.y, r.w, r.h), dispose: vi.fn() };
    for (const p of [{ x: 32, y: 24 }, { x: 37, y: 25 }, { x: 20, y: 17 }, { x: 2, y: 46 }]) {
      extendBrushStroke(s.stroke, { ...p, pressure: 0.7 }, brush, null);
      const rect = strokeDirtyRect(s.stroke)!;
      expect(cloneFramePixels(s, rect)).toEqual(clonePixelsFromStroke(s.stroke, full, s.sampleOffset, space, s.layerGeometry, rect));
    }
  });

  it('reads and allocates only a local patch on the first 48 MP frame', () => {
    const s = session(8000, 6000);
    s.sourcePixels = { width: 8000, height: 6000, data: new Uint8Array(0) };
    const read = vi.fn((r: { x: number; y: number; w: number; h: number }) => pixels(r.x, r.y, r.w, r.h));
    s.sourceSnapshot = { width: 8000, height: 6000, readRegion: read, dispose: vi.fn() };
    const rect = strokeDirtyRect(s.stroke)!;
    const out = cloneFramePixels(s, rect);
    expect(out.length).toBeLessThan(1024);
    expect(read).toHaveBeenCalledOnce();
    // The source is read through the gesture's tile cache, so the first frame reads the one
    // 256-pixel tile under the dab — a local patch, never the 48 MP photograph.
    expect(read.mock.calls[0]![0].w * read.mock.calls[0]![0].h).toBeLessThanOrEqual(CLONE_SOURCE_TILE_SIZE * CLONE_SOURCE_TILE_SIZE);
    expect(out.some((v) => v > 0)).toBe(true);
  });

  it('clears a reused frame when the sampled source moves entirely off the photograph', () => {
    const s = session(64, 48);
    s.sourceSnapshot = { width: 64, height: 48, readRegion: (r) => pixels(r.x, r.y, r.w, r.h), dispose: vi.fn() };
    const rect = strokeDirtyRect(s.stroke)!;
    expect(cloneFramePixels(s, rect).some((v) => v > 0)).toBe(true);
    s.sampleOffset = { x: 200, y: 200 };
    expect(cloneSourceRegion(rect, s.sampleOffset, 'layer', s.layerGeometry, 64, 48)).toBeNull();
    expect(cloneFramePixels(s, rect).every((v) => v === 0)).toBe(true);
  });
});
