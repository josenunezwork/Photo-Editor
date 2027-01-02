import { wordsFor, type SetFollowUpLog } from '@/lib/automation/agent/creativePartner/setFollowUpResolver';
import type { AskSetCompiledIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { beginProjectStep } from '@/state/projectLongStep';
import { retireProjectChange } from '@/state/projectUndoStack';
import { useLibraryStore } from '@/state/libraryStore';
import {
  askSetKeepAllSnapshot, removeAskSetKeepBatchEntry, subscribeAskSetKeepAll, subscribeAskSetKeepSettled,
  type AskSetUndoOutcome, type StoredAskSetKeepBatch, type StoredAskSetKeepEntry, type UndoAllLeftAlone,
} from './askSetKeepAllBatch';
import { ASK_KEEP_STEP_COPY as COPY } from './askSetKeepStepCopy';

/** One photo a Keep of Ask's drafts kept; without `entry` nothing was recorded that could take it back. */
export interface AskSetKeptPhoto {
  readonly refId: string;
  readonly title: string;
  readonly entry: StoredAskSetKeepEntry | null;
}

/** What a Keep was asked for: the request, then every later wish that holds for all the photos it kept. */
export function wordsKept(intent: Pick<AskSetCompiledIntent, 'originalText'> | null, log: SetFollowUpLog, ordinals: readonly number[]): string {
  const [first = [], ...others] = ordinals.map(ordinal => wordsFor(ordinal, log));
  return [intent?.originalText.trim() ?? '', ...first.filter(words => others.every(own => own.includes(words)))].filter(Boolean).join(', ');
}

type UndoStored = (batch: StoredAskSetKeepBatch) => Promise<AskSetUndoOutcome | null>;

/**
 * Makes a Keep of Ask's drafts one step of the project's Undo, in the place where it was pressed. Call the returned
 * function once when the Keep ends. Undo of it is Ask's own: the open set's while it holds the photos, else the stored one.
 */
export function beginAskSetKeepStep(projectId: string | null, actionId: string, undoStored: UndoStored, asked?: string): (kept: readonly AskSetKeptPhoto[]) => Promise<void> {
  const project = projectId === null ? undefined : useLibraryStore.getState().projects.find(item => item.id === projectId);
  if (!project) return async () => undefined;
  const finish = beginProjectStep(project.id);
  return async (kept) => {
    await finish(kept.length ? keptChange({ projectId: project.id, projectCreatedAt: project.createdAt, actionId }, kept, undoStored, asked) : null);
  };
}

function keptChange(owner: Omit<StoredAskSetKeepBatch, 'entries'>, kept: readonly AskSetKeptPhoto[], undoStored: UndoStored, asked?: string): ProjectChange {
  const { projectId, projectCreatedAt: createdAt } = owner;
  const left = new Map(kept.map(photo => [photo.refId, photo]));
  let undoing = false;
  const undo = async (only?: ReadonlySet<string>) => {
    const { takeBackKeep } = await import('@/ui/projects/catalogue-flow/takeBackKeep');
    const chosen = () => [...left.values()].filter(photo => !only || only.has(photo.refId));
    undoing = true;
    try {
      const outcome = await takeBackKeep({ project: { id: projectId, createdAt }, kept: only ? chosen().length : kept.length,
        stillKept: async () => ({ refIds: chosen().map(photo => photo.refId), wait: waitFor(projectId, tilesOf(chosen())) }),
        onMissing: (missingIds) => {
          for (const refId of missingIds) {
            const photo = left.get(refId);
            if (!photo) continue;
            left.delete(refId);
            if (photo.entry) removeAskSetKeepBatchEntry(projectId, refId, photo.entry.keptTileDocumentId, 'changed');
          }
        },
        undo: (photos, signal, onProgress) => takeBack(owner, [...left.values()].filter(photo => photos.has(photo.refId)), photos, signal, onProgress, undoStored) });
      return only && left.size ? { ...outcome, staysNewest: true as const } : outcome;
    } finally {
      undoing = false;
    }
  };
  const change: ProjectChange = { projectId, createdAt, field: 'photos', changes: kept.map(({ refId }) => ({ id: refId, before: null, after: 'kept' })),
    kept: { name: COPY.step, undo, still: () => [...left.keys()], ...(asked ? { asked } : {}), redo: () => null, noRedo: COPY.noRedo } };
  // Taken back elsewhere (Undo All in Ask, one photo's Undo): with nothing left this is no step any more.
  const unsubscribe = subscribeAskSetKeepSettled((project, refId, tile) => {
    const entry = left.get(refId)?.entry;
    if (project !== projectId || !entry || (tile !== undefined && tile !== entry.keptTileDocumentId)) return;
    left.delete(refId);
    if (left.size) return;
    unsubscribe();
    if (!undoing) retireProjectChange(change);
  });
  return change;
}

const tilesOf = (photos: readonly AskSetKeptPhoto[]) => new Set(photos.flatMap(({ entry }) => entry ? [entry.keptTileDocumentId] : []));

function waitFor(projectId: string, kept: ReadonlySet<string>): string | null {
  const { live, storedRunning } = askSetKeepAllSnapshot();
  if (storedRunning || (live?.projectId === projectId && live.busy)) return COPY.busy;
  // The stored Undo closes an open set of this project; drafts nobody kept would go with it.
  return live?.projectId === projectId && kept.size > 0 && live.hasDrafts && !live.holdsKept(kept) ? COPY.draftsOpen : null;
}

async function takeBack(owner: Omit<StoredAskSetKeepBatch, 'entries'>, photos: readonly AskSetKeptPhoto[], documents: ReadonlyMap<string, LibraryDocumentRef>,
  signal: AbortSignal, onProgress: (done: number, total: number) => void, undoStored: UndoStored) {
  const title = (photo: AskSetKeptPhoto) => documents.get(photo.refId)?.title ?? photo.title;
  const lost = photos.filter(photo => !photo.entry).map(photo => ({ title: title(photo), reason: COPY.noWayBack, again: false }));
  const entries = photos.flatMap(({ entry }) => entry ? [entry] : []);
  const kept = tilesOf(photos);
  if (!entries.length) return { restored: 0, stopped: false, changed: [], refused: lost };
  const stop = () => { const { live, storedRunning } = askSetKeepAllSnapshot(); if (storedRunning) storedRunning.stop(); else live?.stop(); };
  signal.addEventListener('abort', stop, { once: true });
  const unsubscribe = subscribeAskSetKeepAll(() => {
    const { live, storedRunning } = askSetKeepAllSnapshot();
    const progress = storedRunning ?? live?.progress;
    if (progress) onProgress(progress.done, progress.total);
  });
  try {
    const { live } = askSetKeepAllSnapshot();
    const holder = live?.projectId === owner.projectId && live.holdsKept(kept) ? live : null;
    const outcome = await (holder ? holder.undoKept(kept) : undoStored({ ...owner, entries }));
    if (!outcome) return { restored: 0, stopped: false, changed: [], refused: [...lost, ...photos.filter(photo => photo.entry).map(photo => ({ title: title(photo), reason: COPY.busy, again: true }))] };
    const refused = outcome.leftAlone.filter((item): item is UndoAllLeftAlone & { reason: keyof typeof COPY.refused } => item.reason !== 'changed');
    return {
      restored: outcome.undone,
      stopped: outcome.stopped || outcome.storageFull || outcome.undone + outcome.leftAlone.length < entries.length,
      changed: outcome.leftAlone.filter(item => item.reason === 'changed').map(item => item.name),
      refused: [...lost, ...refused.map(({ name, reason }) => ({ title: name, reason: COPY.refused[reason], again: true }))],
    };
  } finally {
    unsubscribe();
    signal.removeEventListener('abort', stop);
  }
}
