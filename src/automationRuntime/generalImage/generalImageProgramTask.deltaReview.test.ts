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

describe('delta repair review: verification dossier', () => {
  const header = 'Verification dossier (device evidence, not a verdict: confirm each item at 1:1 before reporting it; an advisory hotspot alone is not a defect):';
  const witnessLine = '[patch] Removal witness flagged (contour-ghost); seam/halo: seam step 4.3 vs surround 1.5, halo 12%.';
  const hotspotLine = '[patch] Witness hotspot contour-segment at 8000,6600,8600,7000 (score 0.8 vs 0.45).';
  const productLine = '[patch] Product hardware: The buckle moved 3 px. at 1000,1000,2000,2000';
  const otherLayerLine = '[sticker] Removal witness flagged (seam); seam/halo: seam step 5 vs surround 1.';
  const effectLine = '[patch] 1019/1024 matte pixels changed at the measured threshold, mean delta 141.27/255.';
  const outsideLine = 'Outside the edit matte: 0 changed pixels (max channel delta 0/255).';
  const resolved = [{ findingId: 'f1', status: 'resolved' as const }, { findingId: 'f2', status: 'resolved' as const }];
  const instructionsFor = async (measurements?: readonly string[]) => {
    const propose = reviewer(resolved);
    await runDeltaReview({ overview: { ...overview, ...(measurements ? { measurements } : {}) }, delta, paired: true, layerKinds: {}, proposeReview: propose });
    return (propose.mock.calls[0] as unknown as [{ instructions: string }])[0].instructions;
  };

  it('sends the dossier lines for the repaired layer with the delta instructions', async () => {
    const plain = await instructionsFor();
    const sent = await instructionsFor([outsideLine, effectLine, header, witnessLine, hotspotLine, productLine]);
    console.log(`[delta-dossier] +${sent.length - plain.length} chars: ${sent.slice(plain.length)}`);
    expect(sent.startsWith(plain)).toBe(true);
    expect(sent).toContain(header);
    expect(sent).toContain(witnessLine);
    expect(sent).toContain(hotspotLine);
    expect(sent).toContain(productLine);
    expect(sent).not.toContain(effectLine);
    expect(sent).not.toContain(outsideLine);
    expect(sent.length - plain.length).toBeLessThanOrEqual(1 + 750);
  });

  it('is byte-identical to a review without measurements when only effect lines are measured', async () => {
    expect(await instructionsFor([outsideLine, effectLine])).toBe(await instructionsFor());
  });

  it('does not send a dossier line for a layer outside the delta', async () => {
    const plain = await instructionsFor();
    expect(await instructionsFor([effectLine, header, otherLayerLine])).toBe(plain);
    const sent = await instructionsFor([header, otherLayerLine, witnessLine]);
    expect(sent).toContain(witnessLine);
    expect(sent).not.toContain(otherLayerLine);
  });
});
