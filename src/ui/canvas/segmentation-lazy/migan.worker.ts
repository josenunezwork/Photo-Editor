import {
  MiganLiteRtRuntime,
  MiganModelCorruptError,
  MiganModelUnpinnedError,
  MiganWebGpuUnavailableError,
  validateMiganModelUrl,
  type MiganModelDescriptor,
  type MiganWorkerErrorCode,
  type MiganWorkerReply,
  type MiganWorkerRequest,
} from './miganRuntime';

// Dedicated LiteRT WebGPU worker for opt-in MI-GAN inpainting.
// Keeps the verified compiled GPU model warm across drafts and releases it automatically after 3 idle minutes.
let cachedKey = null as string | null;
let cachedRuntime = null as MiganLiteRtRuntime | null;
const running = new Map<number, AbortController>();

const post = (reply: MiganWorkerReply, transfer: Transferable[] = []) => self.postMessage(reply, { transfer });

function resolveWorkerSameOrigin(rawUrl: string): string {
  const base = self.location.protocol === 'blob:' ? self.location.origin : self.location.href;
  const resolved = new URL(rawUrl, base);
  if (resolved.origin === 'null' || self.location.origin === 'null' || resolved.origin !== self.location.origin) {
    throw new Error('The LiteRT runtime must be served by the editor.');
  }
  return resolved.href;
}

function errorCodeFor(error: unknown): MiganWorkerErrorCode {
  if (error instanceof MiganModelUnpinnedError) return 'unpinned';
  if (error instanceof MiganModelCorruptError) return 'corrupt';
  if (error instanceof MiganWebGpuUnavailableError) return 'webgpu-unavailable';
  return 'failed';
}

function runtimeFor(wasmUrl: string, model: MiganModelDescriptor): MiganLiteRtRuntime {
  const key = `${wasmUrl}|${model.id}|${model.url ?? ''}|${model.sha256}|${model.byteLength}|${model.layout}`;
  if (cachedRuntime && cachedKey === key) return cachedRuntime;
  cachedRuntime?.dispose();
  cachedKey = key;
  cachedRuntime = new MiganLiteRtRuntime({ wasmUrl, model });
  return cachedRuntime;
}

async function handle(
  request: Exclude<MiganWorkerRequest, { kind: 'cancel' }>,
  signal: AbortSignal,
): Promise<void> {
  if (request.kind === 'release') {
    cachedRuntime?.releaseModel();
    post({ kind: 'released', id: request.id });
    return;
  }
  const wasmUrl = resolveWorkerSameOrigin(request.wasmUrl);
  if (request.model.url) {
    validateMiganModelUrl(request.model.url, self.location.protocol === 'blob:' ? self.location.origin : self.location.href);
  }
  const result = await runtimeFor(wasmUrl, request.model).inpaint(
    {
      width: request.crop.width,
      height: request.crop.height,
      roi: { x: 0, y: 0, width: request.crop.width, height: request.crop.height },
      data: request.crop.data,
    },
    request.hole,
    signal,
  );
  if (signal.aborted) {
    post({ kind: 'error', id: request.id, cancelled: true, code: 'failed', message: 'MI-GAN inpaint was cancelled.' });
    return;
  }
  const data = result.data.byteOffset === 0 && result.data.byteLength === result.data.buffer.byteLength
    ? result.data
    : result.data.slice();
  post(
    { kind: 'result', id: request.id, width: result.width, height: result.height, data },
    [data.buffer as ArrayBuffer],
  );
}

self.onmessage = ({ data }: MessageEvent<MiganWorkerRequest>) => {
  if (data.kind === 'cancel') {
    running.get(data.id)?.abort();
    return;
  }
  const controller = new AbortController();
  running.set(data.id, controller);
  void handle(data, controller.signal)
    .catch((error: unknown) => {
      const cancelled = controller.signal.aborted || (error instanceof DOMException && error.name === 'AbortError');
      const message = error instanceof Error ? error.message : 'On-device MI-GAN inpainting failed.';
      post({ kind: 'error', id: data.id, cancelled, code: errorCodeFor(error), message });
    })
    .finally(() => {
      running.delete(data.id);
    });
};
