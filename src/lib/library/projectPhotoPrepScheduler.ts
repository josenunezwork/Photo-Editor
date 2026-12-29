import { isAskInputPending, noteAskUserInput, shouldYieldAskSlice } from '@/lib/shell/askIdleScheduler';
import { loadProjectStrict } from './libraryDb';
import { readLinkedFile } from './linkedSource';
import { subscribeLibraryChanges } from './libraryNotifications';
import type { ProjectPhotoPrepRequest, ProjectPhotoPrepResponse } from './projectPhotoPrep.worker';
import {
  deleteProjectPrep, invalidateProjectPhotoPrep, projectPhotoPrepKey, pruneProjectPhotoPrep, readValidPhotoPreps, writeProjectPhotoPrep,
} from './projectPhotoPrepStore';
import { readCachedProjectThumbnail, writeCachedProjectThumbnail } from './projectThumbnailCache';
import type { LibraryDocumentRef, LibraryProject } from './types';

const INPUT_EVENTS = ['keydown', 'pointerdown', 'wheel', 'touchstart'] as const;
const INPUT_COOLDOWN_MS = 300;
const FALLBACK_SLICE_MS = 48;
const REQUEST_TIMEOUT_MS = 30_000;
const MAX_PHOTO_WORKERS = 4;
const MAX_LARGE_PHOTO_WORKERS = 2;
const LARGE_PHOTO_PIXELS = 12_000_000;

/** Idle photo-prep pool size: leaves foreground CPU headroom and caps concurrency above 12 MP to bound memory. */
export function projectPhotoPrepPoolSize(
  maxPhotoPixels: number,
  cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : 4,
): number {
  const safeCores = Number.isFinite(cores) && cores > 0 ? cores : 4;
  const base = Math.min(MAX_PHOTO_WORKERS, Math.max(1, Math.floor(safeCores / 4)));
  return maxPhotoPixels > LARGE_PHOTO_PIXELS ? Math.min(MAX_LARGE_PHOTO_WORKERS, base) : base;
}

interface ProjectIdlePrepOptions {
  readonly visiblePhotoIds: () => readonly string[];
  readonly viewPhoto?: (id: string) => LibraryDocumentRef | undefined;
  readonly blocked?: boolean;
  readonly workerFactory?: () => Worker;
}

export interface ProjectIdlePrep {
  setBlocked(blocked: boolean): void;
  stop(): void;
}

type Pending = { readonly ref: LibraryDocumentRef };

/** Each live (started, not stopped) preparation's read of its remaining work. Read-only; never schedules. */
const livePrepCounts = new Set<() => number>();

/**
 * Photo preparation work still to do across every live project preparation: queued photos (the one in flight
 * included) plus one for a due refresh. A parked (blocked) preparation reports 0, since it cannot
 * progress until its screen unblocks it. For test tooling that waits for the app to settle; never changes timing.
 */
export function pendingProjectPhotoPrepCount(): number {
  let total = 0;
  for (const count of livePrepCounts) total += count();
  return total;
}

function idleSlice(callback: (deadline?: IdleDeadline) => void): () => void {
  if (typeof requestIdleCallback === 'function' && typeof cancelIdleCallback === 'function') {
    const id = requestIdleCallback(callback);
    return () => cancelIdleCallback(id);
  }
  const id = setTimeout(callback, FALLBACK_SLICE_MS);
  return () => clearTimeout(id);
}

/** `reply` carries whatever the worker posted (including a benign "skipped"); `failed` means the worker itself broke. */
type WorkerOutcome<T> = { readonly status: 'reply'; readonly data: T | null } | { readonly status: 'failed' } | { readonly status: 'aborted' };

