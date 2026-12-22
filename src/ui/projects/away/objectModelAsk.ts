// The one question before the look model's first download on this device, and the only page code that may start that
// download for it. The model is a 176 MB file (the pinned length below); the person says yes once per device, and from
// then on a later download (a cleared cache, a new model file) needs no new yes, but still only starts from something
// the person started. The yes is a flag in this browser's storage, not a setting the project or the look carries.
//
// The worker client and the model runtime are reached only through import(): a static import here would put the model
// worker on the project page's first load. The pinned model facts have no imports and are read directly.

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import {
  currentObjectModelDownloadSettlement, subscribeObjectModelDownloadSettlement, type ObjectModelDownload,
} from '@/lib/segmentation/objectModelDownload';
import { SALIENT_OBJECT_MODEL_BYTES } from '@/lib/segmentation/salientObjectModelFacts';
import { useObjectModelDownload } from '@/ui/projects/catalogue-flow/useObjectModelDownload';

const ALLOWED_KEY = 'gimpshop.objectModelAllowed.v1';

/**
 * A download the person started that has posted no progress by then is checked once more and, if the model is still not
 * here, shown as failed: a fetch that fails before its first byte posts nothing to the page, so without this the line
 * would read "Downloading" for ever. A download that reports late still moves the line back to its progress.
 */
export const OBJECT_MODEL_NO_PROGRESS_MS = 30_000;

/** The model's size in decimal MB, from its pinned byte length (176 for 176,223,448 bytes). */
export function objectModelMegabytes(byteLength: number = SALIENT_OBJECT_MODEL_BYTES): number {
  return Math.round(byteLength / 1_000_000);
}

/** True only when this browser's model cache holds the pinned model file. Never fetches; false when there is no cache. */
export async function objectModelOnDevice(): Promise<boolean> {
  try {
    if (typeof caches === 'undefined') return false;
    // Both sit in the segmentation root, the only place that names the model's URL.
    const [{ LOCAL_MODEL_CACHE }, { SALIENT_OBJECT_MODEL }] = await Promise.all([
      import('@/ui/canvas/segmentation-lazy/objectSegmentationRuntime'),
      import('@/lib/segmentation/salientObjectModel'),
    ]);
    return Boolean(await caches.match(SALIENT_OBJECT_MODEL.url, { cacheName: LOCAL_MODEL_CACHE }));
  } catch {
    return false;
  }
}

/** The yes when this browser would not store it: it holds until the page closes, so a finished download is not asked for again. */
let allowedThisVisit = false;
/** Stops the download the person's click started; null once it has ended, or when nobody here clicked. */
let stopPersonDownload = null as (() => void) | null;
/**
 * After a Cancel, until the download settles: `stopping` while the worker lets it go, then `goes-on` when it has not,
 * because other work had joined it.
 */
let cancelled: 'no' | 'stopping' | 'goes-on' = 'no';
let endCancelWatch = null as (() => void) | null;
/** Long enough for the worker to report a stopped download, so the line does not claim other work for a moment. */
export const OBJECT_MODEL_CANCEL_SETTLE_MS = 1_000;
const choiceListeners = new Set<() => void>();
const choiceChanged = () => { for (const listener of [...choiceListeners]) listener(); };
function subscribeChoice(listener: () => void): () => void {
  choiceListeners.add(listener);
  return () => { choiceListeners.delete(listener); };
}

function storedYes(): boolean {
  try {
    return globalThis.localStorage?.getItem(ALLOWED_KEY) === '1';
  } catch {
    return false;
  }
}

function watchCancelled(): void {
  cancelled = 'stopping';
  const timer = setTimeout(() => { cancelled = 'goes-on'; choiceChanged(); }, OBJECT_MODEL_CANCEL_SETTLE_MS);
  const unsubscribe = subscribeObjectModelDownloadSettlement(() => { endCancelWatch?.(); choiceChanged(); });
  endCancelWatch = () => {
    clearTimeout(timer);
    unsubscribe();
    cancelled = 'no';
    endCancelWatch = null;
  };
}

/** Whether the person said yes to the download on this device. Storage that cannot be read counts as no. */
export function objectModelAllowed(): boolean {
  return allowedThisVisit || storedYes();
}

/** What a path the person started asks before it may load the model: on this device already, or the yes is on record. */
export async function objectModelReady(): Promise<boolean> {
  return objectModelAllowed() || await objectModelOnDevice();
}

