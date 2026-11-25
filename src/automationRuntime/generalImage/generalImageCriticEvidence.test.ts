import { describe, expect, it } from 'vitest';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_LIMITS, type GeneralImageAsset, type GeneralImagePreview, type GeneralImageProposal } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, type GeneralImageQualityEvidence, type GeneralImageQualityFinding } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { GENERAL_IMAGE_CRITIC_REVIEW_INSPECTIONS, GeneralImageCriticEvidence, createGeneralImageTargetCropPairs, formatGeneralImageTargetCropEvidence, generalImageAutoEvidenceRects, generalImageCriticInspectionCapacity, generalImageCriticEvidenceCapacity, generalImagePriorFindingRects, generalImageRectContains, generalImageCoveringRects, generalImageTargetCropEvidence, GENERAL_IMAGE_FRESH_AUTO_EVIDENCE_RECTS, GENERAL_IMAGE_CONTINUATION_AUTO_EVIDENCE_RECTS, generalImageUnaddressedCollateralBoxes, measureGeneralImageFlatPanelUniformity, measureGeneralImagePaneStreakRepetition, pairGeneralImageCriticInspection } from './generalImageCriticEvidence';
const source: GeneralImageAsset = { id: 'source', name: 'Original', role: 'source', width: 10, height: 10, rgbaBase64: '' };
const pixels = { width: 10, height: 10, rgbaBase64: '' };
const binding = { taskId: 'task', intentEpoch: 0, source, candidateId: 'candidate-1', pixels };
const crop = (assetId: string, x: number): GeneralImagePreview => ({ assetId, role: assetId === 'source' ? 'source' : 'candidate', width: 1, height: 1, dataUrl: 'data:image/png;base64,AA==', crop: { x, y: 0, width: 1, height: 1, sourceWidth: 10, sourceHeight: 10 } });
describe('bounded actual critic evidence', () => {
  it('keeps stable earlier pairs and deduplicates actual captures at the same extent', () => {
    const state = new GeneralImageCriticEvidence(); const first = state.retain(binding, [crop('source', 0), crop('candidate-1', 0)])!;
    const next = state.retain(binding, [crop('candidate-1', 1), crop('source', 1)])!;
    expect(next.slice(0, 2)).toEqual(first); expect(next).toHaveLength(4);
    expect(state.retain(binding, [crop('source', 0), crop('candidate-1', 1)])).toEqual(next); expect(Object.isFrozen(next)).toBe(true);
  });
  it.each([{ ...binding, taskId: 'other' }, { ...binding, intentEpoch: 1 }, { ...binding, source: { ...source } }, { ...binding, candidateId: 'candidate-2' }, { ...binding, pixels: { ...pixels } }])('clears evidence across a changed task, intent, source or candidate binding', changed => {
    const state = new GeneralImageCriticEvidence(); state.retain(binding, [crop('source', 0)]); expect(state.read(changed)).toEqual([]);
  });
  it('refuses an unbounded retained set and never drops an earlier cited capture to fit a new one', () => {
    const state = new GeneralImageCriticEvidence(); const captures = Array.from({ length: GENERAL_IMAGE_LIMITS.maxInspections * GENERAL_IMAGE_LIMITS.maxInspectionViews }, (_, index) => crop('source', index));
    expect(state.retain(binding, captures)).toHaveLength(8); expect(state.retain(binding, [crop('source', 9)])).toBeNull(); expect(state.read(binding)).toHaveLength(8);
  });
  it('holds canonical parent count and context headroom without dropping earlier child detail', () => {
    const state = new GeneralImageCriticEvidence(); const continuation = { ...binding, parentOutputId: 'parent-output', parent: pixels };
    expect(generalImageCriticEvidenceCapacity([], binding.candidateId, false)).toBe(4);
    expect(generalImageCriticEvidenceCapacity([], binding.candidateId, true)).toBe(2);
    const captures = Array.from({ length: GENERAL_IMAGE_LIMITS.maxInspections }, (_, index) => crop('candidate-1', index));
    expect(state.retain(continuation, captures)).toHaveLength(4);
    expect(generalImageCriticEvidenceCapacity(state.read(continuation), binding.candidateId, true)).toBe(0);
    expect(state.retain(continuation, [crop('candidate-1', 5)])).toBeNull(); expect(state.read(continuation)).toHaveLength(4);
    expect(state.read({ ...continuation, parentOutputId: 'other-parent' })).toEqual([]);
  });
  it.each(['source', 'candidate-1'])('fills only the unused second view with the exact %s counterpart', assetId => {
    const proposal: Extract<GeneralImageProposal, { kind: 'inspect' }> = { kind: 'inspect', views: [{ assetId, rect: { x: 1, y: 2, width: 3, height: 4 } }] };
    const paired = pairGeneralImageCriticInspection(proposal, 'source', 'candidate-1'); expect(paired.views).toHaveLength(2);
    expect(paired.views[1]).toEqual({ assetId: assetId === 'source' ? 'candidate-1' : 'source', rect: proposal.views[0]!.rect });
  });
  it('does not expand a two-view request or pair a reference or overlay', () => {
    for (const ids of [['source', 'source'], ['candidate-1', 'source'], ['reference'], ['region']]) {
      const proposal: Extract<GeneralImageProposal, { kind: 'inspect' }> = { kind: 'inspect', views: ids.map(assetId => ({ assetId, rect: { x: 0, y: 0, width: 1, height: 1 } })) };
      expect(pairGeneralImageCriticInspection(proposal, 'source', 'candidate-1')).toBe(proposal);
    }
  });
});
const budget = { inspections: 0, modelCalls: 0, ceiling: 100, correctionAvailable: true, assignmentReserved: 0, assignmentAllowance: 10_000, taskReserved: 0, taskAllowance: 10_000 };
describe('usable critic inspection capacity', () => {
  it('keeps the task inspection limit within ample global and financial capacity', () => { expect(generalImageCriticInspectionCapacity(budget)).toBe(4); expect(generalImageCriticInspectionCapacity({ ...budget, inspections: 1 })).toBe(3); });
  it.each([1, 2, 3, 4])('reserves a final verdict and correction within %i current-inclusive global slots', slots => {
    expect(generalImageCriticInspectionCapacity({ ...budget, modelCalls: GENERAL_IMAGE_LIMITS.maxModelCalls - slots })).toBe(Math.max(0, slots - 2));
  });
  it.each([1, 2, 3])('reserves only a final verdict on a correction turn with %i slots', slots => {
    expect(generalImageCriticInspectionCapacity({ ...budget, correctionAvailable: false, modelCalls: GENERAL_IMAGE_LIMITS.maxModelCalls - slots })).toBe(Math.max(0, slots - 1));
  });
  it('uses global and each independent financial ceiling without widening task allowances', () => {
    expect(generalImageCriticInspectionCapacity({ ...budget, modelCalls: GENERAL_IMAGE_LIMITS.maxModelCalls - 3 })).toBe(1);
    expect(generalImageCriticInspectionCapacity({ ...budget, assignmentAllowance: 300 })).toBe(1);
    expect(generalImageCriticInspectionCapacity({ ...budget, taskAllowance: 299 })).toBe(0);
    expect(generalImageCriticInspectionCapacity({ ...budget, taskReserved: 9_800 })).toBe(0);
  });
  it('uses captured task limits with conservative wire hints and refuses invalid price admission', () => {
    expect(generalImageCriticInspectionCapacity({ ...budget, inspectionLimit: 8, inspections: 4 })).toBe(4);
    expect(generalImageCriticInspectionCapacity({ ...budget, inspections: 4 })).toBe(0);
    expect(generalImageCriticInspectionCapacity({ ...budget, inspectionLimit: 8, inspections: 8 })).toBe(0);
    expect(generalImageCriticInspectionCapacity({ ...budget, ceiling: 0 })).toBe(0);
  });
});
const finding = (bbox: GeneralImageQualityFinding['bbox'], severity: GeneralImageQualityFinding['severity'], disposition: GeneralImageQualityFinding['disposition'] = 'defect'): GeneralImageQualityFinding => ({ requirementId: 'req-1', viewIds: ['a', 'b'], bbox, category: 'matte-edge', sourceObservation: 'seen', candidateObservation: 'seen', origin: 'introduced', disposition, severity, confidence: 'high', suggestedIntervention: 'local-compositing' });
const findings = (...items: GeneralImageQualityFinding[]): GeneralImageQualityEvidence => ({ version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: 'd'.repeat(64), findings: items });
const inspect = (...views: [string, number, number, number, number][]): Extract<GeneralImageProposal, { kind: 'inspect' }> => ({ kind: 'inspect', views: views.map(([assetId, x, y, width, height]) => ({ assetId, rect: { x, y, width, height } })) });
const wide = (assetId: string, x: number, y: number, width: number, height: number): GeneralImagePreview => ({ assetId, role: assetId === 'source' ? 'source' : 'candidate', width, height, dataUrl: 'data:image/png;base64,AA==', crop: { x, y, width, height, sourceWidth: 863, sourceHeight: 864 } });
const big = { ...binding, source: { ...source, width: 863, height: 864 }, pixels: { width: 863, height: 864, rgbaBase64: '' } };
const request = { assets: [big.source], previews: [], remainingInspections: 4 };
describe('prior critique findings and bounded close-ups', () => {
  it('pads the prior finding box so the planner zooms seen in paid runs fall inside it (s04 plinth sliver)', () => {
    const [rect] = generalImagePriorFindingRects(findings(finding({ x: 0.175, y: 0.815, width: 0.055, height: 0.03 }, 'major')), 863, 864, 2);
    expect(rect!.width).toBeGreaterThanOrEqual(128); expect(rect!.x + rect!.width).toBeLessThanOrEqual(863); expect(rect!.y + rect!.height).toBeLessThanOrEqual(864);
    for (const zoom of [{ x: 150, y: 695, width: 80, height: 70 }, { x: 155, y: 700, width: 45, height: 40 }, { x: 158, y: 706, width: 40, height: 28 }]) expect(generalImageRectContains(rect!, zoom)).toBe(true);
  });
  it('orders open findings by severity, skips nonissues, collapses contained boxes and honours the slot bound', () => {
    const rects = generalImagePriorFindingRects(findings(finding({ x: 0.05, y: 0.05, width: 0.02, height: 0.02 }, 'minor'), finding({ x: 0.5, y: 0.5, width: 0.4, height: 0.4 }, 'none', 'nonissue'), finding({ x: 0.06, y: 0.06, width: 0.01, height: 0.01 }, 'critical'), finding({ x: 0.8, y: 0.8, width: 0.05, height: 0.05 }, 'major')), 1000, 1000, 2);
    expect(rects).toHaveLength(2); expect(generalImageRectContains(rects[0]!, { x: 60, y: 60, width: 10, height: 10 })).toBe(true); expect(generalImageRectContains(rects[1]!, { x: 800, y: 800, width: 50, height: 50 })).toBe(true);
    expect(generalImagePriorFindingRects(undefined, 1000, 1000, 2)).toEqual([]); expect(generalImagePriorFindingRects(findings(finding({ x: 0, y: 0, width: 0.1, height: 0.1 }, 'major')), 1000, 1000, 0)).toEqual([]);
  });
  it('merges nearby open findings into union rects of at most 512 px so every box sits inside one, most severe first', () => {
    const boxes = [{ x: 0.1, y: 0.1, width: 0.02, height: 0.02 }, { x: 0.3, y: 0.12, width: 0.03, height: 0.05 }, { x: 0.8, y: 0.8, width: 0.05, height: 0.05 }, { x: 0.12, y: 0.35, width: 0.02, height: 0.02 }, { x: 0.82, y: 0.6, width: 0.04, height: 0.02 }, { x: 0.5, y: 0.5, width: 0.01, height: 0.01 }];
    const rects = generalImagePriorFindingRects(findings(...boxes.map((box, index) => finding(box, index === 2 ? 'critical' : 'minor'))), 1000, 1000, 2);
    expect(rects.length).toBeLessThanOrEqual(2);
    for (const rect of rects) { expect(rect.width).toBeLessThanOrEqual(512); expect(rect.height).toBeLessThanOrEqual(512); expect(rect.x + rect.width).toBeLessThanOrEqual(1000); }
    // The critical box takes the first slot; each later box joins a rect it fits beside or takes a free slot, else stays uncovered.
    expect(generalImageRectContains(rects[0]!, { x: 800, y: 800, width: 50, height: 50 })).toBe(true);
    for (const box of boxes.slice(0, 2).concat(boxes.slice(3, 5))) expect(rects.some(rect => generalImageRectContains(rect, { x: box.x * 1000, y: box.y * 1000, width: box.width * 1000, height: box.height * 1000 }))).toBe(true);
    expect(GENERAL_IMAGE_FRESH_AUTO_EVIDENCE_RECTS).toBe(4); expect(GENERAL_IMAGE_CONTINUATION_AUTO_EVIDENCE_RECTS).toBe(2);
    expect(GENERAL_IMAGE_FRESH_AUTO_EVIDENCE_RECTS * GENERAL_IMAGE_LIMITS.maxInspectionViews).toBeLessThanOrEqual(GENERAL_IMAGE_LIMITS.maxInspections * GENERAL_IMAGE_LIMITS.maxInspectionViews);
  });
  it('covers source-pixel target boxes with padded native rects, capping a box wider than 512 px', () => {
    const [small, large] = generalImageCoveringRects([{ x: 10, y: 20, width: 30, height: 30 }, { x: 0, y: 500, width: 900, height: 40 }], 1000, 1000, 4);
    expect(small).toEqual({ x: 0, y: 0, width: 128, height: 128 });
    expect(large).toMatchObject({ width: 512, height: 128 });
    expect(generalImageCoveringRects([{ x: 10, y: 20, width: 30, height: 30 }], 1000, 1000, 0)).toEqual([]);
  });
  it('gives prior-finding crops the automatic slots before generic rects they do not already contain', () => {
    const prior = [{ x: 0, y: 0, width: 128, height: 128 }]; const generic = [{ x: 10, y: 10, width: 20, height: 20 }, { x: 300, y: 300, width: 50, height: 50 }, { x: 600, y: 600, width: 50, height: 50 }];
    expect(generalImageAutoEvidenceRects(prior, generic, 2)).toEqual([prior[0], generic[1]]); expect(generalImageAutoEvidenceRects([], generic, 1)).toEqual([generic[0]]);
  });
  it('fills remaining automatic slots with change clusters only after prior and generic rects', () => {
    const prior = [{ x: 0, y: 0, width: 128, height: 128 }]; const generic = [{ x: 300, y: 300, width: 128, height: 128 }];
    const changes = [{ x: 20, y: 20, width: 40, height: 40 }, { x: 600, y: 0, width: 128, height: 128 }, { x: 600, y: 400, width: 128, height: 128 }];
    expect(generalImageAutoEvidenceRects(prior, generic, 2, changes)).toEqual([prior[0], generic[0]]);
    expect(generalImageAutoEvidenceRects(prior, generic, 3, changes)).toEqual([prior[0], generic[0], changes[1]]);
    expect(generalImageAutoEvidenceRects([], [], 2, changes)).toEqual(changes.slice(0, 2));
  });
  it('treats a zoom wholly inside a retained crop of the same asset as redundant, but not one that extends past it', () => {
    const state = new GeneralImageCriticEvidence(); state.retain(big, [wide('source', 90, 635, 240, 200), wide('candidate-1', 90, 635, 240, 200)]);
    expect(state.inspection(big, inspect(['source', 130, 665, 160, 145], ['candidate-1', 130, 665, 160, 145]), request)).toBe('redundant');
    expect(state.inspection(big, inspect(['candidate-1', 145, 695, 80, 65]), request)).toBe('redundant');
    expect(state.inspection(big, inspect(['source', 130, 665, 160, 145], ['candidate-1', 75, 285, 300, 512]), request)).toBe('detail');
    expect(state.inspection(big, inspect(['reference', 130, 665, 10, 10]), request)).toBe('detail');
  });
  it(`caps one review at ${GENERAL_IMAGE_CRITIC_REVIEW_INSPECTIONS} close-ups while host-attached crops spend none`, () => {
    const state = new GeneralImageCriticEvidence(); state.retain(big, [wide('source', 0, 0, 10, 10), wide('candidate-1', 0, 0, 10, 10)], false, false);
    expect(state.remainingInspections(big, request)).toBe(2);
    state.retain(big, [wide('source', 20, 0, 10, 10)]); expect(state.remainingInspections(big, request)).toBe(1);
    state.retain(big, [wide('source', 40, 0, 10, 10)]); expect(state.remainingInspections(big, request)).toBe(0);
    expect(state.remainingInspections({ ...big, intentEpoch: 1 }, request)).toBe(2);
  });
});
describe('host collateral boxes the critic left unaddressed', () => {
  const box = { x: 400, y: 300, width: 40, height: 20 };
  it('counts a finding of any disposition that meets the box within a 16 px pad, and nothing farther', () => {
    // 1000 px frame: 0.457 is 457 px, 17 px right of the box edge at 440; 0.455 sits 15 px away, inside the pad.
    expect(generalImageUnaddressedCollateralBoxes([box], findings(finding({ x: 0.457, y: 0.3, width: 0.01, height: 0.01 }, 'minor')).findings, 1000, 1000)).toEqual([box]);
    expect(generalImageUnaddressedCollateralBoxes([box], findings(finding({ x: 0.455, y: 0.3, width: 0.01, height: 0.01 }, 'none', 'nonissue')).findings, 1000, 1000)).toEqual([]);
    expect(generalImageUnaddressedCollateralBoxes([box], findings(finding({ x: 0.41, y: 0.31, width: 0.01, height: 0.01 }, 'major')).findings, 1000, 1000)).toEqual([]);
  });
  it('returns every box when the critique carries no findings and nothing for no boxes', () => {
    expect(generalImageUnaddressedCollateralBoxes([box, { ...box, x: 10 }], undefined, 1000, 1000)).toHaveLength(2);
    expect(generalImageUnaddressedCollateralBoxes([], findings(finding({ x: 0, y: 0, width: 1, height: 1 }, 'major')).findings, 1000, 1000)).toEqual([]);
  });
});

