import { describe, expect, it, vi } from 'vitest';
import type { ContextNoteV1 } from '@/lib/automation/project/context/contextTypes';
import {
  contextNotesKey, MAX_CONTEXT_NOTE_JOBS, readContextNotes, recordContextNote,
} from '@/lib/automation/project/context/contextNotesStore';

function memoryStorage(seed: Record<string, string> = {}) {
  const map = new Map(Object.entries(seed));
  return {
    map,
    storage: {
      getItem: (k: string) => map.get(k) ?? null, setItem: vi.fn((k: string, v: string) => { map.set(k, v); }),
      removeItem: vi.fn((k: string) => { map.delete(k); }),
      get length() { return map.size; }, key: (i: number) => [...map.keys()][i] ?? null,
    },
  };
}

const note = (jobId: string, ordinal: number, over: Partial<ContextNoteV1> = {}): ContextNoteV1 => ({
  jobId, ordinal, holdReason: 'source-enlargement-required', wouldApply: 'keep-size',
  why: { sentence: 'Kept their size.', evidence: { outcome: 'keep-size', reason: 'source-enlargement-required', photos: 3, runs: 2 } },
  ...over,
});

describe('context notes store', () => {

  it('at the job cap a corrupt value is never the one dropped, and a refused write drops nothing', () => {
    const corrupt = { [contextNotesKey('p1', 'job-bad')]: 'not json' };
    const { storage, map } = memoryStorage({ ...corrupt });
    for (let j = 0; j < MAX_CONTEXT_NOTE_JOBS - 1; j++) expect(recordContextNote('p1', note(`job-${j}`, 0), 200 + j, () => storage)).toBe(true);
    expect(recordContextNote('p1', note('job-new', 0), 300, () => storage)).toBe(true);
    expect(map.get(contextNotesKey('p1', 'job-bad'))).toBe('not json');
    expect(map.has(contextNotesKey('p1', 'job-0'))).toBe(false);
    const before = new Map(map);
    storage.setItem.mockImplementationOnce(() => { throw new DOMException('full', 'QuotaExceededError'); });
    expect(recordContextNote('p1', note('job-later', 0), 301, () => storage)).toBe(false);
    expect(map).toEqual(before);
    // A drop that fails after the note is saved still reports the note saved.
    storage.removeItem.mockImplementationOnce(() => { throw new Error('denied'); });
    expect(recordContextNote('p1', note('job-later', 0), 302, () => storage)).toBe(true);
    expect(readContextNotes('p1', () => storage).jobs.map(entry => entry.jobId)).toContain('job-later');
    // Only corrupt values left to drop: the new job is refused and nothing is written or removed.
    const only = memoryStorage(Object.fromEntries(Array.from({ length: MAX_CONTEXT_NOTE_JOBS }, (_, j) => [contextNotesKey('p1', `bad-${j}`), 'x'])));
    expect(recordContextNote('p1', note('job-new', 0), 400, () => only.storage)).toBe(false);
    expect(only.map.size).toBe(MAX_CONTEXT_NOTE_JOBS);
  });

  it('writes nothing when storage is full or the note is malformed, and leaves every other key as it was', () => {
    const other = { 'gimpshop.projectMethodGroupDecisions:["p1",90]': '{"version":1,"records":[]}' };
    const { storage, map } = memoryStorage({ ...other });
    expect(recordContextNote('p1', note('job-a', 0), 10, () => storage)).toBe(true);
    const before = map.get(contextNotesKey('p1', 'job-a'));
    storage.setItem.mockImplementationOnce(() => { throw new DOMException('full', 'QuotaExceededError'); });
    expect(recordContextNote('p1', note('job-a', 1), 11, () => storage)).toBe(false);
    expect(map.get(contextNotesKey('p1', 'job-a'))).toBe(before);
    expect(recordContextNote('p1', { ...note('job-a', 2), holdReason: 'not-a-reason' as never }, 12, () => storage)).toBe(false);
    expect(recordContextNote('p1', note('job-a', 2), 12, () => { throw new Error('no storage'); })).toBe(false);
    for (const [key, value] of Object.entries(other)) expect(map.get(key)).toBe(value);
    expect(readContextNotes('p1', () => storage).jobs[0]!.notes.map(n => n.ordinal)).toEqual([0]);
  });

  it('fix 3: reports a malformed or foreign value as corrupt and never writes over it', () => {
    const valid = (notes: unknown[], jobId = 'job-1') => JSON.stringify({ version: 1, jobId, updatedAt: 1, notes });
    for (const raw of ['not json', '{"version":2,"jobId":"job-1","updatedAt":1,"notes":[]}', valid([{ bad: 1 }]),
      valid([note('job-1', 0), { ...note('job-1', 1), holdReason: 'x' }]), valid([note('job-1', 0), note('job-1', 0)]), valid([], 'job-9')]) {
      const { storage, map } = memoryStorage({ [contextNotesKey('p1', 'job-1')]: raw });
      expect(readContextNotes('p1', () => storage)).toEqual({ corrupt: true, jobs: [] });
      expect(recordContextNote('p1', note('job-1', 1), 5, () => storage)).toBe(false);
      expect(map.get(contextNotesKey('p1', 'job-1'))).toBe(raw);
      // Another job writes its own key; the corrupt one stays byte for byte and is still reported.
      expect(recordContextNote('p1', note('job-2', 0), 6, () => storage)).toBe(true);
      expect(map.get(contextNotesKey('p1', 'job-1'))).toBe(raw);
      const read = readContextNotes('p1', () => storage);
      expect(read.corrupt).toBe(true);
      expect(read.jobs.map(entry => entry.jobId)).toEqual(['job-2']);
    }
    const { storage } = memoryStorage({ [contextNotesKey('p1', 'job-1')]: valid([note('job-1', 0)]) });
    expect(readContextNotes('p1', () => storage)).toEqual({ corrupt: false, jobs: [{ jobId: 'job-1', updatedAt: 1, notes: [note('job-1', 0)] }] });
    expect(readContextNotes('none', () => memoryStorage().storage)).toEqual({ corrupt: false, jobs: [] });
  });

  it('fix round 2: two tabs writing different jobs at once both keep their notes', () => {
    const { storage } = memoryStorage();
    let interleaved = false;
    // Tab A reads; before it writes, tab B commits its own job's note (the reviewer's interleaving).
    const tabA = { ...storage, get length() { return storage.length; }, getItem: (k: string) => {
      const value = storage.getItem(k);
      if (!interleaved) {
        interleaved = true;
        expect(recordContextNote('p1', note('job-b', 0), 20, () => storage)).toBe(true);
      }
      return value;
    } };
    expect(recordContextNote('p1', note('job-a', 0), 21, () => tabA)).toBe(true);
    expect(interleaved).toBe(true);
    expect(readContextNotes('p1', () => storage).jobs.map(entry => entry.jobId).sort()).toEqual(['job-a', 'job-b']);
  });
});
