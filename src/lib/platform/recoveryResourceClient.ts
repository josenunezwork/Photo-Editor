import type {
  DecodedRecoveryPixelResource,
  DecodeRecoveryPixelResourceInput,
  EncodedRecoveryPixelResource,
  EncodeRecoveryPixelResourceInput,
} from './recoveryResourceCodec';
import { getRecoveryResourcePoolSize } from './recoveryResourcePoolSize';
import type {
  RecoveryResourceWorkerRequest,
  RecoveryResourceWorkerResponse,
} from './recoveryResourceWorkerProtocol';

export interface RecoveryResourceWorkerLike {
  onmessage: ((event: MessageEvent<RecoveryResourceWorkerResponse>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(message: RecoveryResourceWorkerRequest, transfer?: Transferable[]): void;
  terminate(): void;
}

export type RecoveryResourceWorkerFactory = () => Promise<RecoveryResourceWorkerLike> | RecoveryResourceWorkerLike;

interface WorkerSlot {
  readonly id: number;
  worker: RecoveryResourceWorkerLike | null;
  pendingInit: Promise<RecoveryResourceWorkerLike | null> | null;
  idleTimer: ReturnType<typeof setTimeout> | null;
  readonly inFlight: Set<number>;
  disposed: boolean;
}

interface PendingJob {
  readonly slot: WorkerSlot;
  readonly resolve: (response: RecoveryResourceWorkerResponse) => void;
  readonly reject: (error: Error) => void;
}

/** The request never reached a worker, so its payload is intact and inline fallback is safe. */
class NotDispatchedError extends Error {}

/** Idle recovery codec workers retire after 15 s so autosave and import bursts do not pin worker heaps. */
export const RECOVERY_RESOURCE_IDLE_MS = 15_000;

let customWorkerFactory: RecoveryResourceWorkerFactory | null = null;
let poolGeneration = 0;
let nextSlotId = 0;
let nextTieBreakIndex = 0;
const workerPool: WorkerSlot[] = [];
let nextRequestId = 0;
const pendingJobs = new Map<number, PendingJob>();
let attachedDocument: Pick<Document, 'addEventListener' | 'removeEventListener'> | null = null;
let attachedWindow: Pick<Window, 'addEventListener' | 'removeEventListener'> | null = null;

function isDocumentHidden(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden';
}

function clearSlotIdleTimer(slot: WorkerSlot): void {
  if (slot.idleTimer !== null) {
    clearTimeout(slot.idleTimer);
    slot.idleTimer = null;
  }
}

function isSlotIdle(slot: WorkerSlot): boolean {
  return !slot.disposed && slot.inFlight.size === 0 && slot.pendingInit === null;
}

function retireAllIdleSlots(): void {
  for (const slot of [...workerPool]) {
    retireIdleSlot(slot);
  }
}

function onVisibilityChange(): void {
  if (isDocumentHidden()) retireAllIdleSlots();
}

function onPageHide(): void {
  retireAllIdleSlots();
}

function syncLifecycleListeners(): void {
  if (workerPool.length > 0) {
    if (!attachedDocument && typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', onVisibilityChange);
      attachedDocument = document;
    }
    if (!attachedWindow && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('pagehide', onPageHide);
      attachedWindow = window;
    }
  } else {
    if (attachedDocument) {
      attachedDocument.removeEventListener('visibilitychange', onVisibilityChange);
      attachedDocument = null;
    }
    if (attachedWindow) {
      attachedWindow.removeEventListener('pagehide', onPageHide);
      attachedWindow = null;
    }
  }
}

function retireIdleSlot(slot: WorkerSlot): void {
  if (!isSlotIdle(slot)) return;
  clearSlotIdleTimer(slot);
  slot.disposed = true;
  const idx = workerPool.indexOf(slot);
  if (idx >= 0) workerPool.splice(idx, 1);
  const worker = slot.worker;
  slot.worker = null;
  terminateWorkerQuietly(worker);
  syncLifecycleListeners();
}

function scheduleSlotIdleTimer(slot: WorkerSlot): void {
  clearSlotIdleTimer(slot);
  if (!isSlotIdle(slot)) return;
  slot.idleTimer = setTimeout(() => {
    slot.idleTimer = null;
    retireIdleSlot(slot);
  }, RECOVERY_RESOURCE_IDLE_MS);
}

function canUseWorkers(): boolean {
  return customWorkerFactory !== null || typeof Worker !== 'undefined';
}

function detachOwnedTransferBuffer(bytes: Uint8Array, allowTransfer: boolean): {
  buffer: ArrayBuffer;
  byteOffset: number;
  byteLength: number;
  transfer: Transferable[];
} {
  if (
    allowTransfer
    && bytes.buffer instanceof ArrayBuffer
    && bytes.byteOffset === 0
    && bytes.buffer.byteLength === bytes.byteLength
  ) {
    return {
      buffer: bytes.buffer,
      byteOffset: 0,
      byteLength: bytes.byteLength,
      transfer: [bytes.buffer],
    };
  }
  const copy = bytes.slice();
  const buffer = copy.buffer as ArrayBuffer;
  return {
    buffer,
    byteOffset: 0,
    byteLength: copy.byteLength,
    transfer: [buffer],
  };
}

function payloadBytes(payload: { buffer: ArrayBuffer; byteOffset: number; byteLength: number }): Uint8Array {
  return new Uint8Array(payload.buffer, payload.byteOffset, payload.byteLength);
}

function terminateWorkerQuietly(worker: RecoveryResourceWorkerLike | null): void {
  if (!worker) return;
  worker.onmessage = null;
  worker.onerror = null;
  try {
    worker.terminate();
  } catch {
    // Ignore worker teardown errors during fault recovery.
  }
}

function tearDownSlot(slot: WorkerSlot, reason: Error): void {
  clearSlotIdleTimer(slot);
  slot.disposed = true;
  const idx = workerPool.indexOf(slot);
  if (idx >= 0) {
    workerPool.splice(idx, 1);
  }
  const worker = slot.worker;
  slot.worker = null;
  slot.pendingInit = null;
  terminateWorkerQuietly(worker);
  syncLifecycleListeners();

  const slotRequestIds = [...slot.inFlight];
  slot.inFlight.clear();
  for (const requestId of slotRequestIds) {
    const job = pendingJobs.get(requestId);
    if (!job) continue;
    pendingJobs.delete(requestId);
    job.reject(reason);
  }
}

function tearDownPool(reason: Error): void {
  poolGeneration += 1;
  const slots = workerPool.splice(0, workerPool.length);
  for (const slot of slots) {
    clearSlotIdleTimer(slot);
    slot.disposed = true;
    const worker = slot.worker;
    slot.worker = null;
    slot.pendingInit = null;
    slot.inFlight.clear();
    terminateWorkerQuietly(worker);
  }
  syncLifecycleListeners();
  const waiting = [...pendingJobs.values()];
  pendingJobs.clear();
  for (const job of waiting) {
    job.reject(reason);
  }
}

function bindWorkerEvents(slot: WorkerSlot, worker: RecoveryResourceWorkerLike): RecoveryResourceWorkerLike {
  worker.onmessage = (event: MessageEvent<RecoveryResourceWorkerResponse>) => {
    const response = event.data;
    const job = pendingJobs.get(response.requestId);
    if (!job) return;
    pendingJobs.delete(response.requestId);
    // Decrement the owning slot's load (also handles single-self test doubles sharing one global postMessage).
    job.slot.inFlight.delete(response.requestId);
    if (response.type === 'error') {
      job.reject(new Error(response.message));
    } else {
      job.resolve(response);
    }
    scheduleSlotIdleTimer(job.slot);
  };
  worker.onerror = (event: ErrorEvent) => {
    tearDownSlot(slot, new Error(event.message || 'Recovery resource worker terminated unexpectedly.'));
  };
  return worker;
}

function createWorkerSlot(): WorkerSlot {
  nextSlotId += 1;
  const slot: WorkerSlot = {
    id: nextSlotId,
    worker: null,
    pendingInit: null,
    idleTimer: null,
    inFlight: new Set<number>(),
    disposed: false,
  };
  const generation = poolGeneration;
  const factory = customWorkerFactory;
  // Register before init starts: a synchronous factory throw runs the catch below
  // inside the IIFE, which must find (and remove) the slot rather than leak it later.
  workerPool.push(slot);
  syncLifecycleListeners();
  slot.pendingInit = (async () => {
    try {
      const worker = factory
        ? await factory()
        : (await import('./recoveryResourceWorkerFactory')).createRecoveryResourceWorker();
      if (slot.disposed || generation !== poolGeneration) {
        terminateWorkerQuietly(worker);
        return null;
      }
      slot.worker = bindWorkerEvents(slot, worker);
      slot.pendingInit = null;
      if (slot.inFlight.size === 0) scheduleSlotIdleTimer(slot);
      return slot.worker;
    } catch {
      slot.pendingInit = null;
      if (!slot.disposed && generation === poolGeneration) {
        clearSlotIdleTimer(slot);
        slot.disposed = true;
        const idx = workerPool.indexOf(slot);
        if (idx >= 0) workerPool.splice(idx, 1);
        syncLifecycleListeners();
      }
      return null;
    }
  })();
  return slot;
}

function reserveLeastLoadedSlot(requestId: number): WorkerSlot {
  // Reuse an idle live slot first so serial callers keep the pool lazy (1 worker).
  for (const slot of workerPool) {
    if (!slot.disposed && slot.inFlight.size === 0) {
      clearSlotIdleTimer(slot);
      slot.inFlight.add(requestId);
      return slot;
    }
  }
  const maxPoolSize = getRecoveryResourcePoolSize();
  if (workerPool.length < maxPoolSize) {
    const slot = createWorkerSlot();
    slot.inFlight.add(requestId);
    return slot;
  }
  // All slots busy and pool is at cap: pick the least-loaded slot with round-robin tie-breaking.
  let bestSlot = workerPool[0]!;
  let bestLoad = Number.POSITIVE_INFINITY;
  const count = workerPool.length;
  const start = nextTieBreakIndex % count;
  nextTieBreakIndex = (start + 1) % count;
  for (let offset = 0; offset < count; offset += 1) {
    const candidate = workerPool[(start + offset) % count]!;
    if (candidate.disposed) continue;
    if (candidate.inFlight.size < bestLoad) {
      bestLoad = candidate.inFlight.size;
      bestSlot = candidate;
    }
  }
  clearSlotIdleTimer(bestSlot);
  bestSlot.inFlight.add(requestId);
  return bestSlot;
}

async function resolveSlotWorker(slot: WorkerSlot): Promise<RecoveryResourceWorkerLike | null> {
  if (slot.disposed) return null;
  if (slot.worker) return slot.worker;
  if (slot.pendingInit) return slot.pendingInit;
  return null;
}

function dispatchWorkerRequest(
  slot: WorkerSlot,
  worker: RecoveryResourceWorkerLike,
  request: RecoveryResourceWorkerRequest,
  transfer: Transferable[],
): Promise<RecoveryResourceWorkerResponse> {
  return new Promise<RecoveryResourceWorkerResponse>((resolve, reject) => {
    if (slot.disposed || slot.worker !== worker) {
      slot.inFlight.delete(request.requestId);
      scheduleSlotIdleTimer(slot);
      reject(new NotDispatchedError('Recovery worker was reset before dispatch.'));
      return;
    }
    pendingJobs.set(request.requestId, { slot, resolve, reject });
    try {
      worker.postMessage(request, transfer);
    } catch (error) {
      pendingJobs.delete(request.requestId);
      slot.inFlight.delete(request.requestId);
      scheduleSlotIdleTimer(slot);
      reject(new NotDispatchedError(error instanceof Error ? error.message : 'Unable to post message to recovery worker.'));
    }
  });
}

/**
 * Hashes and compresses a recovery pixel resource in a background Worker pool when
 * available, falling back to the pure codec in non-Worker test environments.
 * Pass `transferInput: true` only when the caller no longer reads `pixels`.
 */
export async function encodeRecoveryPixelResourceAsync(
  input: EncodeRecoveryPixelResourceInput & { readonly transferInput?: boolean },
): Promise<EncodedRecoveryPixelResource> {
  if (!canUseWorkers()) {
    const { encodeRecoveryPixelResource } = await import('./recoveryResourceCodec');
    return encodeRecoveryPixelResource(input);
  }

  nextRequestId += 1;
  const requestId = nextRequestId;
  // Isolate non-transferring buffers synchronously before awaiting worker init so a
  // concurrent sibling call cannot detach a shared ArrayBuffer during the yield.
  const payload = detachOwnedTransferBuffer(input.pixels, input.transferInput === true);
  const knownHashesSnapshot = input.knownHashes ? [...input.knownHashes] : [];
  // Inline fallback reads the isolated payload, never the caller's (possibly detached) input.
  const encodeInline = async (): Promise<EncodedRecoveryPixelResource> => {
    const { encodeRecoveryPixelResource } = await import('./recoveryResourceCodec');
    return encodeRecoveryPixelResource({ ...input, pixels: payloadBytes(payload), knownHashes: new Set(knownHashesSnapshot) });
  };
  const slot = reserveLeastLoadedSlot(requestId);
  const worker = await resolveSlotWorker(slot);
  if (!worker) {
    slot.inFlight.delete(requestId);
    return encodeInline();
  }

  let response: RecoveryResourceWorkerResponse;
  try {
    response = await dispatchWorkerRequest(
      slot,
      worker,
      {
        type: 'encode',
        requestId,
        kind: input.kind,
        width: input.width,
        height: input.height,
        buffer: payload.buffer,
        byteOffset: payload.byteOffset,
        byteLength: payload.byteLength,
        knownHashes: knownHashesSnapshot,
      },
      payload.transfer,
    );
  } catch (error) {
    if (error instanceof NotDispatchedError) return encodeInline();
    throw error;
  }
  if (response.type !== 'encoded') {
    throw new Error('Unexpected recovery worker encode response.');
  }
  return {
    contentHash: response.contentHash,
    format: response.format,
    ...(response.recordVersion !== undefined ? { recordVersion: response.recordVersion } : {}),
    width: response.width,
    height: response.height,
    rawByteLength: response.rawByteLength,
    alreadyStored: response.alreadyStored,
    compression: response.compression,
    byteLength: response.byteLength,
    compressedChecksum: response.compressedChecksum,
    compressed: response.buffer ? new Uint8Array(response.buffer) : null,
  };
}

export type DecodeRecoveryPixelResourceOutcome =
  | { readonly status: 'ok'; readonly decoded: DecodedRecoveryPixelResource }
  | { readonly status: 'corrupt' }
  | { readonly status: 'worker-failed' };

export type VerifyRecoveryPixelResourceOutcome = 'ok' | 'corrupt' | 'worker-failed';

/**
 * Inflates and verifies a stored recovery pixel resource in a background Worker pool
 * when available, distinguishing a genuine content-check failure (`corrupt`) from a
 * crashed worker whose transferred input bytes were lost (`worker-failed`).
 */
export async function decodeRecoveryPixelResourceOutcomeAsync(
  input: DecodeRecoveryPixelResourceInput & { readonly transferInput?: boolean },
): Promise<DecodeRecoveryPixelResourceOutcome> {
  const decodeInline = async (readCompressed: () => Uint8Array): Promise<DecodeRecoveryPixelResourceOutcome> => {
    // A detached or unreadable payload buffer reads as a corrupt row, never a throw.
    try {
      const { decodeRecoveryPixelResource } = await import('./recoveryResourceCodec');
      const decoded = decodeRecoveryPixelResource({ ...input, compressed: readCompressed() });
      return decoded ? { status: 'ok', decoded } : { status: 'corrupt' };
    } catch {
      return { status: 'corrupt' };
    }
  };

  if (!canUseWorkers()) {
    return decodeInline(() => input.compressed);
  }

  nextRequestId += 1;
  const requestId = nextRequestId;
  const originalByteLength = input.compressed.byteLength;
  const payload = detachOwnedTransferBuffer(input.compressed, input.transferInput === true);
  const slot = reserveLeastLoadedSlot(requestId);
  const worker = await resolveSlotWorker(slot);
  if (!worker) {
    slot.inFlight.delete(requestId);
    return decodeInline(() => payloadBytes(payload));
  }

  try {
    const response = await dispatchWorkerRequest(
      slot,
      worker,
      {
        type: 'decode',
        requestId,
        contentHash: input.contentHash,
        format: input.format,
        ...(input.recordVersion !== undefined ? { recordVersion: input.recordVersion } : {}),
        width: input.width,
        height: input.height,
        rawByteLength: input.rawByteLength,
        compression: input.compression,
        compressedChecksum: input.compressedChecksum,
        buffer: payload.buffer,
        byteOffset: payload.byteOffset,
        byteLength: payload.byteLength,
      },
      payload.transfer,
    );
    if (response.type !== 'decoded') {
      return { status: 'worker-failed' };
    }
    if (!response.ok) {
      return { status: 'corrupt' };
    }
    if (!response.buffer || !response.format || !response.width || !response.height) {
      return { status: 'worker-failed' };
    }
    return {
      status: 'ok',
      decoded: {
        format: response.format,
        width: response.width,
        height: response.height,
        data: new Uint8Array(response.buffer, response.byteOffset ?? 0, response.byteLength ?? response.buffer.byteLength),
      },
    };
  } catch (error) {
    if (error instanceof NotDispatchedError) return decodeInline(() => payloadBytes(payload));
    // When the caller kept ownership of its buffer (no transfer), retry inline before reporting worker loss.
    if (input.transferInput !== true && input.compressed.byteLength === originalByteLength) {
      return decodeInline(() => input.compressed);
    }
    return { status: 'worker-failed' };
  }
}

/**
 * Inflates and verifies a stored recovery pixel resource in a background Worker pool
 * when available, falling back to the pure codec in non-Worker environments.
 */
export async function decodeRecoveryPixelResourceAsync(
  input: DecodeRecoveryPixelResourceInput & { readonly transferInput?: boolean },
): Promise<DecodedRecoveryPixelResource | null> {
  const outcome = await decodeRecoveryPixelResourceOutcomeAsync(input);
  return outcome.status === 'ok' ? outcome.decoded : null;
}

/**
 * Verifies a stored recovery pixel resource's content hash in the Worker pool without
 * transferring decoded pixels back to the calling thread.
 */
export async function verifyRecoveryPixelResourceAsync(
  input: DecodeRecoveryPixelResourceInput & { readonly transferInput?: boolean },
): Promise<VerifyRecoveryPixelResourceOutcome> {
  const verifyInline = async (readCompressed: () => Uint8Array): Promise<'ok' | 'corrupt'> => {
    try {
      const { decodeRecoveryPixelResource } = await import('./recoveryResourceCodec');
      return decodeRecoveryPixelResource({ ...input, compressed: readCompressed() }) ? 'ok' : 'corrupt';
    } catch {
      return 'corrupt';
    }
  };

  if (!canUseWorkers()) {
    return verifyInline(() => input.compressed);
  }

  nextRequestId += 1;
  const requestId = nextRequestId;
  const originalByteLength = input.compressed.byteLength;
  const payload = detachOwnedTransferBuffer(input.compressed, input.transferInput === true);
  const slot = reserveLeastLoadedSlot(requestId);
  const worker = await resolveSlotWorker(slot);
  if (!worker) {
    slot.inFlight.delete(requestId);
    return verifyInline(() => payloadBytes(payload));
  }

  try {
    const response = await dispatchWorkerRequest(
      slot,
      worker,
      {
        type: 'decode',
        requestId,
        contentHash: input.contentHash,
        format: input.format,
        ...(input.recordVersion !== undefined ? { recordVersion: input.recordVersion } : {}),
        width: input.width,
        height: input.height,
        rawByteLength: input.rawByteLength,
        compression: input.compression,
        compressedChecksum: input.compressedChecksum,
        buffer: payload.buffer,
        byteOffset: payload.byteOffset,
        byteLength: payload.byteLength,
        verifyOnly: true,
      },
      payload.transfer,
    );
    if (response.type !== 'decoded') return 'worker-failed';
    return response.ok ? 'ok' : 'corrupt';
  } catch (error) {
    if (error instanceof NotDispatchedError) return verifyInline(() => payloadBytes(payload));
    if (input.transferInput !== true && input.compressed.byteLength === originalByteLength) {
      return verifyInline(() => input.compressed);
    }
    return 'worker-failed';
  }
}

export function setRecoveryResourceWorkerFactoryForTests(factory: RecoveryResourceWorkerFactory | null): void {
  tearDownPool(new Error('Recovery worker reset for test.'));
  customWorkerFactory = factory;
}

export function resetRecoveryResourceWorkerClient(): void {
  tearDownPool(new Error('Recovery worker reset.'));
  customWorkerFactory = null;
}