function solidRgba(width: number, height: number, r: number, g: number, b: number, a = 255): Uint8Array {
  const bytes = new Uint8Array(width * height * 4);
  for (let i = 0; i < bytes.length; i += 4) { bytes[i] = r; bytes[i + 1] = g; bytes[i + 2] = b; bytes[i + 3] = a; }
  return bytes;
}
function fillRect(bytes: Uint8Array, width: number, x: number, y: number, w: number, h: number, r: number, g: number, b: number, a = 255): void {
  for (let row = y; row < y + h; row += 1) {
    for (let col = x; col < x + w; col += 1) {
      const off = (row * width + col) * 4;
      bytes[off] = r; bytes[off + 1] = g; bytes[off + 2] = b; bytes[off + 3] = a;
    }
  }
}

describe('per-target 100% critic crop evidence and change measurements', () => {
  it('selects primary, lowest-delta (untouched), and highest-delta target components with exact per-crop change measurements', () => {
    const width = 640, height = 640;
    const src = solidRgba(width, height, 120, 120, 120, 255);
    const cand = new Uint8Array(src);
    const mask = solidRgba(width, height, 0, 0, 0, 0);
    // Component A (largest, moderate darkening): 40x60 at (20, 20)
    fillRect(mask, width, 20, 20, 40, 60, 255, 255, 255, 255);
    fillRect(cand, width, 20, 20, 40, 60, 100, 100, 100, 255);
    // Component B (untouched/missed pane, delta = 0): 30x40 at (560, 560)
    fillRect(mask, width, 560, 560, 30, 40, 255, 255, 255, 255);
    // Component C (bright milky veil, large positive delta): 25x40 at (560, 20)
    fillRect(mask, width, 560, 20, 25, 40, 255, 255, 255, 255);
    fillRect(cand, width, 560, 20, 25, 40, 200, 200, 200, 255);

    const evidence = generalImageTargetCropEvidence(
      encodeGeneralImagePixels(width, height, src)!,
      encodeGeneralImagePixels(width, height, cand)!,
      encodeGeneralImagePixels(width, height, mask)!,
      3,
    );
    expect(evidence).not.toBeNull();
    expect(evidence!.rects).toHaveLength(3);
    expect(evidence!.crops).toHaveLength(3);
    // Primary (largest) component comes first, then lowest-delta (untouched), then highest-delta.
    expect(generalImageRectContains(evidence!.crops[0]!.rect, { x: 20, y: 20, width: 40, height: 60 })).toBe(true);
    expect(evidence!.crops[0]!.meanAbsoluteDelta).toBeCloseTo(15, 1); // (20+20+20+0)/4 = 15
    expect(evidence!.crops[0]!.meanLumaDelta).toBeCloseTo(-20, 1);
    expect(generalImageRectContains(evidence!.crops[1]!.rect, { x: 560, y: 560, width: 30, height: 40 })).toBe(true);
    expect(evidence!.crops[1]!.changedPixels).toBe(0);
    expect(evidence!.crops[1]!.meanAbsoluteDelta).toBe(0);
    expect(generalImageRectContains(evidence!.crops[2]!.rect, { x: 560, y: 20, width: 25, height: 40 })).toBe(true);
    expect(evidence!.crops[2]!.meanAbsoluteDelta).toBeCloseTo(60, 1); // (80+80+80+0)/4 = 60
    expect(evidence!.crops[2]!.meanLumaDelta).toBeCloseTo(80, 1);
    expect(evidence!.aggregate.targetPixels).toBe(40 * 60 + 30 * 40 + 25 * 40);
    expect(evidence!.aggregate.changedPixels).toBe(40 * 60 + 25 * 40);
    expect(evidence!.aggregate.changedPixelsGt5).toBe(40 * 60 + 25 * 40);
  });

  it('produces target crop evidence even when mask is null (barely-changed repair pass without region mask)', () => {
    const width = 640, height = 400;
    const src = solidRgba(width, height, 100, 100, 100, 255);
    const cand = new Uint8Array(src);
    // Subtle 1-level shift across half the frame (mirrors T2-composite candidate-3 barely-changed case)
    fillRect(cand, width, 0, 200, 640, 200, 101, 101, 101, 255);
    const evidence = generalImageTargetCropEvidence(
      encodeGeneralImagePixels(width, height, src)!,
      encodeGeneralImagePixels(width, height, cand)!,
      null,
      2,
    );
    expect(evidence).not.toBeNull();
    expect(evidence!.rects.length).toBeGreaterThanOrEqual(1);
    expect(evidence!.aggregate.meanAbsoluteDelta).toBeLessThan(1);
    expect(evidence!.aggregate.changedPixelsGt5).toBe(0);
    const formatted = formatGeneralImageTargetCropEvidence(evidence!);
    expect(formatted).toContain('Target change measurement:');
    expect(formatted).toContain('meanAbsDelta=');
    expect(formatted).toContain('changedGt5=0.0%');
  });

  it('assembles adjacent 100% source and candidate crop pairs side by side for every target rect', async () => {
    const srcPx = encodeGeneralImagePixels(640, 640, solidRgba(640, 640, 100, 100, 100, 255))!;
    const candPx = encodeGeneralImagePixels(640, 640, solidRgba(640, 640, 120, 120, 120, 255))!;
    const rects = [{ x: 0, y: 0, width: 128, height: 128 }, { x: 512, y: 512, width: 128, height: 128 }];
    const labelledRects = rects.map((rect, index) => ({ ...rect, label: `Detail ${index + 1}` }));
    const stubFactory = async (_pixels: typeof srcPx, assetId: string, role: 'source' | 'candidate', rect: typeof rects[number]): Promise<GeneralImagePreview> => ({
      assetId, role, width: rect.width, height: rect.height, dataUrl: 'data:image/png;base64,AA==',
      crop: { ...rect, sourceWidth: 640, sourceHeight: 640 },
    });
    const pairs = await createGeneralImageTargetCropPairs(
      { id: 'source', pixels: srcPx },
      { id: 'candidate-1', pixels: candPx },
      labelledRects,
      stubFactory,
    );
    expect(pairs).toHaveLength(4);
    expect(pairs.map(p => [p.assetId, p.role, p.crop?.x, p.crop?.y])).toEqual([
      ['source', 'source', 0, 0],
      ['candidate-1', 'candidate', 0, 0],
      ['source', 'source', 512, 512],
      ['candidate-1', 'candidate', 512, 512],
    ]);
    expect(pairs.map(pair => pair.crop)).toEqual(
      rects.flatMap(rect => Array.from({ length: 2 }, () => ({ ...rect, sourceWidth: 640, sourceHeight: 640 }))),
    );
  });

  it('flags uneven drop-shadow blotches inside a cleaned flat panel and reports variance vs surrounding panel in critic evidence', () => {
    const width = 400, height = 400;
    // White backdrop + smooth flat grey side panel (x=40..180, y=20..380) + brighter front face (x=180..360)
    const src = solidRgba(width, height, 255, 255, 255, 255);
    fillRect(src, width, 40, 20, 140, 360, 166, 166, 164, 255);
    fillRect(src, width, 180, 20, 180, 360, 230, 230, 228, 255);
    const mask = solidRgba(width, height, 0, 0, 0, 0);
    // Cleaned mask crosses the middle of the flat grey side panel (x=70..150, y=90..300)
    fillRect(mask, width, 70, 90, 80, 210, 255, 255, 255, 255);

    // Blotchy candidate: faint uneven grey drop-shadow remnants inside the cleaned flat panel
    const blotchy = new Uint8Array(src);
    for (let y = 90; y < 300; y += 1) {
      for (let x = 70; x < 150; x += 1) {
        const wave = Math.sin((y - 90) / 14) * Math.cos((x - 70) / 12);
        const drop = Math.round(3 + 3 * wave); // dips 0..6 luma darker with wavy blotch variance
        const off = (y * width + x) * 4;
        blotchy[off] = 166 - drop;
        blotchy[off + 1] = 166 - drop;
        blotchy[off + 2] = 164 - drop;
      }
    }

    const srcPx = encodeGeneralImagePixels(width, height, src)!;
    const blotchyPx = encodeGeneralImagePixels(width, height, blotchy)!;
    const maskPx = encodeGeneralImagePixels(width, height, mask)!;

    const panels = measureGeneralImageFlatPanelUniformity(blotchyPx, maskPx);
    expect(panels.length).toBeGreaterThanOrEqual(1);
    const flagged = panels.find(p => p.uneven);
    expect(flagged).toBeDefined();
    expect(flagged!.insideVariance).toBeGreaterThan(2.0);
    expect(flagged!.surroundVariance).toBeLessThan(0.5);
    expect(flagged!.varianceRatio).toBeGreaterThanOrEqual(4.0);
    expect(flagged!.meanLumaShift).toBeLessThanOrEqual(-2.0);

    const evidence = generalImageTargetCropEvidence(srcPx, blotchyPx, maskPx, 3);
    expect(evidence).not.toBeNull();
    expect(evidence!.flatPanelUniformity.some(p => p.uneven)).toBe(true);
    const formatted = formatGeneralImageTargetCropEvidence(evidence!);
    expect(formatted).toContain('Flat-panel uniformity');
    expect(formatted).toContain('uneven');

    // Clean uniform candidate on the exact same flat panel is NOT flagged as uneven.
    const clean = new Uint8Array(src);
    const cleanPx = encodeGeneralImagePixels(width, height, clean)!;
    const cleanPanels = measureGeneralImageFlatPanelUniformity(cleanPx, maskPx);
    expect(cleanPanels.every(p => !p.uneven)).toBe(true);
  });

  it('flags brushed-metal door tonal shift (~-4.8 luma, ~3.6x variance) and attaches a 2x zoomed crop on 1000 px photos ahead of wider crops', () => {
    const width = 1000, height = 1000;
    const src = solidRgba(width, height, 255, 255, 255, 255);
    // Flat brushed-silver door panel (x=340..560, y=340..660) with subtle 1-level grain.
    for (let y = 340; y < 660; y += 1) {
      for (let x = 340; x < 560; x += 1) {
        const grain = ((x * 7 + y * 13) % 3) - 1;
        const v = 188 + grain;
        const off = (y * width + x) * 4;
        src[off] = v; src[off + 1] = v; src[off + 2] = v; src[off + 3] = 255;
      }
    }
    // Single wide diagonal overlay mask spanning 600x500 across the center (so primary target crop is 512x512).
    const mask = solidRgba(width, height, 0, 0, 0, 0);
    fillRect(mask, width, 200, 260, 600, 480, 255, 255, 255, 255);
    // Keep upper strip of door clean outside mask (y=340..395) to act as surrounding flat panel.
    fillRect(mask, width, 340, 340, 220, 55, 0, 0, 0, 0);

    // Candidate leaves a -4.8 luma grey tonal stain inside the door panel (x=360..540, y=405..620) with gentle variation.
    const cand = new Uint8Array(src);
    for (let y = 405; y < 620; y += 1) {
      for (let x = 360; x < 540; x += 1) {
        const drop = Math.round(4.8 + 1.4 * Math.sin((y - 405) / 22));
        const off = (y * width + x) * 4;
        cand[off] = Math.max(0, src[off]! - drop);
        cand[off + 1] = Math.max(0, src[off + 1]! - drop);
        cand[off + 2] = Math.max(0, src[off + 2]! - drop);
      }
    }

    const evidence = generalImageTargetCropEvidence(
      encodeGeneralImagePixels(width, height, src)!,
      encodeGeneralImagePixels(width, height, cand)!,
      encodeGeneralImagePixels(width, height, mask)!,
      3,
    )!;
    expect(evidence.flatPanelUniformity.some(panel => panel.uneven)).toBe(true);
    // A tight 2x zoomed crop (<= 500x500 on 1000x1000) covering the uneven flat panel must be emitted and survive auto-evidence deduplication.
    const zoomed = evidence.rects.find(r => r.width <= 500 && r.height <= 500 && generalImageRectContains(r, { x: 370, y: 415, width: 150, height: 180 }));
    expect(zoomed).toBeDefined();
    const auto = generalImageAutoEvidenceRects([], evidence.rects, 3);
    expect(auto).toContainEqual(zoomed);
  });

  it('flags repeated diagonal milky streaks across glass panes via cross-pane autocorrelation while allowing darker recessed interiors with subtle non-repeating edge reflections', () => {
    const width = 420, height = 220;
    const src = solidRgba(width, height, 65, 65, 65, 255);
    const mask = solidRgba(width, height, 0, 0, 0, 0);
    // 2 rows x 6 cols = 12 distinct locker panes (40x64 each) containing varied items.
    const panes: Array<{ x: number; y: number; w: number; h: number }> = [];
    for (let row = 0; row < 2; row += 1) {
      for (let col = 0; col < 6; col += 1) {
        const px = 20 + col * 64;
        const py = 20 + row * 96;
        panes.push({ x: px, y: py, w: 40, h: 64 });
        fillRect(mask, width, px, py, 40, 64, 255, 255, 255, 255);
        // Dark interior + bright item inside each pane (distinct item per pane).
        fillRect(src, width, px, py, 40, 64, 30, 32, 36, 255);
        fillRect(src, width, px + 8 + (col % 3) * 2, py + 24, 22, 34, 150 + col * 8, 120 + row * 30, 80, 255);
      }
    }

    // Candidate A: repetitive diagonal milky streak painted across the upper half of every pane.
    const streaky = new Uint8Array(src);
    for (const pane of panes) {
      for (let dy = 0; dy < pane.h; dy += 1) {
        for (let dx = 0; dx < pane.w; dx += 1) {
          const u = dx / pane.w;
          const v = dy / pane.h;
          const band = Math.exp(-Math.pow((v - 0.18 - 0.45 * u) / 0.14, 2));
          const lift = Math.round(52 * band);
          const off = ((pane.y + dy) * width + (pane.x + dx)) * 4;
          streaky[off] = Math.min(255, streaky[off]! + lift);
          streaky[off + 1] = Math.min(255, streaky[off + 1]! + lift);
          streaky[off + 2] = Math.min(255, streaky[off + 2]! + lift);
        }
      }
    }

    // Candidate B: realistic recessed darkening + shelf contact occlusion + subtle varied edge-only glints.
    const realistic = new Uint8Array(src);
    panes.forEach((pane, idx) => {
      for (let dy = 0; dy < pane.h; dy += 1) {
        for (let dx = 0; dx < pane.w; dx += 1) {
          const u = dx / pane.w;
          const v = dy / pane.h;
          // Recessed interior falloff (darker top/back + shelf contact at bottom).
          const recess = 0.68 + 0.18 * Math.sin(v * Math.PI) - 0.14 * Math.exp(-Math.pow((1 - v) / 0.14, 2));
          // Subtle non-repeating edge-only glint on 4 panes at different edges.
          let glint = 0;
          if (idx === 1 && u < 0.12) glint = 10 * (1 - u / 0.12);
          else if (idx === 4 && u > 0.88) glint = 9 * ((u - 0.88) / 0.12);
          else if (idx === 7 && v < 0.10) glint = 8 * (1 - v / 0.10);
          else if (idx === 10 && u > 0.86 && v > 0.65) glint = 10;
          const off = ((pane.y + dy) * width + (pane.x + dx)) * 4;
          realistic[off] = Math.max(0, Math.min(255, Math.round(realistic[off]! * recess + glint)));
          realistic[off + 1] = Math.max(0, Math.min(255, Math.round(realistic[off + 1]! * recess + glint)));
          realistic[off + 2] = Math.max(0, Math.min(255, Math.round(realistic[off + 2]! * recess + glint)));
        }
      }
    });

    const srcPx = encodeGeneralImagePixels(width, height, src)!;
    const streakyPx = encodeGeneralImagePixels(width, height, streaky)!;
    const realisticPx = encodeGeneralImagePixels(width, height, realistic)!;
    const maskPx = encodeGeneralImagePixels(width, height, mask)!;

    const flagged = measureGeneralImagePaneStreakRepetition(srcPx, streakyPx, maskPx);
    expect(flagged).not.toBeNull();
    expect(flagged!.paneCount).toBe(12);
    expect(flagged!.repeated).toBe(true);
    expect(flagged!.meanPairwiseCorrelation).toBeGreaterThan(0.7);
    expect(flagged!.exampleBoxes.length).toBeGreaterThanOrEqual(1);

    const evidence = generalImageTargetCropEvidence(srcPx, streakyPx, maskPx, 3);
    expect(evidence?.paneStreakRepetition?.repeated).toBe(true);
    const formatted = formatGeneralImageTargetCropEvidence(evidence!);
    expect(formatted).toContain('Glass streak repetition:');
    expect(formatted).toContain('status=repeated');

    const clean = measureGeneralImagePaneStreakRepetition(srcPx, realisticPx, maskPx);
    expect(clean).not.toBeNull();
    expect(clean!.repeated).toBe(false);
    expect(clean!.uniformHaze).toBe(false);
    const cleanEvidence = generalImageTargetCropEvidence(srcPx, realisticPx, maskPx, 3);
    expect(formatGeneralImageTargetCropEvidence(cleanEvidence!)).toContain('status=varied');

    // Candidate C: varied bright edge-only reflections across every pane (different sides/positions) must NOT false-positive.
    const variedEdges = new Uint8Array(src);
    panes.forEach((pane, idx) => {
      const mode = idx % 4;
      for (let dy = 0; dy < pane.h; dy += 1) {
        for (let dx = 0; dx < pane.w; dx += 1) {
          const u = dx / pane.w;
          const v = dy / pane.h;
          let lift = 0;
          if (mode === 0 && u < 0.2 && v < 0.45) lift = 28;
          else if (mode === 1 && u > 0.8 && v > 0.55) lift = 28;
          else if (mode === 2 && v < 0.18 && u > 0.45) lift = 28;
          else if (mode === 3 && v > 0.82 && u < 0.55) lift = 28;
          if (lift > 0) {
            const off = ((pane.y + dy) * width + (pane.x + dx)) * 4;
            variedEdges[off] = Math.min(255, variedEdges[off]! + lift);
            variedEdges[off + 1] = Math.min(255, variedEdges[off + 1]! + lift);
            variedEdges[off + 2] = Math.min(255, variedEdges[off + 2]! + lift);
          }
        }
      }
    });
    const variedPx = encodeGeneralImagePixels(width, height, variedEdges)!;
    const variedResult = measureGeneralImagePaneStreakRepetition(srcPx, variedPx, maskPx);
    expect(variedResult).not.toBeNull();
    expect(variedResult!.brightenedPaneCount).toBe(12);
    expect(variedResult!.repeated).toBe(false);
  });
});
