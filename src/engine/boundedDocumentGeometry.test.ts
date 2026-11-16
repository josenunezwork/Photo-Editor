import { describe, expect, it } from 'vitest';
import { boundedGeometryPeakBytes, GEOMETRY_SCRATCH_BYTES } from './boundedDocumentGeometry';
import type { DocumentGeometryResourceWork } from './documentGeometryResources';
import { resolveDeviceHistoryMemoryBudgetBytes } from '@/state/history';

function work(width: number, height: number, count: number, scale: number): DocumentGeometryResourceWork {
  const beforePlan = Array.from({ length: count }, (_, index) => ({ layerId: `photo-${index}`, source: true, mask: false, width, height }));
  return { beforePlan, afterPlan: beforePlan.map(entry => ({ ...entry, width: Math.round(width * scale), height: Math.round(height * scale) })),
    operation: { kind: 'scale-image', width: Math.round(width * scale), height: Math.round(height * scale) } };
}

describe('bounded geometry allocation admission', () => {
  it.each([[4000, 3000], [6000, 4000], [8688, 5792]])('admits three-layer %ix%i photos without full float snapshots', (width, height) => {
    const deviceBudget = resolveDeviceHistoryMemoryBudgetBytes({ deviceMemoryGb: 8, jsHeapSizeLimitBytes: 8 * 1024 ** 3, usedJsHeapSizeBytes: 0 }) * 3;
    for (const scale of [.5, 1, 2]) {
      const peak = boundedGeometryPeakBytes(work(width, height, 3, scale), 'float16');
      const compositor = Math.round(width * scale) * Math.round(height * scale) * 16;
      expect(peak + compositor).toBeLessThan(deviceBudget);
    }
  });
  it('reserves one destination at a time rather than all predecessor plus all successor textures', () => {
    const plan = work(6000, 4000, 3, 1);
    expect(boundedGeometryPeakBytes(plan, 'float16')).toBe(6000 * 4000 * 8 * 4 + GEOMETRY_SCRATCH_BYTES);
  });
  it('allows the reported camera-photo downsize in a modest device budget', () => {
    const plan = work(5184, 3456, 1, 1);
    const target = { ...plan, afterPlan: [{ ...plan.afterPlan[0]!, width: 5000, height: 3333 }] };
    const budget = resolveDeviceHistoryMemoryBudgetBytes({ deviceMemoryGb: 2, jsHeapSizeLimitBytes: null }) * 3;
    expect(boundedGeometryPeakBytes(target, 'float16') + 5000 * 3333 * 16).toBeLessThan(budget);
  });
  it('keeps unsafe dimensions and low-memory devices fail closed', () => {
    expect(() => boundedGeometryPeakBytes(work(Number.MAX_SAFE_INTEGER, 100, 3, 2), 'float16')).toThrow(/Unsafe/);
    const budget = resolveDeviceHistoryMemoryBudgetBytes({ deviceMemoryGb: .5, jsHeapSizeLimitBytes: null }) * 3;
    expect(boundedGeometryPeakBytes(work(8688, 5792, 3, 2), 'float16')).toBeGreaterThan(budget);
  });
});
