import workerUrl from './objectSegmentation.worker?worker&url';
import { createLiteRtWorker } from './createLiteRtWorker';
import { isModelStartFailure } from '@/lib/segmentation/modelStart';
import { isObjectModelDownloadMessage, reportObjectModelDownload } from '@/lib/segmentation/objectModelDownload';
import { noteObjectModelRefusal, OBJECT_MODEL_NOT_ALLOWED, objectModelAllowed, subscribeObjectModelChoice, type ObjectModelChoiceMessage } from '@/lib/segmentation/objectModelChoice';
import { ObjectSegmentationPort, type ObjectSegmentationConnection, type ObjectSegmentationControl, type ObjectSegmentationReply } from '@/lib/segmentation/objectSegmentationPort';
import type { ObjectSegmentationWarm } from './objectSegmentationRuntime';

export const OBJECT_SEGMENTATION_IDLE_MS = 180_000;
export const OBJECT_SEGMENTATION_HIDDEN_IDLE_MS = 15_000;

let worker: Worker | null = null;
let nextConnection = 0;
const failures = new Map<number, (error: Error) => void>();
const externalConnections = new Set<number>();
const pageInFlight = new Set<number>();
const activeEarlyFetches = new Set<symbol>();
/** An early fetch was stopped or failed and the worker has not settled it: one asked for now would join it and end with it. */
let earlyFetchStopping = false;
/** Posts the early fetches asked for meanwhile, once it has. */
const afterEarlyStop = new Map<symbol, () => void>();
let downloadInFlight = false;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
let lifecycleAttached = false;
let pagePort: ObjectSegmentationPort | null = null;
/** The person's answer the running worker last heard; a new worker starts at no. */
let workerAllowed = false;
let stopHearingChoice = null as (() => void) | null;

/** The worker downloads the model only while it holds the person's yes, whoever asks it. */
function tellWorkerChoice(): void {
  const allowed = objectModelAllowed();
  if (!worker || allowed === workerAllowed) return;
  workerAllowed = allowed;
  worker.postMessage({ kind: 'download-choice', allowed } satisfies ObjectModelChoiceMessage);
}

function resetEarlyStop(): void {
  earlyFetchStopping = false;
  afterEarlyStop.clear();
}

function isDocumentHidden(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden';
}

function clearIdleTimer(): void {
  if (idleTimer !== null) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
}

function canRetire(): boolean {
  return worker !== null
    && externalConnections.size === 0
    && pageInFlight.size === 0
    && !downloadInFlight
    && activeEarlyFetches.size === 0;
}

function detachLifecycleListeners(): void {
  if (!lifecycleAttached) return;
  lifecycleAttached = false;
  stopHearingChoice?.();
  stopHearingChoice = null;
  if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibilityChange);
  if (typeof window !== 'undefined') window.removeEventListener('pagehide', onPageHide);
}

function attachLifecycleListeners(): void {
  if (lifecycleAttached) return;
  lifecycleAttached = true;
  stopHearingChoice = subscribeObjectModelChoice(tellWorkerChoice);
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibilityChange);
  if (typeof window !== 'undefined') window.addEventListener('pagehide', onPageHide);
}

/** Gives the model's memory back when nobody is using it; the next request loads it again from this device. */
export function retireIdleWorker(): void {
  if (!canRetire()) return;
  const started = worker!;
  const currentPagePort = pagePort;
  clearIdleTimer();
  detachLifecycleListeners();
  worker = null;
  pagePort = null;
  downloadInFlight = false;
  activeEarlyFetches.clear();
  resetEarlyStop();
  pageInFlight.clear();
  externalConnections.clear();
  failures.clear();
  currentPagePort?.close();
  try { started.postMessage({ kind: 'dispose' }); } catch { /* Best-effort model disposal before termination. */ }
  started.terminate();
}

function scheduleIdleRetirementIfReady(): void {
  clearIdleTimer();
  if (!canRetire()) return;
  const started = worker;
  const delay = isDocumentHidden() ? OBJECT_SEGMENTATION_HIDDEN_IDLE_MS : OBJECT_SEGMENTATION_IDLE_MS;
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (worker === started) retireIdleWorker();
  }, delay);
}

