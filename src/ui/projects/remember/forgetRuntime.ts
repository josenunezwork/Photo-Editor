/**
 * The real ports for Forget and Put Back (ADR 0302). The page reaches this file only through `import()`.
 * Every write goes through an existing path the person already has: Review's Undo for a kept photo (the same bulk
 * ports Undo All Kept uses) and Review's Holds list for a draft. Nothing here deletes a draft, a kept result, a saved
 * version or an exported file, and the export list is only read.
 */
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import type { ProjectMethodUndoOutcome } from '@/lib/automation/project/jobs/projectMethodKeep';
import { undoProjectMethodResults } from '@/lib/automation/project/jobs/projectMethodUndoAll';
import {
  forgetRememberedFix, planForget, type ForgetOutcome, type ForgetPlan, type ForgetPorts, type ForgetTouch, type PutBackRefusal,
} from '@/lib/automation/project/record/forgetRememberedFix';
import { projectRecord } from '@/lib/automation/project/record/projectRecordHandle';
import { loadProjectDeliveryHeads, photoDeliveryHeadWitness } from '@/lib/library/projectDeliveryLedger';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { withBulkProjectMethodKeepPorts } from '@/ui/projects/project-methods-lazy/projectMethodKeepHost';
import { addHoldKeepingOthers, holdsHaveRoomFor } from '@/ui/projects/projectMethodReviewHolds';

/**
 * Why a kept photo did not go back, in the three words the screen has; null means it went back. Exhaustive on
 * purpose: a new Undo outcome fails typecheck here until someone decides which sentence it gets.
 */
export function putBackRefusalOf(outcome: ProjectMethodUndoOutcome): PutBackRefusal | null {
  switch (outcome) {
    case 'undone': return null;
    case 'edited': return 'edited';
    // An editor tab holds the photo: closing it there is what lets Undo run.
    case 'close-editor': case 'editor-check': case 'open-in-other-tab': case 'peer-tab': case 'editor-busy': return 'editor-open';
    case 'uncertain': case 'journal-check': case 'unavailable': case 'storage-refused': case 'undo-storage': return 'not-saved';
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}

/**
 * Kept photos whose exported file is the version kept now: the export list's witness for the photo equals its head
 * now. The list keeps one time per project, not per photo, so no date is read. No list on this device: none.
 */
export async function exportedRefIds(project: Pick<LibraryProject, 'id' | 'createdAt'>, refs: readonly LibraryDocumentRef[]): Promise<ReadonlySet<string>> {
  const ledger = await loadProjectDeliveryHeads({ projectId: project.id, projectCreatedAt: project.createdAt });
  if (!ledger) return new Set();
  return new Set(refs.filter(ref => ledger.heads[ref.id] === photoDeliveryHeadWitness(ref)).map(ref => ref.id));
}

export function forgetPorts(project: LibraryProject, actions: CanvasActions): ForgetPorts {
  return {
    db: projectRecord(),
    async undoKept(jobId, ordinals, onProgress) {
      // Read before the Undo so the record's event names the Keep operation the Undo reverses.
      const operationIds = new Map<number, string>();
      try {
        const { items } = await automationJobsDatabase.loadItemsWithJob(jobId, ordinals);
        for (const [ordinal, item] of items) if (item.methodKeep?.operationId) operationIds.set(ordinal, item.methodKeep.operationId);
      } catch { /* Without an id the event is left to the record's catch-up. */ }
      const report = await withBulkProjectMethodKeepPorts(actions, ports => undoProjectMethodResults(jobId, ordinals, ports, {
        onProgress: done => onProgress(done),
      }));
      void import('@/ui/projects/catalogue-flow/keepUndoStep').then(({ retireUndoneKeeps }) => retireUndoneKeeps(jobId)).catch(() => undefined);
      // The report, not progress: a batched journal can turn an early 'undone' into 'uncertain' when it settles.
      return report.results.map(({ ordinal, outcome }) => {
        const refusal = putBackRefusalOf(outcome);
        return { ordinal, undone: refusal === null, refusal, operationId: operationIds.get(ordinal) ?? null };
      });
    },
    hold: (jobId, ordinal, refId) => addHoldKeepingOthers({ id: project.id, createdAt: project.createdAt }, jobId, ordinal, refId),
    async draftsNow(fixId) {
      try {
        const [{ touchesOfFix }, { useAutomationJobsStore }] = await Promise.all([
          import('@/ui/projects/remember/rememberRuntime'), import('@/state/automationJobsStore'),
        ]);
        return (await touchesOfFix(project, useAutomationJobsStore.getState().jobs, fixId)).filter(touch => touch.now === 'draft');
      } catch {
        return [];
      }
    },
    holdRoom: jobId => holdsHaveRoomFor({ id: project.id, createdAt: project.createdAt }, jobId),
  };
}

export interface ForgetOpening {
  readonly plan: ForgetPlan;
  /** The exported kept photos' names, in the plan's order. */
  readonly exportedNames: readonly string[];
}

/** The plan for the dialog. An empty plan (nothing kept, nothing drafted) is the caller's cue to forget at once. */
export async function openForget(project: LibraryProject, fixId: string, touches: readonly (ForgetTouch & { readonly fixId: string })[]): Promise<ForgetOpening> {
  const refs = new Map(project.documents.map(ref => [ref.id, ref]));
  const keptRefs = touches.filter(touch => touch.fixId === fixId && touch.now === 'kept').flatMap(touch => refs.get(touch.refId) ?? []);
  const plan = planForget(fixId, touches, await exportedRefIds(project, keptRefs));
  return { plan, exportedNames: plan.exportedRefIds.flatMap(id => refs.get(id)?.title ?? []) };
}

/** Runs the person's choice from the dialog: Forget and Put Back (`putBack: true`) or Forget Only. */
export function runForget(project: LibraryProject, actions: CanvasActions, plan: ForgetPlan, putBack: boolean,
  onProgress?: (done: number, total: number) => void): Promise<ForgetOutcome> {
  return forgetRememberedFix({ project: { projectId: project.id, projectCreatedAt: project.createdAt }, plan, putBack, onProgress },
    forgetPorts(project, actions));
}
