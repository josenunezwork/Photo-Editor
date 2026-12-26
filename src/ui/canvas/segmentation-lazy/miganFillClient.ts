import miganWorkerUrl from './migan.worker?worker&url';
import { createLiteRtWorker } from './createLiteRtWorker';
import { browserUrl } from './localSegmentationRuntime';
import { isMiganModelCached, type MiganDownloadProgress } from './miganRuntime';
import type {
  MiganExtendedWorkerReply,
  MiganExtendedWorkerRequest,
  MiganGuidedFallbackReason,
} from './migan.worker';

export type MiganGuidedFillOutcome =
  | { readonly kind: 'ok'; readonly pixels: Uint8ClampedArray }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'fallback'; readonly reason: MiganGuidedFallbackReason; readonly message: string };

interface PendingCall {
  readonly onDownloadProgress?: (progress: MiganDownloadProgress) => void;
  readonly onFillProgress?: (fraction: number) => void;
  readonly settle: (reply: MiganExtendedWorkerReply) => void;
}

let worker = null as Worker | null;
let nextId = 0;
let webGpuFailedThisSession = false;
const calls = new Map<number, PendingCall>();

/** Quick synchronous check: never ask to download MI-GAN when WebGPU is absent or already failed compilation. */
export function canUseMiganOnThisDevice(): boolean {
  if (webGpuFailedThisSession) return false;
  return typeof Worker !== 'undefined' && typeof navigator !== 'undefined' && 'gpu' in navigator;
}

/** True when MI-GAN weights are already present in Cache Storage. Never fetches. */
export async function isMiganCachedLocally(): Promise<boolean> {
  return isMiganModelCached();
}

async function ensureWorker(): Promise<Worker> {
  if (worker) return worker;
  const next = createLiteRtWorker(miganWorkerUrl);
  const failAll = (message: string) => {
    if (worker !== next) return;
    worker = null;
    next.terminate();
    const pending = [...calls.entries()];
    calls.clear();
    for (const [id, call] of pending) {
      call.settle({ kind: 'guided-fallback', id, cancelled: false, reason: 'failed', message });
    }
  };
  next.onmessage = (event: MessageEvent<MiganExtendedWorkerReply>) => {
    const reply = event.data;
    const call = calls.get(reply.id);
    if (!call) return;
    if (reply.kind === 'download-progress') {
      call.onDownloadProgress?.({ loaded: reply.loaded, total: reply.total });
      return;
    }
    if (reply.kind === 'guided-progress') {
      call.onFillProgress?.(reply.fraction);
      return;
    }
    calls.delete(reply.id);
    call.settle(reply);
  };
  next.onerror = (event) => failAll(event.message || 'The MI-GAN worker failed.');
  next.onmessageerror = () => failAll('The MI-GAN worker returned an unreadable message.');
  worker = next;
  return next;
}

/**
 * Runs the bundled person-touch check in the worker BEFORE asking the user for a 16 MB download,
 * so holes touching a staying face or body fall back to classical fill without asking.
 */
export async function checkHoleTouchesStayingPerson(input: {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8ClampedArray;
  readonly state: Uint8Array;
  readonly signal: AbortSignal;
}): Promise<boolean> {
  if (input.signal.aborted) return false;
  if (typeof Worker === 'undefined') return true;
  let active: Worker;
  try {
    active = await ensureWorker();
  } catch {
    return true;
  }
  if (input.signal.aborted) return false;
  const id = ++nextId;
  const pixelsCopy = new Uint8ClampedArray(input.pixels);
  const stateCopy = new Uint8Array(input.state);
  return new Promise<boolean>((resolve) => {
    const onAbort = () => {
      if (!calls.delete(id)) return;
      try { active.postMessage({ kind: 'cancel', id } satisfies MiganExtendedWorkerRequest); } catch { /* gone */ }
      resolve(false);
    };
    calls.set(id, {
      settle: (reply) => {
        input.signal.removeEventListener('abort', onAbort);
        // Fail closed on unexpected worker failure so MI-GAN never runs without person protection.
        resolve(reply.kind === 'person-check' ? reply.touchesPerson : true);
      },
    });
    input.signal.addEventListener('abort', onAbort, { once: true });
    try {
      active.postMessage(
        {
          kind: 'check-person',
          id,
          wasmUrl: browserUrl('litert-wasm/'),
          width: input.width,
          height: input.height,
          pixels: pixelsCopy.buffer,
          state: stateCopy.buffer,
        } satisfies MiganExtendedWorkerRequest,
        [pixelsCopy.buffer, stateCopy.buffer],
      );
    } catch {
      calls.delete(id);
      input.signal.removeEventListener('abort', onAbort);
      resolve(true);
    }
  });
}

