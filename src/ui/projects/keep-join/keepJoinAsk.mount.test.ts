import { describe, expect, it } from 'vitest';
import { canKeepSetTileInBatch } from '@/ui/automation/agentRun/creative/partner/askSetProgress';

// Red until mount note A: Ask's Keep All, its count and the grid's Keep All read `canKeepSetTileInBatch`, which then
// leaves an image-engine result out.

const readyTicked = {
  status: 'ready', afterUrl: 'blob:after', skipped: false, isReferenceSource: false, subjectReview: null, checked: true, busyAction: null,
  smallerVersionAvailable: false, matteConfidence: null, noChange: false, engineTaskOpen: false,
} as unknown as Parameters<typeof canKeepSetTileInBatch>[0];

describe('Ask set Keep All after the keep-join mount', () => {
  it('leaves out a ready, ticked image-engine result and keeps one made on the computer', () => {
    expect(canKeepSetTileInBatch({ ...readyTicked, engineDraft: true })).toBe(false);
    expect(canKeepSetTileInBatch({ ...readyTicked, engineDraft: false })).toBe(true);
    expect(canKeepSetTileInBatch(readyTicked)).toBe(true);
  });
});
