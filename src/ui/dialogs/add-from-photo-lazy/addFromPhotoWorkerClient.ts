import workerUrl from './addFromPhoto.worker?worker&url';
import type { AddFromPhotoPrepareSource, AddFromPhotoWorkerReply, AddFromPhotoWorkerRequest } from './addFromPhoto.worker';

type DecodePreviewSuccess = Extract<AddFromPhotoWorkerReply, { ok: true; kind: 'decode-preview' }>;
type PickSuccess = Extract<AddFromPhotoWorkerReply, { ok: true; kind: 'pick' }>;
type PrepareSuccess = Extract<AddFromPhotoWorkerReply, { ok: true; kind: 'prepare' }>;
type TerminalSuccess = DecodePreviewSuccess | PickSuccess | PrepareSuccess;

interface PendingCall {
  readonly onProgress?: (stage: string) => void;
  readonly resolve: (reply: TerminalSuccess) => void;
  readonly reject: (error: Error) => void;
  readonly cleanup: () => void;
}

let worker: Worker | null = null;
let nextId = 0;
const pending = new Map<number, PendingCall>();

function ownsWholeBuffer(view: Uint8Array): boolean {
  return view.buffer instanceof ArrayBuffer && view.byteOffset === 0 && view.byteLength === view.buffer.byteLength;
}

function dropWorker(target: Worker): void {
  if (worker === target) worker = null;
  target.terminate();
}

function getWorker(): Worker {
  if (worker) return worker;
  const created = new Worker(workerUrl, { type: 'module' });
  worker = created;
  created.onmessage = ({ data }: MessageEvent<AddFromPhotoWorkerReply>) => {
    const call = pending.get(data.id);
    if (!call) return;
    if (data.ok && data.kind === 'progress') {
      call.onProgress?.(data.stage);
      return;
    }
    pending.delete(data.id);
    call.cleanup();
    if (!data.ok) {
      call.reject(new Error(data.error));
      return;
    }
    call.resolve(data);
  };
  created.onerror = () => {
    if (worker === created) worker = null;
    created.terminate();
    const error = new Error('The photo helper stopped unexpectedly.');
    for (const call of pending.values()) {
      call.cleanup();
      call.reject(error);
    }
    pending.clear();
  };
  return created;
}

function post<T extends TerminalSuccess>(
  build: (id: number) => { request: AddFromPhotoWorkerRequest; transfer: Transferable[] },
  signal: AbortSignal,
  onProgress?: (stage: string) => void,
): Promise<T> {
  if (signal.aborted) return Promise.reject(new DOMException('Cancelled', 'AbortError'));
  const target = getWorker();
  const id = ++nextId;
  return new Promise<T>((resolve, reject) => {
    const abort = () => {
      const call = pending.get(id);
      if (!call) return;
      pending.delete(id);
      call.cleanup();
      reject(new DOMException('Cancelled', 'AbortError'));
      // Terminating when idle-on-abort stops heavy full-res work immediately.
      if (pending.size === 0) dropWorker(target);
    };
    const cleanup = () => signal.removeEventListener('abort', abort);
    pending.set(id, {
      onProgress,
      resolve: (reply) => resolve(reply as T),
      reject,
      cleanup,
    });
    signal.addEventListener('abort', abort, { once: true });
    const { request, transfer } = build(id);
    try {
      target.postMessage(request, transfer);
    } catch {
      pending.delete(id);
      cleanup();
      reject(new Error('Could not send the photo to the helper.'));
    }
  });
}

export function runAddFromPhotoDecodePreview(
  file: File,
  maxTextureSize: number,
  previewMaxEdge: number,
  signal: AbortSignal,
): Promise<DecodePreviewSuccess> {
  return post<DecodePreviewSuccess>(
    (id) => ({
      request: {
        id,
        kind: 'decode-preview',
        file,
        maxTextureSize,
        previewMaxEdge,
      },
      transfer: [],
    }),
    signal,
  );
}

export function runAddFromPhotoPick(
  input: Omit<Extract<AddFromPhotoWorkerRequest, { kind: 'pick' }>, 'id' | 'kind'>,
  signal: AbortSignal,
): Promise<{ readonly mask: Uint8Array | null; readonly changed: boolean }> {
  // Clone inputs so caller retains its preview buffer across repeated clicks.
  const photoCopy = new Uint8Array(input.photo.data);
  const currentCopy = input.currentMask ? new Uint8Array(input.currentMask) : null;
  const candidateCopy = input.modelCandidate ? new Uint8Array(input.modelCandidate) : null;
  const transfer: Transferable[] = [photoCopy.buffer];
  if (currentCopy) transfer.push(currentCopy.buffer);
  if (candidateCopy) transfer.push(candidateCopy.buffer);
  return post<PickSuccess>(
    (id) => ({
      request: {
        id,
        kind: 'pick',
        photo: { width: input.photo.width, height: input.photo.height, data: photoCopy },
        xNorm: input.xNorm,
        yNorm: input.yNorm,
        mode: input.mode,
        currentMask: currentCopy,
        modelCandidate: candidateCopy,
      },
      transfer,
    }),
    signal,
  );
}

export function runAddFromPhotoPrepare(
  input: Omit<Extract<AddFromPhotoWorkerRequest, { kind: 'prepare' }>, 'id' | 'kind'> & {
    /** When true and `source.kind === 'rgba'`, transfers `source.data.buffer` zero-copy to the worker. */
    readonly transferSourceRgba?: boolean;
    /** When true, transfers `destinationSample.data.buffer` zero-copy to the worker. */
    readonly transferDestination?: boolean;
  },
  signal: AbortSignal,
  onProgress?: (stage: string) => void,
): Promise<PrepareSuccess> {
  const previewCopy = new Uint8Array(input.sourcePreview.data);
  const maskCopy = new Uint8Array(input.previewMask);
  const transfer: Transferable[] = [previewCopy.buffer, maskCopy.buffer];

  let source: AddFromPhotoPrepareSource;
  if (input.source.kind === 'file') {
    source = input.source;
  } else if (input.transferSourceRgba && ownsWholeBuffer(input.source.data)) {
    source = input.source;
    transfer.push(input.source.data.buffer as ArrayBuffer);
  } else {
    const fullCopy = new Uint8Array(input.source.data);
    source = { ...input.source, data: fullCopy };
    transfer.push(fullCopy.buffer);
  }

  let destData: Uint8Array;
  if (input.transferDestination && ownsWholeBuffer(input.destinationSample.data)) {
    destData = input.destinationSample.data;
    transfer.push(destData.buffer as ArrayBuffer);
  } else {
    destData = new Uint8Array(input.destinationSample.data);
    transfer.push(destData.buffer as ArrayBuffer);
  }

  return post<PrepareSuccess>(
    (id) => ({
      request: {
        id,
        kind: 'prepare',
        source,
        sourcePreview: { width: input.sourcePreview.width, height: input.sourcePreview.height, data: previewCopy },
        previewMask: maskCopy,
        destinationSample: { width: input.destinationSample.width, height: input.destinationSample.height, data: destData },
        destinationSize: input.destinationSize,
        lutTitle: input.lutTitle,
      },
      transfer,
    }),
    signal,
    onProgress,
  );
}

export function disposeAddFromPhotoWorker(): void {
  if (worker && pending.size === 0) {
    worker.terminate();
    worker = null;
  }
}