/**
 * Runs MI-GAN + full-resolution guided texture synthesis in the dedicated worker.
 * Transfers copies so the caller retains its original buffers in case classical fallback is needed.
 */
export async function runMiganGuidedFillInWorker(input: {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8ClampedArray;
  readonly state: Uint8Array;
  readonly mayDownload: boolean;
  readonly personChecked?: boolean;
  readonly signal: AbortSignal;
  readonly onDownloadProgress?: (progress: MiganDownloadProgress) => void;
  readonly onFillProgress?: (fraction: number) => void;
}): Promise<MiganGuidedFillOutcome> {
  if (input.signal.aborted) return { kind: 'cancelled' };
  if (!canUseMiganOnThisDevice()) {
    return { kind: 'fallback', reason: 'webgpu-unavailable', message: 'WebGPU is unavailable.' };
  }
  let active: Worker;
  try {
    active = await ensureWorker();
  } catch (error) {
    return { kind: 'fallback', reason: 'failed', message: error instanceof Error ? error.message : 'Worker could not start.' };
  }
  if (input.signal.aborted) return { kind: 'cancelled' };

  const id = ++nextId;
  const pixelsCopy = new Uint8ClampedArray(input.pixels);
  const stateCopy = new Uint8Array(input.state);

  return new Promise<MiganGuidedFillOutcome>((resolve) => {
    const onAbort = () => {
      if (!calls.delete(id)) return;
      // Terminate if a long synchronous texture synthesis pass is mid-flight so Cancel stops work immediately.
      try { active.postMessage({ kind: 'cancel', id } satisfies MiganExtendedWorkerRequest); } catch { /* gone */ }
      if (calls.size === 0 && worker === active) {
        worker = null;
        active.terminate();
      }
      resolve({ kind: 'cancelled' });
    };
    calls.set(id, {
      onDownloadProgress: input.onDownloadProgress,
      onFillProgress: input.onFillProgress,
      settle: (reply) => {
        input.signal.removeEventListener('abort', onAbort);
        if (reply.kind === 'guided-result' && reply.pixels.byteLength === input.width * input.height * 4) {
          resolve({ kind: 'ok', pixels: new Uint8ClampedArray(reply.pixels) });
          return;
        }
        if (reply.kind === 'guided-fallback') {
          if (reply.cancelled) {
            resolve({ kind: 'cancelled' });
            return;
          }
          if (reply.reason === 'webgpu-unavailable') webGpuFailedThisSession = true;
          resolve({ kind: 'fallback', reason: reply.reason, message: reply.message });
          return;
        }
        resolve({ kind: 'fallback', reason: 'failed', message: 'Unexpected MI-GAN worker reply.' });
      },
    });
    input.signal.addEventListener('abort', onAbort, { once: true });
    try {
      active.postMessage(
        {
          kind: 'guided-fill',
          id,
          wasmUrl: browserUrl('litert-wasm/'),
          width: input.width,
          height: input.height,
          pixels: pixelsCopy.buffer,
          state: stateCopy.buffer,
          mayDownload: input.mayDownload,
          ...(input.personChecked ? { personChecked: true } : {}),
        } satisfies MiganExtendedWorkerRequest,
        [pixelsCopy.buffer, stateCopy.buffer],
      );
    } catch (error) {
      calls.delete(id);
      input.signal.removeEventListener('abort', onAbort);
      resolve({ kind: 'fallback', reason: 'failed', message: error instanceof Error ? error.message : 'Failed to post guided fill.' });
    }
  });
}

export function disposeMiganFillWorker(): void {
  const active = worker;
  worker = null;
  active?.terminate();
  const pending = [...calls.entries()];
  calls.clear();
  for (const [id, call] of pending) {
    call.settle({ kind: 'guided-fallback', id, cancelled: true, reason: 'failed', message: 'Disposed.' });
  }
}