function workerRequest<T>(worker: Worker, request: ProjectPhotoPrepRequest, signal: AbortSignal): Promise<WorkerOutcome<T>> {
  return new Promise(resolve => {
    const finish = (result: WorkerOutcome<T>) => {
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
      signal.removeEventListener('abort', onAbort);
      clearTimeout(timeout);
      resolve(result);
    };
    const fail = () => finish({ status: 'failed' });
    const onAbort = () => finish({ status: 'aborted' });
    // A 64 MP decode plus three products on a busy machine can take many seconds; 30 s only catches a hung worker.
    const timeout = setTimeout(fail, REQUEST_TIMEOUT_MS);
    signal.addEventListener('abort', onAbort, { once: true });
    worker.onmessage = (event: MessageEvent<T | null>) => finish({ status: 'reply', data: event.data });
    worker.onerror = event => { event.preventDefault(); fail(); };
    worker.onmessageerror = fail;
    try { worker.postMessage(request); } catch { fail(); }
  });
}

/** A stale cached worker script posts the old shapes: `null` (could not prepare) or a bare `{ preparation, thumbnail }`. */
function normalizePrepReply(data: unknown): ProjectPhotoPrepResponse {
  if (data && typeof data === 'object') {
    const reply = data as { kind?: unknown; preparation?: unknown };
    if (reply.kind === 'ok' || reply.kind === 'skipped') return data as ProjectPhotoPrepResponse;
    if (reply.preparation) return { kind: 'ok', ...(data as Omit<Extract<ProjectPhotoPrepResponse, { kind: 'ok' }>, 'kind'>) };
  }
  return { kind: 'skipped', reason: 'unreadable' };
}

