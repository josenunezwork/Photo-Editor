import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import type { LibraryProject } from '@/lib/library/types';
import { projectMethodFixHead, type ProjectMethodFix } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useLibraryStore } from '@/state/libraryStore';
import { projectChangeUndone, recordedWrite, retireProjectChange, takeBackProjectChange } from '@/state/projectChangeOrder';
import { groupDecisionRowKey, type GroupDecisionSnapshot, type GroupDecisionStore } from '@/ui/projects/project-methods-lazy/projectMethodGroupDecisions';
import { loadFixes, type RecordedProjectMethodFixes } from '@/ui/projects/projectMethodFixes';
import { recordFixesReplacing, clearFixes } from '@/ui/projects/projectMethodFixRecords';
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

/** Each press and its step in the project's undo order, by its ledger write. */
const steps = new WeakMap<RecordedProjectMethodFixes, { readonly press: DeliveryPress; readonly step: ProjectChange }>();
/** What Redo made of a press: new records, so a strip or row that still holds the old decisions finds them here. */
const remade = new WeakMap<RecordedProjectMethodFixes, readonly CatalogueCheckDecision[]>();
const stepOf = (decisions: readonly CatalogueCheckDecision[]) => decisions[0]?.ledger && steps.get(decisions[0].ledger);

const storedProject = ({ id, createdAt }: ProjectKey) => useLibraryStore.getState().projects
  .find(project => project.id === id && project.createdAt === createdAt);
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
        const none = { restored: 0, changedSince: 0, missing: 0 };
        const stored = storedProject(project);
        if (!stored) return { status: 'gone', ...none };
        if (stored.deletedAt !== undefined) return { status: 'deleted', ...none };
        // A photo removed since keeps its records: nothing is undone for a photo that is no longer here.
        const here = new Set(stored.documents.map(ref => ref.id));
        const present = decisions.filter(({ row }) => here.has(row.documentRefId));
        const missing = decisions.length - present.length;
        if (present.length === 0) return { status: 'done', ...none, missing };
        const restored = press.takeBack(present);
        // Nothing taken back while the press's own records are still there is a failed write, not a newer choice: the
        // caller keeps the step for another try.
        if (restored === 0 && stillOwn({ ...press, decisions: present })) throw new Error('The choice could not be taken back.');
        return { status: 'done', restored, changedSince: present.length - restored, missing };
      },
      redo: () => decideAgain(press),
    },
  };
  steps.set(ledger, { press, step });
  return step;
}

/**
 * The same press on the same photos, all or nothing. Refused once the run is going again, a photo has a new saved
 * head, or anyone decided or fixed one of them since. Throws when storage fails, so Redo stays there for another try.
 */
function decideAgain(press: DeliveryPress): ProjectChange | null {
  const { project, store, snapshot, ledger } = press;
  const { jobId } = snapshot;
  const live = storedProject(project);
  const status = useAutomationJobsStore.getState().jobs.find(job => job.id === jobId)?.status;
  const read = store.load(jobId), fixes = loadFixes(project);
  if (!live || live.deletedAt !== undefined || (status !== 'succeeded' && status !== 'failed' && status !== 'cancelled')) return null;
  if (!read.ok || !fixes.ok) throw new Error('The saved choices could not be read.');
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
  if (!written) throw new Error('The choice could not be saved.');
  const decided = store.setGroupDecision(snapshot);
  if (!decided.ok) {
    clearFixes(project, jobId, written.records.map(({ ordinal, kind, decidedAt }) => {
      const restore = written.replaced.find(fix => fix.ordinal === ordinal && fix.jobId === jobId);
      return { ordinal, kind, decidedAt, ...(restore ? { restore } : {}) };
    }), undefined, written.evicted);
    if (decided.reason === 'storage') throw new Error('The choice could not be saved.');
    return null;
  }
  const saved = store.load(jobId);
  const decisions = press.decisions.map(({ row, kind }) => ({
    row, kind, ledger: written, record: saved.ok ? saved.records.get(groupDecisionRowKey(row)) ?? null : null,
  }));
  remade.set(ledger, decisions);
  return deliveryStep({ ...press, ledger: written, decisions });
}

/** A press as it stands now: its own decisions, or the ones the last Redo made of it. */
export function currentPress(decisions: readonly CatalogueCheckDecision[]): readonly CatalogueCheckDecision[] {
  let current = decisions;
  for (;;) {
    const next = current[0]?.ledger && remade.get(current[0].ledger);
    if (!next) return current;
    current = next;
  }
}

/**
 * The strip's and the row's own Undo took a press back: its step leaves the order the same way Cmd+Z takes it out.
 * When storage refused the write the choice still stands, and so does its step.
 */
export function settleDeliveryStep(decisions: readonly CatalogueCheckDecision[], taken: number): void {
  const found = stepOf(decisions);
  if (!found || (taken === 0 && stillOwn(found.press))) return;
  const { step } = found;
  if (taken === decisions.length) takeBackProjectChange(step);
  else retireProjectChange(step);
}

/** Whether a press is taken back, by any Undo, and was not made again since. */
export function deliveryUndone(decisions: readonly CatalogueCheckDecision[]): boolean {
  const found = stepOf(currentPress(decisions));
  return found !== undefined && projectChangeUndone(found.step);
}
