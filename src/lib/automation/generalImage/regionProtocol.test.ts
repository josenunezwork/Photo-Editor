import { describe, expect, it } from 'vitest';
import { SAM31_MAX_TEXT_CHARACTERS, SAM31_MODEL_ID } from '@/lib/segmentation/sam31Protocol';
import { GENERAL_IMAGE_REGION_MAX_TEXT_CHARACTERS, parseGeneralImageRegionOperation, parseGeneralImageRegionPrompt } from './regionProtocol';

describe('text region prompt admission', () => {
  it('matches the fixed native SAM 3.1 text limit and rejects the first oversized request', () => {
    expect(GENERAL_IMAGE_REGION_MAX_TEXT_CHARACTERS).toBe(SAM31_MAX_TEXT_CHARACTERS);
    const atLimit = { kind: 'text', text: 'x'.repeat(SAM31_MAX_TEXT_CHARACTERS), exemplarBox: null };
    const tooLong = { ...atLimit, text: `${atLimit.text}x` };
    expect(parseGeneralImageRegionPrompt(atLimit)).toEqual(atLimit);
    expect(parseGeneralImageRegionPrompt(tooLong)).toBeNull();
    expect(parseGeneralImageRegionPrompt({ ...atLimit, text: ' '.repeat(SAM31_MAX_TEXT_CHARACTERS) })).toBeNull();
    expect(parseGeneralImageRegionOperation({ kind: 'segment', sourceAssetId: 'source', modelId: SAM31_MODEL_ID, prompt: atLimit })).toMatchObject({ modelId: SAM31_MODEL_ID, prompt: atLimit });
    expect(parseGeneralImageRegionOperation({ kind: 'segment', sourceAssetId: 'source', modelId: SAM31_MODEL_ID, prompt: tooLong })).toBeNull();
  });
});
