/**
 * Red until the integrator spreads `EXPORT_EVENT_RULES` into `recordEvents.ts` (mount note A of ps-m8-record); green
 * after. It proves the record's own decoder takes the two export rows and refuses one that does not add up.
 */
import { expect, it } from 'vitest';

import { decodeRecordEvent } from './recordEvents';
import { H, INSTALL, PROJECT } from './recordTestFixtures';

const base = { v: 1, ...PROJECT, seq: 4, at: 10, installId: INSTALL, actor: 'person', jobId: null } as const;
const exported = { ...base, refId: 'photo-1', type: 'exported', receiptId: 'receipt-1', fileName: 'Red shoe.jpg',
  fileDigest: H('a'), fileByteLength: 12, contentKey: null };
const finished = { ...base, refId: null, type: 'export-finished', receiptId: 'receipt-1', destination: 'zip', outcome: 'completed',
  inProject: 3, asked: 3, written: 3, failed: 0, notReached: 0, leftOut: 0, unhashed: 0 };

it('decodes an exported row and an export-finished row', () => {
  expect(decodeRecordEvent(exported)).toEqual(exported);
  expect(decodeRecordEvent(finished)).toEqual(finished);
});

it('refuses an export-finished row that does not add up, and a remembered actor', () => {
  expect(decodeRecordEvent({ ...finished, written: 2 })).toBeNull();
  expect(decodeRecordEvent({ ...finished, inProject: 4 })).toBeNull();
  expect(decodeRecordEvent({ ...exported, actor: 'remembered' })).toBeNull();
});