/**
 * Whether a look can ask for the model at all. Only a recipe look whose steps need the product told apart from its
 * background asks for it (the batch worker's `subjectEvidence`), and even then only on a photo the plain-background
 * separation cannot answer; every other look runs without it. Async because the predicate lives in the method code,
 * which the project page does not load up front.
 */
export async function lookNeedsObjectModel(definition: GeneralImageMethodDefinition): Promise<boolean> {
  if (definition.schema !== 'general-image-method-v6') return false;
  const { methodRequiresSubject } = await import('@/lib/automation/generalImage/methodLocalSubject');
  return methodRequiresSubject(definition.artifact);
}

/** The only writer of the yes. Its one caller is `allowObjectModelDownload`; a test holds that to one place. */
function rememberYes(): void {
  try {
    globalThis.localStorage?.setItem(ALLOWED_KEY, '1');
  } catch {
    // Unwritable storage only means the question is asked again on the next visit; this download still starts.
  }
  allowedThisVisit = !storedYes();
}

/**
 * The person's Cancel or Not Now: takes the yes back, so no look's run or suggestion downloads the model until they are
 * asked and click again, and stops the download their click started. A download that other work has already joined goes
 * on for it, and `goesOn` says so. Ask and a sample try never read this yes: each loads the model on the person's own press.
 */
export function withdrawObjectModelDownload(): void {
  allowedThisVisit = false;
  try {
    globalThis.localStorage?.removeItem(ALLOWED_KEY);
  } catch {
    // Storage that cannot be written held no yes to take back.
  }
  const stop = stopPersonDownload;
  stopPersonDownload = null;
  if (stop) {
    stop();
    endCancelWatch?.();
    watchCancelled();
  }
  choiceChanged();
}

/**
 * Call only from the person's click on Download (or Try Again). Records the yes, then starts the model's download in the
 * page's object-segmentation worker: the same load a first request would run, with the same checks, cache and progress
 * line. Returns a stop that cancels the download only while nothing else has joined it.
 */
export function allowObjectModelDownload(): () => void {
  rememberYes();
  endCancelWatch?.();
  let stopped = false;
  let stop = null as (() => void) | null;
  void import('@/ui/canvas/segmentation-lazy/objectSegmentationClient')
    .then(client => { if (!stopped) stop = client.fetchPageObjectModelEarly(); })
    .catch(() => undefined);
  const stopThis = () => {
    stopped = true;
    stop?.();
  };
  stopPersonDownload = stopThis;
  const unsubscribe = subscribeObjectModelDownloadSettlement(() => {
    unsubscribe();
    if (stopPersonDownload !== stopThis) return;
    stopPersonDownload = null;
    choiceChanged();
  });
  choiceChanged();
  return stopThis;
}

/**
 * `unknown` until the cache has been read. `ask`: not here and no yes. `allowed`: not here, but the yes is on record, so
 * nothing is asked and a path the person starts downloads it. `downloading`: a download is running (whoever started it)
 * or the person's click has not heard back yet. `failed`: a download the person started, or one started on their recorded
 * yes, ended without the model.
 */
export type ObjectModelAskState = 'unknown' | 'ask' | 'allowed' | 'downloading' | 'on-device' | 'failed';

export interface ObjectModelAsk {
  readonly state: ObjectModelAskState;
  /** In `failed`: the browser said it had no connection when the attempt ended. */
  readonly offline: boolean;
  readonly megabytes: number;
  /** The running download's bytes, for the existing download line; null when none has reported. */
  readonly progress: ObjectModelDownload | null;
  /** The suggested look may start the model: it is here, it is coming, or the yes is on record. */
  readonly ready: boolean;
  /**
   * How many downloads have ended in `failed` here. A screen whose tries were waiting on the model keys itself on this:
   * those tries failed with the download, and a later one that works must not leave their results on show.
   */
  readonly failures: number;
  /** The running download came from the person's click and can still be cancelled. */
  readonly cancellable: boolean;
  /** The person cancelled, but other work had joined the download, so it is still running. */
  readonly goesOn: boolean;
  /** Wire only to the person's click. */
  download(): void;
  /** The person's Cancel or Not Now: see `withdrawObjectModelDownload`. */
  withdraw(): void;
}

