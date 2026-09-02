import { describe, expect, it } from 'vitest';

import { AI_TREATMENT_OVERLAY_CONTROL_CLASS, aiTreatmentCanDismiss, aiTreatmentPreviewLabel, aiTreatmentProgressLabel } from './AiTreatmentRunOverlay';

describe('AiTreatmentRunOverlay presentation contract', () => {
  it('only allows dismissal when a run is reviewable or terminal', () => {
    expect(aiTreatmentCanDismiss('planning')).toBe(false);
    expect(aiTreatmentCanDismiss('canary-ready')).toBe(true);
    expect(aiTreatmentCanDismiss('completed')).toBe(true);
    expect(aiTreatmentCanDismiss('failed')).toBe(true);
  });

  it('keeps progress honest when a producer reports an out-of-range index', () => {
    expect(aiTreatmentProgressLabel({ version: 1, runId: 'r', stage: 'applying', goal: 'x', targetIndex: 9, targetCount: 4, targetName: 'x', message: 'Working.' })).toBe('4 of 4');
  });

  it('uses 44px control targets and identifies both previews with the target name', () => {
    expect(AI_TREATMENT_OVERLAY_CONTROL_CLASS).toContain('min-h-11');
    expect(AI_TREATMENT_OVERLAY_CONTROL_CLASS).toContain('min-w-11');
    expect(aiTreatmentPreviewLabel('Before', 'Portrait 01')).toBe('Before · Portrait 01');
    expect(aiTreatmentPreviewLabel('Canary', 'Portrait 01')).toBe('Canary · Portrait 01');
  });
});
