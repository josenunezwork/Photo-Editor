import type { ProjectMethodKeepOutcome, ProjectMethodUndoOutcome } from '@/lib/automation/project/jobs/projectMethodKeep';
import { undoProjectMethodResults } from '@/lib/automation/project/jobs/projectMethodUndoAll';
import { loadProjectStrict } from '@/lib/library/libraryDb';
import type { ProjectChange, ProjectChangeUndo } from '@/lib/library/projectChangeUndo';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { recordedWrite, retireProjectChange } from '@/state/projectUndoStack';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { projectMethodKeepPorts, withBulkProjectMethodKeepPorts } from '@/ui/projects/project-methods-lazy/projectMethodKeepHost';
import { PROJECT_METHODS_COPY } from '@/ui/projects/project-methods-lazy/projectMethodsCopy';
import { beginCatalogueKeepAll, endCatalogueKeepAll, reportCatalogueKeepAll } from './catalogueKeepAllState';
import { KEEP_UNDO_COPY as COPY } from './keepUndoStepCopy';

interface KeepStep {
  readonly jobId: string;
  readonly change: ProjectChange;
  /** Those of the step's results that are still kept by this very Keep. */
  readonly stillKept: () => Promise<{ readonly ordinals: readonly number[]; readonly heads: ReadonlyMap<number, string | undefined>; readonly working: boolean }>;
}

const MAX_STEPS = 100;
let steps: readonly KeepStep[] = [];
/** Refusals a second Undo can get past: the step stays the newest until it does. */
const TRY_AGAIN: ReadonlySet<ProjectMethodUndoOutcome> = new Set(['close-editor', 'editor-busy', 'storage-refused', 'undo-storage', 'editor-check', 'open-in-other-tab', 'peer-tab']);

/**
 * Runs a person's Keep of a look's results and makes what it kept one step of the project's Undo, also when the Keep
 * was stopped or failed part of the way. Every Keep of the page and of Review goes through here: one that does not
 * would let Undo take back an older change in its place.
 */
export async function keepAsUndoStep(actions: CanvasActions, project: Pick<LibraryProject, 'id' | 'createdAt'>, jobId: string, ordinals: readonly number[],
  keep: () => Promise<(ProjectMethodKeepOutcome | undefined)[]>): Promise<(ProjectMethodKeepOutcome | undefined)[]> {
  let outcomes: (ProjectMethodKeepOutcome | undefined)[] | undefined;
  try {
    outcomes = await keep();
    return outcomes;
  } finally {
    const mine = ordinals.filter((_, index) => !outcomes || outcomes[index] === 'kept');
    if (mine.length) await recordKeep(actions, project, jobId, mine).catch(() => undefined);
  }
}

