/**
 * Lossy WebP where the canvas does not do: in Safari, which writes none, and for letters in strong color, which the canvas
 * turns brown (`colorLoss.ts`). libwebp as published in `@jsquash/webp` 1.5.0.
 *
 * The export worker imports this file the first time one of these is needed. It and its `.wasm` are in no install or
 * background list (`export-webp.js` and `webp_enc_simd.wasm` in scripts/offline-plan.ts), so a first use without a
 * connection is turned down in words and the next try fetches again. The binary runs only if it is the pinned one (ADR 0011).
 */
import webpEncoderFactory from '@jsquash/webp/codec/enc/webp_enc_simd.js';

import { EXPORT_DELIVERY_COPY } from './exportDeliveryCopy';

/** SHA-256 of `node_modules/@jsquash/webp/codec/enc/webp_enc_simd.wasm`; the bundle check pins the same one. */
const WASM_SHA256 = '39c279269ec1163b987b6d69749458e3d5b03b9585f58b6ca5455b76b504a305';

/** WebAssembly memory cannot shrink: above this the instance is dropped after the encode. */
const KEEP_MEMORY_BYTES = 256 * 1024 * 1024;

/**
 * What Chromium's canvas asks of libwebp (its defaults with method 3), so one photo at one quality is the same file in
 * every browser. The binding reads every field of `WebPConfig`.
 */
const webpConfig = (quality: number, sharpColor: boolean) => ({
  quality, target_size: 0, target_PSNR: 0, method: 3, sns_strength: 50, filter_strength: 60, filter_sharpness: 0,
  filter_type: 1, partitions: 0, segments: 4, pass: 1, show_compressed: 0, preprocessing: 0, autofilter: 0,
  partition_limit: 0, alpha_compression: 1, alpha_filtering: 1, alpha_quality: 100, lossless: 0, exact: 0,
  image_hint: 0, emulate_jpeg_size: 0, thread_level: 0, low_memory: 0, near_lossless: 100, use_delta_palette: 0,
  use_sharp_yuv: sharpColor ? 1 : 0,
});

interface WebpModule {
  /** The bytes are a copy of their own, never a view of the module's memory. */
  encode(data: Uint8Array | Uint8ClampedArray, width: number, height: number, config: ReturnType<typeof webpConfig>): Uint8Array | null;
}
type WebpFactory = (options: {
  noInitialRun: true;
  printErr: () => void;
  instantiateWasm: (imports: WebAssembly.Imports, done: (instance: WebAssembly.Instance) => void) => object;
}) => Promise<WebpModule>;

interface Encoder { readonly module: WebpModule; readonly memoryBytes: () => number }

async function download(): Promise<WebAssembly.Module> {
  let bytes: ArrayBuffer;
  try {
    const response = await fetch(new URL('../../../node_modules/@jsquash/webp/codec/enc/webp_enc_simd.wasm', import.meta.url));
    if (!response.ok) throw new Error(`webp_enc_simd.wasm: HTTP ${response.status.toString()}`);
    bytes = await response.arrayBuffer();
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (byte) => byte.toString(16).padStart(2, '0')).join('');
    if (digest !== WASM_SHA256) throw new Error(`webp_enc_simd.wasm: sha256 ${digest} is not the pinned one`);
  } catch (cause) {
    throw new Error(EXPORT_DELIVERY_COPY.webpNotLoaded, { cause });
  }
  return WebAssembly.compile(bytes);
}

async function start(): Promise<Encoder> {
  const wasm = await download();
  let memory = null as WebAssembly.Memory | null;
  const module = await new Promise<WebpModule>((resolve, reject) => {
    (webpEncoderFactory as unknown as WebpFactory)({
      noInitialRun: true,
      printErr: () => undefined,
      instantiateWasm: (imports, done) => {
        WebAssembly.instantiate(wasm, imports).then((instance) => {
          memory = Object.values(instance.exports).find((value): value is WebAssembly.Memory => value instanceof WebAssembly.Memory) ?? null;
          done(instance);
        }).catch(reject);
        return {};
      },
    }).then(resolve, reject);
  });
  return { module, memoryBytes: () => memory?.buffer.byteLength ?? 0 };
}

let encoder = null as Promise<Encoder> | null;

/**
 * RGBA with straight alpha to a WebP at `quality` 0 to 99 (100 is `webpLossless.ts`). `sharpColor` keeps thin colored letters
 * colored, at three times the time, and leaves a photo slightly less close. Refuses with a sentence for the person.
 */
export async function encodeWebp(data: Uint8Array | Uint8ClampedArray, width: number, height: number, quality: number, sharpColor = false): Promise<Uint8Array> {
  const own = encoder ??= start();
  try {
    const { module, memoryBytes } = await own;
    const bytes = module.encode(data, width, height, webpConfig(quality, sharpColor));
    if (!bytes) throw new Error('libwebp wrote no file.');
    if (memoryBytes() > KEEP_MEMORY_BYTES && encoder === own) encoder = null;
    return bytes;
  } catch (error) {
    // A lost connection may be back at the next try, and an instance that trapped cannot be used again.
    if (encoder === own) encoder = null;
    if (error instanceof Error && error.message === EXPORT_DELIVERY_COPY.webpNotLoaded) throw error;
    throw new Error(EXPORT_DELIVERY_COPY.webpFailed, { cause: error });
  }
}
