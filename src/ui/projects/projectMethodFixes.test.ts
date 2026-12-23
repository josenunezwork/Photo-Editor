// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { validFixedPhotoIds } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { LibraryDocumentRef } from '@/lib/library/types';
import {
  MAX_PROJECT_METHOD_FIXES, MAX_PROJECT_METHOD_FIXES_CHARS,
  loadFixes, parseProjectMethodFixes, subscribeFixes,
} from './projectMethodFixes';
import { recordFix, recordFixesReplacing, clearFix, clearFixes } from './projectMethodFixRecords';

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

function photo(id: string, tileDocumentId: string, versions = 1): LibraryDocumentRef {
  return {
    id, title: id, addedAt: 1, width: 10, height: 10, revisionAtAdd: 1,
    source: { kind: 'snapshot', tileDocumentId },
    versions: Array.from({ length: versions }, (_, index) => ({
      id: `${id}-v${index}`, tileDocumentId: `${id}-old-${index}`, savedAt: 2, estimatedBytes: 8, revisionAtSave: 1,
    })),
  } as unknown as LibraryDocumentRef;
}

function savedFix(overrides: Record<string, unknown> = {}) {
  return {
    jobId: 'job', ordinal: 0, documentRefId: 'a', kind: 'by-hand', recordedHead: runHead,
    fixedHead: { tileDocumentId: 'fixed-head', revisionAtAdd: 1, versionCount: 1 }, decidedAt: 5, ...overrides,
  };
}

