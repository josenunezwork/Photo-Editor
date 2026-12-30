import { expect, it } from 'vitest';

import { encodeBoxPrompt } from './sam2BoxPrompt';

it('gives the two corner tokens of SAM 2.1 for a box', () => {
  // With a position matrix of zeros a token is its corner's own numbers, plus the cosine of nothing in its second half.
  const none = new Float32Array(256), tokens = encodeBoxPrompt({ posmat: none, pointEmbed: none, notAPoint: none }, { left: 100, top: 200, right: 700, bottom: 900 }, 1024, 1024);
  [[0, -0.0092], [130, 1.1042], [256 + 5, -0.1836], [511, 0.9924]].forEach(([at, value]) => { expect(tokens[at!]).toBeCloseTo(value!, 3); });
});
