import { normalizeHoldReason } from '@/lib/automation/project/context/contextTypes';
import { answerRunEnded, answerRunOf, sameAnswerRun, type AnswerRun, type PersonAnswer } from '@/lib/automation/project/decide';
import type { ProjectMethodFix } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import { sameProjectMethodSourceHead } from '@/lib/automation/project/jobs/projectMethodPlan';
import type { ProjectMethodSourceHead } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { ProjectMethodResultRow } from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import {
  captureGroupDecision, groupDecisionRowKey, holdFailureReason, type GroupDecisionRecord, type GroupDecisionStore,
} from '@/ui/projects/project-methods-lazy/projectMethodGroupDecisions';
import { splitNeedCheckDecisions } from '@/ui/projects/project-methods-lazy/projectMethodNeedCheckModel';
import { clearFix, clearFixes, recordFix, recordFixesReplacing, updateFixes } from '@/ui/projects/projectMethodFixRecords';
import { loadFixes, type RecordedProjectMethodFixes } from '@/ui/projects/projectMethodFixes';

/**
 * The one writer of a person's answers, Use the Original and Leave Out, about photos a run held. The project page, Full
 * Review, its one-photo menu, Undo and Redo all come here. An answer is saved in two places, the Fix ledger and the
 * delivery decisions, both or neither; `photoAnswers.ts` reads them back as one.
 */
export type ProjectKey = Pick<LibraryProject, 'id' | 'createdAt'>;

export interface GivenAnswer {
  readonly row: ProjectMethodResultRow;
  readonly kind: PersonAnswer;
  /** The saved delivery decision; Undo removes exactly this record. */
  readonly record: GroupDecisionRecord | null;
  /**
   * The press's whole Fix ledger write, shared by every answer of the press. Undo clears a photo's record from it only
   * while it is still that record, and puts back the record it replaced. Absent when another visit wrote it.
   */
  readonly ledger?: RecordedProjectMethodFixes;
}

/** What taking an answer back needs: an answer given in an earlier visit has only this. */
export type SavedAnswer = Pick<GivenAnswer, 'record' | 'ledger'> & { readonly row: Pick<ProjectMethodResultRow, 'ordinal' | 'documentRefId'> };

export type AnswersRefused = { readonly ok: false; readonly reason: 'stale' | 'storage' };
export type AnswersGiven = { readonly ok: true; readonly answers: readonly GivenAnswer[] };

export const storedProject = ({ id, createdAt }: ProjectKey): LibraryProject | undefined => useLibraryStore.getState().projects
  .find(project => project.id === id && project.createdAt === createdAt && project.deletedAt === undefined);

const fixHead = ({ headTileDocumentId: tileDocumentId, revisionAtAdd, versionCount }: ProjectMethodSourceHead) => ({ tileDocumentId, revisionAtAdd, versionCount });

/** A photo's own hold reason, as a closed token (never the raw failure text). */
export const heldReason = (row: Pick<ProjectMethodResultRow, 'failure'>) =>
  row.failure ? normalizeHoldReason(holdFailureReason(row.failure)) : 'unknown';

/**
 * The reason a press stores: the photos' shared hold token, so the project learns from it whichever button was
 * pressed. `'fix-this-photo'` when their reasons differ or any is unknown.
 */
export function answerReason(rows: readonly Pick<ProjectMethodResultRow, 'failure'>[]): string {
  const tokens = new Set(rows.map(heldReason));
  const [only] = tokens;
  return tokens.size === 1 && only !== undefined && only !== 'unknown' ? only : 'fix-this-photo';
}

/**
 * Saves one press, all or nothing, when nothing the person saw has changed: the run is the same one, by value, and has
 * ended, and every photo is still saved as the run saw it. `run` is the run as it was on the person's screen.
 */
export function decideAnswers({ project, run, store, rows, kind }: {
  readonly project: ProjectKey; readonly run: AnswerRun; readonly store: GroupDecisionStore;
  readonly rows: readonly ProjectMethodResultRow[]; readonly kind: PersonAnswer;
}): AnswersGiven | AnswersRefused {
  const job = useAutomationJobsStore.getState().jobs.find(item => item.id === run.jobId);
  const live = storedProject(project);
  if (!job || !live || rows.length === 0 || !sameAnswerRun(run, answerRunOf(job))) return { ok: false, reason: 'stale' };
  const read = store.load(run.jobId);
  if (!read.ok) return { ok: false, reason: 'storage' };
  const { eligible } = splitNeedCheckDecisions(rows, read, { project: live, scope: job.plan.projectMethod, terminal: answerRunEnded(job) });
  const photos = new Map(live.documents.map(ref => [ref.id, ref]));
  const entries = rows.flatMap(row => {
    const photo = photos.get(row.documentRefId);
    if (!photo || photo.source.kind === 'placeholder' || !row.recordedHead || !eligible.has(row)) return [];
    return [{ row, head: row.recordedHead, photo, fix: { jobId: run.jobId, ordinal: row.ordinal, kind, recordedHead: fixHead(row.recordedHead) } }];
  });
  if (entries.length < rows.length) return { ok: false, reason: 'stale' };
  const before = loadFixes(project);
  const ledger = before.ok ? recordFixesReplacing(project, entries) : null;
  if (!before.ok || !ledger) return { ok: false, reason: 'storage' };
  const written = loadFixes(project);
  const saved = store.setGroupDecision(captureGroupDecision(run.jobId, answerReason(rows), kind === 'original' ? 'original' : 'omit',
    entries.map(({ row, head }) => ({ ordinal: row.ordinal, documentRefId: row.documentRefId, recordedHead: head }))));
  if (!saved.ok) { putBack(project, written, before.fixes); return saved; }
  const decided = store.load(run.jobId);
  return { ok: true, answers: rows.map(row => ({ row, kind, ledger, record: decided.ok ? decided.records.get(groupDecisionRowKey(row)) ?? null : null })) };
}