async function recordKeep(actions: CanvasActions, project: Pick<LibraryProject, 'id' | 'createdAt'>, jobId: string, asked: readonly number[]): Promise<void> {
  const targets = useAutomationJobsStore.getState().jobs.find(job => job.id === jobId)?.plan.projectMethod?.targets;
  if (!targets) return;
  const read = async (ordinals: readonly number[]) => projectMethodKeepPorts(actions).database.loadItemsWithJob(jobId, ordinals);
  const { items } = await read(asked);
  const operations = new Map(asked.flatMap(ordinal => {
    const journal = items.get(ordinal)?.methodKeep;
    return journal?.state === 'kept' ? [[ordinal, journal.operationId] as const] : [];
  }));
  if (!operations.size) return;
  const stillKept = async () => {
    const now = await read([...operations.keys()]);
    const journals = new Map([...operations].flatMap(([ordinal, operationId]) => {
      const journal = now.items.get(ordinal)?.methodKeep;
      return journal?.state === 'kept' && journal.operationId === operationId ? [[ordinal, journal.publication?.headTileDocumentId] as const] : [];
    }));
    return { ordinals: [...journals.keys()], heads: journals, working: Boolean(now.job?.lease) };
  };
  const refOf = (ordinal: number) => targets[ordinal]?.documentRefId ?? '';
  const undo = async (): Promise<ProjectChangeUndo> => {
    const none = { restored: 0, changedSince: 0, missing: 0 };
    const stored = await loadProjectStrict(project.id);
    if (!stored || stored.createdAt !== project.createdAt) return { status: 'gone', ...none };
    if (stored.deletedAt !== undefined) return { status: 'deleted', ...none };
    const { ordinals: kept, heads, working } = await stillKept();
    const photos = new Map(stored.documents.map(ref => [ref.id, ref]));
    const here = kept.filter(ordinal => photos.has(refOf(ordinal)));
    const missing = kept.length - here.length;
    if (!here.length) return { status: 'done', ...none, changedSince: operations.size - missing, missing, ...(missing ? {} : { said: COPY.alreadyUndone }) };
    if (working) return { status: 'done', ...none, staysNewest: true, said: COPY.runWorking };
    const signal = beginCatalogueKeepAll(project.id, here.length, true);
    if (!signal) return { status: 'done', ...none, staysNewest: true, said: PROJECT_METHODS_COPY.undoOutcome['editor-busy'] };
    try {
      const { results, notTried } = await withBulkProjectMethodKeepPorts(actions, ports => undoProjectMethodResults(jobId, here, ports, {
        shouldStop: () => signal.aborted, onProgress: (done, total) => reportCatalogueKeepAll(project.id, done, total),
      }));
      const title = (ordinal: number) => photos.get(refOf(ordinal))!.title;
      const left = results.filter(({ outcome }) => outcome !== 'undone');
      const changed = left.filter(({ ordinal, outcome }) => {
        const source = photos.get(refOf(ordinal))!.source;
        return outcome === 'edited' || (outcome === 'unavailable' && (source.kind !== 'snapshot' || source.tileDocumentId !== heads.get(ordinal)));
      });
      const refused = left.filter(result => !changed.includes(result));
      const restored = results.length - left.length;
      const stopped = notTried.length > 0;
      const said = !left.length && !stopped && !missing ? COPY.undone(restored) : [
        stopped ? COPY.stopped(restored, here.length) : COPY.undoneFor(restored),
        ...(changed.length ? [COPY.changedSince(changed.map(({ ordinal }) => title(ordinal)))] : []),
        ...[...new Set(refused.map(({ outcome }) => outcome))].map(reason => COPY.refused(
          refused.filter(({ outcome }) => outcome === reason).map(({ ordinal }) => title(ordinal)), PROJECT_METHODS_COPY.undoOutcome[reason])),
      ].join(' ');
      return { status: 'done', restored, changedSince: left.length, missing, said, ...(stopped || refused.some(({ outcome }) => TRY_AGAIN.has(outcome)) ? { staysNewest: true } : {}) };
    } finally {
      endCatalogueKeepAll(project.id);
      await useAutomationJobsStore.getState().refresh().catch(() => undefined);
    }
  };
  const change: ProjectChange = { projectId: project.id, createdAt: project.createdAt, field: 'photos',
    changes: [...operations.keys()].map(ordinal => ({ id: refOf(ordinal), before: null, after: 'kept' })),
    kept: { name: COPY.step, undo, redo: () => null, noRedo: COPY.noRedo } };
  steps = [{ jobId, change, stillKept }, ...steps].slice(0, MAX_STEPS);
  await recordedWrite(project.id, () => Promise.resolve(), () => change);
}

/** After another Undo of a run's Keeps (Review's, the look-through's): a Keep with nothing left to take back is no step. */
export async function retireUndoneKeeps(jobId: string): Promise<void> {
  for (const step of steps.filter(entry => entry.jobId === jobId)) {
    const left = await step.stillKept().catch(() => null);
    if (!left || left.ordinals.length) continue;
    steps = steps.filter(entry => entry !== step);
    retireProjectChange(step.change);
  }
}
