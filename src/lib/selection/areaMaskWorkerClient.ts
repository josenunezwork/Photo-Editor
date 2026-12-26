/**
 * The page's side of `areaMask.worker.ts`: one worker for all its work, started on first use and let go when idle, and
 * the object finder's marks, made there from the finder's outlines (objectMark.ts). It stands apart from
 * `areaMaskOffMain.ts` because that file is built into Ask's own pieces, and those load the finder's: a finder that
 * imports from them closes a circle between the built files, and Ask then does not start.
 */
import type { AreaMaskWorkerJob } from './areaMask.worker';
import type { CloserMarkJob, ObjectMarkJob } from './objectMark';
import type { FullEdgePhoto, TappedThingEdgeOptions } from './tappedThingEdge';

/** The part of `Worker` this client uses, so tests can stand in a fake. */
export interface AreaMaskWorkerLike {
  postMessage(message: unknown, transfer: Transferable[]): void;
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  terminate(): void;
}

type Reply = Readonly<{ id: number; done: boolean; result?: unknown }>;

/** An idle worker is let go after this long; the next work starts a fresh one. */
const WORKER_IDLE_MS = 5_000;

const defaultFactory = (): AreaMaskWorkerLike | null =>
  typeof Worker === 'function'
    ? new Worker(new URL('./areaMask.worker.ts', import.meta.url), { type: 'module' }) as unknown as AreaMaskWorkerLike
    : null;

let factory: () => AreaMaskWorkerLike | null = defaultFactory;
let worker = null as AreaMaskWorkerLike | null;
let unavailable = false;
let sequence = 0;
let idleTimer = null as ReturnType<typeof setTimeout> | null;
const pending = new Map<number, (reply: Reply | null) => void>();

/** Test seam: replaces the worker factory (null = no worker on this device) and forgets any worker in use. */
export function setAreaMaskWorkerFactoryForTests(next: (() => AreaMaskWorkerLike | null) | null): void {
  retire();
  unavailable = false;
  factory = next ?? defaultFactory;
}

function retire(): void {
  if (idleTimer !== null) { clearTimeout(idleTimer); idleTimer = null; }
  worker?.terminate();
  worker = null;
  for (const resolve of pending.values()) resolve(null);
  pending.clear();
}

/** Starts the worker unless it runs; false where none can (tests, a refused worker), and the page does the work itself. */
export function areaMaskWorkerStarts(): boolean {
  if (worker || unavailable) return worker !== null;
  try { worker = factory(); } catch { worker = null; }
  if (!worker) { unavailable = true; return false; }
  worker.onmessage = (event: MessageEvent<Reply>) => {
    const resolve = pending.get(event.data.id);
    if (!resolve) return;
    pending.delete(event.data.id);
    resolve(event.data);
    if (pending.size === 0) idleTimer = setTimeout(retire, WORKER_IDLE_MS);
  };
  worker.onerror = () => { unavailable = true; retire(); };
  return true;
}

/** The worker's answer, or null when there is no worker, it failed, or `signal` aborted: the caller handles fallback/abort. */
export async function runInAreaMaskWorker<T>(work: AreaMaskWorkerJob, transfer: Transferable[], signal?: AbortSignal): Promise<{ readonly result: T } | null> {
  if (signal?.aborted || !areaMaskWorkerStarts()) return null;
  if (idleTimer !== null) { clearTimeout(idleTimer); idleTimer = null; }
  const id = ++sequence;
  const reply = await new Promise<Reply | null>((resolve) => {
    const finish = (value: Reply | null) => {
      signal?.removeEventListener('abort', onAbort);
      resolve(value);
    };
    const onAbort = () => {
      if (!pending.delete(id)) return;
      // Stop CPU/memory immediately when this cancelled job was the only work in flight; the next job restarts cleanly.
      if (pending.size === 0 && worker) {
        worker.terminate();
        worker = null;
      }
      finish(null);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    pending.set(id, finish);
    try { worker!.postMessage({ id, work }, transfer); }
    catch { pending.delete(id); finish(null); }
  });
  return reply?.done ? { result: reply.result as T } : null;
}

/**
 * The object finder's outline as the document-sized mark. `build` reads the photo, whose pixels go to the worker for good,
 * and is called once more if the worker fails. Null once `signal` has stopped it.
 */
export async function objectMarkOffMain(build: () => Promise<ObjectMarkJob>, signal: AbortSignal): Promise<Float32Array | null> {
  if (areaMaskWorkerStarts()) {
    const job = await build();
    if (signal.aborted) return null;
    const pixels = job.photo?.data;
    const answer = await runInAreaMaskWorker<Float32Array>({ kind: 'mark', job }, pixels && pixels.byteLength === pixels.buffer.byteLength ? [pixels.buffer] : [], signal);
    if (signal.aborted) return null;
    if (answer) return answer.result;
  }
  const [{ objectMark }, job] = await Promise.all([import('./objectMark'), build()]);
  return signal.aborted ? null : objectMark(job);
}

/**
 * The same thing's outline read again up close as the mark; null when it is not the thing that is marked.
 * `build` supplies a fresh photo buffer on fallback if transferring pixels to the worker failed.
 */
export async function closerMarkOffMain(build: () => CloserMarkJob | Promise<CloserMarkJob>, signal?: AbortSignal): Promise<Float32Array | null> {
  if (signal?.aborted) return null;
  if (areaMaskWorkerStarts()) {
    const job = await build();
    if (signal?.aborted) return null;
    const pixels = job.photo?.data;
    const transfer = pixels && pixels.byteLength === pixels.buffer.byteLength ? [pixels.buffer] : [];
    const answer = await runInAreaMaskWorker<Float32Array | null>({ kind: 'closer', job }, transfer, signal);
    if (signal?.aborted) return null;
    if (answer) return answer.result;
  }
  const [{ closerMark }, job] = await Promise.all([import('./objectMark'), build()]);
  return signal?.aborted ? null : closerMark(job);
}

/**
 * Runs full-photo tapped-thing edge refinement off the main thread in `areaMask.worker.ts` (transferring only the
 * padded bounding crop so the caller's buffers stay intact), with a cooperative yielding fallback when no worker runs.
 */
export async function edgeRefineOffMain(
  mask: Float32Array,
  photo: FullEdgePhoto,
  options: TappedThingEdgeOptions,
  signal: AbortSignal,
): Promise<Float32Array> {
  signal.throwIfAborted();
  if (areaMaskWorkerStarts()) {
    const { applyTappedThingCrop, cropTappedThingEdge } = await import('./tappedThingEdge');
    signal.throwIfAborted();
    const crop = cropTappedThingEdge(mask, photo, options);
    if (!crop) return mask;
    const answer = await runInAreaMaskWorker<Float32Array>({ kind: 'edge', job: crop }, [crop.solid.buffer, crop.rgb.buffer], signal);
    signal.throwIfAborted();
    if (answer) return applyTappedThingCrop(crop, answer.result);
  }
  const { refineTappedThingOnFullPhotoAsync } = await import('./tappedThingEdge');
  return refineTappedThingOnFullPhotoAsync(mask, photo, options, signal);
}
