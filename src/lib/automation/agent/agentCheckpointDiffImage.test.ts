import { describe, expect, it } from 'vitest';

import {
  AGENT_CHECKPOINT_DIFF_IMAGE_MAX_BYTES,
  AGENT_CHECKPOINT_DIFF_IMAGE_MAX_EDGE,
  computeAgentCheckpointDiffImage,
  createExactAgentCheckpointDiffImageResult,
} from './agentCheckpointDiffImage';

function raster(width: number, height: number, data: number[]) {
  return { width, height, data: new Uint8Array(data) };
}

function pixelAt(bytes: Uint8ClampedArray, pixel: number): number[] {
  return Array.from(bytes.slice(pixel * 4, pixel * 4 + 4));
}

describe('agent checkpoint diff image', () => {
  it('rejects mismatched shapes, oversized edges, and malformed sample buffers', () => {
    expect(computeAgentCheckpointDiffImage(raster(2, 1, [0, 0, 0, 0, 0, 0, 0, 0]), raster(1, 2, [0, 0, 0, 0, 0, 0, 0, 0]))).toBeNull();
    expect(computeAgentCheckpointDiffImage(raster(2, 1, [0, 0, 0, 0, 0, 0, 0, 0]), raster(2, 1, [0, 0, 0, 0]))).toBeNull();
    expect(computeAgentCheckpointDiffImage(raster(0, 1, []), raster(0, 1, []))).toBeNull();
    const oversizedEdge = AGENT_CHECKPOINT_DIFF_IMAGE_MAX_EDGE + 1;
    const oversized = { width: oversizedEdge, height: 1, data: new Uint8Array(oversizedEdge * 4) };
    expect(computeAgentCheckpointDiffImage(oversized, oversized)).toBeNull();
  });

  it('derives only the heatmap by default: the opt-in mask stays unallocated', () => {
    const result = computeAgentCheckpointDiffImage(
      raster(2, 1, [0, 0, 0, 255, 9, 8, 7, 6]),
      raster(2, 1, [255, 0, 0, 255, 9, 8, 7, 6]),
    );
    expect(result?.mask).toBeNull();
    expect(result?.changedPixelCount).toBe(1);
    expect(result?.totalPixelCount).toBe(2);
    expect(result?.changedPixelCoverageBp).toBe(5000);
    expect(result?.maxChannelDelta).toBe(255);
    expect(pixelAt(result!.heatmap, 0)).toEqual([253, 231, 37, 255]);
    expect(pixelAt(result!.heatmap, 1)).toEqual([0, 0, 0, 0]);
  });

  it('reports an unchanged transition as fully transparent mask and heatmap rasters', () => {
    const sample = [10, 20, 30, 40, 50, 60, 70, 80];
    const result = computeAgentCheckpointDiffImage(raster(2, 1, sample), raster(2, 1, sample), { rasters: 'both' });
    expect(result?.changedPixelCount).toBe(0);
    expect(result?.changedPixelCoverageBp).toBe(0);
    expect(result?.maxChannelDelta).toBe(0);
    expect(result?.mask?.every((byte) => byte === 0)).toBe(true);
    expect(result?.heatmap.every((byte) => byte === 0)).toBe(true);
  });

  it('marks an RGB change opaque in the requested mask and maps a full delta to the ramp top', () => {
    const result = computeAgentCheckpointDiffImage(
      raster(2, 1, [0, 0, 0, 255, 9, 8, 7, 6]),
      raster(2, 1, [255, 0, 0, 255, 9, 8, 7, 6]),
      { rasters: 'both' },
    );
    expect(result?.changedPixelCount).toBe(1);
    expect(result?.totalPixelCount).toBe(2);
    expect(result?.changedPixelCoverageBp).toBe(5000);
    expect(result?.maxChannelDelta).toBe(255);
    expect(pixelAt(result!.mask!, 0)).toEqual([255, 255, 255, 255]);
    expect(pixelAt(result!.mask!, 1)).toEqual([0, 0, 0, 0]);
    // A 255-magnitude delta lands on the exact top viridis anchor (yellow).
    expect(pixelAt(result!.heatmap, 0)).toEqual([253, 231, 37, 255]);
    expect(pixelAt(result!.heatmap, 1)).toEqual([0, 0, 0, 0]);
  });

  it('registers an alpha-only change: identical RGB with a different alpha is a changed pixel', () => {
    const result = computeAgentCheckpointDiffImage(
      raster(2, 1, [10, 20, 30, 255, 5, 5, 5, 9]),
      raster(2, 1, [10, 20, 30, 128, 5, 5, 5, 9]),
      { rasters: 'both' },
    );
    expect(result?.changedPixelCount).toBe(1);
    expect(result?.maxChannelDelta).toBe(127);
    expect(pixelAt(result!.mask!, 0)).toEqual([255, 255, 255, 255]);
    expect(pixelAt(result!.mask!, 1)).toEqual([0, 0, 0, 0]);
    const heat = pixelAt(result!.heatmap, 0);
    expect(heat[3]).toBe(255);
    expect(heat.slice(0, 3)).not.toEqual([0, 0, 0]);
    expect(pixelAt(result!.heatmap, 1)).toEqual([0, 0, 0, 0]);
  });

  it('colors small and large deltas differently along the perceptual ramp', () => {
    const result = computeAgentCheckpointDiffImage(
      raster(2, 1, [0, 0, 0, 255, 0, 0, 0, 255]),
      raster(2, 1, [4, 0, 0, 255, 250, 0, 0, 255]),
    );
    expect(result?.changedPixelCount).toBe(2);
    const small = pixelAt(result!.heatmap, 0);
    const large = pixelAt(result!.heatmap, 1);
    expect(small[3]).toBe(255);
    expect(large[3]).toBe(255);
    expect(small.slice(0, 3)).not.toEqual(large.slice(0, 3));
  });

  it('freezes the raster wrapper and keeps the byte budget aligned with preview captures', () => {
    const result = computeAgentCheckpointDiffImage(raster(1, 1, [0, 0, 0, 0]), raster(1, 1, [0, 0, 0, 0]));
    expect(Object.isFrozen(result)).toBe(true);
    expect(result?.version).toBe('checkpoint-diff-image-v1');
    expect(AGENT_CHECKPOINT_DIFF_IMAGE_MAX_BYTES).toBe(350 * 1024);
  });

  it('creates an exact frozen null-prototype result for the async port boundary', () => {
    const result = createExactAgentCheckpointDiffImageResult({
      width: 2,
      height: 1,
      totalPixelCount: 2,
      changedPixelCount: 1,
      changedPixelCoverageBp: 5000,
      maxChannelDelta: 127,
      maskPngDataUrl: 'data:image/png;base64,AAAA',
      maskPngByteLength: 4,
      heatmapPngDataUrl: 'data:image/png;base64,BBBB',
      hotspots: [],
      heatmapPngByteLength: 4,
    });
    expect(Object.getPrototypeOf(result)).toBeNull();
    expect(Object.isFrozen(result)).toBe(true);
    expect(result.version).toBe('checkpoint-diff-image-v1');
    expect('then' in result).toBe(false);
  });

  /* ── CR6b Cut B: the component pass rides these same two buffers ───────── */

  it('derives no hotspots at all unless the caller asked for them', () => {
    const before = raster(4, 1, [0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255]);
    const after = raster(4, 1, [200, 0, 0, 255, 200, 0, 0, 255, 200, 0, 0, 255, 200, 0, 0, 255]);
    // The default — and every seat but the keyless one — costs nothing.
    expect(computeAgentCheckpointDiffImage(before, after)?.hotspots).toEqual([]);
    const asked = computeAgentCheckpointDiffImage(before, after, {
      hotspots: { documentWidth: 8, documentHeight: 2 },
    });
    expect(asked?.hotspots).toHaveLength(1);
    expect(asked?.hotspots[0]?.executionAuthority).toBe('none');
  });

  it('derives the hotspots from the SAME pair the heatmap came from', () => {
    const before = raster(4, 1, [0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255]);
    const after = raster(4, 1, [200, 0, 0, 255, 200, 0, 0, 255, 200, 0, 0, 255, 200, 0, 0, 255]);
    const result = computeAgentCheckpointDiffImage(before, after, {
      hotspots: { documentWidth: 4, documentHeight: 1 },
    });
    // Every changed pixel is in the heatmap AND in the one component: there is
    // no second readback and no second sampling of the document anywhere.
    expect(result?.changedPixelCount).toBe(4);
    expect(result?.hotspots[0]?.areaPixels).toBe(4);
    expect(result?.hotspots[0]?.coverageBp).toBe(10_000);
  });

  it('carries the hotspots across the exact port boundary frozen', () => {
    const result = createExactAgentCheckpointDiffImageResult({
      width: 1,
      height: 1,
      totalPixelCount: 1,
      changedPixelCount: 1,
      changedPixelCoverageBp: 10_000,
      maxChannelDelta: 12,
      maskPngDataUrl: '',
      maskPngByteLength: 0,
      heatmapPngDataUrl: 'data:image/png;base64,BBBB',
      heatmapPngByteLength: 4,
      hotspots: [],
    });
    expect(Object.isFrozen(result.hotspots)).toBe(true);
    expect(result.hotspots).toEqual([]);
  });
});