function onVisibilityChange(): void {
  if (canRetire()) scheduleIdleRetirementIfReady();
}

function onPageHide(): void {
  if (canRetire()) retireIdleWorker();
}

function ensureWorker(): Worker {
  if (worker) return worker;
  const started = createLiteRtWorker(workerUrl, { threads: true });
  const failed = (event?: Pick<ErrorEvent, 'message'> | Event) => {
    if (worker !== started) return;
    clearIdleTimer();
    detachLifecycleListeners();
    worker = null;
    downloadInFlight = false;
    activeEarlyFetches.clear();
    resetEarlyStop();
    pageInFlight.clear();
    externalConnections.clear();
    started.terminate();
    const reason = event && 'message' in event ? event.message : undefined;
    const message = isModelStartFailure(reason) ? reason! : 'Local object segmentation is unavailable.';
    for (const fail of failures.values()) fail(new Error(message));
    failures.clear();
  };
  started.onerror = (event: ErrorEvent) => { reportObjectModelDownload(null, 'failed'); failed(event); };
  started.onmessageerror = (event: MessageEvent) => { reportObjectModelDownload(null, 'failed'); failed(event); };
  started.onmessage = ({ data }: MessageEvent<unknown>) => {
    if (worker !== started) return;
    if (isObjectModelDownloadMessage(data)) {
      // With a new fetch waiting, this is the end of the one it replaces: told as an outcome it would read as the new one's.
      const replaced = data.outcome === 'failed' && earlyFetchStopping && afterEarlyStop.size > 0;
      reportObjectModelDownload(data.progress, replaced ? undefined : data.outcome);
      downloadInFlight = data.progress !== null;
      if (downloadInFlight) clearIdleTimer();
      else {
        if (data.outcome === 'failed' && activeEarlyFetches.size > 0) earlyFetchStopping = true;
        activeEarlyFetches.clear();
        scheduleIdleRetirementIfReady();
      }
      return;
    }
    if (typeof data === 'object' && data !== null && (data as { kind?: unknown }).kind === 'warm-settled') {
      activeEarlyFetches.clear();
      earlyFetchStopping = false;
      const next = [...afterEarlyStop.values()];
      afterEarlyStop.clear();
      for (const post of next) post();
      scheduleIdleRetirementIfReady();
    }
  };
  worker = started;
  workerAllowed = false;
  attachLifecycleListeners();
  tellWorkerChoice();
  return started;
}

function attachConnection(onFailure: (error: Error) => void, isPage: boolean): ObjectSegmentationConnection {
  const started = ensureWorker();
  const id = ++nextConnection;
  const channel = new MessageChannel();
  const wasmUrl = new URL('litert-wasm/', document.baseURI).href;
  failures.set(id, onFailure);
  if (!isPage) {
    externalConnections.add(id);
    clearIdleTimer();
  }
  try {
    started.postMessage({ kind: 'attach', id, port: channel.port1, wasmUrl } satisfies ObjectSegmentationControl, [channel.port1]);
  } catch (error) {
    failures.delete(id);
    externalConnections.delete(id);
    channel.port1.close();
    channel.port2.close();
    scheduleIdleRetirementIfReady();
    throw error;
  }
  return {
    port: channel.port2,
    disconnect() {
      channel.port2.close();
      externalConnections.delete(id);
      if (!failures.delete(id) || worker !== started) return;
      started.postMessage({ kind: 'detach', id } satisfies ObjectSegmentationControl);
      scheduleIdleRetirementIfReady();
    },
  };
}

/**
 * `onFailure` hears why the worker ended: a model-start failure (modelStart.ts) when it could not start, so a caller can
 * say that the model needs a connection once. The next connection starts a new worker.
 */
export function connectObjectSegmentation(onFailure: (error: Error) => void): ObjectSegmentationConnection {
  return attachConnection(onFailure, false);
}

