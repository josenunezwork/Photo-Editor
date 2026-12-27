/** Main-thread client for `steady.worker.ts`, with AbortSignal termination and synchronous test fallback. */
import type { HandPhoto, HandPoint } from '@/lib/hand/snapPath';
import { computeEdgeKeepMask } from './steadyEdgeKeep';
import { snapClosedLasso, type SnapClosedLassoOptions, type SteadyLassoResult } from './steadyLassoMath';
import type { SteadyWorkerJob, SteadyWorkerReply } from './steady.worker';

let worker: Worker | null = null, unavailable = false, seq = 0, idleTimer: ReturnType<typeof setTimeout> | null = null;
const pending = new Map<number, (reply: SteadyWorkerReply | null) => void>();

function retire(): void {
  if (idleTimer !== null) { clearTimeout(idleTimer); idleTimer = null; }
  worker?.terminate(); worker = null;
  for (const r of pending.values()) r(null);
  pending.clear();
}

function ensureWorker(): Worker | null {
  if (!worker && !unavailable && typeof Worker === 'function') {
    try { worker = new Worker(new URL('./steady.worker.ts', import.meta.url), { type: 'module' }); } catch { unavailable = true; }
    if (worker) {
      worker.onmessage = (e: MessageEvent<SteadyWorkerReply>) => {
        const resolve = pending.get(e.data.id);
        if (!resolve) return;
        pending.delete(e.data.id); resolve(e.data);
        if (pending.size === 0) idleTimer = setTimeout(retire, 5_000);
      };
      worker.onerror = () => { unavailable = true; retire(); };
    }
  }
  return worker;
}

async function runWorkerJob(work: SteadyWorkerJob, transfer: Transferable[], signal?: AbortSignal): Promise<SteadyWorkerReply | null> {
  const active = ensureWorker();
  if (!active) return null;
  if (idleTimer !== null) { clearTimeout(idleTimer); idleTimer = null; }
  const id = ++seq;
  return new Promise<SteadyWorkerReply | null>((resolve) => {
    const onAbort = () => { pending.delete(id); retire(); resolve(null); };
    signal?.addEventListener('abort', onAbort, { once: true });
    pending.set(id, (r) => { signal?.removeEventListener('abort', onAbort); resolve(r); });
    try { active.postMessage({ id, work }, transfer); } catch { signal?.removeEventListener('abort', onAbort); pending.delete(id); resolve(null); }
  });
}

export async function snapClosedLassoOffMain(
  photo: HandPhoto, rough: readonly HandPoint[], options: SnapClosedLassoOptions, signal?: AbortSignal,
): Promise<SteadyLassoResult | null | undefined> {
  if (signal?.aborted) return undefined;
  if (!ensureWorker()) return snapClosedLasso(photo, rough, options);
  const transfer: Transferable[] = photo.data.byteOffset === 0 && photo.data.byteLength === photo.data.buffer.byteLength ? [photo.data.buffer as ArrayBuffer] : [];
  const reply = await runWorkerJob({ kind: 'lasso', photo, rough, options }, transfer, signal);
  if (signal?.aborted) return undefined;
  return reply?.done && reply.kind === 'lasso' ? reply.result : photo.data.byteLength === 0 ? null : snapClosedLasso(photo, rough, options);
}

export async function computeEdgeKeepMaskOffMain(
  photo: HandPhoto, seed: HandPoint, seedRadius: number, signal?: AbortSignal,
): Promise<Float32Array | null> {
  if (signal?.aborted) return null;
  if (!ensureWorker()) return computeEdgeKeepMask(photo, seed, { seedRadius }).alpha;
  const transfer: Transferable[] = photo.data.byteOffset === 0 && photo.data.byteLength === photo.data.buffer.byteLength ? [photo.data.buffer as ArrayBuffer] : [];
  const reply = await runWorkerJob({ kind: 'edgeKeep', photo, seed, seedRadius }, transfer, signal);
  if (signal?.aborted) return null;
  return reply?.done && reply.kind === 'edgeKeep' ? reply.alpha : photo.data.byteLength === 0 ? null : computeEdgeKeepMask(photo, seed, { seedRadius }).alpha;
}
