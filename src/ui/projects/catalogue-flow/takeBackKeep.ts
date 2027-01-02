import { loadProjectStrict } from '@/lib/library/libraryDb';
import type { ProjectChangeUndo } from '@/lib/library/projectChangeUndo';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { PROJECT_METHODS_COPY } from '@/ui/projects/project-methods-lazy/projectMethodsCopy';
import { beginCatalogueKeepAll, endCatalogueKeepAll, reportCatalogueKeepAll } from './catalogueKeepAllState';
import { KEEP_UNDO_COPY as COPY } from './keepUndoStepCopy';

/** What a Keep's own Undo did. Photos are named by the title the project shows. */
interface KeepTakenBack {
  readonly restored: number;
  readonly stopped: boolean;
  readonly changed: readonly string[];
  /** `again`: a later Undo can get past it. */
  readonly refused: readonly { readonly title: string; readonly reason: string; readonly again: boolean }[];
}

interface KeepToTakeBack {
  readonly project: Pick<LibraryProject, 'id' | 'createdAt'>;
  /** How many photos the Keep kept. */
  readonly kept: number;
  /** The photos this very Keep still holds, and why it cannot be taken back just now. */
  readonly stillKept: () => Promise<{ readonly refIds: readonly string[]; readonly wait: string | null }>;
  /** Called once the stored project confirmed these kept photos are no longer in it and Undo proceeds. */
  readonly onMissing?: (refIds: readonly string[]) => void;
  readonly undo: (photos: ReadonlyMap<string, LibraryDocumentRef>, signal: AbortSignal, onProgress: (done: number, total: number) => void) => Promise<KeepTakenBack>;
}

/** Undo of one Keep on the project page, a look's or Ask's: the same checks, progress, Stop and words round its own way back. */
export async function takeBackKeep({ project, kept, stillKept, onMissing, undo }: KeepToTakeBack): Promise<ProjectChangeUndo> {
  const none = { restored: 0, changedSince: 0, missing: 0 };
  const stored = await loadProjectStrict(project.id);
  if (!stored || stored.createdAt !== project.createdAt) return { status: 'gone', ...none };
  if (stored.deletedAt !== undefined) return { status: 'deleted', ...none };
  const { refIds, wait } = await stillKept();
  const documents = new Map(stored.documents.map(ref => [ref.id, ref]));
  const here = new Map(refIds.flatMap(id => { const ref = documents.get(id); return ref ? [[id, ref] as const] : []; }));
  const missingIds = refIds.filter(id => !documents.has(id));
  const missing = missingIds.length;
  if (!here.size) {
    if (missing > 0) onMissing?.(missingIds);
    return { status: 'done', ...none, changedSince: kept - missing, missing, ...(missing ? {} : { said: COPY.alreadyUndone }) };
  }
  if (wait) return { status: 'done', ...none, staysNewest: true, said: wait };
  const signal = beginCatalogueKeepAll(project.id, here.size, true);
  if (!signal) return { status: 'done', ...none, staysNewest: true, said: PROJECT_METHODS_COPY.undoOutcome['editor-busy'] };
  try {
    if (missing > 0) onMissing?.(missingIds);
    const { restored, stopped, changed, refused } = await undo(here, signal, (done, total) => reportCatalogueKeepAll(project.id, done, total));
    const left = changed.length + refused.length;
    // Names first: the status line is short and cuts the end.
    const said = !left && !stopped && !missing ? COPY.undone(restored) : [
      ...(changed.length ? [COPY.changedSince(changed)] : []),
      ...[...new Set(refused.map(({ reason }) => reason))].map(reason => COPY.refused(refused.filter(entry => entry.reason === reason).map(({ title }) => title), reason)),
      stopped ? COPY.stopped(restored, here.size) : COPY.undoneFor(restored),
    ].join(' ');
    return { status: 'done', restored, changedSince: left, missing, said, ...(stopped || refused.some(({ again }) => again) ? { staysNewest: true } : {}) };
  } finally {
    endCatalogueKeepAll(project.id);
  }
}
