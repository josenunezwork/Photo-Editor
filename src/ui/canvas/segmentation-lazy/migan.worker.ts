import selfieModelUrl from '@/assets/models/selfie_multiclass_256x256.tflite?url';
import { sha256Bytes } from '@/lib/automation/core/digest';
import {
  LOCAL_SEGMENTATION_MODEL,
  preprocessRgba8ForLocalSegmentation,
} from '@/lib/automation/spatial/localSegmentation';
import { alignGuideToBoundary, fillGuidedTexture, miganContextRect } from '@/lib/fill/guidedTextureFill';
import { FILL_HOLE } from '@/lib/fill/textureFill';
import { loadTextureFillWasm } from '@/lib/fill/textureFillWasm';
import { loadWasmOnce } from './createLiteRtWorker';
import type { LiteRtModule } from './localSegmentationRuntime';
import { holeTouchesStayingPersonFromLogits } from './miganPersonGuard';
import {
  MIGAN_MODEL,
  MiganLiteRtRuntime,
  MiganModelCorruptError,
  MiganModelNotAllowedError,
  MiganModelUnpinnedError,
  MiganWebGpuUnavailableError,
  validateMiganModelUrl,
  type MiganModelDescriptor,
  type MiganWorkerErrorCode,
  type MiganWorkerReply,
  type MiganWorkerRequest,
} from './miganRuntime';

export type MiganGuidedFallbackReason =
  | 'touches-person'
  | 'not-allowed'
  | 'webgpu-unavailable'
  | 'corrupt'
  | 'offline'
  | 'download-failed'
  | 'failed';

export type MiganExtendedWorkerRequest =
  | MiganWorkerRequest
  | Readonly<{
      kind: 'check-person';
      id: number;
      wasmUrl: string;
      width: number;
      height: number;
      pixels: ArrayBuffer;
      state: ArrayBuffer;
    }>
  | Readonly<{
      kind: 'guided-fill';
      id: number;
      wasmUrl: string;
      width: number;
      height: number;
      pixels: ArrayBuffer;
      state: ArrayBuffer;
      mayDownload: boolean;
      personChecked?: boolean;
      seed?: number;
      model?: MiganModelDescriptor;
    }>;

export type MiganExtendedWorkerReply =
  | MiganWorkerReply
  | Readonly<{ kind: 'person-check'; id: number; touchesPerson: boolean }>
  | Readonly<{ kind: 'download-progress'; id: number; loaded: number; total: number }>
  | Readonly<{ kind: 'guided-progress'; id: number; fraction: number }>
  | Readonly<{ kind: 'guided-result'; id: number; pixels: ArrayBuffer }>
  | Readonly<{ kind: 'guided-fallback'; id: number; cancelled: boolean; reason: MiganGuidedFallbackReason; message: string }>;

// Dedicated LiteRT WebGPU worker for on-device MI-GAN guided inpainting + bundled person-touch guard.
// Keeps compiled models warm across removals and releases MI-GAN automatically after 3 idle minutes.
let cachedKey = null as string | null;
let cachedRuntime = null as MiganLiteRtRuntime | null;

interface SelfieDisposable { delete(): void }
interface SelfieTensor extends SelfieDisposable { data(): Promise<Float32Array | Uint8Array | Int32Array> }
interface SelfieCompiled extends SelfieDisposable { run(input: SelfieDisposable): Promise<SelfieTensor[]> }
let selfieStatePromise = null as Promise<{ module: LiteRtModule; model: SelfieCompiled }> | null;

const running = new Map<number, AbortController>();

const post = (reply: MiganExtendedWorkerReply, transfer: Transferable[] = []) => self.postMessage(reply, { transfer });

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
  if (error instanceof MiganModelNotAllowedError) return 'not-allowed';
  if (error instanceof MiganModelCorruptError) return 'corrupt';
  if (error instanceof MiganWebGpuUnavailableError) return 'webgpu-unavailable';
  return 'failed';
}

