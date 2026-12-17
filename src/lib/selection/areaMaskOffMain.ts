/**
 * Runs Ask's selection-wash feather and outline measure (`areaMaskSelectionGeometry`) off the release frame: in
 * `areaMask.worker.ts` with transferred buffers, or, where no worker can start (tests, a refused worker), in this
 * thread after the next frame has painted. Either way the bytes are the in-thread function's.
 */
import {
  areaMaskSelectionGeometry,
  type AreaMaskSelectionGeometry,
  type AreaMaskSelectionGeometryJob,
} from './areaMaskFeather';

/** The part of `Worker` this client uses, so tests can stand in a fake. */
export interface AreaMaskWorkerLike {
  postMessage(message: unknown, transfer: Transferable[]): void;
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  terminate(): void;
}

type Reply = Readonly<{ id: number; result: AreaMaskSelectionGeometry | null }>;

/** An idle worker is let go after this long; the next release starts a fresh one. */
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
const pending = new Map<number, (result: AreaMaskSelectionGeometry | null) => void>();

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

/** Resolves once the current frame has painted: a frame callback, then a task after it. */
export function afterNextPaint(): Promise<void> {
  return new Promise((resolve) => {
    const task = () => setTimeout(resolve, 0);
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(task);
    else task();
  });
}

function startWorker(): AreaMaskWorkerLike | null {
  if (worker || unavailable) return worker;
  try { worker = factory(); } catch { worker = null; }
  if (!worker) { unavailable = true; return null; }
  worker.onmessage = (event: MessageEvent<Reply>) => {
    const resolve = pending.get(event.data.id);
    if (!resolve) return;
    pending.delete(event.data.id);
    resolve(event.data.result);
    if (pending.size === 0) idleTimer = setTimeout(retire, WORKER_IDLE_MS);
  };
  worker.onerror = () => { unavailable = true; retire(); };
  return worker;
}

/**
 * Feathers and measures a selection's wash away from the release frame. `build` makes the job and may be called
 * twice: once for the worker (its `small` buffer is transferred) and once more if the worker fails.
 */
export async function areaMaskSelectionGeometryOffMain(
  build: () => AreaMaskSelectionGeometryJob,
): Promise<AreaMaskSelectionGeometry> {
  const active = startWorker();
  if (active) {
    if (idleTimer !== null) { clearTimeout(idleTimer); idleTimer = null; }
    const id = ++sequence;
    const job = build();
    const reply = await new Promise<AreaMaskSelectionGeometry | null>((resolve) => {
      pending.set(id, resolve);
      try { active.postMessage({ id, job }, [job.small.buffer]); }
      catch { pending.delete(id); resolve(null); }
    });
    if (reply) return reply;
  }
  await afterNextPaint();
  return areaMaskSelectionGeometry(build());
}

/**
 * Latest-only wrapper: each call supersedes the previous one, whose promise then resolves to null, so a selection
 * released before the previous one's answer never paints the stale outline.
 */
export function createLatestAreaMaskGeometry(): (build: () => AreaMaskSelectionGeometryJob) => Promise<AreaMaskSelectionGeometry | null> {
  let generation = 0;
  return async (build) => {
    const mine = ++generation;
    const result = await areaMaskSelectionGeometryOffMain(build);
    return mine === generation ? result : null;
  };
}
