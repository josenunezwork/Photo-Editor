import { describe, expect, it } from 'vitest';

import { isAiTreatmentProgressEventDetail } from './aiTreatmentEvents';

const detail = {
  version: 1,
  runId: 'run-9',
  stage: 'canary-ready',
  goal: 'Make the portrait warmer',
  targetIndex: 1,
  targetCount: 4,
  targetName: 'Portrait 01',
  message: 'Canary is ready for review.',
  beforeDataUrl: 'data:image/png;base64,AA==',
  afterDataUrl: 'data:image/png;base64,BB==',
} as const;

describe('isAiTreatmentProgressEventDetail', () => {
  it('accepts the versioned JSON-safe treatment progress shape', () => {
    expect(isAiTreatmentProgressEventDetail(detail)).toBe(true);
  });

  it('rejects unknown fields, invalid stage/counts, and unsafe image values', () => {
    expect(isAiTreatmentProgressEventDetail({ ...detail, extra: true })).toBe(false);
    expect(isAiTreatmentProgressEventDetail({ ...detail, stage: 'reviewing' })).toBe(false);
    expect(isAiTreatmentProgressEventDetail({ ...detail, targetIndex: 5 })).toBe(false);
    expect(isAiTreatmentProgressEventDetail({ ...detail, beforeDataUrl: 'blob:private-image' })).toBe(false);
  });
});
