import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { readProjectPhotoLooks } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { keepProjectMethodResults, type ProjectMethodKeepOutcome, type ProjectMethodKeepPorts, type ProjectMethodStaleLookReason } from '@/lib/automation/project/jobs/projectMethodKeep';
import type { LibraryProject } from '@/lib/library/types';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { deriveProjectMethodRowFreshness, passingOrdinals, projectMethodResultRows } from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import { projectMethodKeepPorts, withBulkProjectMethodKeepPorts } from '@/ui/projects/project-methods-lazy/projectMethodKeepHost';
import { projectMethodReviewIsLive } from '@/ui/projects/projectMethodReviewModel';
import { keepAsUndoStep } from './keepUndoStep';
import { loadHoldsWithAsides } from '@/ui/projects/projectMethodReviewHolds';

export interface CatalogueKeepAllResult {
  readonly requested: number;
  readonly kept: number;
}

/** What Keep All Ready returns: the band's two counts plus the drafts it refused, by why they stay drafts. */
export interface CatalogueKeepAllOutcome extends CatalogueKeepAllResult {
  /** Refused because the person saved other content for the look after these drafts were made. */
  readonly earlierLook: number;
  /** Refused because this editor no longer runs the look version they were made with; the person changed nothing. */
  readonly editorUpdated: number;
}

/**
 * Keep All Ready from the project page. It is Review's own Keep All Ready with no Review open: the same ready rows
 * (finished run, not held or set aside on this device), the same bulk keep ports and the `ready-only` mode, so every result is
 * one History command on its photo and Review's Undo and Undo All see nothing different. Returns null when the run
 * is still live or its saved Holds cannot be read, which is when Review's button does nothing either. `onlyOrdinals`
 * narrows the ready rows to those it names; it never adds a row that is not ready or is held. `lookedAtRule` applies
 * the "Keep N" rule read from the record at the press (`keepJoinOrdinals`), for a bulk keep of any run.
 */
export async function keepAllReadyOnPage(actions: CanvasActions, project: LibraryProject, jobId: string, options: {
  readonly signal?: AbortSignal;
  readonly onProgress?: (done: number, total: number) => void;
  readonly onlyOrdinals?: ReadonlySet<number>;
  readonly lookedAtRule?: boolean;
  /** Told what became of each result. */
  readonly onOutcome?: (ordinal: number, outcome: ProjectMethodKeepOutcome) => void;
  /** Keeps at most this many, the first in run order: the count the pressed button named. */
  readonly atMost?: number;
} = {}): Promise<CatalogueKeepAllOutcome | null> {
  const job = useAutomationJobsStore.getState().jobs.find(item => item.id === jobId);
  const scope = job?.plan.projectMethod;
  if (!job || !scope || projectMethodReviewIsLive(job)) return null;
  const saved = loadHoldsWithAsides(project, jobId, ordinal => scope.targets[ordinal]?.documentRefId);
  if (!saved.ok) return null;
  const saidRows = await projectMethodResultRows(automationJobsDatabase, jobId, {
    finishedTargets: scope.targets, project, projectCreatedAt: scope.projectCreatedAt,
  });
  // The page shows a result whose Keep was undone as ready until a later look works on the photo. Its own reader says
  // which, so that Keep never takes back in what the person took out and the button did not count. Keep takes such a
  // result only with the Undo it was read with.
  const undoneRows = saidRows.flatMap(row => row.state === 'undone' && row.undoneOperationId ? [[row.ordinal, row.undoneOperationId] as const] : []);
  const openRuns = undoneRows.length > 0 ? (await readProjectPhotoLooks(project, automationJobsDatabase, options.signal)).openRuns : null;
  const undoneOperations = new Map(undoneRows.filter(([ordinal]) =>
    openRuns?.get(scope.targets[ordinal]?.documentRefId ?? '')?.some(run => run.jobId === jobId && run.ready && !run.gaveWay)));
  const rows = deriveProjectMethodRowFreshness(saidRows.map(row => undoneOperations.has(row.ordinal) ? { ...row, state: 'changed' as const } : row), project, scope);
  const ready = passingOrdinals(rows).filter(ordinal => {
    if (options.onlyOrdinals && !options.onlyOrdinals.has(ordinal)) return false;
    const documentRefId = scope.targets[ordinal]?.documentRefId;
    return !documentRefId || saved.holds.get(ordinal) !== documentRefId;
  });
  const joined = options.lookedAtRule && ready.length
    ? await (await import('@/lib/automation/project/keepJoin/keepJoin')).keepJoinOrdinals(project, jobId, ready) : ready;
  const taken = options.atMost === undefined ? joined : joined.slice(0, Math.max(0, options.atMost));
  const first = taken.filter(ordinal => !undoneOperations.has(ordinal));
  const again = taken.filter(ordinal => undoneOperations.has(ordinal));
  const ordinals = [...first, ...again];
  if (!ordinals.length) return { requested: 0, kept: 0, earlierLook: 0, editorUpdated: 0 };
  options.onProgress?.(0, ordinals.length);
  const onProgress = (done: number) => options.onProgress?.(done, ordinals.length);
  const reasons = new Map<number, ProjectMethodStaleLookReason>();
  const onStaleLook = (ordinal: number, reason: ProjectMethodStaleLookReason) => { reasons.set(ordinal, reason); };
  const keep = async (ports: ProjectMethodKeepPorts) => {
    const kept = first.length ? await keepProjectMethodResults(jobId, first, { ...ports, onStaleLook }, undefined, 'ready-only', options.signal, onProgress) : [];
    if (!again.length || options.signal?.aborted) return kept;
    const keptAgain = await keepProjectMethodResults(jobId, again, { ...ports, onStaleLook }, undefined, { undoneOperations }, options.signal,
      done => onProgress(first.length + done));
    return [...first.map((_, index) => kept[index]), ...keptAgain];
  };
  try {
    const outcomes = await keepAsUndoStep(actions, project, jobId, ordinals, () => ordinals.length > 1
      ? withBulkProjectMethodKeepPorts(actions, keep) : keep(projectMethodKeepPorts(actions)));
    ordinals.forEach((ordinal, index) => { const outcome = outcomes[index]; if (outcome) options.onOutcome?.(ordinal, outcome); });
    const refused = (reason: ProjectMethodStaleLookReason) =>
      ordinals.filter((ordinal, index) => outcomes[index] === 'stale-look' && reasons.get(ordinal) === reason).length;
    return { requested: ordinals.length, kept: outcomes.filter(outcome => outcome === 'kept' || outcome === 'already-kept').length,
      earlierLook: refused('look-changed'), editorUpdated: refused('editor-updated') };
  } finally {
    await useAutomationJobsStore.getState().refresh().catch(() => undefined);
  }
}