describe('project method fix ledger', () => {
  it('round trips a fix, reads its fixed head from the photo, and clears it', () => {
    const storage = fixStorage();
    const edited = photo('a', 'fixed-head');
    expect(loadFixes(project, storage)).toEqual({ ok: true, fixes: [] });
    expect(recordFix(project, { jobId: 'job', ordinal: 0, kind: 'by-hand', recordedHead: runHead }, edited, storage, 5)).toBe(true);
    expect(loadFixes(project, storage)).toEqual({ ok: true, fixes: [savedFix()] });
    expect(JSON.parse(storage.values.get(key)!)).toEqual({ v: 1, fixes: [savedFix()] });
    // A later fix of the same result replaces the earlier record.
    expect(recordFix(project, { jobId: 'job', ordinal: 0, kind: 'ask', recordedHead: runHead }, edited, storage, 6)).toBe(true);
    expect(loadFixes(project, storage)).toEqual({ ok: true, fixes: [savedFix({ kind: 'ask', decidedAt: 6 })] });
    storage.setItem.mockClear();
    expect(clearFix(project, 'job', 1, storage)).toBe(true);
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(clearFix(project, 'job', 0, storage)).toBe(true);
    expect(loadFixes(project, storage)).toEqual({ ok: true, fixes: [] });
  });

  it('hands back the record a write replaced, and an undo of that write restores exactly it', () => {
    const storage = fixStorage();
    const held = photo('a', 'run-head', 0);
    const other = photo('b', 'other-head');
    expect(recordFix(project, { jobId: 'job', ordinal: 1, kind: 'original', recordedHead: runHead }, other, storage, 3)).toBe(true);
    expect(recordFix(project, { jobId: 'job', ordinal: 0, kind: 'left-out', recordedHead: runHead }, held, storage, 4)).toBe(true);
    const before = storage.values.get(key)!;
    const leftOut = savedFix({ kind: 'left-out', fixedHead: runHead, decidedAt: 4 });

    const written = recordFixesReplacing(project, [{ fix: { jobId: 'job', ordinal: 0, kind: 'ask', recordedHead: runHead },
      photo: photo('a', 'kept-head') }], storage, 7);
    expect(written).toEqual({ records: [savedFix({ kind: 'ask', fixedHead: { tileDocumentId: 'kept-head', revisionAtAdd: 1, versionCount: 1 }, decidedAt: 7 })],
      replaced: [leftOut] });
    // A first record of a result replaces nothing.
    expect(recordFixesReplacing(project, [{ fix: { jobId: 'job', ordinal: 2, kind: 'ask', recordedHead: runHead }, photo: photo('c', 'c-head') }],
      storage, 7)?.replaced).toEqual([]);
    expect(clearFix(project, 'job', 2, storage)).toBe(true);

    expect(clearFixes(project, 'job', [{ ordinal: 0, kind: 'ask', decidedAt: 7, restore: written!.replaced[0]! }], storage)).toBe(true);
    // The saved ledger is what it was before the replaced write: the same records, in the same order.
    expect(JSON.parse(storage.values.get(key)!)).toEqual(JSON.parse(before));
    const restored = loadFixes(project, storage);
    expect(validFixedPhotoIds([held, other], restored.ok ? restored.fixes : [], ['left-out'])).toEqual(new Set(['a']));
  });

  it('restores nothing when the record to undo is no longer the saved one, and refuses a record of another result', () => {
    const storage = fixStorage();
    const held = photo('a', 'run-head', 0);
    recordFix(project, { jobId: 'job', ordinal: 0, kind: 'left-out', recordedHead: runHead }, held, storage, 4);
    const written = recordFixesReplacing(project, [{ fix: { jobId: 'job', ordinal: 0, kind: 'ask', recordedHead: runHead },
      photo: photo('a', 'kept-head') }], storage, 7)!;
    const restore = written.replaced[0]!;
    // The person decided again after the write being undone: that decision stays and the older one does not return.
    recordFix(project, { jobId: 'job', ordinal: 0, kind: 'original', recordedHead: runHead }, held, storage, 9);
    storage.setItem.mockClear();
    expect(clearFixes(project, 'job', [{ ordinal: 0, kind: 'ask', decidedAt: 7, restore }], storage)).toBe(true);
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(loadFixes(project, storage)).toEqual({ ok: true, fixes: [savedFix({ kind: 'original', fixedHead: runHead, decidedAt: 9 })] });
    // A record cleared since is not brought back either.
    clearFix(project, 'job', 0, storage);
    expect(clearFixes(project, 'job', [{ ordinal: 0, kind: 'ask', decidedAt: 7, restore }], storage)).toBe(true);
    expect(loadFixes(project, storage)).toEqual({ ok: true, fixes: [] });
    // `restore` may only fill the slot it is cleared from, and must be a valid record.
    recordFix(project, { jobId: 'job', ordinal: 0, kind: 'ask', recordedHead: runHead }, held, storage, 11);
    storage.setItem.mockClear();
    expect(clearFixes(project, 'job', [{ ordinal: 0, restore: { ...restore, ordinal: 1 } }], storage)).toBe(false);
    expect(clearFixes(project, 'job', [{ ordinal: 0, restore: { ...restore, jobId: 'other' } }], storage)).toBe(false);
    expect(clearFixes(project, 'job', [{ ordinal: 0, restore: { ...restore, extra: 1 } as never }], storage)).toBe(false);
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it('an undo of a write at the bound puts back the records it dropped only while the ledger is unchanged since', () => {
    const storage = fixStorage();
    const old = (ordinal: number) => ({ jobId: 'old', ordinal, documentRefId: 'o', kind: 'original' as const, recordedHead: runHead, fixedHead: runHead, decidedAt: ordinal });
    const full = JSON.stringify({ v: 1, fixes: Array.from({ length: MAX_PROJECT_METHOD_FIXES }, (_, ordinal) => old(ordinal)) });
    storage.values.set(key, full);
    const write = () => recordFixesReplacing(project, [{ fix: { jobId: 'job', ordinal: 0, kind: 'ask', recordedHead: runHead }, photo: photo('a', 'kept-head') }], storage, 7)!;
    const written = write();
    expect(written.evicted).toEqual({ records: [old(0)], order: expect.any(Array), savedAs: storage.values.get(key) });
    expect(clearFixes(project, 'job', [{ ordinal: 0, kind: 'ask', decidedAt: 7 }], storage, written.evicted)).toBe(true);
    expect(storage.values.get(key)).toBe(full);
    // A write since (here a clear and a new record elsewhere) means an empty slot may be a person's clear: nothing returns.
    const again = write();
    recordFix(project, { jobId: 'job', ordinal: 5, kind: 'by-hand', recordedHead: runHead }, photo('b', 'b-head'), storage, 8);
    expect(clearFixes(project, 'job', [{ ordinal: 0, kind: 'ask', decidedAt: 7 }], storage, again.evicted)).toBe(true);
    const after = loadFixes(project, storage);
    expect(after.ok && after.fixes.map(fix => [fix.jobId, fix.ordinal])[0]).toEqual(['old', 2]);
    expect(after.ok && after.fixes).toHaveLength(MAX_PROJECT_METHOD_FIXES - 1);
    // A write with room drops nothing and carries no eviction.
    expect(recordFixesReplacing(project, [{ fix: { jobId: 'job', ordinal: 9, kind: 'ask', recordedHead: runHead }, photo: photo('c', 'c-head') }], storage, 9)?.evicted).toBeUndefined();
  });

  it('stores only opaque ids, heads and a time', () => {
    const storage = fixStorage();
    const edited = { ...photo('a', 'fixed-head'), title: 'Private title', product: { sku: 'X1' } } as unknown as LibraryDocumentRef;
    recordFix(project, { jobId: 'job', ordinal: 0, kind: 'by-hand', recordedHead: runHead }, edited, storage, 5);
    const saved = storage.values.get(key)!;
    expect(saved).not.toContain('Private title');
    expect(saved).not.toContain('X1');
    expect(Object.keys(JSON.parse(saved).fixes[0]).sort())
      .toEqual(['decidedAt', 'documentRefId', 'fixedHead', 'jobId', 'kind', 'ordinal', 'recordedHead']);
  });

  it('notifies subscribers on change only', () => {
    const storage = fixStorage();
    const listener = vi.fn();
    const stop = subscribeFixes(listener);
    recordFix(project, { jobId: 'job', ordinal: 0, kind: 'by-hand', recordedHead: runHead }, photo('a', 'h'), storage);
    expect(listener).toHaveBeenCalledTimes(1);
    clearFix(project, 'job', 3, storage);
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    clearFix(project, 'job', 0, storage);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('refuses a placeholder photo or an invalid record without writing', () => {
    const storage = fixStorage();
    const placeholder = { ...photo('a', 'h'), source: { kind: 'placeholder', reason: 'remote-pending' } } as unknown as LibraryDocumentRef;
    expect(recordFix(project, { jobId: 'job', ordinal: 0, kind: 'by-hand', recordedHead: runHead }, placeholder, storage)).toBe(false);
    expect(recordFix(project, { jobId: '', ordinal: 0, kind: 'by-hand', recordedHead: runHead }, photo('a', 'h'), storage)).toBe(false);
    expect(recordFix(project, { jobId: 'job', ordinal: -1, kind: 'by-hand', recordedHead: runHead }, photo('a', 'h'), storage)).toBe(false);
    expect(recordFix(project, { jobId: 'job', ordinal: 0, kind: 'kept' as never, recordedHead: runHead }, photo('a', 'h'), storage)).toBe(false);
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it.each([
    ['not JSON', '{'],
    ['wrong version', JSON.stringify({ v: 2, fixes: [] })],
    ['extra envelope key', JSON.stringify({ v: 1, fixes: [], more: 1 })],
    ['fixes not a list', JSON.stringify({ v: 1, fixes: {} })],
    ['unknown kind', JSON.stringify({ v: 1, fixes: [savedFix({ kind: 'kept' })] })],
    ['extra record key', JSON.stringify({ v: 1, fixes: [{ ...savedFix(), path: '/Users/person/photo.jpg' }] })],
    ['missing record key', JSON.stringify({ v: 1, fixes: [{ ...savedFix(), decidedAt: undefined }] })],
    ['bad head', JSON.stringify({ v: 1, fixes: [savedFix({ fixedHead: { tileDocumentId: 'h', revisionAtAdd: 1 } })] })],
    ['negative ordinal', JSON.stringify({ v: 1, fixes: [savedFix({ ordinal: -1 })] })],
    ['overlong id', JSON.stringify({ v: 1, fixes: [savedFix({ documentRefId: 'x'.repeat(257) })] })],
    ['duplicate result', JSON.stringify({ v: 1, fixes: [savedFix(), savedFix({ documentRefId: 'b' })] })],
    ['too many records', JSON.stringify({ v: 1, fixes: Array.from({ length: MAX_PROJECT_METHOD_FIXES + 1 }, (_, ordinal) => savedFix({ ordinal })) })],
    ['oversized envelope', `${JSON.stringify({ v: 1, fixes: [] })}${' '.repeat(MAX_PROJECT_METHOD_FIXES_CHARS)}`],
  ])('fails closed on a malformed envelope (%s) without throwing or overwriting it', (_name, saved) => {
    const storage = fixStorage();
    storage.values.set(key, saved);
    expect(() => parseProjectMethodFixes(saved)).toThrow();
    expect(loadFixes(project, storage)).toEqual({ ok: false });
    expect(recordFix(project, { jobId: 'job', ordinal: 9, kind: 'by-hand', recordedHead: runHead }, photo('a', 'h'), storage)).toBe(false);
    expect(clearFix(project, 'job', 0, storage)).toBe(false);
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(storage.values.get(key)).toBe(saved);
  });

  it('keeps the most recent records within the bound', () => {
    const storage = fixStorage();
    storage.values.set(key, JSON.stringify({ v: 1, fixes: Array.from({ length: MAX_PROJECT_METHOD_FIXES }, (_, ordinal) => savedFix({ ordinal })) }));
    expect(recordFix(project, { jobId: 'job', ordinal: MAX_PROJECT_METHOD_FIXES, kind: 'by-hand', recordedHead: runHead }, photo('a', 'h'), storage)).toBe(true);
    const loaded = loadFixes(project, storage);
    expect(loaded.ok && loaded.fixes.length).toBe(MAX_PROJECT_METHOD_FIXES);
    expect(loaded.ok && loaded.fixes[0]!.ordinal).toBe(1);
    expect(loaded.ok && loaded.fixes.at(-1)!.ordinal).toBe(MAX_PROJECT_METHOD_FIXES);
    expect(storage.values.get(key)!.length).toBeLessThanOrEqual(MAX_PROJECT_METHOD_FIXES_CHARS);
  });

  it('treats a fix as valid only while the photo keeps the fixed head', () => {
    const storage = fixStorage();
    const edited = photo('a', 'fixed-head');
    recordFix(project, { jobId: 'job', ordinal: 0, kind: 'by-hand', recordedHead: runHead }, edited, storage);
    const loaded = loadFixes(project, storage);
    const fixes = loaded.ok ? loaded.fixes : [];
    expect(validFixedPhotoIds([edited, photo('b', 'x')], fixes)).toEqual(new Set(['a']));
    expect(validFixedPhotoIds([photo('a', 'edited-again')], fixes)).toEqual(new Set());
    expect(validFixedPhotoIds([photo('a', 'fixed-head', 2)], fixes)).toEqual(new Set());
    expect(validFixedPhotoIds([{ ...edited, revisionAtAdd: 2 } as LibraryDocumentRef], fixes)).toEqual(new Set());
    expect(validFixedPhotoIds([], fixes)).toEqual(new Set());
  });

  it('keeps projects apart', () => {
    const storage = fixStorage();
    recordFix(project, { jobId: 'job', ordinal: 0, kind: 'by-hand', recordedHead: runHead }, photo('a', 'h'), storage);
    expect(loadFixes({ id: 'p', createdAt: 11 }, storage)).toEqual({ ok: true, fixes: [] });
    expect(loadFixes({ id: '', createdAt: 10 }, storage)).toEqual({ ok: false });
  });
});
