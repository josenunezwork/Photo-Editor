import { projectItemKeptCoversPhoto, type ProjectMethodCoverage } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { isStaleProjectLookOrRunError, projectMethodItemHasStaleLook } from '@/lib/automation/project/jobs/projectMethodStaleResult';
import type { AutomationJobItem, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { ProjectLookLabel } from '@/lib/library/libraryDb';
import { matchesProjectPhotoHead } from '@/lib/library/projectPhotoHead';
import type { LibraryProject } from '@/lib/library/types';
import { PROJECT_RUN_STATUS_COPY } from './projectRunStatusCopy';
import type { projectCardDocumentSummary } from './browserModel';
import { PROJECT_CARD_COPY as COPY } from './projectCardCopy';
import { projectMethodReviewIsLive, projectMethodReviewItemMissing, projectMethodReviewItemState, projectMethodReviewItemUnfinished, projectMethodReviewPaused, projectMethodReviewResumable, projectMethodReviewStopped } from './projectMethodReviewModel';
import type { OpenProjectMethodsFlow, ProjectMethodReviewSection } from './projectMethodsRequest';
import { EMPTY_PROJECT_PHOTO_QUERY, type ProjectPhotoQuery } from './projectPhotoQueryModel';

export type ProjectWaitingDestination =
  | { kind: 'review'; jobId: string; section: ProjectMethodReviewSection }
  | { kind: 'new-photos'; methodId?: string; photoIds: readonly string[]; signature: string; arrivals: boolean }
  | { kind: 'stale-look'; methodId: string }
  | { kind: 'cull'; flag: 'reject' | 'unflagged' };

export interface ProjectWaiting {
  readonly label: string;
  readonly compactLabel?: string;
  readonly leftToProcess?: number;
  /** A live run's settled share of its photos (0..1), the same count its label says; absent once the run ends. */
  readonly progress?: number;
  /** Unkept, unheld results of a finished run: the number in the label, for an action that keeps them all. */
  readonly readyCount?: number;
  /** Review offers Resume for this run, so the strip's action says so. */
  readonly resumable?: true;
  readonly destination: ProjectWaitingDestination;
  readonly reviewBatches?: readonly ProjectWaitingReviewBatch[];
}

export interface ProjectWaitingReviewBatch {
  readonly label: string;
  readonly destination: Extract<ProjectWaitingDestination, { kind: 'review' }>;
}

export interface ProjectWaitingPair {
  readonly waiting: ProjectWaiting | null;
  readonly secondaryWaiting: ProjectWaiting | null;
}

/** A run with results to keep, or stopped, comes before new photos. One whose results were all set aside (no `readyCount`) does not. */
export function isProjectReviewWaitingPrioritized(waiting: ProjectWaiting | null): boolean {
  return waiting?.destination.kind === 'review'
    && (waiting.destination.section === 'ready' ? !!waiting.readyCount : waiting.destination.section === 'stopped');
}

/**
 * Resolves the primary and optional secondary waiting signals shown on the project strip:
 * 1. Live runs occupy the strip alone.
 * 2. Freshly replaced originals surface ahead of a finished Ready/stopped review while keeping that review visible beside them.
 * 3. Unkept Ready or stopped runs stay ahead of ordinary new photos, with checks beside them.
 * 4. Stale looks prompt retry before offering new photos.
 * 5. New photos surface ahead of lingering checks while keeping the checks link beside them so neither signal hides the other.
 */
export function resolveProjectWaitingPair({
  reviewWaiting,
  secondaryReviewWaiting = null,
  staleWaiting,
  visibleNewWaiting,
  replacedOnlyMode = false,
}: {
  readonly reviewWaiting: ProjectWaiting | null;
  readonly secondaryReviewWaiting?: ProjectWaiting | null;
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
    return { waiting: reviewWaiting, secondaryWaiting: secondaryReviewWaiting };
  }
  if (staleWaiting) {
    return { waiting: reviewWaiting ?? staleWaiting, secondaryWaiting: secondaryReviewWaiting };
  }
  if (visibleNewWaiting) {
    const secondary = reviewWaiting?.destination.kind === 'review' && reviewWaiting.destination.section === 'checks'
      ? reviewWaiting
      : secondaryReviewWaiting ?? reviewWaiting;
    return { waiting: visibleNewWaiting, secondaryWaiting: secondary };
  }
  return { waiting: reviewWaiting, secondaryWaiting: secondaryReviewWaiting };
}

export function projectWaitingMethodsFlow(destination: ProjectWaitingDestination): OpenProjectMethodsFlow | null {
  if (destination.kind === 'review') return { reviewJobId: destination.jobId, reviewSection: destination.section };
  if (destination.kind === 'stale-look') return { reviewJobId: null, staleLookId: destination.methodId };
  if (destination.kind === 'new-photos') {
    const { methodId, photoIds, arrivals } = destination;
    return { reviewJobId: null, newPhotos: { ...(methodId ? { methodId } : {}), photoIds, ...(!arrivals && { waitingToTry: true }) } };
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

/** Saved Holds for one run: result ordinal to the photo it was held for. */
export type ProjectWaitingHolds = ReadonlyMap<number, string>;

interface ProjectWaitingReviewSelection extends ProjectWaitingPair {
  readonly job: AutomationJobRecord | undefined;
}

export interface ResolvedProjectWaitingReview extends ProjectWaitingReviewSelection {
  readonly ledgers: ReadonlyMap<string, { readonly items: readonly AutomationJobItem[]; readonly corruptCount: number }>;
}

function runLookDigest(job: AutomationJobRecord): string | undefined {
  try {
    const version = JSON.parse(job.plan.projectMethod?.versionJson ?? 'null') as { contentDigest?: unknown } | null;
    if (typeof version?.contentDigest === 'string' && version.contentDigest) return version.contentDigest;
  } catch { /* An unreadable look cannot establish that two runs are compatible. */ }
}

function reviewLookKey(job: AutomationJobRecord): string | undefined {
  const { recipeId, recipeVersion, projectMethod } = job.plan;
  if (!recipeId || !recipeVersion) return;
  if (projectMethod?.versionJson === undefined) return JSON.stringify([recipeId, recipeVersion]);
  const digest = runLookDigest(job);
  return digest && JSON.stringify([recipeId, recipeVersion, digest]);
}

/**
 * Drives the strip and the dialog's default Review job. Active and Ready work
 * take precedence. Each open check points to one source run, even when Ready leads.
 */
export function selectProjectWaitingReview(
  jobs: readonly AutomationJobRecord[],
  itemsByJobId: ReadonlyMap<string, readonly AutomationJobItem[]>,
  looks?: readonly ProjectLookLabel[],
  project?: Pick<LibraryProject, 'documents'>,
  holdsByJobId?: ReadonlyMap<string, ProjectWaitingHolds>,
  /** Photos the person settled themselves (`standingAnswerKinds`, still on that head): no longer an open check. */
  fixedPhotoIds?: ReadonlySet<string>,
): ProjectWaitingReviewSelection {
  const ordered = orderedProjectWaitingMethods(jobs);
  const first = ordered[0];
  if (!first) return { job: undefined, waiting: null, secondaryWaiting: null };
  if (projectMethodReviewIsLive(first)) {
    const items = itemsByJobId.get(first.id) ?? [];
    return { job: first, waiting: projectMethodWaiting(first, items, looks, project, holdsByJobId?.get(first.id)), secondaryWaiting: null };
  }
  const refsById = project && new Map(project.documents.map(ref => [ref.id, ref]));
  const kept = refsById ? keptPhotoIds(ordered, itemsByJobId, refsById) : undefined;
  const settledByLook = new Map<string, Set<string>>();
  const runs = ordered.flatMap(job => {
    const items = itemsByJobId.get(job.id);
    if (!items) return [];
    const key = reviewLookKey(job);
    const newerResults = key ? settledByLook.get(key) ?? new Set<string>() : undefined;
    // A run whose every Keep was undone is one the person went back from: its leftovers do not wait over earlier kept photos.
    const abandoned = isAbandonedRun(items);
    const run = readWaitingRun(job, items, looks, refsById, newerResults, holdsByJobId?.get(job.id), fixedPhotoIds, abandoned ? kept : undefined);
    // Only a settled result on the live head supersedes work from a compatible earlier run.
    if (key && newerResults) {
      for (const id of run.settledPhotoIds) newerResults.add(id);
      settledByLook.set(key, newerResults);
    }
    return [{ job, key, ...run }];
  });
  // `openChecks` is what the grid pins and counts. A photo changed since its run is in `openPhotos` too, so that its run
  // stays reachable, but it is named only when nothing else is open.
  const openPhotos = new Set<string>(), openChecks = new Set<string>();
  const reviewBatches: ProjectWaitingReviewBatch[] = [];
  type WaitingRun = { readonly job: AutomationJobRecord; readonly waiting: ProjectWaiting };
  let firstReady: WaitingRun | null = null;
  let firstNonReady: WaitingRun | null = null;
  for (const { job, key, waiting, checkPhotoIds, stalePhotoIds } of runs) {
    const before = openPhotos.size;
    for (const id of checkPhotoIds) { openPhotos.add(id); openChecks.add(id); }
    // A check on an obsolete head is a fallback even if its run is newer than a current result.
    const currentResults = key ? settledByLook.get(key) : undefined;
    for (const id of stalePhotoIds) {
      if (!currentResults?.has(id)) openPhotos.add(id);
    }
    const count = openPhotos.size - before;
    if (count) {
      reviewBatches.push({ label: COPY.reviewBatch(job.plan.recipeSnapshot?.name ?? looks?.find(look => look.methodId === job.plan.recipeId)?.name,
        count, job.plan.projectMethod?.targets.length ?? 0), destination: { kind: 'review', jobId: job.id, section: 'checks' } });
    }
    const section = waiting?.destination.kind === 'review' ? waiting.destination.section : undefined;
    if (waiting && section === 'ready') {
      firstReady ??= { job, waiting };
    } else if (waiting && (section !== 'checks' || count > 0 || (!checkPhotoIds.length && !stalePhotoIds.length))) {
      firstNonReady ??= { job, waiting };
    }
  }
  const primary = firstReady ?? firstNonReady;
  const newestCheckBatch = reviewBatches[0];
  const checksWaiting: ProjectWaiting | null = newestCheckBatch ? {
    label: COPY.checks(openChecks.size || openPhotos.size), destination: newestCheckBatch.destination,
    ...(reviewBatches.length > 1 ? { reviewBatches } : {}),
  } : null;
  if (primary?.waiting.destination.kind === 'review' && primary.waiting.destination.section === 'checks'
    && newestCheckBatch?.destination.jobId === primary.job.id) {
    return { job: primary.job, waiting: checksWaiting, secondaryWaiting: null };
  }
  return { job: primary?.job ?? first, waiting: primary?.waiting ?? null, secondaryWaiting: checksWaiting };
}

/**
 * How many photos each finished run marked for a check are still open, by run id, with the rules the project page uses:
 * a photo the person settled, removed, or prepared again with a compatible newer run no longer waits. Only a check
 * found in the ledger can count as settled, so a missing or short ledger leaves the run's own number standing.
 */
export function openLookRunChecks(
  jobs: readonly AutomationJobRecord[],
  itemsByJobId: ReadonlyMap<string, readonly AutomationJobItem[]>,
  project: Pick<LibraryProject, 'documents'>,
  fixedPhotoIds: ReadonlySet<string>,
): ReadonlyMap<string, number> {
  const refsById = new Map(project.documents.map(ref => [ref.id, ref]));
  const finished = orderedProjectWaitingMethods(jobs.filter(entry => !projectMethodReviewIsLive(entry)));
  const kept = keptPhotoIds(finished, itemsByJobId, refsById);
  const settledByLook = new Map<string, Set<string>>();
  const counts = new Map<string, number>();
  for (const job of finished) {
    const items = itemsByJobId.get(job.id);
    if (!items) continue;
    const key = reviewLookKey(job);
    const newer = key ? settledByLook.get(key) ?? new Set<string>() : new Set<string>();
    const run = readWaitingRun(job, items, undefined, refsById, newer, undefined, fixedPhotoIds, isAbandonedRun(items) ? kept : undefined);
    const open = new Set([...run.checkPhotoIds, ...run.stalePhotoIds.filter(id => !newer.has(id))]);
    const resolved = items.filter(item => item.needsCheck && !open.has(item.documentRefId)).length;
    counts.set(job.id, Math.max(0, (job.batchSummary?.needsCheck ?? 0) - resolved));
    if (key) settledByLook.set(key, new Set([...newer, ...run.settledPhotoIds]));
  }
  return counts;
}

/** Loads finished item ledgers newest-first, or just the latest live run's progress metadata. */
export async function resolveProjectWaitingReview(
  jobs: readonly AutomationJobRecord[],
  listItems: (jobId: string) => Promise<{ readonly items: readonly AutomationJobItem[]; readonly corruptCount: number }>,
  looks?: readonly ProjectLookLabel[],
  project?: Pick<LibraryProject, 'documents'>,
  holdsByJobId?: ReadonlyMap<string, ProjectWaitingHolds>,
): Promise<ResolvedProjectWaitingReview> {
  const ordered = orderedProjectWaitingMethods(jobs);
  const ledgers = new Map<string, { readonly items: readonly AutomationJobItem[]; readonly corruptCount: number }>();
  const itemsByJobId = new Map<string, readonly AutomationJobItem[]>();
  const first = ordered[0];
  const jobsToRead = first && projectMethodReviewIsLive(first)
    ? first.batchSummary?.candidateStorageBytes === undefined ? [first] : []
    : ordered;
  for (const job of jobsToRead) {
    try {
      const ledger = await listItems(job.id);
      ledgers.set(job.id, ledger);
      itemsByJobId.set(job.id, ledger.items);
    } catch (error) {
      // A failed older read cannot invalidate Ready results already selected from newer ledgers.
      const selection = selectProjectWaitingReview(ordered, itemsByJobId, looks, project, holdsByJobId);
      if (selection.waiting?.destination.kind === 'review' && selection.waiting.destination.section === 'ready') {
        return { ...selection, ledgers };
      }
      throw error;
    }
  }
  return { ...selectProjectWaitingReview(ordered, itemsByJobId, looks, project, holdsByJobId), ledgers };
}

export function projectMethodWaiting(
  job: AutomationJobRecord,
  items: readonly AutomationJobItem[],
  looks?: readonly ProjectLookLabel[],
  project?: Pick<LibraryProject, 'documents'>,
  holds?: ProjectWaitingHolds,
): ProjectWaiting | null {
  const refsById = project && new Map(project.documents.map(ref => [ref.id, ref]));
  return readWaitingRun(job, items, looks, refsById, undefined, holds).waiting;
}

function isAbandonedRun(items: readonly AutomationJobItem[]): boolean {
  return items.some(item => item.methodKeep?.state === 'undone') && !items.some(item => item.methodKeep?.state === 'kept');
}

/**
 * Photos covered by a Keep in any read run (same rule as `projectMethodCoverage`). Used only to ignore leftover
 * open results from an abandoned run (one whose every Keep was undone) so going back to an earlier look stays clean.
 */
function keptPhotoIds(jobs: readonly AutomationJobRecord[], itemsByJobId: ReadonlyMap<string, readonly AutomationJobItem[]>,
  refsById: ReadonlyMap<string, LibraryProject['documents'][number]>): ReadonlySet<string> {
  const out = new Set<string>();
  for (const job of jobs) {
    const items = itemsByJobId.get(job.id);
    const targets = job.plan.projectMethod?.targets;
    if (!items) continue;
    for (const item of items) {
      const ref = refsById.get(item.documentRefId);
      if (ref && projectItemKeptCoversPhoto(item.methodKeep, targets?.[item.ordinal], ref)) out.add(ref.id);
    }
  }
  return out;
}

function readWaitingRun(
  job: AutomationJobRecord,
  items: readonly AutomationJobItem[],
  looks: readonly ProjectLookLabel[] | undefined,
  refsById: ReadonlyMap<string, LibraryProject['documents'][number]> | undefined,
  newerResults?: ReadonlySet<string>,
  holds?: ProjectWaitingHolds,
  fixedPhotoIds?: ReadonlySet<string>,
  abandonedKeptPhotos?: ReadonlySet<string>,
) {
  const targets = job.plan.projectMethod?.targets ?? [];
  const live = projectMethodReviewIsLive(job);
  if (live && job.batchSummary?.candidateStorageBytes !== undefined) {
    return {
      waiting: { label: COPY.preparing(job.batchSummary.completed, targets.length),
        progress: job.batchSummary.completed / Math.max(1, targets.length),
        destination: { kind: 'review' as const, jobId: job.id, section: 'progress' as const } },
      checkPhotoIds: [],
      settledPhotoIds: [],
      stalePhotoIds: [],
    };
  }
  const blockedByStaleLook = job.outcome?.kind === 'failed' && isStaleProjectLookOrRunError(job.outcome.error);
  const byOrdinal = new Map(items.map(item => [item.ordinal, item]));
  const checkPhotoIds: string[] = [], settledPhotoIds: string[] = [], stalePhotoIds: string[] = [];
  let done = 0, ready = 0, held = 0, unfinished = 0;
  for (const [ordinal, target] of targets.entries()) {
    const item = byOrdinal.get(ordinal);
    const ref = live ? undefined : refsById?.get(target.documentRefId);
    if (!live && refsById && !ref) {
      done++;
      continue;
    }
    const recordedHead = item?.methodResult?.sourceHead ?? item?.methodFailureSourceHead ?? (target.headTileDocumentId !== undefined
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
      if (ref.source.kind !== 'placeholder' && item && !projectMethodReviewItemMissing(item, target.documentRefId, true)
        && !projectMethodItemHasStaleLook(item)) {
        const state = projectMethodReviewItemState(item);
        if ((state === 'changed' || state === 'needs-check') && !fixedPhotoIds?.has(target.documentRefId)) stalePhotoIds.push(target.documentRefId);
      }
      continue;
    }
    if (!item || projectMethodReviewItemMissing(item, target.documentRefId, !live)) {
      if (!blockedByStaleLook && !newerResults?.has(target.documentRefId) && !fixedPhotoIds?.has(target.documentRefId)) checkPhotoIds.push(target.documentRefId);
      continue;
    }
    const state = projectMethodReviewItemState(item);
    const settled = !projectMethodReviewItemUnfinished(state);
    const staleLook = projectMethodItemHasStaleLook(item);
    if (settled) {
      done++;
      if (!staleLook) settledPhotoIds.push(target.documentRefId);
    }
    if (newerResults?.has(target.documentRefId)) continue;
    if (!settled) unfinished++;
    // A Hold belongs to the photo it was saved for, as in Review; a held draft is neither ready nor a check.
    if (state === 'changed') {
      if (abandonedKeptPhotos?.has(target.documentRefId)) continue;
      if (holds?.get(ordinal) === target.documentRefId) held++;
      else ready++;
    }
    else if (state !== 'kept' && state !== 'undone' && !staleLook && !fixedPhotoIds?.has(target.documentRefId)
      && !abandonedKeptPhotos?.has(target.documentRefId)
      && (settled || job.status === 'succeeded')) checkPhotoIds.push(target.documentRefId);
  }
  const result = (waiting: ProjectWaiting | null) => ({ waiting, checkPhotoIds, settledPhotoIds, stalePhotoIds });
  const review = (section: ProjectMethodReviewSection, label: string): ProjectWaiting => ({
    label, destination: { kind: 'review', jobId: job.id, section },
  });
  if (live) return result({ ...review('progress', COPY.preparing(done, targets.length)), progress: done / Math.max(1, targets.length) });
  // A Look run that paused itself records why on the job (`methodHold`); a person's own pause has none.
  const holdReason = job.methodHold?.kind;
  const stopped = !blockedByStaleLook && projectMethodReviewStopped(job, done, targets.length);
  const paused = projectMethodReviewPaused(job);
  const pendingNote = (stopped || paused) && unfinished > 0 ? { leftToProcess: unfinished } : {};
  // After an update of the editor Keep refuses everything this look made: the look waits, not its drafts and checks.
  const setBack = ready + held + checkPhotoIds.length > 0 ? looks?.find(look => look.stale && look.methodId === job.plan.recipeId) : undefined;
  if (setBack) return { waiting: projectStaleLookWaiting([setBack]), checkPhotoIds: [], settledPhotoIds, stalePhotoIds: [] };
  // The look was tried again since: what this run left can neither be kept nor resumed, and its photos wait for the new version.
  const digest = runLookDigest(job);
  if (digest && looks?.some(look => look.methodId === job.plan.recipeId && look.outdatedDigests?.includes(digest))) {
    return { waiting: null, checkPhotoIds: [], settledPhotoIds, stalePhotoIds: [] };
  }
  // A run Review can resume is shown as stopped or paused even when photos are ready; the ready count rides in the label.
  if (!blockedByStaleLook && (paused || stopped) && projectMethodReviewResumable(job) && (ready > 0 || held > 0)) {
    const reason = COPY.holdReasons[holdReason ?? ''];
    const label = paused ? COPY.pausedAt(done, targets.length, ready, reason) : COPY.stoppedAt(done, targets.length, ready, reason);
    return result({ ...review('stopped', label), compactLabel: paused ? COPY.pausedCompact : COPY.stoppedCompact, resumable: true, ...pendingNote });
  }
  if (ready) return result({ ...review('ready', COPY.ready(ready)), compactLabel: COPY.cardReady(ready), readyCount: ready, ...pendingNote });
  if (held) return result({ ...review('ready', COPY.held(held)), ...pendingNote });
  // Resume lives in Review; the strip's own action stays Review, so the label only says a resume is offered there.
  if (stopped) {
    const hold = COPY.holdReasons[holdReason ?? ''];
    const label = projectMethodReviewResumable(job)
      ? (hold ? `${COPY.stoppedAt(done, targets.length, 0, hold)} · can resume` : COPY.stoppedResumable(done, targets.length))
      : COPY.stopped(done, targets.length);
    return result({ ...review('stopped', label), ...(projectMethodReviewResumable(job) ? { compactLabel: COPY.stoppedCompact, resumable: true as const } : {}), ...pendingNote });
  }
  const checkCount = checkPhotoIds.length || stalePhotoIds.length;
  if (checkCount) return result({ ...review('checks', COPY.checks(checkCount)), ...pendingNote });
  if (paused) {
    const hold = COPY.holdReasons[holdReason ?? ''];
    // Paused is waiting on the person, so it reads as stopped (yellow dot, Resume or Review), never as a live run.
    return result({
      ...review('stopped', hold ? COPY.pausedAt(done, targets.length, 0, hold) : PROJECT_RUN_STATUS_COPY.paused),
      compactLabel: COPY.pausedCompact,
      ...(projectMethodReviewResumable(job) ? { resumable: true as const } : {}),
      ...pendingNote,
    });
  }
  if (blockedByStaleLook || items.some(projectMethodItemHasStaleLook)) {
    const saved = looks?.find(look => look.methodId === job.plan.recipeId);
    if (saved) return result(projectStaleLookWaiting([saved]));
    return result(review('checks', COPY.staleLook(job.plan.recipeSnapshot.name)));
  }
  return result(null);
}

export function projectNewLookPhotos(looks: readonly ProjectLookLabel[], coverage: ReadonlyMap<string, ProjectMethodCoverage>) {
  const available = looks.filter(look => !look.stale);
  if (!available.length) return { photoIds: [], look: undefined };
  const fresh = new Set(coverage.get(available[0]!.methodId)?.newPhotoIds);
  for (const { methodId } of available.slice(1)) {
    const ids = new Set(coverage.get(methodId)?.newPhotoIds);
    for (const id of fresh) if (!ids.has(id)) fresh.delete(id);
  }
  return { photoIds: [...fresh], look: available.length === 1 ? available[0] : undefined };
}

export function projectStaleLookWaiting(looks: readonly ProjectLookLabel[]): ProjectWaiting | null {
  const stale = looks.find(look => look.stale);
  return stale ? { label: COPY.staleLook(stale.name), compactLabel: COPY.staleLookCard, destination: { kind: 'stale-look', methodId: stale.methodId } } : null;
}

export function projectCullWaiting({ allPhotos, rejects, unflagged }: ReturnType<typeof projectCardDocumentSummary>, total: number): ProjectWaiting | null {
  if (rejects) return { label: COPY.rejectsToReview(rejects), destination: { kind: 'cull', flag: 'reject' } };
  return unflagged > 0 && unflagged < total
    ? { label: COPY.leftToSort(unflagged, allPhotos), destination: { kind: 'cull', flag: 'unflagged' } } : null;
}
