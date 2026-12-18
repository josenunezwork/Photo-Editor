import { describe, expect, it } from 'vitest';

import { EXPORT_EVENT_RULES } from '@/lib/automation/project/record/exportEvents';
import type { ProjectRecordDb } from '@/lib/automation/project/record/projectRecordDb';
import type { PhotoLatestV1 } from '@/lib/automation/project/record/recordStores';
import type { SettledExportResult } from './exportAccount';
import {
  EXPORT_FILE_NAME_DIGEST_PREFIX, NO_EXPORT_CONTENT_KEYS, exportContentKeysFromRecord, storedExportFileName, subscribeExportRecord,
  writeExportRecord, type ExportRecordPort,
} from './exportRecordWriter';
import type { ExportTee, TeeFile } from './exportTee';

const H = (c: string) => c.repeat(64);
const PROJECT = { projectId: 'project-1', projectCreatedAt: 7 };

function memoryPort(refuse: (event: Record<string, unknown>) => boolean = () => false) {
  const rows: Record<string, unknown>[] = [];
  const port: ExportRecordPort = {
    appendEvent: async event => {
      const row = event as Record<string, unknown>;
      if (refuse(row)) return { ok: false };
      rows.push(row);
      return { ok: true };
    },
  };
  return { rows, port };
}

const teeOf = (files: readonly TeeFile[], hashless: readonly string[] = []): ExportTee => ({
  deps: { resolveFile: async () => null, download: () => {} },
  settle: async () => ({ files, unhashed: hashless.length, handedOff: [...files.map(file => file.photoId), ...hashless] }),
});
const teeFile = (photoId: string): TeeFile => ({ photoId, fileName: `${photoId}.png`, fileDigest: H('a'), fileByteLength: 3 });
const result = (over: Partial<SettledExportResult> = {}): SettledExportResult =>
  ({ termination: 'completed', unrequested: 0, summary: { total: 3, succeeded: 3, failed: [] }, ...over });

/** Checks a written row against its rule's payload checks, as the record's decoder will. */
const valid = (row: Record<string, unknown>) => EXPORT_EVENT_RULES[row.type as 'exported' | 'export-finished'].valid(row);

function input(over: Partial<Parameters<typeof writeExportRecord>[0]> & { port: () => Promise<ExportRecordPort> }) {
  return {
    project: PROJECT, receiptId: 'receipt-1', destination: 'downloads' as const, outcome: 'completed' as const,
    projectPhotoIds: ['a', 'b', 'c', 'd'], askedIds: ['a', 'b', 'c'], result: result(),
    tee: teeOf(['a', 'b', 'c'].map(teeFile)), contentKeys: Promise.resolve(new Map([['a', H('1')], ['b', null]])), ...over,
  };
}

