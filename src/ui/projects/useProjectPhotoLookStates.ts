import { useEffect, useMemo, useRef, useState } from 'react';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import {
  projectMethodJobs,
  projectMethodPhotos,
  readProjectPhotoLooks,
  type ProjectPhotoLooks,
  type ProjectPhotoLookState,
} from '@/lib/automation/project/jobs/projectMethodCoverage';
import {
  resolveFixedLookStates, resolveHeldLookStates,
  type ProjectMethodFixKind, type ProjectPhotoResolvedLookState,
} from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { AutomationJobItem, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { photoReplacementEpoch, postReplaceTileDocumentIds } from '@/lib/library/projectPhotoHead';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { projectRunOrdinal } from './catalogue-flow/useProjectRunTileState';
import { currentPhotoAnswers, standingAnswerKinds, subscribePhotoAnswers, type PhotoAnswer } from './photoAnswers';
import { projectGridHoldReason, type ProjectGridHoldReason } from './projectGridCopy';
import { loadHoldsWithAsides, subscribeHolds } from './projectMethodReviewHolds';
import { useSameContents } from './useSameContents';

const EMPTY_LOOK_STATES: ReadonlyMap<string, ProjectPhotoLookState> = new Map();
const NO_FIXED_PHOTOS: ReadonlySet<string> = new Set();
const NO_HELD_PHOTOS: ReadonlySet<string> = new Set();

/**
 * Photos whose result in their newest Look run (the run whose draft the tile shows) is held in Review on this
 * device. A Hold names the photo it was saved for, so a hold on an ordinal now aimed elsewhere does not count.
 */
export function projectHeldPhotoIds(
  project: Pick<LibraryProject, 'id' | 'createdAt'>,
  jobs: readonly AutomationJobRecord[],
): ReadonlySet<string> {
  const newest = new Map<string, { job: AutomationJobRecord; ordinal: number }>();
  for (const job of jobs) {
    for (const [ordinal, target] of (job.plan.projectMethod?.targets ?? []).entries()) {
      const best = newest.get(target.documentRefId);
      if (!best || job.createdAt > best.job.createdAt) newest.set(target.documentRefId, { job, ordinal });
    }
  }
  const holdsByJob = new Map<string, ReadonlyMap<number, string>>();
  const held = new Set<string>();
  for (const [photoId, { job, ordinal }] of newest) {
    let holds = holdsByJob.get(job.id);
    if (!holds) {
      const loaded = loadHoldsWithAsides(project, job.id, at => job.plan.projectMethod?.targets[at]?.documentRefId);
      holds = loaded.ok ? loaded.holds : new Map();
      holdsByJob.set(job.id, holds);
    }
    if (holds.get(ordinal) === photoId) held.add(photoId);
  }
  return held.size ? held : NO_HELD_PHOTOS;
}

/** The person's answers about each photo, read again whenever one is saved or undone. */
export function usePhotoAnswers(project: LibraryProject): ReadonlyMap<string, readonly PhotoAnswer[]> {
  const [revision, setRevision] = useState(0);
  useEffect(() => subscribePhotoAnswers(() => setRevision(value => value + 1)), []);
  return useMemo(() => {
    void revision; // A saved answer changes only device storage, so the revision alone triggers the re-read.
    return currentPhotoAnswers(project);
  }, [project, revision]);
}

/**
 * Photos the person ever answered about, still on the head they had when they did, for offers to run a look: one is
 * never offered over an answer, even one that no longer settles the photo (`standingAnswerKinds`). A project with no
 * valid answer always returns the same empty set.
 */
export function useProjectFixedPhotoIds(answers: ReturnType<typeof usePhotoAnswers>): ReadonlySet<string> {
  return useSameContents(useMemo(() => answers.size ? new Set(answers.keys()) : NO_FIXED_PHOTOS, [answers]));
}

/** Tracks each photo's highest-settled look state from saved job ledgers without reading pixel bytes. */
export function useProjectPhotoLookStates(project: LibraryProject): ReadonlyMap<string, ProjectPhotoLookState> {
  return useProjectPhotoLookSnapshot(project).states;
}

export type ProjectPhotoLookStatus = 'loading' | 'unavailable' | 'ready';

/**
 * Stable signature of every photo-head field `readProjectPhotoLooks` inspects, so metadata-only edits
 * (rating, flag, rename, notes, product family) never trigger IndexedDB job-item reloads.
 */
function projectPhotoHeadSignature(project: LibraryProject): string {
  return projectMethodPhotos(project).map(ref => {
    const sourceTile = ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : '';
    const epoch = photoReplacementEpoch(ref);
    const postReplace = postReplaceTileDocumentIds(ref);
    const lineageIds = postReplace ? [...postReplace].join(',') : '';
    return `${ref.id}\u001f${ref.source.kind}\u001f${sourceTile}\u001f${ref.revisionAtAdd ?? ''}\u001f${ref.versions?.length ?? 0}\u001f${epoch}\u001f${lineageIds}`;
  }).join('\u001e');
}

export function useProjectPhotoLookSnapshot(project: LibraryProject): {
  readonly states: ReadonlyMap<string, ProjectPhotoLookState>;
  /**
   * `states` with fixed photos read as `fixed` and held ready photos as `held`; the same map as `states` when
   * nothing is fixed or held. Display only: exports and counts read `states`.
   */
  readonly resolvedStates: ReadonlyMap<string, ProjectPhotoResolvedLookState>;
  /** The answer that settles each photo the person settled. With `states` it decides what the page's exports send (`photoStanding.ts`). */
  readonly fixKinds: ReadonlyMap<string, ProjectMethodFixKind>;
  readonly status: ProjectPhotoLookStatus;
} {
  const answers = usePhotoAnswers(project);
  const hydration = useAutomationJobsStore(state => state.hydrationState);
  const jobRevision = useAutomationJobsStore(state =>
    JSON.stringify(projectMethodJobs(state.jobs, project).map(job => [job.id, job.status, job.updatedAt])));
  const headSignature = useMemo(() => projectPhotoHeadSignature(project), [project]);
  const projectRef = useRef(project);
  projectRef.current = project;
  const [snapshot, setSnapshot] = useState<{
    projectId: string;
    projectCreatedAt: number;
    headSignature: string;
    jobRevision: string;
    looks: ProjectPhotoLooks | null;
  } | null>(null);
  const latestJobRevisionRef = useRef(jobRevision);
  latestJobRevisionRef.current = jobRevision;
  const inFlightReadRef = useRef<{ readonly key: string; readonly controller: AbortController; dirty: boolean } | null>(null);
  const readKey = `${project.id}\u0000${project.createdAt}\u0000${headSignature}`;
  useEffect(() => {
    if (jobRevision === '[]') {
      inFlightReadRef.current?.controller.abort();
      inFlightReadRef.current = null;
      return;
    }
    const running = inFlightReadRef.current;
    if (running && running.key === readKey) {
      // Let an in-flight read finish so rapid run commits never starve tile states, then re-read once for the latest revision.
      running.dirty = true;
      return;
    }
    running?.controller.abort();
    const controller = new AbortController();
    const entry = { key: readKey, controller, dirty: false };
    inFlightReadRef.current = entry;
    const run = () => {
      entry.dirty = false;
      const targetProject = projectRef.current;
      const targetRevision = latestJobRevisionRef.current;
      void readProjectPhotoLooks(targetProject, {
        list: async () => ({ jobs: [...useAutomationJobsStore.getState().jobs], corruptCount: 0 }),
        listItems: id => automationJobsDatabase.listItems(id),
      }, controller.signal).then(looks => {
        if (!controller.signal.aborted) {
          setSnapshot({
            projectId: targetProject.id,
            projectCreatedAt: targetProject.createdAt,
            headSignature,
            jobRevision: targetRevision,
            looks,
          });
        }
      }).catch(() => {
        if (!controller.signal.aborted) {
          setSnapshot({
            projectId: targetProject.id,
            projectCreatedAt: targetProject.createdAt,
            headSignature,
            jobRevision: targetRevision,
            looks: null,
          });
        }
      }).finally(() => {
        if (controller.signal.aborted || inFlightReadRef.current !== entry) return;
        if (entry.dirty && latestJobRevisionRef.current !== '[]') run();
        else inFlightReadRef.current = null;
      });
    };
    run();
  }, [jobRevision, readKey, headSignature]);
  useEffect(() => () => {
    inFlightReadRef.current?.controller.abort();
    inFlightReadRef.current = null;
  }, [readKey]);
  // Keep settled badges across head updates while the background ledger read refreshes, so tile pills do not flash empty.
  const sameProject = snapshot?.projectId === project.id && snapshot.projectCreatedAt === project.createdAt;
  const looks = jobRevision !== '[]' && sameProject ? snapshot.looks : null;
  const states = useSameContents(looks?.states ?? EMPTY_LOOK_STATES);
  const fixKinds = useSameContents(useMemo(() => standingAnswerKinds(answers, looks), [answers, looks]));
  const current = sameProject && snapshot.headSignature === headSignature && snapshot.jobRevision === jobRevision;
  const status = hydration === 'error' ? 'unavailable'
    : hydration !== 'ready' || (jobRevision !== '[]' && !current) ? 'loading'
      : jobRevision !== '[]' && snapshot?.looks === null ? 'unavailable' : 'ready';
  const [holdRevision, setHoldRevision] = useState(0);
  const hasJobs = jobRevision !== '[]';
  useEffect(() => hasJobs ? subscribeHolds(() => setHoldRevision(value => value + 1)) : undefined, [hasJobs]);
  const heldPhotoIds = useSameContents(useMemo(() => {
    void holdRevision; // A saved Hold changes only device storage, so the revision alone triggers the re-read.
    if (!hasJobs) return NO_HELD_PHOTOS;
    return projectHeldPhotoIds(projectRef.current, projectMethodJobs(useAutomationJobsStore.getState().jobs, projectRef.current));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- jobRevision stands for the project's jobs, and project.id/createdAt identify the project.
  }, [hasJobs, holdRevision, jobRevision, project.id, project.createdAt]));
  const resolvedStates = useMemo(
    () => resolveHeldLookStates(resolveFixedLookStates(states, new Set(fixKinds.keys())), heldPhotoIds),
    [states, fixKinds, heldPhotoIds],
  );
  return { states, resolvedStates, fixKinds, status };
}

/** Drafts kept as object URLs; the oldest unheld entry is revoked past this count, so scrolling a large run holds a bounded set. */
const DRAFT_URL_LIMIT = 200;
export const PROJECT_READY_DRAFT_HIDDEN_TRIM_MS = 15_000;

interface DraftUrlEntry {
  readonly projectId: string;
  readonly promise: Promise<string | null>;
  url: string | null;
}

const draftUrls = new Map<string, DraftUrlEntry>();
const draftHolds = new Map<string, number>();
let activeDraftProjectId: string | null = null;
let draftHiddenTrimTimer: ReturnType<typeof setTimeout> | null = null;
let draftTrimmedWhileHidden = false;
let draftVisibilityAttached = false;

function revokeDraftUrl(url: string): void {
  if (url.startsWith('blob:') && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url);
}

function cancelDraftHiddenTrim(): void {
  if (draftHiddenTrimTimer !== null) {
    clearTimeout(draftHiddenTrimTimer);
    draftHiddenTrimTimer = null;
  }
}

function evictDraftUrls(limit = draftTrimmedWhileHidden ? 0 : DRAFT_URL_LIMIT): void {
  if (activeDraftProjectId !== null) {
    for (const [oldKey, old] of draftUrls) {
      if (old.projectId === activeDraftProjectId || draftHolds.has(oldKey)) continue;
      draftUrls.delete(oldKey);
      void old.promise.then(url => { if (url) revokeDraftUrl(url); });
    }
  }
  if (draftUrls.size <= limit) return;
  for (const [oldKey, old] of draftUrls) {
    if (draftUrls.size <= limit) break;
    if (draftHolds.has(oldKey)) continue;
    draftUrls.delete(oldKey);
    void old.promise.then(url => { if (url) revokeDraftUrl(url); });
  }
}

function onDraftVisibilityChange(): void {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
    if (draftHiddenTrimTimer === null && !draftTrimmedWhileHidden && draftUrls.size > 0) {
      draftHiddenTrimTimer = setTimeout(() => {
        draftHiddenTrimTimer = null;
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
          draftTrimmedWhileHidden = true;
          evictDraftUrls(0);
        }
      }, PROJECT_READY_DRAFT_HIDDEN_TRIM_MS);
    }
    return;
  }
  cancelDraftHiddenTrim();
  draftTrimmedWhileHidden = false;
}

