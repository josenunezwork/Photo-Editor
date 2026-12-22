import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import type { LibraryProject } from '@/lib/library/types';
import { projectMethodFixHead, type ProjectMethodFix } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useLibraryStore } from '@/state/libraryStore';
import { projectChangeUndone, recordedWrite, retireProjectChange, takeBackProjectChange } from '@/state/projectChangeOrder';
import { groupDecisionRowKey, type GroupDecisionSnapshot, type GroupDecisionStore } from '@/ui/projects/project-methods-lazy/projectMethodGroupDecisions';
import { clearFixes, loadFixes, recordFixesReplacing, type RecordedProjectMethodFixes } from '@/ui/projects/projectMethodFixes';
import type { CatalogueCheckDecision } from './useCatalogueCheckQueue';

type ProjectKey = Pick<LibraryProject, 'id' | 'createdAt'>;

interface DeliveryPress {
  readonly project: ProjectKey;
  readonly store: GroupDecisionStore;
  /** What the press saved in the delivery-decision store. */
  readonly snapshot: GroupDecisionSnapshot;
  /** What it saved in the Fix ledger, shared by all its decisions. */
  readonly ledger: RecordedProjectMethodFixes;
  readonly decisions: readonly CatalogueCheckDecision[];
  /** Takes decisions back where they are still this press's own; returns how many. */
  readonly takeBack: (decisions: readonly CatalogueCheckDecision[]) => number;
}

/** Each press's step in the project's undo order, by its ledger write. */
const steps = new WeakMap<RecordedProjectMethodFixes, ProjectChange>();
const stepOf = (decisions: readonly CatalogueCheckDecision[]) => decisions[0]?.ledger && steps.get(decisions[0].ledger);

const liveProject = ({ id, createdAt }: ProjectKey) => useLibraryStore.getState().projects
  .find(project => project.id === id && project.createdAt === createdAt && project.deletedAt === undefined);
const slotOf = (fix: Pick<ProjectMethodFix, 'jobId' | 'ordinal'>) => JSON.stringify([fix.jobId, fix.ordinal]);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function stillOwn({ store, snapshot, decisions }: DeliveryPress): boolean {
  const read = store.load(snapshot.jobId);
  return !read.ok || decisions.some(({ row, record }) => record !== null && read.records.get(groupDecisionRowKey(row))?.decidedAt === record.decidedAt);
}

/** Puts one press of Use the Original or Leave It Out, for one photo or many, in the project's undo order. */
export function recordDeliveryStep(press: DeliveryPress): void {
  const step = deliveryStep(press);
  // The step waits its turn behind writes asked for earlier; the strip's own Undo can take the press back before that.
  void recordedWrite(press.project.id, () => Promise.resolve(), () => projectChangeUndone(step) ? null : step);
}

function deliveryStep(press: DeliveryPress): ProjectChange {
  const { project, decisions, ledger } = press;
  const step: ProjectChange = {
    projectId: project.id, createdAt: project.createdAt, field: 'delivery',
    changes: decisions.map(({ row, kind }) => ({ id: row.documentRefId, before: null, after: kind })),
    kept: {
      undo: () => {
        if (!liveProject(project)) return { status: 'gone', restored: 0, changedSince: 0, missing: 0 };
        const restored = press.takeBack(decisions);
        // Nothing taken back while the press's own records are still there is a failed write, not a newer choice: the
        // caller keeps the step for another try.
        if (restored === 0 && stillOwn(press)) throw new Error('The choice could not be taken back.');
        return { status: 'done', restored, changedSince: decisions.length - restored, missing: 0 };
      },
      redo: () => decideAgain(press),
    },
  };
  steps.set(ledger, step);
  return step;
}

/**
 * The same press on the same photos, all or nothing. Refused once the run is going again, a photo has a new saved
 * head, or anyone decided or fixed one of them since.
 */
function decideAgain(press: DeliveryPress): ProjectChange | null {
  const { project, store, snapshot, ledger } = press;
  const { jobId } = snapshot;
  const live = liveProject(project);
  const status = useAutomationJobsStore.getState().jobs.find(job => job.id === jobId)?.status;
  const read = store.load(jobId), fixes = loadFixes(project);
  if (!live || !read.ok || !fixes.ok || (status !== 'succeeded' && status !== 'failed' && status !== 'cancelled')) return null;
  const photos = new Map(live.documents.map(ref => [ref.id, ref]));
  const entries = [];
  for (const record of ledger.records) {
    const photo = photos.get(record.documentRefId);
    const slot = slotOf(record);
    if (!photo || !same(projectMethodFixHead(photo), record.fixedHead) || read.records.has(groupDecisionRowKey(record))
      || !same(fixes.fixes.find(fix => slotOf(fix) === slot), ledger.replaced.find(fix => slotOf(fix) === slot))) return null;
    entries.push({ fix: record, photo });
  }
  const written = recordFixesReplacing(project, entries);
  if (!written) return null;
  if (!store.setGroupDecision(snapshot).ok) {
    clearFixes(project, jobId, written.records.map(({ ordinal, kind, decidedAt }) => {
      const restore = written.replaced.find(fix => fix.ordinal === ordinal && fix.jobId === jobId);
      return { ordinal, kind, decidedAt, ...(restore ? { restore } : {}) };
    }), undefined, written.evicted);
    return null;
  }
  const saved = store.load(jobId);
  return deliveryStep({ ...press, ledger: written, decisions: press.decisions.map(({ row, kind }) => ({
    row, kind, ledger: written, record: saved.ok ? saved.records.get(groupDecisionRowKey(row)) ?? null : null,
  })) });
}

/** The strip's and the row's own Undo took a press back: its step leaves the order the same way Cmd+Z takes it out. */
export function settleDeliveryStep(decisions: readonly CatalogueCheckDecision[], taken: number): void {
  const step = stepOf(decisions);
  if (!step) return;
  if (taken === decisions.length) takeBackProjectChange(step);
  else retireProjectChange(step);
}

/** Whether a press was already taken back, by any Undo. */
export function deliveryUndone(decisions: readonly CatalogueCheckDecision[]): boolean {
  const step = stepOf(decisions);
  return step !== undefined && projectChangeUndone(step);
}