function fallbackReasonFor(error: unknown): MiganGuidedFallbackReason {
  if (error instanceof MiganModelNotAllowedError) return 'not-allowed';
  if (error instanceof MiganWebGpuUnavailableError) return 'webgpu-unavailable';
  if (error instanceof MiganModelCorruptError) return 'corrupt';
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'offline';
  if (error instanceof Error && /download|fetch|network/i.test(error.message)) return 'download-failed';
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

/** Loads the bundled 256x256 person-segmentation model once per worker so MI-GAN never paints a staying person. */
async function ensureSelfieModel(wasmUrl: string, signal: AbortSignal): Promise<{ module: LiteRtModule; model: SelfieCompiled }> {
  if (selfieStatePromise) return selfieStatePromise;
  const pending = (async () => {
    signal.throwIfAborted();
    const module = (await import('@litertjs/core')) as unknown as LiteRtModule;
    await loadWasmOnce(module, wasmUrl);
    signal.throwIfAborted();
    const resolvedModelUrl = resolveWorkerSameOrigin(selfieModelUrl);
    const response = await fetch(resolvedModelUrl, { signal, credentials: 'same-origin', cache: 'force-cache' });
    if (!response.ok) throw new Error(`Unable to load bundled person model (${response.status}).`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength !== LOCAL_SEGMENTATION_MODEL.byteLength || await sha256Bytes(bytes) !== LOCAL_SEGMENTATION_MODEL.sha256) {
      throw new Error('Bundled person model failed integrity check.');
    }
    let compiled: SelfieCompiled | null = null;
    if (module.isWebGPUSupported()) {
      try { compiled = (await module.loadAndCompile(bytes, { accelerator: 'webgpu' })) as unknown as SelfieCompiled; } catch { compiled = null; }
    }
    if (!compiled) {
      compiled = (await module.loadAndCompile(bytes, { accelerator: 'wasm' })) as unknown as SelfieCompiled;
    }
    return { module, model: compiled };
  })();
  selfieStatePromise = pending;
  void pending.catch(() => {
    if (selfieStatePromise === pending) selfieStatePromise = null;
  });
  return pending;
}

function downsampleForPersonCheck(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  maxSide = 384,
): { width: number; height: number; rgba: Uint8Array } {
  const longEdge = Math.max(width, height);
  if (longEdge <= maxSide) {
    return { width, height, rgba: new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength) };
  }
  const scale = maxSide / longEdge;
  const sw = Math.max(16, Math.round(width * scale));
  const sh = Math.max(16, Math.round(height * scale));
  const rgba = new Uint8Array(sw * sh * 4);
  for (let y = 0; y < sh; y += 1) {
    const sy = Math.min(height - 1, Math.floor(((y + 0.5) * height) / sh));
    const sRow = sy * width;
    const dRow = y * sw;
    for (let x = 0; x < sw; x += 1) {
      const sx = Math.min(width - 1, Math.floor(((x + 0.5) * width) / sw));
      const s = (sRow + sx) * 4;
      const d = (dRow + x) * 4;
      rgba[d] = pixels[s]!;
      rgba[d + 1] = pixels[s + 1]!;
      rgba[d + 2] = pixels[s + 2]!;
      rgba[d + 3] = 255;
    }
  }
  return { width: sw, height: sh, rgba };
}

async function checkTouchesStayingPerson(
  wasmUrl: string,
  width: number,
  height: number,
  pixels: Uint8ClampedArray,
  state: Uint8Array,
  signal: AbortSignal,
): Promise<boolean> {
  try {
    const { module, model } = await ensureSelfieModel(wasmUrl, signal);
    signal.throwIfAborted();
    const small = downsampleForPersonCheck(pixels, width, height);
    const { input, preprocess } = preprocessRgba8ForLocalSegmentation(small.rgba, small.width, small.height);
    const tensor = new module.Tensor(input, [1, 256, 256, 3]);
    let outputs: SelfieTensor[] | null = null;
    try {
      outputs = await model.run(tensor);
      signal.throwIfAborted();
      const raw = await outputs[0]!.data();
      if (!(raw instanceof Float32Array)) return true;
      return holeTouchesStayingPersonFromLogits(raw, preprocess, state, width, height);
    } finally {
      outputs?.forEach((t) => t.delete());
      tensor.delete();
    }
  } catch (error) {
    if (signal.aborted) throw error;
    // Fail closed: if the bundled person-protection check cannot run, fall back to classical fill so MI-GAN never paints a person unchecked.
    return true;
  }
}

