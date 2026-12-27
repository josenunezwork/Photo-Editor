import { expect, it } from 'vitest';
import { keptColorOfV1, readColorTreatment, readKeptColorV1 } from './colorTreatments';

it.each([
  ['black and white but keep the red', 'reds'], ['make it black and white except the yellow bag', 'yellows'],
  ['turn it black and white but leave the blue in color', 'blues'], ['only keep the green', 'greens'],
  ['make it black and white', null], ['keep the red', null], ['make it black and white and keep the sharpness', null],
])('%s', (said, kept) => {
  expect(readKeptColorV1(said)).toBe(kept);
  if (kept) expect(keptColorOfV1({ ...Object.fromEntries(Object.entries(readColorTreatment(said)!.deltas).map(([field]) => [field, -1000])) })).toBe(kept);
});
