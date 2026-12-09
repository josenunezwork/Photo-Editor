import { expect, it } from 'vitest';
import { readGeneralImageRemovalReceipt } from './operationRemoval';

it.each([
  [0, null],
  [3, { method: 'lama', reason: 'occluded-texture' }],
  [4, { method: 'patch-synthesis', reason: 'occluded-texture' }],
])('maps worker removalMethod %s to its receipt', (removalMethod, receipt) => {
  expect(readGeneralImageRemovalReceipt({ removalMethod })).toEqual(receipt);
});
