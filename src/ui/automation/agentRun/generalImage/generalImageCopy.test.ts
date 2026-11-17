import { generalImageSpendCopy } from './generalImageSetupCopy';
import { describe, expect, it } from 'vitest';
import { generalImageCostDisclosure, generalImageProgramFindingCopy } from './generalImageCopy';

describe('generalImageProgramFindingCopy', () => {
  it('keeps numeric local findings visible beside the bounded summary', () => {
    expect(generalImageProgramFindingCopy('Detected a local edge.', { 'edge count': 12, confidence: 0.875 })).toBe('Detected a local edge. edge count: 12, confidence: 0.875');
    expect(generalImageProgramFindingCopy('Measured a difference.', { delta: 0.0004 })).toBe('Measured a difference. delta: 0.0004');
  });
});

it('discloses the per-image reservation and a possible provider overage',()=>{
 const text=generalImageCostDisclosure(500000,{provider:'openai',model:'image-model',maxCostMicrosPerCall:250000,executionRevision:'fixture'});
 expect(text).toContain('$0.25 reserved per image (your cap)');
 expect(text).toContain('could exceed it; you’ll be told');
 expect(text).not.toContain('up to');
});

it('limits the image-cap disclosure to requests with image sharing enabled',()=>{
 expect(generalImageSpendCopy(1000,5000000,0,null)).not.toContain('image cap');
 expect(generalImageSpendCopy(1000,5000000,1000,250000)).toContain('could exceed the image cap');
});
