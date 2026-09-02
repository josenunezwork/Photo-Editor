import { describe, expect, it } from 'vitest';

import {
  AI_TREATMENT_TARGET_LIST_PAGE_SIZE,
  aiTreatmentCanApprove,
  aiTreatmentConsentRequiresReconfirmation,
  aiTreatmentRecoveryScrollBehavior,
  aiTreatmentTargetListPage,
  aiTreatmentTargetListPageStatus,
  resetAiTreatmentImportInput,
} from './aiTreatmentWorkspaceModel';

describe('AiTreatmentWorkspace view-model guards', () => {
  it('bounds large target lists and clamps stale pages', () => {
    const targets = Array.from({ length: 1000 }, (_, index) => `photo-${index}`);
    expect(AI_TREATMENT_TARGET_LIST_PAGE_SIZE).toBe(50);
    expect(aiTreatmentTargetListPage(targets, 999)).toMatchObject({ page: 19, pageCount: 20 });
    expect(aiTreatmentTargetListPageStatus(1000, 19)).toBe('Showing photos 951–1000 of 1000. Page 20 of 20.');
  });

  it('keeps recovery motion-aware and approval bound to the reviewed canary', () => {
    expect(aiTreatmentRecoveryScrollBehavior(true)).toBe('auto');
    expect(aiTreatmentRecoveryScrollBehavior(false)).toBe('smooth');
    expect(aiTreatmentCanApprove(null, null, null, null)).toBe(false);
  });

  it('requires renewed consent when disclosed planning material changes', () => {
    expect(aiTreatmentConsentRequiresReconfirmation('goal')).toBe(true);
  });

  it('clears a native import control so the same corrected plan can be selected again', () => {
    const input = { value: 'plan.json' } as HTMLInputElement;
    resetAiTreatmentImportInput(input);
    expect(input.value).toBe('');
  });
});
