// @vitest-environment jsdom
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { contextNotesKey, readContextNotes } from '@/lib/automation/project/context/contextNotesStore';
import type { ContextNoteV1, ContextOutcomeKind } from '@/lib/automation/project/context/contextTypes';
import type { ProjectContextEvent } from '@/lib/automation/project/context/projectContext';
import { projectMethodJobs } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { PROJECT_METHOD_JOB_KIND } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { readProjectContextEvents } from '@/ui/projects/project-methods-lazy/projectContextSources';
import {
  ASK_EARLIER_MAX_JOBS, readAskProjectEarlierLine, useAskProjectEarlierChoices,
  type AskProjectEarlierReaders, type AskProjectEarlierSources,
} from './useAskProjectEarlierChoices';

const PROJECT = { id: 'p1', createdAt: 10, documents: [] } as unknown as LibraryProject;
const KEEP_LINE = 'Earlier in this project you chose Keep Size for 4 of 4 photos that needed you for size.';

/** A Method job of `look` created at `createdAt`, whose targets are `refs` (ordinal = index). */
const job = (id: string, createdAt: number, refs: readonly string[], look = 'look-1') => ({
  id, createdAt, updatedAt: createdAt,
  plan: { kind: PROJECT_METHOD_JOB_KIND, recipeId: look, target: { kind: 'project', projectId: PROJECT.id },
    projectMethod: { projectCreatedAt: PROJECT.createdAt, targets: refs.map(documentRefId => ({ documentRefId })) } },
}) as unknown as AutomationJobRecord;

const heldNote = (jobId: string, ordinal: number): ContextNoteV1 => ({
  jobId, ordinal, holdReason: 'source-enlargement-required', wouldApply: 'none',
  why: { sentence: '', evidence: { outcome: 'original', reason: 'source-enlargement-required', photos: 0, runs: 0 } },
});

const keepEvents = (): ProjectContextEvent[] => [0, 1, 2, 3].map(i => ({
  jobId: i % 2 ? 'job-old' : 'job-new', ordinal: i, reason: 'source-enlargement-required', outcome: 'keep-size' as ContextOutcomeKind, at: 100 + i,
}));

function fakeDatabase(jobs: readonly AutomationJobRecord[]) {
  const calls = { list: 0, listItems: 0, readMethodCandidate: 0 };
  const database: AskProjectEarlierReaders['database'] = {
    list: async () => { calls.list++; return { jobs: [...jobs], corruptCount: 0 }; },
    listItems: async () => { calls.listItems++; return { items: [] } as never; },
    readMethodCandidate: async () => { calls.readMethodCandidate++; return null; },
  };
  return { database, calls };
}

function sources(over: Partial<AskProjectEarlierReaders> & { jobs?: readonly AutomationJobRecord[]; notes?: readonly ContextNoteV1[] } = {}) {
  const { database, calls } = fakeDatabase(over.jobs ?? [job('job-old', 1, ['ref-a', 'ref-b']), job('job-new', 2, ['ref-x', 'ref-a'])]);
  const readEvents = vi.fn(async (_p: LibraryProject, _look: string, _deps: unknown) => keepEvents());
  const load = vi.fn(async (): Promise<AskProjectEarlierReaders> => ({
    database, projectMethodJobs,
    readNotes: () => ({ corrupt: false, jobs: [{ jobId: 'job-new', updatedAt: 1, notes: over.notes ?? [heldNote('job-new', 1)] }] }),
    readEvents,
    ...over,
  }));
  const value: AskProjectEarlierSources = {
    link: documentId => (documentId === 'doc-1' ? { projectId: PROJECT.id, refId: 'ref-a', projectCreatedAt: PROJECT.createdAt } : undefined),
    project: id => (id === PROJECT.id ? PROJECT : null),
    load,
    now: () => 1_000,
  };
  return { value, calls, load, readEvents };
}

beforeEach(() => { localStorage.clear(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); useEditorStore.setState({ document: null }); });

