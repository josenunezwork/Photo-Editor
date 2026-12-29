import type { ProjectMethodKeepOutcome, ProjectMethodUndoOutcome } from '@/lib/automation/project/jobs/projectMethodKeep';
import { undoProjectMethodResults } from '@/lib/automation/project/jobs/projectMethodUndoAll';
import type { ProjectChange, ProjectChangeUndo } from '@/lib/library/projectChangeUndo';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { beginProjectStep } from '@/state/projectLongStep';
import { retireProjectChange } from '@/state/projectUndoStack';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { projectMethodKeepPorts, withBulkProjectMethodKeepPorts } from '@/ui/projects/project-methods-lazy/projectMethodKeepHost';
import { PROJECT_METHODS_COPY } from '@/ui/projects/project-methods-lazy/projectMethodsCopy';
import { KEEP_UNDO_COPY as COPY } from './keepUndoStepCopy';
import { takeBackKeep } from './takeBackKeep';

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
  const finish = beginProjectStep(project.id);
  let outcomes: (ProjectMethodKeepOutcome | undefined)[] | undefined;
  try {
    outcomes = await keep();
    return outcomes;
  } finally {
    const mine = ordinals.filter((_, index) => !outcomes || outcomes[index] === 'kept');
    await finish(mine.length ? await keptChange(actions, project, jobId, mine).catch(() => null) : null);
  }
}

async function keptChange(actions: CanvasActions, project: Pick<LibraryProject, 'id' | 'createdAt'>, jobId: string, asked: readonly number[]): Promise<ProjectChange | null> {
  const targets = useAutomationJobsStore.getState().jobs.find(job => job.id === jobId)?.plan.projectMethod?.targets;
  if (!targets) return null;
  const read = async (ordinals: readonly number[]) => projectMethodKeepPorts(actions).database.loadItemsWithJob(jobId, ordinals);
  const { items } = await read(asked);
  const operations = new Map(asked.flatMap(ordinal => {
    const journal = items.get(ordinal)?.methodKeep;
    return journal?.state === 'kept' ? [[ordinal, journal.operationId] as const] : [];
  }));
  if (!operations.size) return null;
  const stillKept = async () => {
    const now = await read([...operations.keys()]);
    const journals = new Map([...operations].flatMap(([ordinal, operationId]) => {
      const journal = now.items.get(ordinal)?.methodKeep;
      return journal?.state === 'kept' && journal.operationId === operationId ? [[ordinal, journal.publication?.headTileDocumentId] as const] : [];
    }));
    return { ordinals: [...journals.keys()], heads: journals, working: Boolean(now.job?.lease) };
  };
  const refOf = (ordinal: number) => targets[ordinal]?.documentRefId ?? '';
  const undo = async (only?: ReadonlySet<string>): Promise<ProjectChangeUndo> => {
    const { ordinals: standing, heads, working } = await stillKept();
    const kept = only ? standing.filter(ordinal => only.has(refOf(ordinal))) : standing;
    const outcome = await takeBackKeep({ project, kept: only ? kept.length : operations.size, stillKept: async () => ({ refIds: kept.map(refOf), wait: working ? COPY.runWorking : null }),
      undo: async (photos, signal, onProgress) => {
        try {
          const { results, notTried } = await withBulkProjectMethodKeepPorts(actions, ports => undoProjectMethodResults(jobId, kept.filter(ordinal => photos.has(refOf(ordinal))), ports, {
            shouldStop: () => signal.aborted, onProgress,
          }));
          const title = (ordinal: number) => photos.get(refOf(ordinal))!.title;
          const left = results.filter(({ outcome }) => outcome !== 'undone');
          const changed = left.filter(({ ordinal, outcome }) => {
            const source = photos.get(refOf(ordinal))!.source;
            return outcome === 'edited' || (outcome === 'unavailable' && (source.kind !== 'snapshot' || source.tileDocumentId !== heads.get(ordinal)));
          });
          return { restored: results.length - left.length, stopped: notTried.length > 0, changed: changed.map(({ ordinal }) => title(ordinal)),
            refused: left.filter(result => !changed.includes(result)).map(({ ordinal, outcome }) =>
              ({ title: title(ordinal), reason: PROJECT_METHODS_COPY.undoOutcome[outcome], again: TRY_AGAIN.has(outcome) })) };
        } finally {
          await useAutomationJobsStore.getState().refresh().catch(() => undefined);
        }
      } });
    return kept.length < standing.length ? { ...outcome, staysNewest: true } : outcome;
  };
  const change: ProjectChange = { projectId: project.id, createdAt: project.createdAt, field: 'photos',
    changes: [...operations.keys()].map(ordinal => ({ id: refOf(ordinal), before: null, after: 'kept' })),
    kept: { name: COPY.step, undo, still: async () => (await stillKept()).ordinals.map(refOf), redo: () => null, noRedo: COPY.noRedo } };
  steps = [{ jobId, change, stillKept }, ...steps].slice(0, MAX_STEPS);
  return change;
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
