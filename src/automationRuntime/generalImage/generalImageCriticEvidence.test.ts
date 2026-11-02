import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_LIMITS, type GeneralImageAsset, type GeneralImagePreview, type GeneralImageProposal } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_QUALIFICATION_LIMITS } from '@/lib/automation/generalImage/methodQualification';
import { GeneralImageCriticEvidence, generalImageCriticInspectionCapacity, generalImageCriticEvidenceCapacity, pairGeneralImageCriticInspection } from './generalImageCriticEvidence';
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
const budget = { inspections: 0, modelCalls: 0, expertCalls: 0, expert: true, ceiling: 100, correctionAvailable: true, assignmentReserved: 0, assignmentAllowance: 10_000, taskReserved: 0, taskAllowance: 10_000 };
describe('usable critic inspection capacity', () => {
  it('keeps the task inspection limit within ample global, expert and financial capacity', () => { expect(generalImageCriticInspectionCapacity(budget)).toBe(4); expect(generalImageCriticInspectionCapacity({ ...budget, inspections: 1 })).toBe(3); });
  it.each([1, 2, 3, 4])('reserves a final verdict and correction within %i current-inclusive expert slots', slots => {
    expect(generalImageCriticInspectionCapacity({ ...budget, expertCalls: GENERAL_IMAGE_QUALIFICATION_LIMITS.expertCallsPerTask - slots })).toBe(Math.max(0, slots - 2));
  });
  it.each([1, 2, 3])('reserves only a final verdict on a correction turn with %i slots', slots => {
    expect(generalImageCriticInspectionCapacity({ ...budget, correctionAvailable: false, expertCalls: GENERAL_IMAGE_QUALIFICATION_LIMITS.expertCallsPerTask - slots })).toBe(Math.max(0, slots - 1));
  });
  it('uses global and each independent financial ceiling without widening task allowances', () => {
    expect(generalImageCriticInspectionCapacity({ ...budget, modelCalls: GENERAL_IMAGE_LIMITS.maxModelCalls - 3 })).toBe(1);
    expect(generalImageCriticInspectionCapacity({ ...budget, assignmentAllowance: 300 })).toBe(1);
    expect(generalImageCriticInspectionCapacity({ ...budget, taskAllowance: 299 })).toBe(0);
    expect(generalImageCriticInspectionCapacity({ ...budget, taskReserved: 9_800 })).toBe(0);
  });
  it('leaves ordinary criticism independent of expert counters and refuses invalid price admission', () => {
    expect(generalImageCriticInspectionCapacity({ ...budget, expert: false, expertCalls: GENERAL_IMAGE_QUALIFICATION_LIMITS.expertCallsPerTask })).toBe(4);
    expect(generalImageCriticInspectionCapacity({ ...budget, ceiling: 0 })).toBe(0);
  });
});
