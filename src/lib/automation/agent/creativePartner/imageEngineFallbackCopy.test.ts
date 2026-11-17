import { expect, it } from 'vitest';
import { IMAGE_ENGINE_FALLBACK_COPY as COPY, describeImageEngineFallback, imageEngineFallbackKind } from './imageEngineFallbackCopy';
import { describeCreativeAssignmentFallbackHintV1, describeCreativeAssignmentHintV1 } from './replyLine';

it.each([
  ['Replace the background with a sunlit kitchen counter', 'background'],
  ['Replace black background with a sunlit kitchen counter; preserve handbag and purse', 'background'],
  ['Extend to square and fill naturally', 'extension'],
  ['Extend canvas to square and fill naturally', 'extension'],
  ['Outpaint the edges', 'extension'],
  ['Add soft morning light from left and realistic cast shadow', 'lighting'],
] as const)('preserves the entire request and names its relevant alternative: %s', (words, kind) => {
  expect(imageEngineFallbackKind(words)).toBe(kind);
  const expected = COPY[kind](words);
  expect(describeImageEngineFallback(words)).toBe(expected);
  expect(expected).toContain(words);
  expect(describeCreativeAssignmentHintV1({ unserved: [{ wording: words, support: 'unsupported' }], conversation: null })?.text).toBe(expected);
  expect(describeCreativeAssignmentFallbackHintV1([{ wording: words, support: 'unsupported' }]).text).toBe(expected);
});

it.each(['Make it warmer', 'More contrast', 'Crop to square', 'Blur the background', 'Extend the warmth into the shadows'])('leaves supported adjustments and ordinary cropping to their own replies: %s', words => {
  expect(imageEngineFallbackKind(words)).toBeNull();
  expect(describeImageEngineFallback(words)).toBeNull();
});
