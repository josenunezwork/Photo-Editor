import type { AnswerRun } from '@/lib/automation/project/decide';
import type { ProjectMethodFix } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import { useLibraryStore } from '@/state/libraryStore';
import { projectChangeUndone, recordedWrite, retireProjectChange, takeBackProjectChange } from '@/state/projectChangeOrder';
import { decideAnswers, standingAnswers, takeBackAnswers, type AnswerPlace, type GivenAnswer, type ProjectKey, type SavedAnswer } from '@/ui/projects/decide/answers';
import { groupDecisionRowKey, type GroupDecisionRecord, type GroupDecisionStore } from '@/ui/projects/project-methods-lazy/projectMethodGroupDecisions';
import { loadFixes, type RecordedProjectMethodFixes } from '@/ui/projects/projectMethodFixes';

interface DeliveryPress {
  readonly project: ProjectKey;
  readonly run: AnswerRun;
  readonly store: GroupDecisionStore;
  readonly answers: readonly GivenAnswer[];
}

interface PressStep { readonly press: DeliveryPress; readonly step: ProjectChange }

/** Each press and its step in the project's undo order, by its ledger write. */
const steps = new WeakMap<RecordedProjectMethodFixes, PressStep>();
/** What Redo made of a press: new records, so a strip or row that still holds the old answers finds them here. */
const remade = new WeakMap<RecordedProjectMethodFixes, readonly GivenAnswer[]>();
/** The newest presses of this visit by when they were saved, which is all Full Review's Resolved list knows of one. */
const recent = new Map<string, PressStep>();
const MAX_RECENT = 100;
const pressKey = ({ id, createdAt }: ProjectKey, jobId: string, decidedAt: number | undefined) => JSON.stringify([id, createdAt, jobId, decidedAt]);
const stepOf = (answers: readonly GivenAnswer[]) => answers[0]?.ledger && steps.get(answers[0].ledger);

const slotOf = (fix: Pick<ProjectMethodFix, 'jobId' | 'ordinal'>) => JSON.stringify([fix.jobId, fix.ordinal]);

const stillOwn = ({ store, run, answers }: DeliveryPress): boolean => standingAnswers(store, run.jobId, answers)?.length !== 0;

/** Puts one press of Use the Original or Leave Out, for one photo or many, in the project's undo order. */
export function recordDeliveryStep(press: DeliveryPress): void {
  const step = deliveryStep(press);
  // The step waits its turn behind writes asked for earlier; the row's own Undo can take the press back before that.
  void recordedWrite(press.project.id, () => Promise.resolve(), () => projectChangeUndone(step) ? null : step);
}

function deliveryStep(press: DeliveryPress): ProjectChange {
  const { project, run, answers } = press;
  const step: ProjectChange = {
    projectId: project.id, createdAt: project.createdAt, field: 'delivery',
    changes: answers.map(({ row, kind }) => ({ id: row.documentRefId, before: null, after: kind })),
    kept: {
      undo: () => {
        const none = { restored: 0, changedSince: 0, missing: 0 };
        const stored = useLibraryStore.getState().projects.find(item => item.id === project.id && item.createdAt === project.createdAt);
        if (!stored) return { status: 'gone', ...none };
        if (stored.deletedAt !== undefined) return { status: 'deleted', ...none };
        // A photo removed since keeps its records: nothing is undone for a photo that is no longer here.
        const here = new Set(stored.documents.map(ref => ref.id));
        const present = answers.filter(({ row }) => here.has(row.documentRefId));
        const missing = answers.length - present.length;
        if (present.length === 0) return { status: 'done', ...none, missing };
        const back = takeBackAnswers({ ...press, jobId: run.jobId }, present);
        // Refused by storage while the press still stands: the caller keeps the step for another try.
        if (!back.ok && back.reason === 'storage') throw new Error('The choice could not be taken back.');
        const restored = back.ok ? back.taken : 0;
        return { status: 'done', restored, changedSince: present.length - restored, missing };
      },
      redo: () => decideAgain(press),
    },
  };
  const made = { press, step };
  const [first] = answers;
  if (first?.ledger) steps.set(first.ledger, made);
  recent.set(pressKey(project, run.jobId, first?.record?.decidedAt), made);
  while (recent.size > MAX_RECENT) recent.delete(recent.keys().next().value!);
  return step;
}

/**
 * The same press on the same photos, all or nothing. Refused once the run has gone on, a photo has a new saved head,
 * or anyone decided or fixed one of them since. Throws when storage fails, so Redo stays there for another try.
 */
function decideAgain(press: DeliveryPress): ProjectChange | null {
  const { project, run, store, answers } = press;
  const [first] = answers;
  const read = store.load(run.jobId), fixes = loadFixes(project);
  if (!first?.ledger) return null;
  if (!read.ok || !fixes.ok) throw new Error('The saved choices could not be read.');
  const bySlot = (list: readonly ProjectMethodFix[]) => new Map(list.map(fix => [slotOf(fix), JSON.stringify(fix)]));
  const now = bySlot(fixes.fixes), before = bySlot(first.ledger.replaced);
  if (first.ledger.records.some(fix => now.get(slotOf(fix)) !== before.get(slotOf(fix)))
    || answers.some(({ row }) => read.records.has(groupDecisionRowKey(row)))) return null;
  const again = decideAnswers({ project, run, store, rows: answers.map(({ row }) => row), kind: first.kind });
  if (!again.ok) {
    if (again.reason === 'storage') throw new Error('The choice could not be saved.');
    return null;
  }
  remade.set(first.ledger, again.answers);
  return deliveryStep({ ...press, answers: again.answers });
}

/** A press as it stands now: its own answers, or the ones the last Redo made of it. */
function currentPress(answers: readonly GivenAnswer[]): readonly GivenAnswer[] {
  let current = answers;
  for (;;) {
    const next = current[0]?.ledger && remade.get(current[0].ledger);
    if (!next) return current;
    current = next;
  }
}

/**
 * A page's or Full Review's own Undo of a press. Its step leaves the project's undo order the same way Cmd+Z takes it
 * out. When storage refused the write the choice still stands, and so does its step.
 */
function takeBack(place: AnswerPlace, answers: readonly SavedAnswer[], found: PressStep | undefined): ReturnType<typeof takeBackAnswers> {
  const back = takeBackAnswers(place, answers);
  if (!found || (!back.ok && stillOwn(found.press))) return back;
  if (back.ok && back.taken === answers.length) takeBackProjectChange(found.step);
  else retireProjectChange(found.step);
  return back;
}

/** Takes back a press the caller made in this visit: its photos are as they were before it, an earlier answer included. */
export function takeBackPress(place: AnswerPlace, made: readonly GivenAnswer[]) {
  const answers = currentPress(made);
  return takeBack(place, answers, stepOf(answers));
}

/**
 * Takes back one press as Full Review lists it, also one from an earlier visit or another tab: its photos wait for the
 * person. No earlier answer returns, because Full Review cannot say it did (ADR 2053).
 */
export const takeBackSaved = (place: AnswerPlace, saved: readonly GroupDecisionRecord[]) =>
  takeBack(place, saved.map(record => ({ row: record, record })), recent.get(pressKey(place.project, place.jobId, saved[0]?.decidedAt)));

/** Whether a press is taken back, by any Undo, and was not made again since. */
export function deliveryUndone(answers: readonly GivenAnswer[]): boolean {
  const found = stepOf(currentPress(answers));
  return found !== undefined && projectChangeUndone(found.step);
}