describe('readAskProjectEarlierLine', () => {
  it('reads the note from the newest run that included the photo and the decisions for that run Look', async () => {
    const s = sources();
    expect(await readAskProjectEarlierLine('doc-1', s.value)).toBe(KEEP_LINE);
    expect(s.readEvents).toHaveBeenCalledTimes(1);
    expect(s.readEvents.mock.calls[0]![1]).toBe('look-1');
  });

  it('gives null for a photo not opened from a project, without loading anything', async () => {
    const s = sources();
    expect(await readAskProjectEarlierLine('doc-other', s.value)).toBeNull();
    expect(s.load).not.toHaveBeenCalled();
  });

  it('gives null when the newest run that included the photo did not hold it', async () => {
    // The older run held ordinal 0 (ref-a), but the newest run that included ref-a has no note for it.
    const s = sources({ notes: [heldNote('job-new', 0)] });
    expect(await readAskProjectEarlierLine('doc-1', s.value)).toBeNull();
    expect(s.readEvents).not.toHaveBeenCalled();
  });

  it('gives null, not a throw, for corrupt notes, a failed history read or a failed load', async () => {
    expect(await readAskProjectEarlierLine('doc-1', sources({ readNotes: () => ({ corrupt: true, jobs: [] }) }).value)).toBeNull();
    expect(await readAskProjectEarlierLine('doc-1', sources({ readEvents: async () => { throw new Error('history'); } }).value)).toBeNull();
    const failing = { ...sources().value, load: async () => { throw new Error('import'); } };
    expect(await readAskProjectEarlierLine('doc-1', failing)).toBeNull();
  });

  it('reads corrupt notes from localStorage as null through the real store', async () => {
    localStorage.setItem(contextNotesKey(PROJECT.id, 'job-new'), '{not json');
    const s = sources({ readNotes: projectId => readContextNotes(projectId) });
    expect(readContextNotes(PROJECT.id).corrupt).toBe(true);
    expect(await readAskProjectEarlierLine('doc-1', s.value)).toBeNull();
  });

  it('reads at most five runs of a project with fifty, through the real history reader', async () => {
    const jobs = Array.from({ length: 50 }, (_, i) => job(`job-${i}`, i + 1, ['ref-a']));
    const s = sources({ jobs, notes: [], readEvents: readProjectContextEvents });
    // Note for the newest run (job-49, ordinal 0) so the history read is reached.
    const notes = { corrupt: false, jobs: [{ jobId: 'job-49', updatedAt: 1, notes: [heldNote('job-49', 0)] }] };
    const value = { ...s.value, load: async () => ({ ...(await s.value.load()), readNotes: () => notes }) };
    expect(await readAskProjectEarlierLine('doc-1', value)).toBeNull();
    expect(s.calls.listItems).toBe(ASK_EARLIER_MAX_JOBS);
  });

  it('stops when aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const s = sources();
    expect(await readAskProjectEarlierLine('doc-1', s.value, controller.signal)).toBeNull();
    expect(s.readEvents).not.toHaveBeenCalled();
  });
});

describe('useAskProjectEarlierChoices', () => {
  it('reads nothing until Ask has replied, then gives the line for the open photo, and sends nothing', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    useEditorStore.setState({ document: { id: 'doc-1' } as never });
    const s = sources();
    const { result, rerender } = renderHook(({ enabled }) => useAskProjectEarlierChoices(enabled, s.value), { initialProps: { enabled: false } });
    expect(result.current).toBeNull();
    expect(s.load).not.toHaveBeenCalled();
    rerender({ enabled: true });
    await waitFor(() => expect(result.current).toBe(KEEP_LINE));
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('drops the line on a photo change and aborts the read on unmount', async () => {
    useEditorStore.setState({ document: { id: 'doc-1' } as never });
    const s = sources();
    const { result, unmount } = renderHook(() => useAskProjectEarlierChoices(true, s.value));
    await waitFor(() => expect(result.current).toBe(KEEP_LINE));
    useEditorStore.setState({ document: { id: 'doc-other' } as never });
    await waitFor(() => expect(result.current).toBeNull());
    let signal: AbortSignal | undefined;
    s.readEvents.mockImplementation(async (_p, _l, deps) => { signal = (deps as { signal?: AbortSignal }).signal; return keepEvents(); });
    useEditorStore.setState({ document: { id: 'doc-1' } as never });
    await waitFor(() => expect(signal).toBeDefined());
    unmount();
    expect(signal!.aborted).toBe(true);
  });
});
