import { expect, it } from 'vitest';

import { placedCopyLimit } from './placedLayerCopies';

const MIB = 1024 * 1024;

it.each([
  ['few photos', 40 * MIB, 8, 256],
  ['large photos', 700 * MIB, 8, 700],
  ['very many photos', 5000 * MIB, 32, 1024],
  ['large photos on a small machine', 3000 * MIB, 4, 512],
  ['large photos on a very small machine', 3000 * MIB, 2, 256],
  ['large photos on an unknown machine', 3000 * MIB, undefined, 512],
] as const)('lets the copies hold what suits %s', (_, photoBytes, memoryGb, expected) => {
  expect(placedCopyLimit(photoBytes, memoryGb)).toBe(expected * MIB);
});
