import {
  sameProjectMethodFixHead, validFixedPhotoIds, type ProjectMethodFix, type ProjectMethodFixKind,
} from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { ProjectPhotoLooks } from '@/lib/automation/project/jobs/projectMethodCoverage';
import type { LibraryProject } from '@/lib/library/types';
import { loadGroupDecisions, recordKey, subscribeGroupDecisions } from './groupDecisionRecords';
import { loadFixes, subscribeFixes } from './projectMethodFixes';

/**
 * The person's answers about photos a look held: Use the Original, Leave Out, or a fix of their own. They are saved in
 * two places. The page's buttons and Review's one-photo menu write the Fix ledger; Review's group buttons write only
 * its delivery decisions. Reading one place alone would act on an answer the person has since changed in the other.
 */
export interface PhotoAnswer extends ProjectMethodFix {
  /**
   * Review's delivery decision says the same. Every Use the Original and Leave Out about a photo its finished run held
   * has had one since the Fix ledger began, so a ledger record of a held photo without one is an answer that Review's
   * Undo took back while it still left the ledger alone. An answer about a Ready card is in the ledger only. So is one
   * given in Review before the run had ended; nothing tells it from one taken back, so it waits too.
   */
  readonly decided: boolean;
}

/**
 * Every answer on record, newest first. On a tie Review's decision comes first, as in `captureReviewedDelivery`. While
 * either place cannot be read, no Use the Original counts: a later Leave Out could be in it.
 */
function loadPhotoAnswers(project: LibraryProject): readonly PhotoAnswer[] {
  const ledger = loadFixes(project);
  const saved = loadGroupDecisions(project);
  const decisions = new Map((saved ?? []).map(({ jobId, ordinal, documentRefId, kind, recordedHead, decidedAt }) => {
    // A decision is made only on a photo still at the run's head, so that head is also the one it was answered on.
    const head = { tileDocumentId: recordedHead.headTileDocumentId, revisionAtAdd: recordedHead.revisionAtAdd, versionCount: recordedHead.versionCount };
    const answer: PhotoAnswer = { jobId, ordinal, documentRefId, kind: kind === 'omit' ? 'left-out' : 'original',
      recordedHead: head, fixedHead: head, decidedAt, decided: true };
    return [recordKey(answer), answer];
  }));
  const fixes = (ledger.ok ? ledger.fixes : []).map((fix): PhotoAnswer => {
    const decision = decisions.get(recordKey(fix));
    return { ...fix, decided: decision?.kind === fix.kind && sameProjectMethodFixHead(decision.recordedHead, fix.recordedHead) };
  });
  const answers = [...decisions.values(), ...fixes].sort((left, right) => right.decidedAt - left.decidedAt);
  return ledger.ok && saved ? answers : answers.filter(({ kind }) => kind !== 'original');
}

/** The answers about each photo, by photo id, newest first: only those given for the photo as it is now. */
export function currentPhotoAnswers(project: LibraryProject): ReadonlyMap<string, readonly PhotoAnswer[]> {
  const current = new Map<string, PhotoAnswer[]>();
  const refs = new Map(project.documents.map(ref => [ref.id, ref]));
  for (const answer of loadPhotoAnswers(project)) {
    // Only the answer's own photo: handing over the whole project costs answers times photos on every rating.
    const ref = refs.get(answer.documentRefId);
    if (ref && validFixedPhotoIds([ref], [answer]).size) current.set(ref.id, [...current.get(ref.id) ?? [], answer]);
  }
  return current;
}

/** Reports a saved or undone answer in any project, from this tab or another. */
export function subscribePhotoAnswers(listener: () => void): () => void {
  const offFixes = subscribeFixes(listener);
  const offDecisions = subscribeGroupDecisions(listener);
  return () => { offFixes(); offDecisions(); };
}

/**
 * The kind of the answer that settles each photo: the one given last, whichever run it was given in. A photo is absent,
 * and waits for the person, when
 * - its Use the Original was taken back (`decided`), or
 * - another run made a result for it after that answer, or
 * - a newer run held it too and has no answer of its own. Records cannot tell whether it never had one or the person
 *   undid it, so the older answer does not send the photo.
 * Leave Out stands through all of these until the person answers again or keeps a result: in doubt a photo stays out.
 */
export function standingAnswerKinds(
  answers: ReadonlyMap<string, readonly PhotoAnswer[]>,
  looks: Pick<ProjectPhotoLooks, 'openRuns' | 'runCreatedAt'> | null,
): ReadonlyMap<string, ProjectMethodFixKind> {
  const standing = new Map<string, ProjectMethodFixKind>();
  for (const [id, given] of answers) {
    const open = looks?.openRuns.get(id) ?? [];
    const takenBack = ({ kind, decided, jobId }: PhotoAnswer) => (kind === 'original' || kind === 'left-out') && !decided
      && open.length > 0 && !open.some(run => run.ready && run.jobId === jobId);
    const last = given.find(answer => answer.kind === 'left-out' || !takenBack(answer));
    if (!last) continue;
    const answered = new Set(given.filter(answer => !takenBack(answer)).map(({ jobId }) => jobId));
    // An answer whose run is no longer on record counts as older than any run that is.
    const lastRunAt = looks?.runCreatedAt.get(last.jobId) ?? -Infinity;
    const asksAgain = last.kind !== 'left-out' && open.some(run => !answered.has(run.jobId)
      && (run.madeAt > last.decidedAt || (!run.ready && run.createdAt > lastRunAt)));
    if (!asksAgain) standing.set(id, last.kind);
  }
  return standing;
}
