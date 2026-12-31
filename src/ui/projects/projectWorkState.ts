import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { projectMethodJobs } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { loadProjectStrict } from '@/lib/library/libraryDb';
import { projectChangeName } from '@/lib/library/projectChangeNames';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import { diffProjectDeliveryState, loadProjectDeliveryHeads } from '@/lib/library/projectDeliveryLedger';
import { loadLastProjectExport } from '@/lib/library/lastProjectExports';
import { projectExportReceiptStatus, type ProjectExportReceipt, type ProjectExportReceiptStatus } from '@/lib/library/projectExportActivity';
import { projectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { projectStepRunning } from '@/state/projectLongStep';
import { newestTakenBackChange, projectChangesNewestFirst } from '@/state/projectUndoStack';
import { hasOwnEdit } from './overview/projectOverview';
import { projectUnsavedPhotoIds } from './projectEditorSession';
import { loadHoldsWithAsides } from './projectMethodReviewHolds';
import { resolveProjectWaitingReview } from './projectWaitingModel';
import { projectHeldPhotoIds } from './useProjectPhotoLookStates';

/** One step of the project's Undo, as plain data. */
export interface ProjectWorkStep {
  /** As Edit names it: "Keep", "Rating". */
  readonly name: string;
  /** What the person asked Ask for, when Ask made the step. */
  readonly asked: string | null;
  /** The photos the step still holds. */
  readonly photoIds: readonly string[];
  /** All photos it was made on, in its own order: "the third" stays the third after one has gone back. */
  readonly numberedIds: readonly string[];
  readonly canUndo: boolean;
  /** Undo can take single photos of it back and leave the rest. */
  readonly canUndoPart: boolean;
}

/**
 * How a project stands, read at this moment from where each fact is kept and held nowhere else: the stored project, the
 * page's Undo, the export record, Review's holds and the open tabs. Plain data, so a program can ask for it too.
 */
export interface ProjectWorkState {
  readonly projectId: string;
  readonly name: string;
  readonly photos: readonly { readonly id: string; readonly title: string; readonly hasSavedEdit: boolean }[];
  readonly selectedIds: readonly string[];
  /** Newest first. Undo forgets them when the page is left, so an empty list never means that nothing was ever done. */
  readonly steps: readonly ProjectWorkStep[];
  readonly redo: string | null;
  /** A Keep is running: its step is not in the list yet. */
  readonly working: boolean;
  readonly unsavedIds: readonly string[];
  readonly heldIds: readonly string[];
  /** Results of a look that wait for Keep. Null when they could not be read. */
  readonly readyToKeep: number | null;
  readonly delivery: {
    /** Unchanged since they were last exported. */
    readonly currentIds: readonly string[];
    readonly changedSinceIds: readonly string[];
    readonly neverIds: readonly string[];
    readonly last: (Pick<ProjectExportReceipt, 'at' | 'delivery' | 'total' | 'requested' | 'failed'> & { readonly status: ProjectExportReceiptStatus }) | null;
  };
}

async function workStep(change: ProjectChange): Promise<ProjectWorkStep> {
  const { kept, changes, cannot } = change;
  const numberedIds = changes.map(({ id }) => id).filter(id => id !== change.projectId);
  return { name: projectChangeName(change), asked: kept?.asked || null, canUndo: !cannot, canUndoPart: kept?.still !== undefined,
    photoIds: kept?.still ? await kept.still() : numberedIds, numberedIds };
}

/** Null when the project is not stored on this device. */
export async function readProjectWorkState(projectId: string): Promise<ProjectWorkState | null> {
  const project = await loadProjectStrict(projectId);
  if (!project || project.deletedAt !== undefined) return null;
  const { id, createdAt, documents } = project;
  const jobs = projectMethodJobs((await automationJobsDatabase.list()).jobs, project);
  const holds = new Map(jobs.map(job => {
    const read = loadHoldsWithAsides(project, job.id, at => job.plan.projectMethod?.targets[at]?.documentRefId);
    return [job.id, read.ok ? read.holds : new Map<number, string>()] as const;
  }));
  const waiting = jobs.length === 0 ? null
    : await resolveProjectWaitingReview(jobs, jobId => automationJobsDatabase.listItems(jobId), undefined, project, holds).catch(() => undefined);
  const tabs = useDocumentTabsStore.getState(), editor = useEditorStore.getState();
  const row = { projectId: id, projectCreatedAt: createdAt };
  const [ledger, last] = await Promise.all([loadProjectDeliveryHeads(row), loadLastProjectExport(row)]);
  // Unread is not "never exported": Ask must not say so.
  if (ledger === undefined || last === undefined) throw new Error('What was exported from this project could not be read.');
  const delivery = diffProjectDeliveryState(documents, ledger), heads = ledger?.heads ?? {};
  const changed = new Set(delivery.changedOrNew.map(ref => ref.id));
  const taken = newestTakenBackChange(id, createdAt), here = new Set(documents.map(ref => ref.id));
  return {
    projectId: id, name: project.name,
    photos: documents.map(ref => ({ id: ref.id, title: ref.title, hasSavedEdit: hasOwnEdit(ref) })),
    selectedIds: projectPhotoSelection(id).filter(photo => here.has(photo)),
    steps: await Promise.all(projectChangesNewestFirst(id, createdAt).map(workStep)),
    redo: taken ? projectChangeName(taken) : null,
    working: projectStepRunning(id),
    unsavedIds: [...projectUnsavedPhotoIds(project, tabs.tabs, tabs.activeTabId, editor.document, editor.dirty)],
    heldIds: [...projectHeldPhotoIds(project, jobs)],
    readyToKeep: waiting === undefined ? null : waiting?.waiting?.readyCount ?? 0,
    delivery: {
      currentIds: documents.filter(ref => !changed.has(ref.id)).map(ref => ref.id),
      changedSinceIds: delivery.changedOrNew.filter(ref => heads[ref.id] !== undefined).map(ref => ref.id),
      neverIds: delivery.changedOrNew.filter(ref => heads[ref.id] === undefined).map(ref => ref.id),
      last: last && { at: last.at, delivery: last.delivery, total: last.total, requested: last.requested, failed: last.failed, status: projectExportReceiptStatus(last) },
    },
  };
}
