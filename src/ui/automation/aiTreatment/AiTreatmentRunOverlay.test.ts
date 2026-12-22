import { describe, expect, it } from 'vitest';

import { aiTreatmentCanDismiss, aiTreatmentProgressLabel } from './AiTreatmentRunOverlay';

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
});