async function handle(
  request: Exclude<MiganExtendedWorkerRequest, { kind: 'cancel' }>,
  signal: AbortSignal,
): Promise<void> {
  if (request.kind === 'release') {
    cachedRuntime?.releaseModel();
    post({ kind: 'released', id: request.id });
    return;
  }

  const wasmUrl = resolveWorkerSameOrigin(request.wasmUrl);

  if (request.kind === 'check-person') {
    const pixels = new Uint8ClampedArray(request.pixels);
    const state = new Uint8Array(request.state);
    const touchesPerson = await checkTouchesStayingPerson(wasmUrl, request.width, request.height, pixels, state, signal);
    if (!signal.aborted) post({ kind: 'person-check', id: request.id, touchesPerson });
    return;
  }

  if (request.kind === 'guided-fill') {
    const regionData = new Uint8ClampedArray(request.pixels);
    const roles = new Uint8Array(request.state);
    const { width, height } = request;
    const model = request.model ?? MIGAN_MODEL;

    // 1. Never paint a person: check if the hole touches a staying face or body before running MI-GAN.
    if (!request.personChecked) {
      const touchesPerson = await checkTouchesStayingPerson(wasmUrl, width, height, regionData, roles, signal);
      if (signal.aborted) return;
      if (touchesPerson) {
        post({ kind: 'guided-fallback', id: request.id, cancelled: false, reason: 'touches-person', message: 'Hole touches a staying person.' });
        return;
      }
    }

    // Find hole bounding box
    let hx0 = width, hy0 = height, hx1 = -1, hy1 = -1;
    for (let y = 0, p = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1, p += 1) {
        if (roles[p] !== FILL_HOLE) continue;
        if (x < hx0) hx0 = x;
        if (x > hx1) hx1 = x;
        if (y < hy0) hy0 = y;
        if (y > hy1) hy1 = y;
      }
    }
    if (hx1 < hx0) {
      const outBuf = regionData.buffer as ArrayBuffer;
      post({ kind: 'guided-result', id: request.id, pixels: outBuf }, [outBuf]);
      return;
    }
    hx1 += 1;
    hy1 += 1;

    // 2. Run MI-GAN on the context crop (WebGPU only; enforces consent gate + SHA-256).
    const ctxRect = miganContextRect(width, height, hx0, hy0, hx1, hy1);
    const cropRgba = new Uint8Array(ctxRect.w * ctxRect.h * 4);
    const cropHole = new Uint8Array(ctxRect.w * ctxRect.h);
    for (let y = 0; y < ctxRect.h; y += 1) {
      const src = ((ctxRect.y + y) * width + ctxRect.x) * 4;
      cropRgba.set(regionData.subarray(src, src + ctxRect.w * 4), y * ctxRect.w * 4);
      const rSrc = (ctxRect.y + y) * width + ctxRect.x;
      for (let x = 0; x < ctxRect.w; x += 1) {
        cropHole[y * ctxRect.w + x] = roles[rSrc + x] === FILL_HOLE ? 255 : 0;
      }
    }

    if (model.url) {
      validateMiganModelUrl(model.url, self.location.protocol === 'blob:' ? self.location.origin : self.location.href);
    }

    const miganCrop = await runtimeFor(wasmUrl, model).inpaint(
      { width: ctxRect.w, height: ctxRect.h, roi: { x: 0, y: 0, width: ctxRect.w, height: ctxRect.h }, data: cropRgba },
      cropHole,
      signal,
      {
        mayDownload: request.mayDownload === true,
        onDownloadProgress: (progress) => post({ kind: 'download-progress', id: request.id, loaded: progress.loaded, total: progress.total }),
      },
    );
    if (signal.aborted) return;
    post({ kind: 'guided-progress', id: request.id, fraction: 0.25 });

    // 3. Align MI-GAN guide to surround lighting and synthesize full-resolution texture + Poisson seams.
    const native = await loadTextureFillWasm();
    if (signal.aborted) return;
    const alignedGuide = alignGuideToBoundary(regionData, miganCrop.data, ctxRect, roles, width, height, hx0, hy0, hx1, hy1, native);
    const filled = fillGuidedTexture(
      { width, height, data: regionData },
      alignedGuide,
      roles,
      {
        seed: request.seed ?? 1337,
        native,
        onProgress: (fraction) => post({ kind: 'guided-progress', id: request.id, fraction: 0.25 + fraction * 0.75 }),
      },
    );
    if (signal.aborted) return;
    if (!filled) {
      post({ kind: 'guided-fallback', id: request.id, cancelled: false, reason: 'failed', message: 'Guided texture synthesis had too few sources.' });
      return;
    }
    const buffer = filled.buffer as ArrayBuffer;
    post({ kind: 'guided-result', id: request.id, pixels: buffer }, [buffer]);
    return;
  }

  // Legacy direct `inpaint` message (kept for existing callers and tests; fails closed unless `mayDownload === true`).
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
    { mayDownload: request.mayDownload === true },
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

self.onmessage = ({ data }: MessageEvent<MiganExtendedWorkerRequest>) => {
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
      if (data.kind === 'guided-fill') {
        post({ kind: 'guided-fallback', id: data.id, cancelled, reason: fallbackReasonFor(error), message });
      } else if (data.kind === 'check-person') {
        post({ kind: 'person-check', id: data.id, touchesPerson: !cancelled });
      } else {
        post({ kind: 'error', id: data.id, cancelled, code: errorCodeFor(error), message });
      }
    })
    .finally(() => {
      running.delete(data.id);
    });
};