function ensureDraftVisibilityListener(): void {
  if (draftVisibilityAttached || typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;
  draftVisibilityAttached = true;
  document.addEventListener('visibilitychange', onDraftVisibilityChange);
}

function holdDraftUrl(key: string): () => void {
  draftHolds.set(key, (draftHolds.get(key) ?? 0) + 1);
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    const count = (draftHolds.get(key) ?? 1) - 1;
    if (count > 0) draftHolds.set(key, count);
    else draftHolds.delete(key);
    evictDraftUrls();
  };
}

async function draftObjectUrl(jobId: string, ordinal: number): Promise<string | null> {
  const stored = await automationJobsDatabase.readMethodCandidate(jobId, ordinal);
  const preview = stored?.candidate.preview;
  if (!preview || typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = preview.width; canvas.height = preview.height;
  try {
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.putImageData(new ImageData(new Uint8ClampedArray(preview.rgba), preview.width, preview.height), 0, 0);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/webp', 0.85))
      ?? await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
    return blob ? URL.createObjectURL(blob) : null;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

function readDraftUrl(projectId: string, jobId: string, ordinal: number): Promise<string | null> {
  ensureDraftVisibilityListener();
  const key = `${jobId}\u0000${ordinal}`;
  const hit = draftUrls.get(key);
  if (hit) { draftUrls.delete(key); draftUrls.set(key, hit); return hit.promise; }
  // A failed or empty read is not remembered, so a tile that mounts again tries once more.
  const promise = draftObjectUrl(jobId, ordinal).catch(() => null).then(url => {
    const current = draftUrls.get(key);
    if (current?.promise === promise) {
      if (url) current.url = url;
      else draftUrls.delete(key);
    }
    return url;
  });
  draftUrls.set(key, { projectId, promise, url: null });
  evictDraftUrls();
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') onDraftVisibilityChange();
  return promise;
}

/** Evicts and revokes all unheld Look draft preview URLs while preserving mounted tiles. */
export function trimProjectReadyDraftUrls(): void {
  cancelDraftHiddenTrim();
  evictDraftUrls(0);
}

/** Test seam: how many Look draft URLs are cached now. */
export function projectReadyDraftUrlCount(): number {
  return draftUrls.size;
}

/** Test seam: revoke every cached Look draft URL and clear listeners and holds. */
export function resetProjectReadyDraftUrlsForTests(): void {
  cancelDraftHiddenTrim();
  if (draftVisibilityAttached && typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
    document.removeEventListener('visibilitychange', onDraftVisibilityChange);
  }
  draftVisibilityAttached = false;
  draftTrimmedWhileHidden = false;
  activeDraftProjectId = null;
  for (const entry of draftUrls.values()) {
    void entry.promise.then(url => { if (url) revokeDraftUrl(url); });
  }
  draftUrls.clear();
  draftHolds.clear();
}

/** The newest Look run in this project that targets the photo, as `jobId` NUL `ordinal`, or null. */
export function projectReadyDraftKey(jobs: readonly AutomationJobRecord[], projectId: string, photoId: string): string | null {
  let best: { job: AutomationJobRecord; ordinal: number } | null = null;
  for (const job of jobs) {
    if (job.plan.kind !== 'project-method-v1' || job.plan.target.kind !== 'project' || job.plan.target.projectId !== projectId) continue;
    const ordinal = projectRunOrdinal(job, photoId);
    if (ordinal !== undefined && (!best || job.createdAt > best.job.createdAt)) best = { job, ordinal };
  }
  return best ? `${best.job.id}\u0000${best.ordinal}` : null;
}

/**
 * The run's prepared result for a photo whose look state is `ready`, as an image URL for its grid tile; null before
 * the read lands, when the photo is not ready (kept photos show their stored head), or when no draft was staged. The
 * pixels are the staged preview Quick Look opens on; nothing is written.
 */
export function useProjectReadyDraft(projectId: string, photoId: string, ready: boolean): string | null {
  const key = useAutomationJobsStore(state => ready ? projectReadyDraftKey(state.jobs, projectId, photoId) : null);
  const [draft, setDraft] = useState<{ key: string; url: string } | null>(null);
  useEffect(() => {
    if (activeDraftProjectId !== projectId) {
      activeDraftProjectId = projectId;
      evictDraftUrls();
    }
  }, [projectId]);
  useEffect(() => {
    if (!key) return;
    const [jobId, ordinal] = key.split('\u0000') as [string, string];
    let active = true;
    const releaseHold = holdDraftUrl(key);
    void readDraftUrl(projectId, jobId, Number(ordinal)).then(url => { if (active && url) setDraft({ key, url }); });
    return () => {
      active = false;
      releaseHold();
    };
  }, [key, projectId]);
  // Never hand a revoked URL back to an <img> if the entry was trimmed while this tile had released its hold.
  const liveUrl = key ? draftUrls.get(key)?.url ?? null : null;
  return key && draft?.key === key && liveUrl === draft.url ? draft.url : null;
}

/** Item lists read for held-photo reasons, per job revision; one read serves every held tile of that run. */
const HOLD_ITEM_READ_LIMIT = 16;
const holdItemReads = new Map<string, Promise<readonly AutomationJobItem[] | null>>();

function readHoldItems(jobId: string, revision: number): Promise<readonly AutomationJobItem[] | null> {
  const key = `${jobId}\u0000${revision}`;
  const hit = holdItemReads.get(key);
  if (hit) return hit;
  const read = automationJobsDatabase.listItems(jobId).then(result => result.items, () => null).then(items => {
    // A failed read is not remembered, so a tile that mounts again tries once more.
    if (!items && holdItemReads.get(key) === read) holdItemReads.delete(key);
    return items;
  });
  holdItemReads.set(key, read);
  for (const oldKey of holdItemReads.keys()) {
    if (holdItemReads.size <= HOLD_ITEM_READ_LIMIT) break;
    holdItemReads.delete(oldKey);
  }
  return read;
}

function itemFailureContext(item: AutomationJobItem): {
  readonly failures: readonly string[];
  readonly subjectRoute?: string;
  readonly status: AutomationJobItem['status'];
  readonly skipReason: string | null;
} {
  const skipReason = item.skipReason ?? null;
  if (!item.methodFailureJson) return { failures: [], status: item.status, skipReason };
  try {
    const parsed = JSON.parse(item.methodFailureJson) as {
      failures?: unknown;
      failedCapability?: { code?: unknown };
      subjectRoute?: unknown;
    } | null;
    const failures = Array.isArray(parsed?.failures) ? parsed.failures.filter((value): value is string => typeof value === 'string') : [];
    const capability = typeof parsed?.failedCapability?.code === 'string' ? [parsed.failedCapability.code] : [];
    const subjectRoute = typeof parsed?.subjectRoute === 'string' ? parsed.subjectRoute : undefined;
    return { failures: [...capability, ...failures], subjectRoute, status: item.status, skipReason };
  } catch {
    return { failures: [], status: item.status, skipReason };
  }
}

/**
 * Why the newest Look run held this photo, in a few words for its grid caption and a sentence for the tooltip; null
 * before the read lands or when no run in the project targets it. Only held tiles read, and nothing is written.
 */
export function useProjectPhotoHoldReason(projectId: string, photoId: string, held: boolean): ProjectGridHoldReason | null {
  const key = useAutomationJobsStore(state => {
    if (!held) return null;
    const draftKey = projectReadyDraftKey(state.jobs, projectId, photoId);
    if (!draftKey) return null;
    const jobId = draftKey.slice(0, draftKey.indexOf('\u0000'));
    const job = state.jobs.find(candidate => candidate.id === jobId);
    return `${draftKey}\u0000${job?.updatedAt ?? 0}`;
  });
  const [reason, setReason] = useState<{ key: string; reason: ProjectGridHoldReason } | null>(null);
  useEffect(() => {
    if (!key) return;
    const [jobId, ordinal, revision] = key.split('\u0000') as [string, string, string];
    let active = true;
    void readHoldItems(jobId, Number(revision)).then(items => {
      const item = items?.find(candidate => candidate.ordinal === Number(ordinal) && candidate.documentRefId === photoId);
      if (active && items) {
        const context = item ? itemFailureContext(item) : null;
        setReason({
          key,
          reason: context
            ? projectGridHoldReason(context.failures, context.skipReason, { subjectRoute: context.subjectRoute, itemStatus: context.status })
            : projectGridHoldReason([], null),
        });
      }
    });
    return () => { active = false; };
  }, [key, photoId]);
  return key && reason?.key === key ? reason.reason : null;
}
