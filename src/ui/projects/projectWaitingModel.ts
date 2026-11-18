import type { ProjectMethodCoverage } from '@/lib/automation/project/jobs/projectMethodCoverage';
import type { AutomationJobItem, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { ProjectLookLabel } from '@/lib/library/libraryDb';
import type { projectCardDocumentSummary } from './browserModel';
import { PROJECT_CARD_COPY as COPY } from './projectCardCopy';
import { projectMethodReviewIsLive, projectMethodReviewItemMissing, projectMethodReviewItemState, projectMethodReviewStopped } from './projectMethodReviewModel';
import type { OpenProjectMethodsFlow, ProjectMethodReviewSection } from './projectMethodsRequest';
import { EMPTY_PROJECT_PHOTO_QUERY, type ProjectPhotoQuery } from './projectPhotoQueryModel';

export type ProjectWaitingDestination =
  | { kind: 'review'; jobId: string; section: ProjectMethodReviewSection }
  | { kind: 'new-photos'; methodId?: string; photoIds: readonly string[]; signature: string }
  | { kind: 'cull'; flag: 'reject' | 'unflagged' };

export interface ProjectWaiting {
  readonly label: string;
  readonly destination: ProjectWaitingDestination;
}

export function projectWaitingMethodsFlow(destination: ProjectWaitingDestination): OpenProjectMethodsFlow | null {
  if (destination.kind === 'review') return { reviewJobId: destination.jobId, reviewSection: destination.section };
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

export function projectMethodWaiting(job: AutomationJobRecord, items: readonly AutomationJobItem[]): ProjectWaiting | null {
  const targets = job.plan.projectMethod?.targets ?? [];
  const live = projectMethodReviewIsLive(job);
  const byOrdinal = new Map(items.map(item => [item.ordinal, item]));
  let done = 0, ready = 0, checks = 0;
  for (const [ordinal, target] of targets.entries()) {
    const item = byOrdinal.get(ordinal);
    if (!item || projectMethodReviewItemMissing(item, target.documentRefId, !live)) {
      checks++;
      continue;
    }
    const state = projectMethodReviewItemState(item);
    if (state !== 'pending' && state !== 'running') done++;
    if (state === 'changed') ready++;
    else if (state !== 'kept' && state !== 'undone') checks++;
  }
  const review = (section: ProjectMethodReviewSection, label: string): ProjectWaiting => ({
    label, destination: { kind: 'review', jobId: job.id, section },
  });
  if (live) return review('progress', COPY.preparing(done, targets.length));
  if (ready) return review('ready', COPY.ready(ready));
  if (projectMethodReviewStopped(job, done, targets.length)) return review('stopped', COPY.stopped(done, targets.length));
  return checks ? review('checks', COPY.checks(checks)) : null;
}

export function projectNewLookPhotos(looks: readonly ProjectLookLabel[], coverage: ReadonlyMap<string, ProjectMethodCoverage>) {
  const fresh = new Set(coverage.get(looks[0]?.methodId ?? '')?.newPhotoIds);
  for (const { methodId } of looks.slice(1)) {
    const ids = new Set(coverage.get(methodId)?.newPhotoIds);
    for (const id of fresh) if (!ids.has(id)) fresh.delete(id);
  }
  return { photoIds: [...fresh], look: looks.length === 1 ? looks[0] : undefined };
}

export function projectCullWaiting({ allPhotos, rejects, unflagged }: ReturnType<typeof projectCardDocumentSummary>, total: number): ProjectWaiting | null {
  if (rejects) return { label: COPY.rejectsToReview(rejects), destination: { kind: 'cull', flag: 'reject' } };
  return unflagged > 0 && unflagged < total
    ? { label: COPY.leftToSort(unflagged, allPhotos), destination: { kind: 'cull', flag: 'unflagged' } } : null;
}
