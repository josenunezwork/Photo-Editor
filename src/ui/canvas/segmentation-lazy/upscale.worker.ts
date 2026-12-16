import {
  createLiteRtGeneralImageUpscaler,
  type LiteRtGeneralImageUpscaler,
  type UpscaleLiteRt,
} from '@/lib/automation/generalImage/upscaleLiteRt';

export type UpscaleWorkerRequest =
  | Readonly<{
      kind: 'upscale';
      id: number;
      wasmUrl: string;
      modelUrl: string;
      source: { readonly width: number; readonly height: number; readonly data: Uint8Array };
      target: { readonly width: number; readonly height: number };
    }>
  | Readonly<{ kind: 'cancel'; id: number }>
  | Readonly<{ kind: 'release'; id: number }>;

export type UpscaleWorkerReply =
  | Readonly<{
      kind: 'result';
      id: number;
      width: number;
      height: number;
      data: Uint8Array;
    }>
  | Readonly<{
      kind: 'error';
      id: number;
      cancelled: boolean;
      message: string;
    }>
  | Readonly<{ kind: 'released'; id: number }>;

interface WorkerLiteRtModule extends UpscaleLiteRt<import('@litertjs/core').Tensor> {
  loadLiteRt(path: string): Promise<unknown>;
}

// On-device LiteRT upscaler worker. Cancel aborts only one request by id so the verified compiled model survives
// across drafts and releases automatically after 3 idle minutes.
let loadedWasmUrl = null as string | null;
let loadedWasm = null as Promise<void> | null;
let cachedWasmUrl = null as string | null;
let cachedModelUrl = null as string | null;
let cachedUpscaler = null as LiteRtGeneralImageUpscaler | null;
const running = new Map<number, AbortController>();

const post = (reply: UpscaleWorkerReply, transfer: Transferable[] = []) => self.postMessage(reply, { transfer });

function routeLiteRtLog(line: string, stream: 'out' | 'err'): void {
  if (/^(?:INFO|VERBOSE|DEBUG|WARNING):/.test(line) || (stream === 'out' && !/^(?:ERROR|FATAL):/.test(line))) {
    console.debug(line);
  } else {
    console.error(line);
  }
}

function resolveSameOrigin(rawUrl: string): string {
  const base = self.location.protocol === 'blob:' ? self.location.origin : self.location.href;
  const resolved = new URL(rawUrl, base);
  if (resolved.origin !== self.location.origin) {
    throw new Error('The upscale model must be served by the editor.');
  }
  return resolved.href;
}

function loadLiteRtWasmOnce(module: WorkerLiteRtModule, wasmUrl: string): Promise<void> {
  if (loadedWasm && loadedWasmUrl === wasmUrl) return loadedWasm;
  const environment = self as typeof self & { Module?: Record<string, unknown> };
  environment.Module = {
    ...environment.Module,
    locateFile: (path: string) => new URL(path, wasmUrl).href,
    print: (line: string) => routeLiteRtLog(line, 'out'),
    printErr: (line: string) => routeLiteRtLog(line, 'err'),
  };
  loadedWasmUrl = wasmUrl;
  const attempt = module.loadLiteRt(wasmUrl).then(() => undefined);
  loadedWasm = attempt;
  void attempt.catch(() => {
    if (loadedWasm === attempt) {
      loadedWasm = null;
      loadedWasmUrl = null;
    }
  });
  return attempt;
}

function upscalerFor(wasmUrl: string, modelUrl: string): LiteRtGeneralImageUpscaler {
  if (cachedUpscaler && cachedWasmUrl === wasmUrl && cachedModelUrl === modelUrl) return cachedUpscaler;
  cachedUpscaler?.release();
  cachedWasmUrl = wasmUrl;
  cachedModelUrl = modelUrl;
  cachedUpscaler = createLiteRtGeneralImageUpscaler<import('@litertjs/core').Tensor>(async signal => {
    const [module, response] = await Promise.all([
      import('@litertjs/core'),
      fetch(modelUrl, { signal, credentials: 'same-origin', cache: 'force-cache', redirect: 'error' }),
    ]);
    if (!response.ok) throw new Error('The bundled upscale model is unavailable.');
    await loadLiteRtWasmOnce(module as unknown as WorkerLiteRtModule, wasmUrl);
    return { module, bytes: new Uint8Array(await response.arrayBuffer()) };
  });
  return cachedUpscaler;
}

async function handle(
  request: Exclude<UpscaleWorkerRequest, { kind: 'cancel' }>,
  signal: AbortSignal,
): Promise<void> {
  if (request.kind === 'release') {
    cachedUpscaler?.release();
    post({ kind: 'released', id: request.id });
    return;
  }
  const wasmUrl = resolveSameOrigin(request.wasmUrl);
  const modelUrl = resolveSameOrigin(request.modelUrl);
  const result = await upscalerFor(wasmUrl, modelUrl).upscaleRgba(request.source, request.target, signal);
  if (signal.aborted) {
    post({ kind: 'error', id: request.id, cancelled: true, message: 'Upscale was cancelled.' });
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

self.onmessage = ({ data }: MessageEvent<UpscaleWorkerRequest>) => {
  if (data.kind === 'cancel') {
    running.get(data.id)?.abort();
    return;
  }
  const controller = new AbortController();
  running.set(data.id, controller);
  void handle(data, controller.signal)
    .catch((error: unknown) => {
      const cancelled = controller.signal.aborted || (error instanceof DOMException && error.name === 'AbortError');
      const message = error instanceof Error ? error.message : 'On-device upscaling failed.';
      post({ kind: 'error', id: data.id, cancelled, message });
    })
    .finally(() => {
      running.delete(data.id);
    });
};
