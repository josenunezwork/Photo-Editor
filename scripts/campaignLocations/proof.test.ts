import { expect, it } from 'vitest';
import { packetProof } from './proof';
import type { EditionRelease } from '../campaignEditions/types';

it('stops bounded proof construction on oversized literal labels before building a fanout bank', () => {
  const rows: EditionRelease['rows'] = Array.from({ length: 128 }, (_, index) => ({ row: index + 1, id: `offer-${index}`,
    sku: '&'.repeat(4096), product: '<'.repeat(4096), price: '"'.repeat(4096), status: 'held', reasons: [], cells: [] }));
  expect(() => packetProof('north', rows, [])).toThrow('proof-construction-byte-cap');
});