const browserOffline = () => (globalThis as { navigator?: { onLine?: boolean } }).navigator?.onLine === false;

/** The question's state for this device. Mounting it reads the cache and storage only; it never starts a download. */
export function useObjectModelAsk(): ObjectModelAsk {
  const progress = useObjectModelDownload();
  const settlement = useSyncExternalStore(subscribeObjectModelDownloadSettlement, currentObjectModelDownloadSettlement, () => null);
  const [onDevice, setOnDevice] = useState(null as boolean | null);
  // Shared by every line on the page, so a Cancel in a dialog is a no for the page behind it too.
  const allowed = useSyncExternalStore(subscribeChoice, objectModelAllowed, () => false);
  const stoppable = useSyncExternalStore(subscribeChoice, () => stopPersonDownload !== null, () => false);
  const afterCancel = useSyncExternalStore(subscribeChoice, () => cancelled, () => 'no' as const);
  const [attempt, setAttempt] = useState<'idle' | 'started' | 'failed'>('idle');
  const [offline, setOffline] = useState(false);
  const [failures, setFailures] = useState(0);
  const reported = useRef(false);
  const attemptAfterSeq = useRef(0);
  const handledExternalSeq = useRef(currentObjectModelDownloadSettlement()?.seq ?? 0);

  useEffect(() => {
    let live = true;
    void objectModelOnDevice().then(here => { if (live) setOnDevice(here); });
    return () => { live = false; };
  }, []);

  // Settles the person's attempt: at once when a download that reported progress ends, when the worker reports a
  // settlement (including pre-first-byte failures), or when the browser is already offline; otherwise after the
  // no-progress wait. A download someone else started is re-read when it ends, too.
  useEffect(() => {
    if (progress) { reported.current = true; return; }
    const ended = reported.current;
    const settledForAttempt = attempt === 'started' && settlement !== null && settlement.seq > attemptAfterSeq.current;
    const settledExternal = attempt !== 'started' && settlement !== null && settlement.seq > handledExternalSeq.current;
    // The person took the yes back: nothing of theirs is running and nothing failed.
    const withdrawn = attempt !== 'idle' && !allowed;
    if (attempt !== 'started' && !ended && !settledExternal && !withdrawn) return;
    let live = true;
    const immediate = ended || settledForAttempt || settledExternal || withdrawn || browserOffline();
    const timer = setTimeout(() => {
      void objectModelOnDevice().then(here => {
        if (!live) return;
        reported.current = false;
        if (settlement) handledExternalSeq.current = Math.max(handledExternalSeq.current, settlement.seq);
        setOnDevice(here);
        const outcome = settledForAttempt || settledExternal ? settlement?.outcome : undefined;
        // `ready` without a cached copy is a browser with no room (or no cache): the model is loaded for this visit, so
        // asking for the download again would never end.
        const next = here || outcome === 'ready' || !allowed ? 'idle'
          : attempt === 'started' || outcome === 'failed' ? 'failed' : attempt;
        setAttempt(next);
        if (next === 'failed' && (attempt !== 'failed' || ended)) setFailures(count => count + 1);
        setOffline(!here && browserOffline());
      });
    }, immediate ? 0 : OBJECT_MODEL_NO_PROGRESS_MS);
    return () => { live = false; clearTimeout(timer); };
  }, [progress, attempt, settlement, allowed]);

  const state: ObjectModelAskState = progress ? 'downloading'
    : attempt === 'failed' && allowed ? 'failed'
      : attempt === 'started' && allowed ? 'downloading'
        : onDevice === null ? 'unknown'
          : onDevice ? 'on-device'
            : allowed ? 'allowed' : 'ask';
  return {
    state,
    offline: state === 'failed' && offline,
    megabytes: objectModelMegabytes(),
    progress,
    failures,
    // A cancelled download lets nothing new start on it by itself, or that work would keep it alive.
    ready: state === 'on-device' || (state === 'downloading' && afterCancel === 'no') || state === 'allowed',
    cancellable: state === 'downloading' && stoppable,
    goesOn: state === 'downloading' && afterCancel === 'goes-on',
    download() {
      reported.current = false;
      attemptAfterSeq.current = currentObjectModelDownloadSettlement()?.seq ?? 0;
      allowObjectModelDownload();
      setOffline(false);
      setAttempt('started');
    },
    withdraw: withdrawObjectModelDownload,
  };
}
