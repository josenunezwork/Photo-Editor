import { describe, expect, it, vi } from 'vitest';
import type { ContextNoteV1 } from '@/lib/automation/project/context/contextTypes';
import {
  contextNotesKey, MAX_CONTEXT_NOTE_JOBS, MAX_CONTEXT_NOTES_PER_JOB, readContextNotes, recordContextNote,
} from '@/lib/automation/project/context/contextNotesStore';
import type { AutomationJobItem, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { ProjectMethodCandidateRecord } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { LibraryProject } from '@/lib/library/types';
import { createProjectMethodContextShadow, type ProjectMethodContextShadowDeps } from './AutomationJobCoordinatorProvider';

const project = { id: 'p1', name: 'Photos', createdAt: 90, updatedAt: 90, documents: [] } as unknown as LibraryProject;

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

const job = (id: string, recipeId: string): AutomationJobRecord => ({ id, plan: { kind: 'project-method-v1', recipeId,
  target: { kind: 'project', projectId: project.id }, projectMethod: { projectCreatedAt: project.createdAt } } }) as unknown as AutomationJobRecord;
const ready = (jobId: string, ordinal: number, endedAt: number) => ({ jobId, ordinal, documentRefId: `d${ordinal}`, status: 'succeeded',
  startedAt: 1, endedAt, exportCount: 0, skipReason: null,
  methodResult: { candidateId: `method:${jobId}:${ordinal}`, payloadDigest: 'd', storageBytes: 1, executionJson: '{}' } }) as unknown as AutomationJobItem;

/** Look A: Keep Size on 3 photos over 2 runs. Look B: Smaller Result on 3 photos over 2 runs. */
function database(): ProjectMethodContextShadowDeps['database'] {
  const items: Record<string, AutomationJobItem[]> = {
    a1: [ready('a1', 0, 10), ready('a1', 1, 11)], a2: [ready('a2', 0, 12)],
    b1: [ready('b1', 0, 20), ready('b1', 1, 21)], b2: [ready('b2', 0, 22)],
  };
  const override = (jobId: string) => (jobId.startsWith('a') ? 'keep-size' : 'smaller-result');
  return {
    list: async () => ({ jobs: [job('a1', 'look-a'), job('a2', 'look-a'), job('b1', 'look-b'), job('b2', 'look-b')], corruptCount: 0 }),
    listItems: async (jobId: string) => ({ items: items[jobId] ?? [], corruptCount: 0 }),
    readMethodCandidate: async (jobId: string) => ({ reviewOverride: override(jobId), receipt: {} }) as unknown as ProjectMethodCandidateRecord,
  } as unknown as ProjectMethodContextShadowDeps['database'];
}

describe('createProjectMethodContextShadow', () => {
  it('passes adjustments only for the run\'s own Look', async () => {
    const shadow = createProjectMethodContextShadow({ loadProject: async () => project, database: database(), now: () => 1_000,
      recordNote: () => true });
    const a = await shadow({ projectId: 'p1', lookId: 'look-a', jobId: 'run-new' });
    const b = await shadow({ projectId: 'p1', lookId: 'look-b', jobId: 'run-new' });
    const c = await shadow({ projectId: 'p1', lookId: 'look-c', jobId: 'run-new' });
    expect(a!.adjustments.map(x => [x.reason, x.kind, x.override])).toEqual([['source-enlargement-required', 'relax', 'keep-size']]);
    expect(b!.adjustments.map(x => [x.reason, x.kind, x.override])).toEqual([['source-enlargement-required', 'relax', 'smaller-result']]);
    expect(c!.adjustments).toEqual([]);
  });

  it('reads with the run\'s Look, records only this run\'s notes, and gives nothing for a missing project', async () => {
    const readEvents = vi.fn(async () => []);
    const recordNote = vi.fn(() => true);
    const shadow = createProjectMethodContextShadow({ loadProject: async id => (id === 'p1' ? project : null), database: database(),
      readEvents, recordNote, now: () => 7 });
    const run = await shadow({ projectId: 'p1', lookId: 'look-a', jobId: 'run-1' });
    expect(readEvents).toHaveBeenCalledWith(project, 'look-a', { database: expect.any(Object) });
    run!.recordContextNote(note('run-1', 0));
    run!.recordContextNote(note('another-run', 0));
    expect(recordNote.mock.calls).toEqual([['p1', note('run-1', 0), 7]]);
    expect(await shadow({ projectId: 'gone', lookId: 'look-a', jobId: 'run-1' })).toBeNull();
  });
});

describe('context notes store', () => {
  it('keeps at most 500 notes per job; replaces a resumed photo\'s note', () => {
    const { storage } = memoryStorage();
    for (let i = 0; i < MAX_CONTEXT_NOTES_PER_JOB + 20; i++) recordContextNote('p1', note('job-0', i), 100, () => storage);
    expect(recordContextNote('p1', note('job-0', 3, { wouldApply: 'none' }), 101, () => storage)).toBe(true);
    const { jobs } = readContextNotes('p1', () => storage);
    expect(jobs[0]!.notes).toHaveLength(MAX_CONTEXT_NOTES_PER_JOB);
    expect(jobs[0]!.notes[3]!.wouldApply).toBe('none');
  });

  it('a project at the job cap keeps the newest runs: a new job drops the least recently written one', () => {
    const { storage, map } = memoryStorage();
    for (let j = 0; j < MAX_CONTEXT_NOTE_JOBS; j++) expect(recordContextNote('p1', note(`job-${j}`, 0), 200 + j, () => storage)).toBe(true);
    // The 6th run is recorded, and the oldest run's notes make room for it.
    expect(recordContextNote('p1', note('job-5', 0), 300, () => storage)).toBe(true);
    expect(map.has(contextNotesKey('p1', 'job-0'))).toBe(false);
    expect(readContextNotes('p1', () => storage).jobs.map(entry => entry.jobId)).toEqual(['job-5', 'job-4', 'job-3', 'job-2', 'job-1']);
    // A job already kept takes notes without dropping anything, and moves up: the next new job drops job-2, not job-1.
    expect(recordContextNote('p1', note('job-1', 1), 301, () => storage)).toBe(true);
    expect(readContextNotes('p1', () => storage).jobs).toHaveLength(MAX_CONTEXT_NOTE_JOBS);
    expect(recordContextNote('p1', note('job-6', 0), 302, () => storage)).toBe(true);
    expect(readContextNotes('p1', () => storage).jobs.map(entry => entry.jobId)).toEqual(['job-6', 'job-1', 'job-5', 'job-4', 'job-3']);
    // Another project is neither counted against this one nor touched by it.
    expect(recordContextNote('p10', note('job-new', 0), 303, () => storage)).toBe(true);
    expect(readContextNotes('p1', () => storage).jobs).toHaveLength(MAX_CONTEXT_NOTE_JOBS);
    expect(readContextNotes('p10', () => storage).jobs.map(entry => entry.jobId)).toEqual(['job-new']);
    expect(map.get(contextNotesKey('p1', 'job-1'))!.length).toBeLessThan(200_000);
  });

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
