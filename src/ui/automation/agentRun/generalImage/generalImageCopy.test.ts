import { describe, expect, it } from 'vitest';
import { generalImageProgramFindingCopy } from './generalImageCopy';

describe('generalImageProgramFindingCopy', () => {
  it('keeps numeric local findings visible beside the bounded summary', () => {
    expect(generalImageProgramFindingCopy('Detected a local edge.', { 'edge count': 12, confidence: 0.875 })).toBe('Detected a local edge. edge count: 12, confidence: 0.875');
    expect(generalImageProgramFindingCopy('Measured a difference.', { delta: 0.0004 })).toBe('Measured a difference. delta: 0.0004');
  });
});
