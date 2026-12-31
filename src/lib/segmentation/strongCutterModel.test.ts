import { expect, it } from 'vitest';

import { preprocessForSalientObject } from './salientObjectModel';
import { STRONG_MODEL_FILE_BYTES, STRONG_RUNTIME_FILE_BYTES } from './strongCutterFacts';
import { preparedForStrong, STRONG_MODEL_FILE, STRONG_RUNTIME_FILE, strongProbability } from './strongCutterModel';

it('turns what is prepared for the finder of before into this model’s own input, and its answer into a cover', () => {
  const gray = new Uint8Array(4 * 4 * 4).fill(255), input = preparedForStrong(preprocessForSalientObject(gray, 4, 4)), plane = 1024 * 1024;
  for (const [k, white] of [(1 - 0.485) / 0.229, (1 - 0.456) / 0.224, (1 - 0.406) / 0.225].entries()) expect(input[k * plane + 7]).toBeCloseTo(white, 4);
  const logits = new Float32Array(plane);
  logits[0] = 20; logits[1] = -20;
  expect([...strongProbability(logits).alpha.slice(0, 3)]).toEqual([255, 0, 128]);
  logits[5] = Number.NaN;
  expect(() => strongProbability(logits)).toThrow();
});

it('has the size the offer says', () => {
  expect([STRONG_MODEL_FILE.byteLength, STRONG_RUNTIME_FILE.byteLength]).toEqual([STRONG_MODEL_FILE_BYTES, STRONG_RUNTIME_FILE_BYTES]);
});
