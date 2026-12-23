import {
  validFixedPhotoIds, type ProjectMethodFix, type ProjectMethodFixKind,
} from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { ProjectPhotoLooks } from '@/lib/automation/project/jobs/projectMethodCoverage';
import type { LibraryProject } from '@/lib/library/types';
import { loadGroupDecisions, subscribeGroupDecisions } from './groupDecisionRecords';
import { loadFixes, subscribeFixes } from './projectMethodFixes';

/**
 * The person's answers about photos a look held: Use the Original, Leave Out, or a fix of their own. They are saved in
 * two places. The page's buttons and Review's one-photo menu write the Fix ledger; Review's group buttons write only
 * its delivery decisions. Reading one place alone would act on an answer the person has since changed in the other.
 */

/**
 * Every answer on record, oldest first. On a tie Review's decision comes last, as in `captureReviewedDelivery`. While
 * Review's decisions cannot be read, no Use the Original counts: a later Leave Out could be among them.
 */
function loadPhotoAnswers(project: LibraryProject): readonly ProjectMethodFix[] {
  const ledger = loadFixes(project);
  const fixes = ledger.ok ? ledger.fixes : [];
  const decided = loadGroupDecisions(project);
  if (!decided) return fixes.filter(fix => fix.kind !== 'original').sort((left, right) => left.decidedAt - right.decidedAt);
  return [...fixes, ...decided.map(({ jobId, ordinal, documentRefId, kind, recordedHead, decidedAt }): ProjectMethodFix => {
    // A decision is made only on a photo still at the run's head, so that head is also the one it was answered on.
    const head = { tileDocumentId: recordedHead.headTileDocumentId, revisionAtAdd: recordedHead.revisionAtAdd, versionCount: recordedHead.versionCount };
    return { jobId, ordinal, documentRefId, kind: kind === 'omit' ? 'left-out' : 'original', recordedHead: head, fixedHead: head, decidedAt };
  })].sort((left, right) => left.decidedAt - right.decidedAt);
}

/** The newest answer about each photo, by photo id, held only while the photo is still the one it was given for. */
export function currentPhotoAnswers(project: LibraryProject): ReadonlyMap<string, ProjectMethodFix> {
  const current = new Map<string, ProjectMethodFix>();
  const refs = new Map(project.documents.map(ref => [ref.id, ref]));
  for (const answer of loadPhotoAnswers(project)) {
    // Only the answer's own photo: handing over the whole project costs answers times photos on every rating.
    const ref = refs.get(answer.documentRefId);
    if (ref && validFixedPhotoIds([ref], [answer]).size) current.set(ref.id, answer);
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
 * The kind of each answer that still settles its photo. A newer run that made a result for the photo asks again, so an
 * older answer no longer sends the photo past that result. Leave Out stands until the person answers again or keeps
 * the result: a new run alone never puts back a photo they left out.
 */
export function standingAnswerKinds(
  answers: ReadonlyMap<string, ProjectMethodFix>,
  looks: Pick<ProjectPhotoLooks, 'readyRuns' | 'runCreatedAt'> | null,
): ReadonlyMap<string, ProjectMethodFixKind> {
  return new Map([...answers].flatMap(([id, { jobId, kind, decidedAt }]) => {
    const ready = kind === 'left-out' ? undefined : looks?.readyRuns.get(id);
    const askedAgain = ready && ready.jobId !== jobId && ready.createdAt > (looks?.runCreatedAt.get(jobId) ?? decidedAt);
    return askedAgain ? [] : [[id, kind] as const];
  }));
}
