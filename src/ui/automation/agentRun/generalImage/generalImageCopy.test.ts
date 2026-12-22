import { generalImageSpendCopy } from './generalImageSetupCopy';
import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_COPY, GENERAL_IMAGE_REQUEST_COPY, GENERAL_IMAGE_STATUS_COPY, generalImageCostDisclosure, generalImageProgramFindingCopy } from './generalImageCopy';

it('uses plain language in the engine labels and statuses', () => {
  const copy = [GENERAL_IMAGE_COPY, GENERAL_IMAGE_REQUEST_COPY, GENERAL_IMAGE_STATUS_COPY].flatMap(values => Object.values(values));
  for (const value of copy) {
    if (typeof value === 'string') expect(value).not.toMatch(/\b(?:candidates?|critics?|tasks?)\b|\.{3}/i);
  }
  expect(GENERAL_IMAGE_COPY.engineBounds(20, '$1.00', '$0.50')).not.toMatch(/\b(?:candidates?|critics?|tasks?)\b/i);
});

describe('generalImageProgramFindingCopy', () => {
  it('keeps numeric local findings visible beside the bounded summary', () => {
    expect(generalImageProgramFindingCopy('Detected a local edge.', { 'edge count': 12, confidence: 0.875 })).toBe('Detected a local edge. edge count: 12, confidence: 0.875');
    expect(generalImageProgramFindingCopy('Measured a difference.', { delta: 0.0004 })).toBe('Measured a difference. delta: 0.0004');
  });
});

it('discloses the true per-image hold without clamping it to a smaller allowance and appends typical cost only when device receipts exist', () => {
  const withoutReceipts = generalImageCostDisclosure(1_000_000, { provider: 'gemini', model: 'gemini-nano-banana-2.1', maxCostMicrosPerCall: 1_500_000, executionRevision: 'fixture' });
  expect(withoutReceipts).toContain('Never more than $1.50 for each image; you pay what the service reports.');
  expect(withoutReceipts).not.toContain('so far');
  expect(withoutReceipts).toContain('An empty reply may retry once within your spending limit.');
  const withReceipts = generalImageCostDisclosure(2_000_000, { provider: 'gemini', model: 'gemini-nano-banana-2.1', maxCostMicrosPerCall: 1_500_000, executionRevision: 'fixture' }, 47_000);
  expect(withReceipts).toContain('Never more than $1.50 for each image; you pay what the service reports (about $0.047 so far).');
});

it('limits the image-cap disclosure to requests with image sharing enabled',()=>{
 expect(generalImageSpendCopy(1000,5000000,0,null)).not.toContain('image cap');
 expect(generalImageSpendCopy(1000,5000000,1000,250000)).toContain('could exceed the image cap');
});

it('announces the paused state with the same time-limit words the rail shows', () => {
  expect(GENERAL_IMAGE_COPY.held).toBe('Paused. The time limit keeps running.');
});

it('names the model limit by the field it asks the person to change, Spending limit', () => {
  expect(GENERAL_IMAGE_COPY.modelAllowanceRequired('$0.21')).toBe('Set the spending limit to at least $0.21 before starting.');
});
