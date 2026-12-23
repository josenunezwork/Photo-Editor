// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import type { LibraryDocumentRef } from '@/lib/library/types';
import {
  MAX_PROJECT_METHOD_FIXES, MAX_PROJECT_METHOD_FIXES_CHARS,
  loadFixes, subscribeFixes,
} from './projectMethodFixes';
import { captureGroupDecision, createProjectMethodGroupDecisions } from './project-methods-lazy/projectMethodGroupDecisions';
import { recordFix, recordFixes, clearFix, clearFixes } from './projectMethodFixRecords';

const project = { id: 'p', createdAt: 10 };
const key = 'gimpshop.projectMethodFixes.v1:p:10';
const runHead = { tileDocumentId: 'run-head', revisionAtAdd: 1, versionCount: 0 };

function fixStorage() {
  const values = new Map<string, string>();
  return {
    values,
    getItem: vi.fn((name: string) => values.get(name) ?? null),
    setItem: vi.fn((name: string, value: string) => { values.set(name, value); }),
  };
}

function photo(id: string, placeholder = false): LibraryDocumentRef {
  return {
    id, title: id, addedAt: 1, width: 10, height: 10, revisionAtAdd: 1,
    source: placeholder ? { kind: 'placeholder' } : { kind: 'snapshot', tileDocumentId: `t-${id}` },
    versions: [],
  } as unknown as LibraryDocumentRef;
}

const entry = (ordinal: number, kind: 'original' | 'left-out' | 'by-hand' = 'original', jobId = 'job') =>
  ({ fix: { jobId, ordinal, kind, recordedHead: runHead }, photo: photo(`d${ordinal}`) });

