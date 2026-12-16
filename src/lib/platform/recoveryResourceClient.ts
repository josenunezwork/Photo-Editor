import type {
  DecodedRecoveryPixelResource,
  DecodeRecoveryPixelResourceInput,
  EncodedRecoveryPixelResource,
  EncodeRecoveryPixelResourceInput,
} from './recoveryResourceCodec';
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

interface PendingJob {
  resolve: (response: RecoveryResourceWorkerResponse) => void;
  reject: (error: Error) => void;
}

let customWorkerFactory: RecoveryResourceWorkerFactory | null = null;
let activeWorker: RecoveryResourceWorkerLike | null = null;
let pendingWorkerPromise: Promise<RecoveryResourceWorkerLike | null> | null = null;
let nextRequestId = 0;
const pendingJobs = new Map<number, PendingJob>();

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

function tearDownActiveWorker(reason: Error): void {
  const worker = activeWorker;
  activeWorker = null;
  pendingWorkerPromise = null;
  if (worker) {
    worker.onmessage = null;
    worker.onerror = null;
    try {
      worker.terminate();
    } catch {
      // Ignore worker teardown errors during fault recovery.
    }
  }
  const waiting = [...pendingJobs.values()];
  pendingJobs.clear();
  for (const job of waiting) {
    job.reject(reason);
  }
}

function bindWorkerEvents(worker: RecoveryResourceWorkerLike): RecoveryResourceWorkerLike {
  worker.onmessage = (event: MessageEvent<RecoveryResourceWorkerResponse>) => {
    const response = event.data;
    const job = pendingJobs.get(response.requestId);
    if (!job) return;
    pendingJobs.delete(response.requestId);
    if (response.type === 'error') {
      job.reject(new Error(response.message));
      return;
    }
    job.resolve(response);
  };
  worker.onerror = (event: ErrorEvent) => {
    tearDownActiveWorker(new Error(event.message || 'Recovery resource worker terminated unexpectedly.'));
  };
  return worker;
}

async function acquireWorker(): Promise<RecoveryResourceWorkerLike | null> {
  if (activeWorker) return activeWorker;
  if (pendingWorkerPromise) return pendingWorkerPromise;

  if (!customWorkerFactory && typeof Worker === 'undefined') {
    return null;
  }

  pendingWorkerPromise = (async () => {
    try {
      const worker = customWorkerFactory
        ? await customWorkerFactory()
        : (await import('./recoveryResourceWorkerFactory')).createRecoveryResourceWorker();
      activeWorker = bindWorkerEvents(worker);
      pendingWorkerPromise = null;
      return activeWorker;
    } catch {
      pendingWorkerPromise = null;
      return null;
    }
  })();
  return pendingWorkerPromise;
}

function dispatchWorkerRequest(
  worker: RecoveryResourceWorkerLike,
  request: RecoveryResourceWorkerRequest,
  transfer: Transferable[],
): Promise<RecoveryResourceWorkerResponse> {
  return new Promise<RecoveryResourceWorkerResponse>((resolve, reject) => {
    pendingJobs.set(request.requestId, { resolve, reject });
    try {
      worker.postMessage(request, transfer);
    } catch (error) {
      pendingJobs.delete(request.requestId);
      reject(error instanceof Error ? error : new Error('Unable to post message to recovery worker.'));
    }
  });
}

/**
 * Hashes and compresses a recovery pixel resource in a background Worker when
 * available, falling back to the pure codec in non-Worker test environments.
 * Pass `transferInput: true` only when the caller no longer reads `pixels`.
 */
export async function encodeRecoveryPixelResourceAsync(
  input: EncodeRecoveryPixelResourceInput & { readonly transferInput?: boolean },
): Promise<EncodedRecoveryPixelResource> {
  const worker = await acquireWorker();
  if (!worker) {
    const { encodeRecoveryPixelResource } = await import('./recoveryResourceCodec');
    return encodeRecoveryPixelResource(input);
  }

  nextRequestId += 1;
  const requestId = nextRequestId;
  const payload = detachOwnedTransferBuffer(input.pixels, input.transferInput === true);
  const response = await dispatchWorkerRequest(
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
      knownHashes: input.knownHashes ? [...input.knownHashes] : [],
    },
    payload.transfer,
  );
  if (response.type !== 'encoded') {
    throw new Error('Unexpected recovery worker encode response.');
  }
  return {
    contentHash: response.contentHash,
    format: response.format,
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

/**
 * Inflates and verifies a stored recovery pixel resource in a background Worker
 * when available, falling back to the pure codec in non-Worker environments.
 */
export async function decodeRecoveryPixelResourceAsync(
  input: DecodeRecoveryPixelResourceInput & { readonly transferInput?: boolean },
): Promise<DecodedRecoveryPixelResource | null> {
  const worker = await acquireWorker();
  if (!worker) {
    const { decodeRecoveryPixelResource } = await import('./recoveryResourceCodec');
    return decodeRecoveryPixelResource(input);
  }

  nextRequestId += 1;
  const requestId = nextRequestId;
  const payload = detachOwnedTransferBuffer(input.compressed, input.transferInput === true);
  try {
    const response = await dispatchWorkerRequest(
      worker,
      {
        type: 'decode',
        requestId,
        contentHash: input.contentHash,
        format: input.format,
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
    if (response.type !== 'decoded' || !response.ok || !response.buffer || !response.format || !response.width || !response.height) {
      return null;
    }
    return {
      format: response.format,
      width: response.width,
      height: response.height,
      data: new Uint8Array(response.buffer, response.byteOffset ?? 0, response.byteLength ?? response.buffer.byteLength),
    };
  } catch {
    return null;
  }
}

export function setRecoveryResourceWorkerFactoryForTests(factory: RecoveryResourceWorkerFactory | null): void {
  tearDownActiveWorker(new Error('Recovery worker reset for test.'));
  customWorkerFactory = factory;
}

export function resetRecoveryResourceWorkerClient(): void {
  tearDownActiveWorker(new Error('Recovery worker reset.'));
  customWorkerFactory = null;
}
