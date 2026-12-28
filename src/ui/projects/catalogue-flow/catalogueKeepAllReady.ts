import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { keepProjectMethodResults, type ProjectMethodKeepOutcome, type ProjectMethodStaleLookReason } from '@/lib/automation/project/jobs/projectMethodKeep';
import type { LibraryProject } from '@/lib/library/types';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { deriveProjectMethodRowFreshness, passingOrdinals, projectMethodResultRows, type ProjectMethodResultRow } from '@/ui/projects/project-methods-lazy/projectMethodFlow';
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
  /** Also keeps a result named in `onlyOrdinals` whose Keep was undone: the person has just said yes to it again. */
  readonly againToo?: boolean;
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
  const rows = deriveProjectMethodRowFreshness(await projectMethodResultRows(automationJobsDatabase, jobId, {
    finishedTargets: scope.targets, project, projectCreatedAt: scope.projectCreatedAt,
  }), project, scope);
  const ready = passingOrdinals(rows).filter(ordinal => {
    if (options.onlyOrdinals && !options.onlyOrdinals.has(ordinal)) return false;
    const documentRefId = scope.targets[ordinal]?.documentRefId;
    return !documentRefId || saved.holds.get(ordinal) !== documentRefId;
  });
  if (options.againToo && options.onlyOrdinals) await keepUndoneAgain(actions, project, jobId, rows, options.onlyOrdinals, options.onOutcome);
  const joined = options.lookedAtRule && ready.length
    ? await (await import('@/lib/automation/project/keepJoin/keepJoin')).keepJoinOrdinals(project, jobId, ready) : ready;
  const ordinals = options.atMost === undefined ? joined : joined.slice(0, Math.max(0, options.atMost));
  if (!ordinals.length) return { requested: 0, kept: 0, earlierLook: 0, editorUpdated: 0 };
  options.onProgress?.(0, ordinals.length);
  const onProgress = (done: number) => options.onProgress?.(done, ordinals.length);
  const reasons = new Map<number, ProjectMethodStaleLookReason>();
  const onStaleLook = (ordinal: number, reason: ProjectMethodStaleLookReason) => { reasons.set(ordinal, reason); };
  try {
    const outcomes = await keepAsUndoStep(actions, project, jobId, ordinals, () => ordinals.length > 1
      ? withBulkProjectMethodKeepPorts(actions, ports => keepProjectMethodResults(jobId, ordinals, { ...ports, onStaleLook }, undefined, 'ready-only', options.signal, onProgress))
      : keepProjectMethodResults(jobId, ordinals, { ...projectMethodKeepPorts(actions), onStaleLook }, undefined, 'ready-only', options.signal, onProgress));
    ordinals.forEach((ordinal, index) => { const outcome = outcomes[index]; if (outcome) options.onOutcome?.(ordinal, outcome); });
    const refused = (reason: ProjectMethodStaleLookReason) =>
      ordinals.filter((ordinal, index) => outcomes[index] === 'stale-look' && reasons.get(ordinal) === reason).length;
    return { requested: ordinals.length, kept: outcomes.filter(outcome => outcome === 'kept' || outcome === 'already-kept').length,
      earlierLook: refused('look-changed'), editorUpdated: refused('editor-updated') };
  } finally {
    await useAutomationJobsStore.getState().refresh().catch(() => undefined);
  }
}

/** Exactly the Undo each row shows, as Review's Keep Again does it. */
async function keepUndoneAgain(actions: CanvasActions, project: LibraryProject, jobId: string, rows: readonly ProjectMethodResultRow[], named: ReadonlySet<number>,
  onOutcome?: (ordinal: number, outcome: ProjectMethodKeepOutcome) => void): Promise<void> {
  const undoneOperations = new Map(rows.flatMap(row => named.has(row.ordinal) && row.state === 'undone' && row.undoneOperationId ? [[row.ordinal, row.undoneOperationId] as const] : []));
  if (!undoneOperations.size) return;
  const ordinals = [...undoneOperations.keys()];
  const outcomes = await keepAsUndoStep(actions, project, jobId, ordinals,
    () => keepProjectMethodResults(jobId, ordinals, projectMethodKeepPorts(actions), undefined, { undoneOperations }));
  ordinals.forEach((ordinal, index) => { const outcome = outcomes[index]; if (outcome) onOutcome?.(ordinal, outcome); });
  await useAutomationJobsStore.getState().refresh().catch(() => undefined);
}