/** An answer no delivery decision goes with: on a Ready card, or on a photo held by a run still going. The ledger keeps it alone. */
export function noteAnswer(project: ProjectKey, jobId: string, row: ProjectMethodResultRow, kind: PersonAnswer): boolean {
  const photo = storedProject(project)?.documents.find(ref => ref.id === row.documentRefId);
  return Boolean(photo && row.recordedHead && recordFix(project, { jobId, ordinal: row.ordinal, kind, recordedHead: fixHead(row.recordedHead) }, photo));
}

/** The way back from `noteAnswer`: the card's Clear Recorded Fix. */
export const clearNotedAnswer = (project: ProjectKey, jobId: string, ordinal: number): boolean => clearFix(project, jobId, ordinal);

/** Puts the ledger back as it was before a write whose other half failed, unless something was written to it since. */
function putBack(project: ProjectKey, written: ReturnType<typeof loadFixes>, before: readonly ProjectMethodFix[]): void {
  if (written.ok) updateFixes(project, undefined, fixes => JSON.stringify(fixes) === JSON.stringify(written.fixes) ? [...before] : null);
}

/** The answers whose saved decision is still the one the press made; null when the decisions cannot be read. */
export function standingAnswers<A extends SavedAnswer>(store: Pick<GroupDecisionStore, 'load'>, jobId: string, given: readonly A[]): readonly A[] | null {
  const read = store.load(jobId);
  if (!read.ok) return null;
  return given.filter(({ record }) => {
    const saved = record && read.records.get(groupDecisionRowKey(record));
    return saved && saved.kind === record.kind && saved.decidedAt === record.decidedAt && sameProjectMethodSourceHead(saved.recordedHead, record.recordedHead);
  });
}

/**
 * Takes answers back, all or nothing: those photos wait for the person again. An answer whose photo was answered again
 * since stays as it is, and so does a fix the person made since. The ledger goes first: left behind, it would still
 * settle the photo.
 */
export function takeBackAnswers(
  { project, jobId, store }: { readonly project: ProjectKey; readonly jobId: string; readonly store: GroupDecisionStore },
  given: readonly SavedAnswer[],
): { readonly ok: true; readonly taken: number } | AnswersRefused {
  const answers = standingAnswers(store, jobId, given);
  if (!answers) return { ok: false, reason: 'storage' };
  if (answers.length === 0) return { ok: false, reason: 'stale' };
  // An unreadable ledger settles no photo, so there is nothing in it to take back.
  const before = loadFixes(project);
  const own = (fixes: readonly ProjectMethodFix[]) => new Map(fixes.filter(fix => fix.jobId === jobId).map(fix => [fix.ordinal, fix]));
  const saved = own(before.ok ? before.fixes : []);
  const press = answers[0]!.ledger;
  const wrote = press && own(press.records), replaced = press && own(press.replaced);
  const matches = answers.flatMap(({ row: { ordinal, documentRefId } }) => {
    const fix = saved.get(ordinal);
    if (!fix || fix.documentRefId !== documentRefId || (fix.kind !== 'original' && fix.kind !== 'left-out')) return [];
    if (wrote && (wrote.get(ordinal)?.kind !== fix.kind || wrote.get(ordinal)?.decidedAt !== fix.decidedAt)) return [];
    const restore = replaced?.get(ordinal);
    return [{ ordinal, kind: fix.kind, decidedAt: fix.decidedAt, ...(restore ? { restore } : {}) }];
  });
  if (matches.length > 0 && !clearFixes(project, jobId, matches, undefined, press?.evicted)) return { ok: false, reason: 'storage' };
  const cleared = loadFixes(project);
  const undone = store.undo({ jobId, entries: answers.map(({ record }) => record!) });
  if (undone.ok) return { ok: true, taken: answers.length };
  if (matches.length > 0 && before.ok) putBack(project, cleared, before.fixes);
  return undone;
}
