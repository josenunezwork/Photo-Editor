// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';

import {
  discardProjectNotesDraft,
  editProjectNotesDraft,
  flushProjectNotesDraft,
  getProjectNotesDraft,
  retryProjectNotesDraft,
} from './projectNotesDraftSession';

const projectId = 'notes-session-project';
const originalProjects = useLibraryStore.getState().projects;

function seedProject(notes = ''): void {
  const project: LibraryProject = {
    id: projectId,
    name: 'Draft project',
    createdAt: 1,
    updatedAt: 1,
    documents: [],
    notes,
  };
  useLibraryStore.setState({ projects: [project] });
}

function persistNotes(notes: string): void {
  useLibraryStore.setState((state) => ({
    projects: state.projects.map((project) => project.id === projectId ? { ...project, notes } : project),
  }));
}

function deferred() {
  let resolve!: () => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<void>((settle, fail) => {
    resolve = settle;
    reject = fail;
  });
  return { promise, resolve, reject };
}

afterEach(() => {
  discardProjectNotesDraft(projectId);
  useLibraryStore.setState({ projects: originalProjects });
});

describe('project notes tab-session draft', () => {
  it('keeps a rejected draft through cleanup and retries only on an explicit action', async () => {
    seedProject('stored');
    const save = vi.fn()
      .mockRejectedValueOnce(new Error('Storage is unavailable.'))
      .mockImplementationOnce(async (_id: string, notes: string) => { persistNotes(notes); });
    const reportFailure = vi.fn();

    editProjectNotesDraft(projectId, 'unsaved', save, reportFailure);
    flushProjectNotesDraft(projectId);
    await vi.waitFor(() => expect(getProjectNotesDraft(projectId)?.status).toBe('failed'));
    expect(getProjectNotesDraft(projectId)?.notes).toBe('unsaved');
    expect(reportFailure).toHaveBeenCalledTimes(1);

    flushProjectNotesDraft(projectId);
    expect(save).toHaveBeenCalledTimes(1);
    retryProjectNotesDraft(projectId, save, reportFailure);
    await vi.waitFor(() => expect(getProjectNotesDraft(projectId)).toBeNull());
    expect(save).toHaveBeenNthCalledWith(2, projectId, 'unsaved');
    expect(useLibraryStore.getState().projects[0]?.notes).toBe('unsaved');
  });

  it('coalesces a newer edit behind an in-flight write and ignores its older rejection', async () => {
    seedProject();
    const first = deferred();
    const save = vi.fn((_: string, notes: string) => (
      notes === 'first' ? first.promise : Promise.resolve().then(() => persistNotes(notes))
    ));
    const reportFailure = vi.fn();

    editProjectNotesDraft(projectId, 'first', save, reportFailure);
    flushProjectNotesDraft(projectId);
    editProjectNotesDraft(projectId, 'latest', save, reportFailure);
    flushProjectNotesDraft(projectId);
    expect(save).toHaveBeenCalledTimes(1);

    first.reject(new Error('Old write failed.'));
    await vi.waitFor(() => expect(getProjectNotesDraft(projectId)).toBeNull());
    expect(save).toHaveBeenNthCalledWith(2, projectId, 'latest');
    expect(reportFailure).not.toHaveBeenCalled();
    expect(useLibraryStore.getState().projects[0]?.notes).toBe('latest');
  });

  it('retains an empty draft when a resolved write cannot be confirmed in the store', async () => {
    seedProject('stored');
    const save = vi.fn(async () => undefined);
    const reportFailure = vi.fn();

    editProjectNotesDraft(projectId, '', save, reportFailure);
    expect(getProjectNotesDraft(projectId)?.notes).toBe('');
    flushProjectNotesDraft(projectId);
    await vi.waitFor(() => expect(getProjectNotesDraft(projectId)?.status).toBe('failed'));
    expect(getProjectNotesDraft(projectId)?.notes).toBe('');
    expect(reportFailure).toHaveBeenCalledTimes(1);
  });

  it('does not let a deleted entry revive or clear a new draft with the same project id', async () => {
    seedProject();
    const oldWrite = deferred();
    const reportFailure = vi.fn();
    editProjectNotesDraft(projectId, 'old', vi.fn(() => oldWrite.promise), reportFailure);
    flushProjectNotesDraft(projectId);
    discardProjectNotesDraft(projectId);

    editProjectNotesDraft(projectId, 'replacement', vi.fn(async () => undefined), reportFailure);
    const replacement = getProjectNotesDraft(projectId);
    oldWrite.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(getProjectNotesDraft(projectId)).toBe(replacement);
    expect(replacement?.notes).toBe('replacement');
    expect(replacement?.status).toBe('queued');
    expect(reportFailure).not.toHaveBeenCalled();
  });

  it('guards beforeunload while a draft is queued, saving, or failed, and clears once saved or discarded', async () => {
    seedProject('stored');
    const write = deferred();
    const save = vi.fn(() => write.promise);
    const reportFailure = vi.fn();
    const fireBeforeUnload = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event;
    };

    expect(fireBeforeUnload().defaultPrevented).toBe(false);

    // Queued (debouncing)
    editProjectNotesDraft(projectId, 'unsaved', save, reportFailure);
    expect(fireBeforeUnload().defaultPrevented).toBe(true);

    // Saving (in flight)
    flushProjectNotesDraft(projectId);
    expect(getProjectNotesDraft(projectId)?.status).toBe('saving');
    expect(fireBeforeUnload().defaultPrevented).toBe(true);

    // Failed (still unsaved)
    write.reject(new Error('Storage full.'));
    await vi.waitFor(() => expect(getProjectNotesDraft(projectId)?.status).toBe('failed'));
    expect(fireBeforeUnload().defaultPrevented).toBe(true);

    // Retried and persisted -> clears immediately
    const retrySave = vi.fn(async (_id: string, notes: string) => { persistNotes(notes); });
    retryProjectNotesDraft(projectId, retrySave, reportFailure);
    await vi.waitFor(() => expect(getProjectNotesDraft(projectId)).toBeNull());
    expect(fireBeforeUnload().defaultPrevented).toBe(false);

    // Discarded -> clears immediately
    editProjectNotesDraft(projectId, 'another draft', save, reportFailure);
    expect(fireBeforeUnload().defaultPrevented).toBe(true);
    discardProjectNotesDraft(projectId);
    expect(fireBeforeUnload().defaultPrevented).toBe(false);
  });

  it('flushes queued drafts on pagehide without retrying failed drafts', async () => {
    seedProject('stored');
    const save = vi.fn()
      .mockImplementationOnce(async (_id: string, notes: string) => { persistNotes(notes); })
      .mockRejectedValueOnce(new Error('Storage unavailable.'));
    const reportFailure = vi.fn();

    editProjectNotesDraft(projectId, 'flush me', save, reportFailure);
    expect(save).not.toHaveBeenCalled();

    window.dispatchEvent(new Event('pagehide'));
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(projectId, 'flush me');
    await vi.waitFor(() => expect(getProjectNotesDraft(projectId)).toBeNull());

    // A rejected write stays failed and must not be retried by pagehide.
    editProjectNotesDraft(projectId, 'will fail', save, reportFailure);
    flushProjectNotesDraft(projectId);
    await vi.waitFor(() => expect(getProjectNotesDraft(projectId)?.status).toBe('failed'));
    expect(save).toHaveBeenCalledTimes(2);

    window.dispatchEvent(new Event('pagehide'));
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('stores words typed without a pause every few seconds, so a crash cannot take them all', async () => {
    vi.useFakeTimers();
    try {
      seedProject();
      const save = vi.fn(async (_id: string, notes: string) => { persistNotes(notes); });
      let typed = '';
      for (let word = 0; word < 45; word += 1) {
        typed += `word${word.toString()} `;
        editProjectNotesDraft(projectId, typed, save, vi.fn());
        await vi.advanceTimersByTimeAsync(300);
      }
      expect(save).toHaveBeenCalledTimes(4);
      expect(useLibraryStore.getState().projects[0]?.notes).toContain('word38 ');
      await vi.advanceTimersByTimeAsync(600);
      expect(useLibraryStore.getState().projects[0]?.notes).toBe(typed);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops asking to confirm leaving once the project a failed draft belongs to is gone', async () => {
    seedProject('stored');
    const save = vi.fn(async () => { throw new Error('Storage unavailable.'); });
    editProjectNotesDraft(projectId, 'orphaned', save, vi.fn());
    flushProjectNotesDraft(projectId);
    await vi.waitFor(() => expect(getProjectNotesDraft(projectId)?.status).toBe('failed'));
    const fire = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(fire()).toBe(true);
    useLibraryStore.setState({ projects: [] });
    expect(fire()).toBe(false);
  });

  it('keeps beforeunload armed across overlapping project drafts until every live project draft clears and detaches pagehide', async () => {
    const projectA = 'notes-overlap-a';
    const projectB = 'notes-overlap-b';
    const addSpy = vi.spyOn(window, 'addEventListener');
    const removeSpy = vi.spyOn(window, 'removeEventListener');
    const fire = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const saveFor = (id: string, notes: string) => {
      useLibraryStore.setState((state) => ({
        projects: state.projects.map((p) => p.id === id ? { ...p, notes } : p),
      }));
    };

    useLibraryStore.setState({
      projects: [
        { id: projectA, name: 'Project A', createdAt: 1, updatedAt: 1, documents: [], notes: '' },
        { id: projectB, name: 'Project B', createdAt: 2, updatedAt: 2, documents: [], notes: '' },
      ],
    });
    const save = vi.fn(async (id: string, notes: string) => { saveFor(id, notes); });

    try {
      editProjectNotesDraft(projectA, 'draft A', save, vi.fn());
      editProjectNotesDraft(projectB, 'draft B', save, vi.fn());
      expect(fire()).toBe(true);
      expect(addSpy.mock.calls.filter(([type]) => type === 'pagehide')).toHaveLength(1);

      // Removing project A from the library still keeps beforeunload armed for project B.
      useLibraryStore.setState((state) => ({ projects: state.projects.filter((p) => p.id !== projectA) }));
      expect(fire()).toBe(true);

      // Discarding project A keeps beforeunload armed for project B.
      discardProjectNotesDraft(projectA);
      expect(fire()).toBe(true);
      expect(removeSpy.mock.calls.filter(([type]) => type === 'pagehide')).toHaveLength(0);

      // Flushing project B on pagehide persists it, disarms beforeunload, and detaches pagehide.
      window.dispatchEvent(new Event('pagehide'));
      await vi.waitFor(() => expect(getProjectNotesDraft(projectB)).toBeNull());
      expect(fire()).toBe(false);
      expect(removeSpy.mock.calls.filter(([type]) => type === 'pagehide')).toHaveLength(1);
    } finally {
      discardProjectNotesDraft(projectA);
      discardProjectNotesDraft(projectB);
      addSpy.mockRestore();
      removeSpy.mockRestore();
    }
  });
});