export function startProjectIdlePrep(initial: LibraryProject, options: ProjectIdlePrepOptions): ProjectIdlePrep {
  let project = initial;
  let blocked = options.blocked ?? false;
  let stopped = false;
  let cancelScheduled = null as (() => void) | null;
  let phaseController = null as AbortController | null;
  let refreshing = false;
  let handleAccessConfirmed = false;
  let handleProbeInFlight = false;
  const idlePhotoWorkers: Worker[] = [];
  const busyWorkers = new Set<Worker>();
  let lastInput = -Infinity;
  let refresh = true;
  let invalidating = Promise.resolve();
  let pending: Pending[] = [];
  const inFlight = new Set<Pending>();

  const retireIdlePhotoWorkers = () => {
    while (idlePhotoWorkers.length) idlePhotoWorkers.pop()!.terminate();
  };
  const retireAllWorkers = () => {
    retireIdlePhotoWorkers();
    for (const active of busyWorkers) active.terminate();
    busyWorkers.clear();
  };
  const cancel = () => {
    cancelScheduled?.();
    cancelScheduled = null;
    phaseController?.abort();
    phaseController = null;
    retireAllWorkers();
    if (inFlight.size) {
      // Preempted items remain queued in dispatch order until it is safe to resume (unless a refresh will rebuild pending).
      if (!refresh && !stopped) pending = [...inFlight, ...pending];
      inFlight.clear();
    }
    refreshing = false;
    handleProbeInFlight = false;
  };
  const canRun = () => !stopped && !blocked && document.visibilityState === 'visible';
  const ensurePhaseSignal = () => {
    phaseController ??= new AbortController();
    return phaseController.signal;
  };
  const createPhotoWorker = () =>
    options.workerFactory?.() ?? new Worker(new URL('./projectPhotoPrep.worker.ts', import.meta.url), { type: 'module' });

  const hasLargeInFlight = () => {
    for (const item of inFlight) {
      if (item.ref.width * item.ref.height > LARGE_PHOTO_PIXELS) return true;
    }
    return false;
  };
  const canDispatchPhoto = (next: Pending) => {
    if (next.ref.source.kind === 'handle' && !handleAccessConfirmed && handleProbeInFlight) return false;
    const isLarge = next.ref.width * next.ref.height > LARGE_PHOTO_PIXELS;
    const limit = projectPhotoPrepPoolSize(isLarge || hasLargeInFlight() ? LARGE_PHOTO_PIXELS + 1 : 0);
    return inFlight.size < limit;
  };
  const hasWorkToStart = () => {
    if (refresh) return !refreshing && inFlight.size === 0;
    return pending.length > 0 && canDispatchPhoto(pending[0]!);
  };

  const runRefresh = async (signal: AbortSignal) => {
    await invalidating;
    signal.throwIfAborted();
    const current = await loadProjectStrict(project.id);
    signal.throwIfAborted();
    if (!current || current.deletedAt !== undefined || current.createdAt !== initial.createdAt) {
      refresh = false;
      pending = [];
      await deleteProjectPrep(initial.id, initial.createdAt);
      return;
    }
    project = current;
    // Photos this build cannot read are missing from `documents`, not removed, so their prepared data stays.
    if (!project.unreadablePhotos?.length) await pruneProjectPhotoPrep(project, signal);
    const visible = new Set(options.visiblePhotoIds());
    const refs = project.documents.filter(ref => projectPhotoPrepKey(project.id, ref));
    const ordered = [...refs.filter(ref => visible.has(ref.id)), ...refs.filter(ref => !visible.has(ref.id))];
    const cached = await readValidPhotoPreps(project, ordered.map(ref => ref.id), { signal });
    signal.throwIfAborted();
    // Never re-run full photo prep solely because a 320 px thumbnail was evicted from the 128-entry LRU:
    // projectGridThumbnails renders sharp visible thumbnails on demand.
    pending = ordered.filter(ref => !cached.has(ref.id)).map(ref => ({ ref }));
    handleAccessConfirmed = false;
    refresh = false;
  };

  const dispatchPhoto = async (item: Pending, signal: AbortSignal) => {
    const { ref } = item;
    const isHandleProbe = ref.source.kind === 'handle' && !handleAccessConfirmed;
    if (isHandleProbe) handleProbeInFlight = true;
    let activeWorker = null as Worker | null;
    try {
      const viewPhoto = options.viewPhoto?.(ref.id);
      const thumbnailRef = viewPhoto && projectPhotoPrepKey(project.id, viewPhoto) === projectPhotoPrepKey(project.id, ref)
        ? viewPhoto : ref;
      const thumbnail = (ref.source.kind === 'handle' || ref.source.kind === 'folder')
        && !readCachedProjectThumbnail(thumbnailRef, 320);
      // A worker has no platform host: read a folder File here, query-only (never a prompt, never a write).
      // A denied, missing or host-less read skips the photo with no worker work and no write.
      let folderFile = null as File | null;
      if (ref.source.kind === 'folder') {
        const read = await readLinkedFile(ref.source, { mustBe: 'whatever-is-there', prompt: false }).catch(() => null);
        signal.throwIfAborted();
        if (!read?.ok) return;
        folderFile = read.file;
      }
      activeWorker = idlePhotoWorkers.pop() ?? createPhotoWorker();
      busyWorkers.add(activeWorker);
      const outcome = await workerRequest<unknown>(activeWorker, folderFile ? { ref, thumbnail, folderFile } : { ref, thumbnail }, signal);
      busyWorkers.delete(activeWorker);
      if (signal.aborted) return;
      const result = outcome.status === 'reply' ? normalizePrepReply(outcome.data) : null;
      if (outcome.status === 'failed') {
        activeWorker.terminate();
      } else {
        idlePhotoWorkers.push(activeWorker);
      }
      activeWorker = null;
      if (result?.kind === 'ok') {
        const saved = await writeProjectPhotoPrep(project, ref, result.preparation, signal);
        if (saved && !signal.aborted) {
          if (result.thumbnail) writeCachedProjectThumbnail(thumbnailRef, result.thumbnail.renderedEdge, result.thumbnail.displayUrl);
        }
      }
      if (result?.kind === 'skipped' && result.reason === 'no-access' && ref.source.kind === 'handle' && !signal.aborted) {
        // The rest of this pass's handle photos would fail the same way (and none may prompt). A refresh retries them.
        pending = pending.filter(entry => entry.ref.source.kind !== 'handle');
      } else if (ref.source.kind === 'handle' && outcome.status === 'reply' && !signal.aborted
        && !(result?.kind === 'skipped' && result.reason === 'too-large')) {
        // A too-large skip is answered before any permission check, so it says nothing about access.
        handleAccessConfirmed = true;
      }
    } catch {
      if (activeWorker) {
        busyWorkers.delete(activeWorker);
        if (!signal.aborted) activeWorker.terminate();
        activeWorker = null;
      }
    } finally {
      if (!signal.aborted) {
        if (isHandleProbe) handleProbeInFlight = false;
        inFlight.delete(item);
        schedule();
      }
    }
  };

  const schedule = () => {
    if (!refresh && !refreshing && !pending.length && !inFlight.size) {
      cancelScheduled?.();
      cancelScheduled = null;
      retireAllWorkers();
      return;
    }
    if (!canRun() || cancelScheduled || !hasWorkToStart()) {
      if (!inFlight.size && !pending.length) retireAllWorkers();
      return;
    }
    const remainingCooldown = lastInput + INPUT_COOLDOWN_MS - performance.now();
    if (remainingCooldown > 0) {
      const timer = setTimeout(() => { cancelScheduled = null; schedule(); }, remainingCooldown);
      cancelScheduled = () => clearTimeout(timer);
      return;
    }
    cancelScheduled = idleSlice(deadline => {
      cancelScheduled = null;
      if (!canRun() || !hasWorkToStart()) return;
      const started = performance.now();
      if (deadline?.timeRemaining() === 0 || isAskInputPending() || shouldYieldAskSlice(started)) {
        schedule();
        return;
      }
      const signal = ensurePhaseSignal();
      if (refresh) {
        refreshing = true;
        void runRefresh(signal).catch(() => {
          if (!signal.aborted) refresh = false;
        }).finally(() => {
          if (!signal.aborted) { refreshing = false; schedule(); }
        });
        return;
      }
      while (pending.length && canDispatchPhoto(pending[0]!)) {
        const item = pending.shift()!;
        inFlight.add(item);
        void dispatchPhoto(item, signal);
      }
      schedule();
    });
  };

  const onInput = () => {
    lastInput = performance.now();
    noteAskUserInput(lastInput);
    // Stop dispatching new photos during the cooldown without terminating already-started workers.
    cancelScheduled?.();
    cancelScheduled = null;
    schedule();
  };
  const onVisibility = () => { if (canRun()) schedule(); else cancel(); };
  const unsubscribe = subscribeLibraryChanges(change => {
    if (change && (!('projectId' in change) || change.projectId !== initial.id || change.kind === 'looks-changed')) return;
    refresh = true;
    cancel();
    if (change?.kind === 'photo-head-changed') {
      invalidating = invalidating.then(() => invalidateProjectPhotoPrep(initial.id, initial.createdAt, change.photoId));
    }
    schedule();
  });

  const remaining = () => (stopped || blocked ? 0 : pending.length + inFlight.size + (refresh ? 1 : 0));
  livePrepCounts.add(remaining);
  for (const type of INPUT_EVENTS) document.addEventListener(type, onInput, { capture: true, passive: true });
  document.addEventListener('visibilitychange', onVisibility);
  schedule();
  return {
    setBlocked(value) {
      if (blocked === value) return;
      blocked = value;
      if (value) cancel(); else schedule();
    },
    stop() {
      stopped = true;
      livePrepCounts.delete(remaining);
      cancel();
      unsubscribe();
      document.removeEventListener('visibilitychange', onVisibility);
      for (const type of INPUT_EVENTS) document.removeEventListener(type, onInput, true);
    },
  };
}
