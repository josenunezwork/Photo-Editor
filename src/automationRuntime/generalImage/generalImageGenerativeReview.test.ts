import { describe, expect, it } from 'vitest';
import { canAffordGeneralImageGenerativeReview } from './generalImageGenerativeReview';
const capacity = { sharePreviews: true, manual: false, modelCalls: 3, expertCalls: 0, expertCeiling: 100, assignmentReserved: 400, assignmentAllowance: 500, taskReserved: 100, taskAllowance: 200 };
describe('one-off generated-result review preflight', () => {
  it('requires the full expert ceiling inside both unchanged model allowances', () => {
    expect(canAffordGeneralImageGenerativeReview(capacity)).toBe(true);
    expect(canAffordGeneralImageGenerativeReview({ ...capacity, assignmentAllowance: 499 })).toBe(false);
    expect(canAffordGeneralImageGenerativeReview({ ...capacity, taskAllowance: 199 })).toBe(false);
    expect(canAffordGeneralImageGenerativeReview({ ...capacity, expertCeiling: undefined })).toBe(false);
  });
  it('respects the existing model and expert slot limits without a cheaper route', () => {
    expect(canAffordGeneralImageGenerativeReview({ ...capacity, expertCalls: 4 })).toBe(true);
    expect(canAffordGeneralImageGenerativeReview({ ...capacity, modelCalls: 23, expertCalls: 7 })).toBe(true);
    expect(canAffordGeneralImageGenerativeReview({ ...capacity, expertCalls: 8 })).toBe(false);
    expect(canAffordGeneralImageGenerativeReview({ ...capacity, modelCalls: 24 })).toBe(false);
    expect(canAffordGeneralImageGenerativeReview({ ...capacity, expertCeiling: 0 })).toBe(false);
  });
  it('preserves explicit manual and no-preview flows', () => {
    expect(canAffordGeneralImageGenerativeReview({ ...capacity, sharePreviews: false, expertCalls: 8 })).toBe(true);
    expect(canAffordGeneralImageGenerativeReview({ ...capacity, manual: true, assignmentAllowance: 0 })).toBe(true);
  });
});
