import type { ProjectMethodCoverage } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { projectMethodItemHasStaleLook, STALE_PROJECT_LOOK_MESSAGE } from '@/lib/automation/project/jobs/projectMethodStaleResult';
import type { AutomationJobItem, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { ProjectLookLabel } from '@/lib/library/libraryDb';
import { matchesProjectPhotoHead } from '@/lib/library/projectPhotoHead';
import type { LibraryProject } from '@/lib/library/types';
import type { projectCardDocumentSummary } from './browserModel';
import { PROJECT_CARD_COPY as COPY } from './projectCardCopy';
import { projectMethodReviewIsLive, projectMethodReviewItemMissing, projectMethodReviewItemState, projectMethodReviewStopped } from './projectMethodReviewModel';
import type { OpenProjectMethodsFlow, ProjectMethodReviewSection } from './projectMethodsRequest';
import { EMPTY_PROJECT_PHOTO_QUERY, type ProjectPhotoQuery } from './projectPhotoQueryModel';

export type ProjectWaitingDestination =
  | { kind: 'review'; jobId: string; section: ProjectMethodReviewSection }
  | { kind: 'new-photos'; methodId?: string; photoIds: readonly string[]; signature: string }
  | { kind: 'stale-look'; methodId: string }
  | { kind: 'cull'; flag: 'reject' | 'unflagged' };

export interface ProjectWaiting {
  readonly label: string;
  readonly destination: ProjectWaitingDestination;
}

export function projectWaitingMethodsFlow(destination: ProjectWaitingDestination): OpenProjectMethodsFlow | null {
  if (destination.kind === 'review') return { reviewJobId: destination.jobId, reviewSection: destination.section };
  if (destination.kind === 'stale-look') return { reviewJobId: null, staleLookId: destination.methodId };
  if (destination.kind === 'new-photos') {
    const { methodId, photoIds } = destination;
    return { reviewJobId: null, newPhotos: { ...(methodId ? { methodId } : {}), photoIds } };
  }
  return null;
}

export function projectWaitingCullQuery(destination: ProjectWaitingDestination): ProjectPhotoQuery | null {
  return destination.kind === 'cull' ? { ...EMPTY_PROJECT_PHOTO_QUERY, flag: destination.flag } : null;
}

/** The same method record drives the preview shown in the Hub and the review opened from it. */
export function projectWaitingMethod(jobs: readonly AutomationJobRecord[]): AutomationJobRecord | undefined {
  return jobs.reduce<AutomationJobRecord | undefined>((latest, job) => {
    if (!latest) return job;
    const live = projectMethodReviewIsLive(job);
    if (live !== projectMethodReviewIsLive(latest)) return live ? job : latest;
    return job.createdAt > latest.createdAt ? job : latest;
  }, undefined);
}

export function projectMethodWaiting(
  job: AutomationJobRecord,
  items: readonly AutomationJobItem[],
  looks?: readonly ProjectLookLabel[],
  project?: Pick<LibraryProject, 'documents'>,
): ProjectWaiting | null {
  const targets = job.plan.projectMethod?.targets ?? [];
  const live = projectMethodReviewIsLive(job);
  const blockedByStaleLook = job.outcome?.kind === 'failed' && job.outcome.error === STALE_PROJECT_LOOK_MESSAGE;
  const byOrdinal = new Map(items.map(item => [item.ordinal, item]));
  const refsById = project && !live ? new Map(project.documents.map(ref => [ref.id, ref])) : null;
  let done = 0, ready = 0, checks = 0;
  for (const [ordinal, target] of targets.entries()) {
    const item = byOrdinal.get(ordinal);
    const ref = refsById?.get(target.documentRefId);
    const targetStale = !!ref && target.headTileDocumentId !== undefined
      && (!matchesProjectPhotoHead(ref, { tileDocumentId: target.headTileDocumentId, revisionAtAdd: target.revisionAtAdd })
        || (target.versionCount !== undefined && (ref.versions?.length ?? 0) !== target.versionCount))
      && !(item?.methodKeep?.publication && matchesProjectPhotoHead(ref, {
        tileDocumentId: item.methodKeep.publication.headTileDocumentId,
        revisionAtAdd: item.methodKeep.publication.documentRevision,
      }));
    if (targetStale) {
      done++;
      continue;
    }
    if (!item || projectMethodReviewItemMissing(item, target.documentRefId, !live)) {
      if (!blockedByStaleLook) checks++;
      continue;
    }
    const state = projectMethodReviewItemState(item);
    if (state !== 'pending' && state !== 'running') done++;
    if (state === 'changed') ready++;
    else if (state !== 'kept' && state !== 'undone' && !projectMethodItemHasStaleLook(item)
      && !(blockedByStaleLook && (state === 'pending' || state === 'running'))) checks++;
  }
  const review = (section: ProjectMethodReviewSection, label: string): ProjectWaiting => ({
    label, destination: { kind: 'review', jobId: job.id, section },
  });
  if (live) return review('progress', COPY.preparing(done, targets.length));
  if (ready) return review('ready', COPY.ready(ready));
  if (!blockedByStaleLook && projectMethodReviewStopped(job, done, targets.length)) return review('stopped', COPY.stopped(done, targets.length));
  if (checks) return review('checks', COPY.checks(checks));
  if (blockedByStaleLook || items.some(projectMethodItemHasStaleLook)) {
    const saved = looks?.find(look => look.methodId === job.plan.recipeId);
    if (saved) return projectStaleLookWaiting([saved]);
    return review('checks', COPY.staleLook(job.plan.recipeSnapshot.name));
  }
  return null;
}

export function projectNewLookPhotos(looks: readonly ProjectLookLabel[], coverage: ReadonlyMap<string, ProjectMethodCoverage>) {
  const available = looks.filter(look => !look.stale);
  if (!available.length) return { photoIds: [], look: undefined };
  const fresh = new Set(coverage.get(looks[0]?.methodId ?? '')?.newPhotoIds);
  for (const { methodId } of looks.slice(1)) {
    const ids = new Set(coverage.get(methodId)?.newPhotoIds);
    for (const id of fresh) if (!ids.has(id)) fresh.delete(id);
  }
  return { photoIds: [...fresh], look: available.length === 1 ? available[0] : undefined };
}

export function projectStaleLookWaiting(looks: readonly ProjectLookLabel[]): ProjectWaiting | null {
  const stale = looks.find(look => look.stale);
  return stale ? { label: COPY.staleLook(stale.name), destination: { kind: 'stale-look', methodId: stale.methodId } } : null;
}

export function projectCullWaiting({ allPhotos, rejects, unflagged }: ReturnType<typeof projectCardDocumentSummary>, total: number): ProjectWaiting | null {
  if (rejects) return { label: COPY.rejectsToReview(rejects), destination: { kind: 'cull', flag: 'reject' } };
  return unflagged > 0 && unflagged < total
    ? { label: COPY.leftToSort(unflagged, allPhotos), destination: { kind: 'cull', flag: 'unflagged' } } : null;
}