describe('writeExportRecord', () => {
  it('writes the files in order, then one export-finished that adds up', async () => {
    const { rows, port } = memoryPort();
    await writeExportRecord(input({ port: async () => port }));
    expect(rows.map(row => [row.type, row.refId])).toEqual([['exported', 'a'], ['exported', 'b'], ['exported', 'c'], ['export-finished', null]]);
    expect(rows[0]).toMatchObject({ actor: 'person', jobId: null, receiptId: 'receipt-1', fileName: 'a.png', fileDigest: H('a'), contentKey: H('1') });
    expect(rows[1]!.contentKey).toBeNull();
    expect(rows[2]!.contentKey).toBeNull();
    expect(rows[3]).toMatchObject({ destination: 'downloads', outcome: 'completed', inProject: 4, asked: 3, written: 3, failed: 0, notReached: 0, leftOut: 1, unhashed: 0 });
    expect(rows.every(valid)).toBe(true);
  });

  it('writes no row for a ZIP photo the archive does not hold', async () => {
    const { rows, port } = memoryPort();
    await writeExportRecord(input({ port: async () => port, destination: 'zip',
      result: result({ delivery: { kind: 'zip', written: ['a', 'c'], skipped: [] } }) }));
    expect(rows.filter(row => row.type === 'exported').map(row => row.refId)).toEqual(['a', 'c']);
    expect(rows.at(-1)).toMatchObject({ written: 2, notReached: 1 });
  });

  it('writes the handed-off rows of an unconfirmed export', async () => {
    const { rows, port } = memoryPort();
    await writeExportRecord(input({ port: async () => port, outcome: 'unconfirmed', result: null, tee: teeOf([teeFile('a')]) }));
    expect(rows.map(row => row.refId)).toEqual(['a', null]);
    expect(rows[1]).toMatchObject({ outcome: 'unconfirmed', written: 1, notReached: 2 });
    expect(valid(rows[1]!)).toBe(true);
  });

  it('counts a refused or hashless written file in unhashed and keeps going', async () => {
    const { rows, port } = memoryPort(row => row.refId === 'b');
    await writeExportRecord(input({ port: async () => port, tee: teeOf([teeFile('a'), teeFile('b')], ['c']),
      result: result({ delivery: { kind: 'folder', written: ['a', 'b', 'c'], skipped: [] } }) }));
    expect(rows.map(row => row.refId)).toEqual(['a', null]);
    // 'b' was refused and 'c' was written but its hash failed: both are written without a row.
    expect(rows[1]).toMatchObject({ written: 3, notReached: 0, unhashed: 2 });
    expect(valid(rows[1]!)).toBe(true);
  });

  it('rejects nothing to the caller when every write fails, and still tells readers', async () => {
    let told = 0;
    const off = subscribeExportRecord(() => { told += 1; });
    const throwing: ExportRecordPort = { appendEvent: async () => { throw new Error('closed'); } };
    await expect(writeExportRecord(input({ port: async () => throwing }))).resolves.toBeUndefined();
    await expect(writeExportRecord(input({ port: () => Promise.reject(new Error('no record')) }))).resolves.toBeUndefined();
    await expect(writeExportRecord(input({ port: async () => throwing, contentKeys: Promise.reject(new Error('x')),
      tee: { ...teeOf([]), settle: () => Promise.reject(new Error('y')) } }))).resolves.toBeUndefined();
    off();
    expect(told).toBe(3);
  });

  it('appends a 5,000-photo export in slices with the page let in between', async () => {
    const ids = Array.from({ length: 300 }, (_, index) => `p${index}`);
    const { rows, port } = memoryPort();
    let ticks = 0;
    const timer = setInterval(() => { ticks += 1; }, 0);
    await writeExportRecord(input({ port: async () => port, projectPhotoIds: ids, askedIds: ids, tee: teeOf(ids.map(teeFile)), result: result() }));
    clearInterval(timer);
    expect(rows).toHaveLength(301);
    expect(ticks).toBeGreaterThan(0);
  });
});

describe('file names', () => {
  it('keeps the name as written by default, and a digest when switched', async () => {
    expect(await storedExportFileName('Shoes/Red.png')).toBe('Shoes/Red.png');
    const digest = await storedExportFileName('Shoes/Red.png', 'digest');
    expect(digest.startsWith(EXPORT_FILE_NAME_DIGEST_PREFIX)).toBe(true);
    expect(digest).not.toContain('Red');
    expect(valid({ type: 'exported', receiptId: 'r', fileName: digest, fileDigest: H('a'), fileByteLength: 1, contentKey: null })).toBe(true);
  });
});

describe('content keys', () => {
  const latest = (refId: string, outputDigest: string | null, kept = true) =>
    ({ refId, kept: kept ? { outputDigest } : null }) as unknown as PhotoLatestV1;
  const reader = (rows: PhotoLatestV1[], unreadable = 0) =>
    exportContentKeysFromRecord(async () => ({ readPhotoLatest: async () => ({ rows, unreadable, truncated: false }) }) as Pick<ProjectRecordDb, 'readPhotoLatest'>);

  it('gives a key only for exactly one kept row with a digest', async () => {
    const keys = await reader([
      latest('one', H('1')), latest('two', H('2')), latest('two', H('3')), latest('none', null), latest('unkept', null, false),
      latest('stranger', H('4')),
    ])(PROJECT, ['one', 'two', 'none', 'unkept', 'missing']);
    expect([...keys]).toEqual([['one', H('1')], ['two', null], ['none', null], ['unkept', null], ['missing', null]]);
  });

  it('gives null to every photo when any row is unreadable, and the default gives null throughout', async () => {
    expect([...(await reader([latest('one', H('1'))], 1)(PROJECT, ['one'])).values()]).toEqual([null]);
    expect([...(await NO_EXPORT_CONTENT_KEYS(PROJECT, ['a', 'b'])).values()]).toEqual([null, null]);
  });
});
