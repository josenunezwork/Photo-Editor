import {
  createLiteRtEnhancedUpscaler,
  createLiteRtGeneralImageUpscaler,
  loadPinnedUpscaleModelBytes,
  validatePinnedUpscaleModelUrl,
  type LiteRtGeneralImageUpscaler,
  type PinnedRemoteUpscaleModel,
  type UpscaleLiteRt,
  type WebGpuUpscaleLiteRt,
} from '@/lib/automation/generalImage/upscaleLiteRt';
import { compileForCpu, loadWasmOnce } from './createLiteRtWorker';

export type UpscaleWorkerRequest =
  | Readonly<{
      kind: 'upscale';
      id: number;
      wasmUrl: string;
      modelUrl: string;
      enhancedModel?: PinnedRemoteUpscaleModel | null;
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

type InputTensor = import('@litertjs/core').Tensor;
type WorkerLiteRtModule = UpscaleLiteRt<InputTensor>
  & Partial<Pick<WebGpuUpscaleLiteRt<InputTensor>, 'isWebGPUSupported'>>
  & Parameters<typeof loadWasmOnce>[0]
  & {
    loadAndCompile(
      model: Uint8Array,
      options: { accelerator: 'wasm' | 'webgpu'; cpuOptions?: { numThreads: number } },
    ): ReturnType<UpscaleLiteRt<InputTensor>['loadAndCompile']>;
  };

// On-device LiteRT upscaler worker. Cancel aborts only one request by id so the verified compiled model survives
// across drafts and releases automatically after 3 idle minutes.
let cachedWasmUrl = null as string | null;
let cachedModelUrl = null as string | null;
let cachedEnhancedKey = null as string | null;
let cachedUpscaler = null as LiteRtGeneralImageUpscaler | null;
const running = new Map<number, AbortController>();

const post = (reply: UpscaleWorkerReply, transfer: Transferable[] = []) => self.postMessage(reply, { transfer });

function resolveSameOrigin(rawUrl: string): string {
  const base = self.location.protocol === 'blob:' ? self.location.origin : self.location.href;
  const resolved = new URL(rawUrl, base);
  if (resolved.origin === 'null' || self.location.origin === 'null' || resolved.origin !== self.location.origin) {
    throw new Error('The upscale model must be served by the editor.');
  }
  return resolved.href;
}

function enhancedCacheKey(model: PinnedRemoteUpscaleModel | null | undefined): string {
  return model ? `${model.id}|${model.url}|${model.byteLength}|${model.sha256}|${model.tileSize}|${model.context}` : '';
}

function upscalerFor(
  wasmUrl: string,
  modelUrl: string,
  enhancedModel: PinnedRemoteUpscaleModel | null,
): LiteRtGeneralImageUpscaler {
  const enhancedKey = enhancedCacheKey(enhancedModel);
  if (cachedUpscaler && cachedWasmUrl === wasmUrl && cachedModelUrl === modelUrl && cachedEnhancedKey === enhancedKey) {
    return cachedUpscaler;
  }
  cachedUpscaler?.release();
  cachedWasmUrl = wasmUrl;
  cachedModelUrl = modelUrl;
  cachedEnhancedKey = enhancedKey;
  const fallback = createLiteRtGeneralImageUpscaler<InputTensor>(async signal => {
    const [litert, response] = await Promise.all([
      import('@litertjs/core'),
      fetch(modelUrl, { signal, credentials: 'same-origin', cache: 'force-cache', redirect: 'error' }),
    ]);
    if (!response.ok) throw new Error('The bundled upscale model is unavailable.');
    const module = litert as unknown as WorkerLiteRtModule;
    await loadWasmOnce(module, wasmUrl);
    return { module: { Tensor: module.Tensor, loadAndCompile: model => compileForCpu(module, model) }, bytes: new Uint8Array(await response.arrayBuffer()) };
  });
  cachedUpscaler = enhancedModel
    ? createLiteRtEnhancedUpscaler<InputTensor>({
        enhanced: {
          model: enhancedModel,
          load: async signal => {
            const litert = await import('@litertjs/core');
            const module = litert as unknown as WorkerLiteRtModule;
            await loadWasmOnce(module, wasmUrl);
            const hasWebGpu = typeof module.isWebGPUSupported === 'function' && module.isWebGPUSupported();
            const gpuModule: WebGpuUpscaleLiteRt<InputTensor> = {
              Tensor: module.Tensor,
              isWebGPUSupported: () => hasWebGpu,
              loadAndCompile: (model, opts) => module.loadAndCompile(model, opts),
            };
            if (!hasWebGpu) return { module: gpuModule, bytes: null };
            const bytes = await loadPinnedUpscaleModelBytes(enhancedModel, { signal });
            return { module: gpuModule, bytes };
          },
        },
        fallback,
      })
    : fallback;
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
  const enhancedModel = request.enhancedModel
    ? { ...request.enhancedModel, url: validatePinnedUpscaleModelUrl(request.enhancedModel.url, self.location.origin) }
    : null;
  const result = await upscalerFor(wasmUrl, modelUrl, enhancedModel).upscaleRgba(request.source, request.target, signal);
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