/** Tracks in-flight page requests on `MessagePort` so idle retirement never terminates active inference. */
function createTrackedPagePort(rawPort: MessagePort, started: Worker, onClose: () => void): MessagePort {
  let messageHandler: ((event: MessageEvent<ObjectSegmentationReply>) => void) | null = null;
  let errorHandler: ((event: MessageEvent) => void) | null = null;
  rawPort.onmessage = (event: MessageEvent<ObjectSegmentationReply>) => {
    if (worker === started && typeof event.data?.id === 'number') {
      pageInFlight.delete(event.data.id);
      scheduleIdleRetirementIfReady();
    }
    if (event.data && 'error' in event.data && event.data.error === OBJECT_MODEL_NOT_ALLOWED) noteObjectModelRefusal();
    messageHandler?.(event);
  };
  rawPort.onmessageerror = (event: MessageEvent) => {
    errorHandler?.(event);
  };
  return {
    get onmessage() { return messageHandler; },
    set onmessage(fn: ((event: MessageEvent<ObjectSegmentationReply>) => void) | null) { messageHandler = fn; },
    get onmessageerror() { return errorHandler; },
    set onmessageerror(fn: ((event: MessageEvent) => void) | null) { errorHandler = fn; },
    postMessage(message: unknown, transfer?: Transferable[]) {
      const id = (message as { id?: unknown } | null)?.id;
      if (worker === started && typeof id === 'number') {
        pageInFlight.add(id);
        clearIdleTimer();
      }
      try {
        if (transfer) rawPort.postMessage(message, transfer);
        else rawPort.postMessage(message);
      } catch (error) {
        if (worker === started && typeof id === 'number') {
          pageInFlight.delete(id);
          scheduleIdleRetirementIfReady();
        }
        throw error;
      }
    },
    close() {
      rawPort.onmessage = null;
      rawPort.onmessageerror = null;
      rawPort.close();
      onClose();
      if (worker === started) {
        pageInFlight.clear();
        scheduleIdleRetirementIfReady();
      }
    },
  } as unknown as MessagePort;
}

export function pageObjectSegmentation(): ObjectSegmentationPort {
  if (pagePort) return pagePort;
  let created: ObjectSegmentationPort | null = null;
  const connection = attachConnection(() => {
    const closing = pagePort;
    pagePort = null;
    closing?.close();
  }, true);
  const started = worker!;
  created = new ObjectSegmentationPort(createTrackedPagePort(connection.port, started, () => {
    if (pagePort === created) {
      pagePort = null;
      connection.disconnect();
    }
  }));
  pagePort = created;
  scheduleIdleRetirementIfReady();
  return pagePort;
}

/**
 * Loads and compiles the object model in the page's worker ahead of its first request, when this browser already holds
 * the model. Requests through `pageObjectSegmentation` then reuse that session; nothing is downloaded and no answer
 * changes.
 */
export function warmPageObjectSegmentation(): void {
  pageObjectSegmentation();
  worker?.postMessage({ kind: 'warm' } satisfies ObjectSegmentationWarm);
  scheduleIdleRetirementIfReady();
}

/**
 * Starts the object model's load in the page's worker now, downloading it if this browser does not hold it and the
 * person has said yes (the worker refuses otherwise): the load the first request would otherwise start (same file,
 * checks, cache and progress line). For a screen that is about to make that request on its own. The returned stop
 * cancels the download unless a request waits for it; once the person has taken the yes back it cancels it in either
 * case, and a waiting request goes on without the model.
 */
export function fetchPageObjectModelEarly(): () => void {
  pageObjectSegmentation();
  const started = worker;
  const token = Symbol('early-fetch');
  if (started) {
    const post = () => {
      activeEarlyFetches.add(token);
      clearIdleTimer();
      started.postMessage({ kind: 'warm', download: true } satisfies ObjectSegmentationWarm);
    };
    if (earlyFetchStopping) afterEarlyStop.set(token, post);
    else post();
  }
  return () => {
    if (afterEarlyStop.delete(token)) return;
    const running = activeEarlyFetches.delete(token);
    if (worker === started) {
      if (running) earlyFetchStopping = true;
      started?.postMessage({ kind: 'warm-stop' } satisfies ObjectSegmentationWarm);
      scheduleIdleRetirementIfReady();
    }
  };
}
