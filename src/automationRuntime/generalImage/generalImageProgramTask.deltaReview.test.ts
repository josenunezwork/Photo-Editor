import { describe, expect, it, vi } from 'vitest';
import type { DeltaReviewRequest, Raster, ReviewOverview, TrackedFinding } from '@/lib/automation/generalImage/layerProgramTypes';
import { runDeltaReview } from './generalImageProgramTask';

const width = 1024, height = 700;
const before: Raster = { width, height, data: new Uint8Array(width * height * 4).fill(90) };
// Two distant changed spots give two repair crops, so the delta review is multi-region.
const after: Raster = { ...before, data: before.data.slice() };
after.data[(110 * width + 50) * 4] = 200;
after.data[(480 * width + 848) * 4] = 255;
const overview: ReviewOverview = { before, after, maxEdge: 1024, aligned: true };

const targeted: TrackedFinding = {
  findingId: 'f1', layerId: 'patch', from: 'review', primitive: 'seam', about: 'where',
  box: { left: 8000, top: 6600, right: 8600, bottom: 7000 }, gating: false, repairable: true, note: 'Edge halo.',
};
const other: TrackedFinding = { ...targeted, findingId: 'f2', box: { left: 400, top: 1400, right: 700, bottom: 1700 }, note: 'Soft ghost.' };
const delta: DeltaReviewRequest = {
  targeted, affected: [targeted, other], previous: before, expectedBox: targeted.box,
  changedBox: { left: 488, top: 1571, right: 8292, bottom: 6872 },
};

type Resolution = { findingId: string; status: 'resolved' | 'persists' | 'worsened' };
const reviewer = (resolutions: readonly Resolution[]) => vi.fn(async () => ({
  kind: 'layer-program-review', findings: [], resolutions,
}) as never);

describe('delta repair review', () => {
  it('shows the original overview beside a multi-region delta', async () => {
    const propose = reviewer([{ findingId: 'f1', status: 'resolved' }, { findingId: 'f2', status: 'resolved' }]);
    await runDeltaReview({ overview, delta, paired: true, layerKinds: {}, proposeReview: propose });
    const previews = (propose.mock.calls[0] as unknown as [unknown, { assetId: string; width: number; height: number }[]])[1];
    const ids = previews.map(preview => preview.assetId);
    expect(ids).toContain('overview-before');
    expect(ids).toContain('repair-region-2');
    const original = previews.find(preview => preview.assetId === 'overview-before')!;
    expect(Math.max(original.width, original.height)).toBeLessThanOrEqual(512);
  });

  it('keeps a non-targeted finding open when the reviewer omits it', async () => {
    const verdict = await runDeltaReview({
      overview, delta, paired: true, layerKinds: {},
      proposeReview: reviewer([{ findingId: 'f1', status: 'resolved' }]),
    });
    expect(verdict.reviewIncomplete).toBeUndefined();
    expect(verdict.doubts.map(doubt => doubt.findingId)).toEqual(['f2']);
  });

  it('still counts a missing targeted finding as an incomplete review', async () => {
    const verdict = await runDeltaReview({
      overview, delta, paired: true, layerKinds: {},
      proposeReview: reviewer([{ findingId: 'f2', status: 'resolved' }]),
    });
    expect(verdict).toMatchObject({ reviewIncomplete: true });
  });
});
