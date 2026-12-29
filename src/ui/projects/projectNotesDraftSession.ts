import { MAX_LIBRARY_PROJECT_NOTES_CHARS } from '@/lib/library/libraryDb';
import { registerUnloadGuard } from '@/lib/platform/unloadGuard';
import { useLibraryStore } from '@/state/libraryStore';
import { PROJECT_DETAIL_COPY } from './projectDetailCopy';
import { typedWordsSaveDelay } from './typedWordsSaveDelay';

export type ProjectNotesDraft = Readonly<{
  notes: string;
  revision: number;
  status: 'queued' | 'saving' | 'failed';
}>;

type SaveNotes = (projectId: string, notes: string) => Promise<void>;
type ReportFailure = (error: unknown) => void;
type Entry = {
  snapshot: ProjectNotesDraft;
  timer: number | null;
  /** When the oldest words came that no save has taken up yet. */
  waitingSince: number | null;
  inFlight: boolean;
  ready: boolean;
  save: SaveNotes;
  reportFailure: ReportFailure;
};

const entries = new Map<string, Entry>();
const listeners = new Map<string, Set<() => void>>();
let unregisterUnloadGuard: (() => void) | null = null;

function onPageHide(): void {
  for (const [projectId, entry] of [...entries]) {
    if (entry.snapshot.status === 'queued') {
      flushProjectNotesDraft(projectId);
    }
  }
}

// A draft for a project that no longer exists can never be saved or retried, so it must not hold the prompt.
function hasUnsavedDraftForExistingProject(): boolean {
  if (entries.size === 0) return false;
  const projects = useLibraryStore.getState().projects;
  for (const projectId of entries.keys()) {
    if (projects.some((project) => project.id === projectId)) return true;
  }
  return false;
}

function syncUnloadLifecycle(): void {
  if (entries.size > 0) {
    if (unregisterUnloadGuard === null) {
      unregisterUnloadGuard = registerUnloadGuard(hasUnsavedDraftForExistingProject);
      if (typeof window !== 'undefined') {
        window.addEventListener('pagehide', onPageHide);
      }
    }
  } else if (unregisterUnloadGuard !== null) {
    unregisterUnloadGuard();
    unregisterUnloadGuard = null;
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', onPageHide);
    }
  }
}

function publish(projectId: string): void {
  listeners.get(projectId)?.forEach((listener) => listener());
}

function update(projectId: string, entry: Entry, status: ProjectNotesDraft['status']): void {
  entry.snapshot = { ...entry.snapshot, status };
  publish(projectId);
}

function clearTimer(entry: Entry): void {
  if (entry.timer !== null) {
    window.clearTimeout(entry.timer);
    entry.timer = null;
  }
}

// Each project has one writer. A newer revision waits behind its predecessor,
// so an older completion cannot overwrite the latest draft in storage.
function startSave(projectId: string, entry: Entry): void {
  if (entries.get(projectId) !== entry || entry.inFlight || !entry.ready) return;
  entry.ready = false;
  entry.inFlight = true;
  entry.waitingSince = null;
  const submitted = entry.snapshot;
  update(projectId, entry, 'saving');

  void (async () => {
    let failed = false;
    let failure: unknown;
    try {
      await entry.save(projectId, submitted.notes);
      const persisted = useLibraryStore.getState().projects.find((project) => project.id === projectId);
      if (!persisted || (persisted.notes ?? '') !== submitted.notes) {
        failed = true;
        failure = new Error(PROJECT_DETAIL_COPY.notesSaveUnconfirmed);
      }
    } catch (error) {
      failed = true;
      failure = error;
    }

    // Deletion removes the entry before a pending write can settle. Identity
    // also fences a later project or draft created with the same id.
    if (entries.get(projectId) !== entry) return;
    entry.inFlight = false;
    if (entry.snapshot.revision !== submitted.revision) {
      if (entry.ready) startSave(projectId, entry);
      return;
    }
    if (failed) {
      update(projectId, entry, 'failed');
      entry.reportFailure(failure);
      return;
    }
    entries.delete(projectId);
    syncUnloadLifecycle();
    publish(projectId);
  })();
}

export function getProjectNotesDraft(projectId: string): ProjectNotesDraft | null {
  return entries.get(projectId)?.snapshot ?? null;
}

export function subscribeProjectNotesDraft(projectId: string, listener: () => void): () => void {
  const projectListeners = listeners.get(projectId) ?? new Set<() => void>();
  projectListeners.add(listener);
  listeners.set(projectId, projectListeners);
  return () => {
    projectListeners.delete(listener);
    if (projectListeners.size === 0) listeners.delete(projectId);
  };
}

export function editProjectNotesDraft(
  projectId: string,
  notes: string,
  save: SaveNotes,
  reportFailure: ReportFailure,
): void {
  const bounded = notes.slice(0, MAX_LIBRARY_PROJECT_NOTES_CHARS);
  let entry = entries.get(projectId);
  if (!entry) {
    entry = {
      snapshot: { notes: bounded, revision: 1, status: 'queued' },
      timer: null,
      waitingSince: null,
      inFlight: false,
      ready: false,
      save,
      reportFailure,
    };
    entries.set(projectId, entry);
    syncUnloadLifecycle();
    publish(projectId);
  } else {
    entry.save = save;
    entry.reportFailure = reportFailure;
    entry.snapshot = { notes: bounded, revision: entry.snapshot.revision + 1, status: 'queued' };
    entry.ready = false;
    publish(projectId);
  }
  clearTimer(entry);
  entry.waitingSince ??= Date.now();
  entry.timer = window.setTimeout(() => {
    if (entries.get(projectId) !== entry) return;
    entry.timer = null;
    flushProjectNotesDraft(projectId);
  }, typedWordsSaveDelay(entry.waitingSince));
}

export function flushProjectNotesDraft(projectId: string): void {
  const entry = entries.get(projectId);
  if (!entry) return;
  clearTimer(entry);
  // Blur, unmount, and StrictMode cleanup must not retry a rejected write.
  if (entry.snapshot.status === 'failed') return;
  entry.ready = true;
  startSave(projectId, entry);
}

export function retryProjectNotesDraft(
  projectId: string,
  save: SaveNotes,
  reportFailure: ReportFailure,
): void {
  const entry = entries.get(projectId);
  if (!entry || entry.snapshot.status !== 'failed') return;
  entry.save = save;
  entry.reportFailure = reportFailure;
  entry.ready = true;
  startSave(projectId, entry);
}

export function discardProjectNotesDraft(projectId: string): void {
  const entry = entries.get(projectId);
  if (!entry) return;
  clearTimer(entry);
  entries.delete(projectId);
  syncUnloadLifecycle();
  publish(projectId);
}