describe('recordFixes: several fixes in one ledger write', () => {
  it('writes 37 records with one setItem and one listener call, and returns what it wrote', () => {
    const storage = fixStorage();
    const listener = vi.fn();
    const stop = subscribeFixes(listener);
    const written = recordFixes(project, Array.from({ length: 37 }, (_, ordinal) => entry(ordinal)), storage, 7);
    stop();
    expect(storage.setItem).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(written?.map(fix => [fix.ordinal, fix.kind, fix.decidedAt])).toEqual(Array.from({ length: 37 }, (_, ordinal) => [ordinal, 'original', 7]));
    const read = loadFixes(project, storage);
    expect(read.ok && read.fixes).toEqual(written);
  });

  it('writes nothing when one entry cannot be recorded (no saved head, bad ordinal)', () => {
    for (const bad of [{ ...entry(5), photo: photo('d5', true) }, { ...entry(5), fix: { ...entry(5).fix, ordinal: -1 } }]) {
      const storage = fixStorage();
      storage.values.set(key, JSON.stringify({ v: 1, fixes: [] }));
      const before = storage.values.get(key);
      const listener = vi.fn();
      const stop = subscribeFixes(listener);
      expect(recordFixes(project, [entry(0), entry(1), bad, entry(2)], storage, 7)).toBeNull();
      stop();
      expect(storage.setItem).not.toHaveBeenCalled();
      expect(listener).not.toHaveBeenCalled();
      expect(storage.values.get(key)).toBe(before);
    }
  });

  it('replaces by (job, ordinal) like recordFix, and an empty list writes nothing', () => {
    const storage = fixStorage();
    expect(recordFix(project, entry(1, 'by-hand').fix, photo('d1'), storage, 3)).toBe(true);
    expect(recordFix(project, entry(1, 'by-hand', 'other').fix, photo('d1'), storage, 3)).toBe(true);
    expect(recordFixes(project, [entry(0), entry(1)], storage, 4)).toHaveLength(2);
    const read = loadFixes(project, storage);
    expect(read.ok && read.fixes.map(fix => [fix.jobId, fix.ordinal, fix.kind])).toEqual([['other', 1, 'by-hand'], ['job', 0, 'original'], ['job', 1, 'original']]);
    storage.setItem.mockClear();
    expect(recordFixes(project, [], storage)).toEqual([]);
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it('keeps the count bound and drops the oldest records first', () => {
    const storage = fixStorage();
    const old = Array.from({ length: MAX_PROJECT_METHOD_FIXES }, (_, ordinal) => entry(ordinal, 'by-hand', 'old'));
    expect(recordFixes(project, old, storage, 1)).toHaveLength(MAX_PROJECT_METHOD_FIXES);
    expect(recordFixes(project, Array.from({ length: 5 }, (_, ordinal) => entry(ordinal)), storage, 2)).toHaveLength(5);
    const read = loadFixes(project, storage);
    if (!read.ok) throw new Error('unreadable');
    expect(read.fixes).toHaveLength(MAX_PROJECT_METHOD_FIXES);
    expect(read.fixes.slice(0, 2).map(fix => [fix.jobId, fix.ordinal])).toEqual([['old', 5], ['old', 6]]);
    expect(read.fixes.slice(-5).map(fix => [fix.jobId, fix.ordinal])).toEqual([['job', 0], ['job', 1], ['job', 2], ['job', 3], ['job', 4]]);
  });

  it('drops an answer that has a delivery decision before one that is saved nowhere else, like a Ready card’s', () => {
    localStorage.clear();
    const store = createProjectMethodGroupDecisions(project);
    const recordedHead = { headTileDocumentId: runHead.tileDocumentId, revisionAtAdd: 1, versionCount: 0 };
    const rows = Array.from({ length: MAX_PROJECT_METHOD_FIXES - 1 }, (_, index) => index + 1);
    recordFixes(project, [entry(0, 'left-out', 'run')], undefined, 1);
    recordFixes(project, rows.map(ordinal => entry(ordinal, 'original', 'run')), undefined, 2);
    store.setGroupDecision(captureGroupDecision('run', 'unknown', 'original', rows.map(ordinal => ({ ordinal, documentRefId: `d${ordinal}`, recordedHead }))));
    recordFixes(project, [entry(0), entry(1)], undefined, 3);
    const read = loadFixes(project);
    if (!read.ok) throw new Error('unreadable');
    expect(read.fixes).toHaveLength(MAX_PROJECT_METHOD_FIXES);
    expect(read.fixes.slice(0, 2).map(fix => [fix.jobId, fix.ordinal])).toEqual([['run', 0], ['run', 3]]);
  });

  it('keeps the size bound by dropping the oldest records first', () => {
    const storage = fixStorage();
    const pad = (text: string) => text.padEnd(250, 'x');
    const big = (ordinal: number, jobId: string) => ({ fix: { jobId, ordinal, kind: 'original' as const, recordedHead: { ...runHead, tileDocumentId: pad('run') } }, photo: photo(pad(`d${ordinal}-`)) });
    expect(recordFixes(project, Array.from({ length: 990 }, (_, ordinal) => big(ordinal, pad('old'))), storage, 1)).not.toBeNull();
    expect(recordFixes(project, Array.from({ length: 10 }, (_, ordinal) => big(ordinal, 'job')), storage, 2)).not.toBeNull();
    expect(storage.values.get(key)!.length).toBeLessThanOrEqual(MAX_PROJECT_METHOD_FIXES_CHARS);
    const read = loadFixes(project, storage);
    if (!read.ok) throw new Error('unreadable');
    expect(read.fixes.length).toBeLessThan(1000);
    expect(read.fixes.filter(fix => fix.jobId === 'job').map(fix => fix.ordinal)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    // The ones dropped are the oldest: what is left of the old job is its newest tail.
    const old = read.fixes.filter(fix => fix.jobId !== 'job').map(fix => fix.ordinal);
    expect(old[old.length - 1]).toBe(989);
    expect(old[0]).toBeGreaterThan(0);
    expect(old).toEqual(Array.from({ length: old.length }, (_, index) => old[0]! + index));
  });
});

describe('clearFixes: several clears in one ledger write', () => {
  it('clears only records that still have the given kind and time, in one write, and leaves other jobs alone', () => {
    const storage = fixStorage();
    const written = recordFixes(project, [entry(0), entry(1), entry(2)], storage, 7)!;
    expect(recordFix(project, entry(1, 'by-hand').fix, photo('d1'), storage, 8)).toBe(true);
    expect(recordFix(project, entry(0, 'original', 'other').fix, photo('d0'), storage, 7)).toBe(true);
    const before = storage.values.get(key);
    storage.setItem.mockClear();
    const listener = vi.fn();
    const stop = subscribeFixes(listener);
    expect(clearFixes(project, 'job', written.map(({ ordinal, kind, decidedAt }) => ({ ordinal, kind, decidedAt })), storage)).toBe(true);
    stop();
    expect(storage.setItem).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledTimes(1);
    const read = loadFixes(project, storage);
    expect(read.ok && read.fixes.map(fix => [fix.jobId, fix.ordinal, fix.kind])).toEqual([['job', 1, 'by-hand'], ['other', 0, 'original']]);
    expect(before).not.toBe(storage.values.get(key));
  });

  it('a match without kind or time clears whatever is there, like clearFix; nothing to clear writes nothing', () => {
    const storage = fixStorage();
    recordFixes(project, [entry(0), entry(1)], storage, 7);
    expect(clearFixes(project, 'job', [{ ordinal: 0 }, { ordinal: 1, decidedAt: 99 }], storage)).toBe(true);
    const read = loadFixes(project, storage);
    expect(read.ok && read.fixes.map(fix => fix.ordinal)).toEqual([1]);
    storage.setItem.mockClear();
    expect(clearFixes(project, 'job', [{ ordinal: 5 }], storage)).toBe(true);
    expect(clearFix(project, 'job', 5, storage)).toBe(true);
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(clearFixes(project, 'job', [{ ordinal: -1 }], storage)).toBe(false);
    expect(clearFixes(project, '', [{ ordinal: 0 }], storage)).toBe(false);
  });
});
