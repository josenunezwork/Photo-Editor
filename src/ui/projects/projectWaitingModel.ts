import type { ProjectMethodCoverage } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { isStaleProjectLookOrRunError, projectMethodItemHasStaleLook } from '@/lib/automation/project/jobs/projectMethodStaleResult';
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

export interface ProjectWaitingPair {
  readonly waiting: ProjectWaiting | null;
  readonly secondaryWaiting: ProjectWaiting | null;
}

export function isProjectReviewWaitingPrioritized(waiting: ProjectWaiting | null): boolean {
  return waiting?.destination.kind === 'review'
    && (waiting.destination.section === 'ready' || waiting.destination.section === 'stopped');
}

/**
 * Resolves the primary and optional secondary waiting signals shown on the project strip:
 * 1. Live runs occupy the strip alone.
 * 2. Freshly replaced originals surface ahead of a finished Ready/stopped review while keeping that review visible beside them.
 * 3. Unkept Ready or stopped runs stay ahead of ordinary new photos so finished drafts are not forgotten.
 * 4. Stale looks prompt retry before offering new photos.
 * 5. New photos surface ahead of lingering checks while keeping the checks link beside them so neither signal hides the other.
 */
export function resolveProjectWaitingPair({
  reviewWaiting,
  staleWaiting,
  visibleNewWaiting,
  replacedOnlyMode = false,
}: {
  readonly reviewWaiting: ProjectWaiting | null;
  readonly staleWaiting: ProjectWaiting | null | undefined;
  readonly visibleNewWaiting: ProjectWaiting | null;
  readonly replacedOnlyMode?: boolean;
}): ProjectWaitingPair {
  const reviewIsLive = reviewWaiting?.destination.kind === 'review' && reviewWaiting.destination.section === 'progress';
  if (reviewIsLive) return { waiting: reviewWaiting, secondaryWaiting: null };
  if (replacedOnlyMode && visibleNewWaiting) {
    return { waiting: visibleNewWaiting, secondaryWaiting: reviewWaiting };
  }
  if (isProjectReviewWaitingPrioritized(reviewWaiting)) {
    return { waiting: reviewWaiting, secondaryWaiting: null };
  }
  if (staleWaiting) {
    return { waiting: reviewWaiting ?? staleWaiting, secondaryWaiting: null };
  }
  if (visibleNewWaiting) {
    const secondary = reviewWaiting?.destination.kind === 'review' && reviewWaiting.destination.section === 'checks'
      ? reviewWaiting
      : null;
    return { waiting: visibleNewWaiting, secondaryWaiting: secondary };
  }
  return { waiting: reviewWaiting ?? null, secondaryWaiting: null };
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

/** Orders project-method runs with live runs first (newest first), then finished runs (newest first). */
export function orderedProjectWaitingMethods(jobs: readonly AutomationJobRecord[]): AutomationJobRecord[] {
  return [...jobs].sort((a, b) => {
    const liveDiff = Number(projectMethodReviewIsLive(b)) - Number(projectMethodReviewIsLive(a));
    return liveDiff !== 0 ? liveDiff : b.createdAt - a.createdAt;
  });
}

/** The same method record drives the preview shown in the Hub and the review opened from it. */
export function projectWaitingMethod(jobs: readonly AutomationJobRecord[]): AutomationJobRecord | undefined {
  return orderedProjectWaitingMethods(jobs)[0];
}

export interface ResolvedProjectWaitingReview {
  readonly job: AutomationJobRecord | undefined;
  readonly waiting: ProjectWaiting | null;
  readonly ledgers: ReadonlyMap<string, { readonly items: readonly AutomationJobItem[]; readonly corruptCount: number }>;
}

/**
 * Selects the run that drives both the waiting line and the dialog's Review button:
 * 1. An active (live) run takes priority.
 * 2. Otherwise the newest run that still has unkept Ready results so a scoped replacement-only run never hides them.
 * 3. Otherwise the newest run with any remaining waiting state (stopped, checks, or stale look), falling back to newest run.
 */
export function selectProjectWaitingReview(
  jobs: readonly AutomationJobRecord[],
  itemsByJobId: ReadonlyMap<string, readonly AutomationJobItem[]>,
  looks?: readonly ProjectLookLabel[],
  project?: Pick<LibraryProject, 'documents'>,
): { readonly job: AutomationJobRecord | undefined; readonly waiting: ProjectWaiting | null } {
  const ordered = orderedProjectWaitingMethods(jobs);
  const first = ordered[0];
  if (!first) return { job: undefined, waiting: null };
  if (projectMethodReviewIsLive(first)) {
    const items = itemsByJobId.get(first.id) ?? [];
    return { job: first, waiting: projectMethodWaiting(first, items, looks, project) };
  }
  let firstNonReady: { readonly job: AutomationJobRecord; readonly waiting: ProjectWaiting } | null = null;
  for (const job of ordered) {
    const items = itemsByJobId.get(job.id);
    if (!items) continue;
    const waiting = projectMethodWaiting(job, items, looks, project);
    if (!waiting) continue;
    if (waiting.destination.kind === 'review' && waiting.destination.section === 'ready') {
      return { job, waiting };
    }
    firstNonReady ??= { job, waiting };
  }
  return firstNonReady ?? { job: first, waiting: null };
}

/** Loads item ledgers newest-first until an active run or a run with unkept Ready results is found. */
export async function resolveProjectWaitingReview(
  jobs: readonly AutomationJobRecord[],
  listItems: (jobId: string) => Promise<{ readonly items: readonly AutomationJobItem[]; readonly corruptCount: number }>,
  looks?: readonly ProjectLookLabel[],
  project?: Pick<LibraryProject, 'documents'>,
): Promise<ResolvedProjectWaitingReview> {
  const ordered = orderedProjectWaitingMethods(jobs);
  const ledgers = new Map<string, { readonly items: readonly AutomationJobItem[]; readonly corruptCount: number }>();
  const itemsByJobId = new Map<string, readonly AutomationJobItem[]>();
  const first = ordered[0];
  if (!first) return { job: undefined, waiting: null, ledgers };
  if (projectMethodReviewIsLive(first)) {
    const ledger = await listItems(first.id);
    ledgers.set(first.id, ledger);
    itemsByJobId.set(first.id, ledger.items);
    return { ...selectProjectWaitingReview(ordered, itemsByJobId, looks, project), ledgers };
  }
  for (const job of ordered) {
    const ledger = await listItems(job.id);
    ledgers.set(job.id, ledger);
    itemsByJobId.set(job.id, ledger.items);
    const waiting = projectMethodWaiting(job, ledger.items, looks, project);
    if (waiting?.destination.kind === 'review' && waiting.destination.section === 'ready') {
      return { job, waiting, ledgers };
    }
  }
  return { ...selectProjectWaitingReview(ordered, itemsByJobId, looks, project), ledgers };
}

export function projectMethodWaiting(
  job: AutomationJobRecord,
  items: readonly AutomationJobItem[],
  looks?: readonly ProjectLookLabel[],
  project?: Pick<LibraryProject, 'documents'>,
): ProjectWaiting | null {
  const targets = job.plan.projectMethod?.targets ?? [];
  const live = projectMethodReviewIsLive(job);
  const blockedByStaleLook = job.outcome?.kind === 'failed' && isStaleProjectLookOrRunError(job.outcome.error);
  const byOrdinal = new Map(items.map(item => [item.ordinal, item]));
  const refsById = project && !live ? new Map(project.documents.map(ref => [ref.id, ref])) : null;
  let done = 0, ready = 0, checks = 0;
  for (const [ordinal, target] of targets.entries()) {
    const item = byOrdinal.get(ordinal);
    const ref = refsById?.get(target.documentRefId);
    if (refsById && !ref) {
      done++;
      continue;
    }
    const recordedHead = item?.methodResult?.sourceHead ?? (target.headTileDocumentId !== undefined
      ? { headTileDocumentId: target.headTileDocumentId, revisionAtAdd: target.revisionAtAdd, versionCount: target.versionCount }
      : undefined);
    const targetStale = !!ref && recordedHead !== undefined
      && (!matchesProjectPhotoHead(ref, { tileDocumentId: recordedHead.headTileDocumentId, revisionAtAdd: recordedHead.revisionAtAdd })
        || (recordedHead.versionCount !== undefined && (ref.versions?.length ?? 0) !== recordedHead.versionCount))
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
