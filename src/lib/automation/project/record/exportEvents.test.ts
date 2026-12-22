import { describe, expect, it } from 'vitest';

import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { assertDurableAutomationMetadataSafe, utf8AutomationBytes } from '@/lib/automation/project/jobs/types';
import { EXPORT_EVENT_RULES, MAX_EXPORT_FILE_NAME, type ExportEventRule } from './exportEvents';
import { MAX_RECORD_EVENT_BYTES, decodeRecordEvent } from './recordEvents';
import { H, INSTALL, PROJECT } from './recordTestFixtures';

const BASE_KEYS = ['v', 'projectId', 'projectCreatedAt', 'seq', 'at', 'installId', 'actor', 'refId', 'jobId', 'type'];

/** Applies a rule the way `decodeRecordEvent` applies a row of `EVENT_RULES`: exact keys, actor, refId, jobId, payload. */
function accepts(rule: ExportEventRule, row: Record<string, unknown>): boolean {
  const r = readExactDataRecord(row, { required: [...BASE_KEYS, ...rule.keys] });
  if (!r) return false;
  const meets = (need: string, value: unknown) => need === 'null' ? value === null : need === 'set' ? value !== null : true;
  return rule.actors.includes(r.actor as never) && meets(rule.refId, r.refId) && meets(rule.jobId, r.jobId) && rule.valid(r);
}

const base = { v: 1, ...PROJECT, seq: 3, at: 10, installId: INSTALL, actor: 'person', jobId: null } as const;
const exported = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  ...base, refId: 'photo-1', type: 'exported', receiptId: 'receipt-1', fileName: 'Shoes/Red shoe.jpg',
  fileDigest: H('a'), fileByteLength: 1_234, contentKey: H('b'), ...over,
});
const finished = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  ...base, refId: null, type: 'export-finished', receiptId: 'receipt-1', destination: 'folder', outcome: 'stopped',
  inProject: 10, asked: 8, written: 5, failed: 1, notReached: 2, leftOut: 2, unhashed: 1, ...over,
});
const ok = (row: Record<string, unknown>) => accepts(EXPORT_EVENT_RULES[row.type as 'exported' | 'export-finished'], row);
const without = (row: Record<string, unknown>, key: string) => { const copy = { ...row }; delete copy[key]; return copy; };

describe('exported', () => {
  it('accepts a well-formed row, with or without a content key, from a person or a run', () => {
    expect(ok(exported())).toBe(true);
    expect(ok(exported({ contentKey: null }))).toBe(true);
    expect(ok(exported({ actor: 'run' }))).toBe(true);
  });

  it('refuses a wrong actor, a missing or extra key, a bad name, a non-hash digest and a missing photo', () => {
    expect(ok(exported({ actor: 'remembered' }))).toBe(false);
    expect(ok(exported({ actor: 'import' }))).toBe(false);
    expect(ok(without(exported(), 'fileDigest'))).toBe(false);
    expect(ok(without(exported(), 'contentKey'))).toBe(false);
    expect(ok(exported({ folder: 'x' }))).toBe(false);
    expect(ok(exported({ fileName: '' }))).toBe(false);
    expect(ok(exported({ fileName: 'a'.repeat(MAX_EXPORT_FILE_NAME) }))).toBe(true);
    expect(ok(exported({ fileName: 'a'.repeat(MAX_EXPORT_FILE_NAME + 1) }))).toBe(false);
    expect(ok(exported({ fileName: 'a\u0000b.png' }))).toBe(false);
    expect(ok(exported({ fileDigest: 'A'.repeat(64) }))).toBe(false);
    expect(ok(exported({ fileDigest: H('a').slice(1) }))).toBe(false);
    expect(ok(exported({ contentKey: 'nope' }))).toBe(false);
    expect(ok(exported({ fileByteLength: -1 }))).toBe(false);
    expect(ok(exported({ receiptId: 'has space' }))).toBe(false);
    expect(ok(exported({ refId: null }))).toBe(false);
    expect(ok(exported({ jobId: 'job-1' }))).toBe(false);
  });

  it('has no key a durable ledger forbids, and a maximal row fits the record row cap', () => {
    const wide = '一';
    const maximal = exported({
      projectId: wide.repeat(256), refId: wide.repeat(256), receiptId: 'r'.repeat(128),
      fileName: wide.repeat(MAX_EXPORT_FILE_NAME), fileByteLength: Number.MAX_SAFE_INTEGER, seq: 500_000, at: Number.MAX_SAFE_INTEGER,
      projectCreatedAt: Number.MAX_SAFE_INTEGER,
    });
    expect(ok(maximal)).toBe(true);
    expect(() => assertDurableAutomationMetadataSafe(exported())).not.toThrow();
    expect(utf8AutomationBytes(maximal)).toBeLessThan(MAX_RECORD_EVENT_BYTES);
  });
});

describe('export-finished', () => {
  it('accepts a well-formed row for each destination and outcome', () => {
    expect(ok(finished())).toBe(true);
    for (const destination of ['downloads', 'folder', 'zip']) expect(ok(finished({ destination }))).toBe(true);
    for (const outcome of ['completed', 'stopped', 'unconfirmed']) expect(ok(finished({ outcome }))).toBe(true);
    expect(ok(finished({ actor: 'run' }))).toBe(true);
  });

  it('refuses a row whose asked photos do not add up', () => {
    expect(ok(finished({ written: 6 }))).toBe(false);
  });

  it('refuses a row whose project does not add up', () => {
    expect(ok(finished({ leftOut: 1 }))).toBe(false);
  });

  it('refuses a wrong actor, a missing or extra key, a photo, unknown words and more unhashed than written', () => {
    expect(ok(finished({ actor: 'remembered' }))).toBe(false);
    expect(ok(finished({ actor: 'import' }))).toBe(false);
    expect(ok(without(finished(), 'unhashed'))).toBe(false);
    expect(ok(finished({ files: [] }))).toBe(false);
    expect(ok(finished({ refId: 'photo-1' }))).toBe(false);
    expect(ok(finished({ destination: 'cloud' }))).toBe(false);
    expect(ok(finished({ outcome: 'failed' }))).toBe(false);
    expect(ok(finished({ unhashed: 6 }))).toBe(false);
    expect(ok(finished({ asked: 8.5 }))).toBe(false);
    expect(() => assertDurableAutomationMetadataSafe(finished())).not.toThrow();
  });
});

/**
 * Red until the integrator spreads `EXPORT_EVENT_RULES` into `recordEvents.ts` (mount note A of ps-m8-record); green
 * after. It proves the record's own decoder takes the two export rows and refuses one that does not add up.
 */
describe('exportEvents.mount', () => {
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
});
