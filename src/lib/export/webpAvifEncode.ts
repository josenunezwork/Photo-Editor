/**
 * Lossy WebP and AVIF encode through the published jSquash builds of libwebp (`@jsquash/webp` 1.5.0) and libavif/aom
 * (`@jsquash/avif` 2.1.1), both Apache-2.0 wrappers over BSD-licensed codecs, used as published.
 *
 * Browser: the canvas stays the first choice. The export worker reaches this module by dynamic import only when the
 * canvas cannot write WebP (Safari), so the glue and its pinned `.wasm` are fetched on that first use and never ride in
 * the boot or install-precache bundles. AVIF is Node-only for now: its encoder is 3.49 MB, over the shared lazy-WASM
 * module ceiling, so no static reference to it exists here and the web build never emits it.
 *
 * Node CLI (`scripts/marketplaceBatch/exportImage.ts`): the same option builders, pins and instantiation, loaded
 * synchronously through a host the CLI supplies (file read + require), so editor and CLI bytes match for one input.
 *
 * Every `.wasm` is verified against its pinned SHA-256 before compiling. Any failure (fetch, digest, compile,
 * instantiate, codec message, trap) returns null and latches that codec for the session (ADR 0011 rule 2), so the
 * caller's fallback stays deterministic. An instance whose linear memory grows past 256 MiB is dropped after the encode.
 */

import webpEncFactory from '@jsquash/webp/codec/enc/webp_enc_simd.js';

/** SHA-256 of `node_modules/@jsquash/webp/codec/enc/webp_enc_simd.wasm` (pinned by tests and the bundle gate). */
export const WEBP_ENC_WASM_SHA256 = '39c279269ec1163b987b6d69749458e3d5b03b9585f58b6ca5455b76b504a305';
export const WEBP_ENC_WASM_BYTES = 345_584;
export const WEBP_ENCODER_NAME = '@jsquash/webp@1.5.0-libwebp-simd';

/** SHA-256 of `node_modules/@jsquash/avif/codec/enc/avif_enc.wasm` (single-thread build). */
export const AVIF_ENC_WASM_SHA256 = 'd9f2a95164362af48558d176e619becfd49dd97b50b86c679b47100860522b3d';
export const AVIF_ENC_WASM_BYTES = 3_485_872;
export const AVIF_ENCODER_NAME = '@jsquash/avif@2.1.1-libavif-aom';

/** Package-relative paths, resolved by the Node host (the browser fetches the WebP one through the bundler URL below). */
export const WEBP_ENC_GLUE = '@jsquash/webp/codec/enc/webp_enc_simd.js';
export const WEBP_ENC_WASM = '@jsquash/webp/codec/enc/webp_enc_simd.wasm';
export const AVIF_ENC_GLUE = '@jsquash/avif/codec/enc/avif_enc.js';
export const AVIF_ENC_WASM = '@jsquash/avif/codec/enc/avif_enc.wasm';

/**
 * AVIF speed floor. aom speeds 0-5 take tens of seconds per megapixel single-threaded; 6 is the package default and
 * the slowest this module will run. Callers may ask for faster (up to 10), never slower.
 */
export const AVIF_MIN_SPEED = 6;
export const AVIF_MAX_SPEED = 10;

/** Chroma sampling each codec writes (recorded in CLI reports). */
export const MODERN_SUBSAMPLING = { webp: '4:2:0', avif: '4:4:4' } as const;

const RETAIN_MEMORY_BYTES = 256 * 1024 * 1024;

export type ModernCodec = 'webp' | 'avif';

/** libwebp `WebPConfig` fields as the jSquash binding reads them (struct order in encode.h). */
export interface WebpRawOptions {
  readonly quality: number; readonly target_size: number; readonly target_PSNR: number; readonly method: number;
  readonly sns_strength: number; readonly filter_strength: number; readonly filter_sharpness: number;
  readonly filter_type: number; readonly partitions: number; readonly segments: number; readonly pass: number;
  readonly show_compressed: number; readonly preprocessing: number; readonly autofilter: number;
  readonly partition_limit: number; readonly alpha_compression: number; readonly alpha_filtering: number;
  readonly alpha_quality: number; readonly lossless: number; readonly exact: number; readonly image_hint: number;
  readonly emulate_jpeg_size: number; readonly thread_level: number; readonly low_memory: number;
  readonly near_lossless: number; readonly use_delta_palette: number; readonly use_sharp_yuv: number;
}

export interface AvifRawOptions {
  readonly quality: number; readonly qualityAlpha: number; readonly denoiseLevel: number;
  readonly tileColsLog2: number; readonly tileRowsLog2: number; readonly speed: number; readonly subsample: number;
  readonly chromaDeltaQ: boolean; readonly sharpness: number; readonly tune: number; readonly enableSharpYUV: boolean;
  readonly bitDepth: number; readonly lossless: boolean;
}

/**
 * Lossy WebP options: the package defaults (method 4, SNS 50, filter 60, 4 segments, one pass) at `quality` 0-100.
 * Written out in full so a package default can never move the bytes without a pin change here.
 */
export function webpOptionsFor(quality: number): WebpRawOptions {
  return {
    quality, target_size: 0, target_PSNR: 0, method: 4, sns_strength: 50, filter_strength: 60, filter_sharpness: 0,
    filter_type: 1, partitions: 0, segments: 4, pass: 1, show_compressed: 0, preprocessing: 0, autofilter: 0,
    partition_limit: 0, alpha_compression: 1, alpha_filtering: 1, alpha_quality: 100, lossless: 0, exact: 0,
    image_hint: 0, emulate_jpeg_size: 0, thread_level: 0, low_memory: 0, near_lossless: 100, use_delta_palette: 0,
    use_sharp_yuv: 0,
  };
}

/** Clamps an AVIF speed into [AVIF_MIN_SPEED, AVIF_MAX_SPEED]; non-integers round. */
export function avifSpeed(speed: number = AVIF_MIN_SPEED): number {
  return Math.min(AVIF_MAX_SPEED, Math.max(AVIF_MIN_SPEED, Math.round(Number.isFinite(speed) ? speed : AVIF_MIN_SPEED)));
}

/**
 * Lossy 8-bit AVIF, full-chroma 4:4:4 (`subsample: 3`), automatic tune, at `quality` 0-100 and a capped speed.
 * 4:4:4 because 4:2:0 (the package default) loses about 25 dB of PSNR on saturated colour edges (31 vs 56 dB on the
 * synthetic product-on-backdrop set), the same reason every CLI JPEG is 4:4:4; it still writes about half the bytes of
 * MozJPEG at equal PSNR there. Lossy WebP (VP8) has no 4:4:4 mode at all.
 */
export function avifOptionsFor(quality: number, speed?: number): AvifRawOptions {
  return {
    quality, qualityAlpha: -1, denoiseLevel: 0, tileColsLog2: 0, tileRowsLog2: 0, speed: avifSpeed(speed),
    subsample: 3, chromaDeltaQ: false, sharpness: 0, tune: 0, enableSharpYUV: false, bitDepth: 8, lossless: false,
  };
}

interface CodecInstance {
  encode(data: Uint8Array | Uint8ClampedArray, width: number, height: number, options: object): Uint8Array | null;
}

export interface EmscriptenFactoryArg {
  noInitialRun?: boolean;
  print?: (text: string) => void;
  printErr?: (text: string) => void;
  instantiateWasm?: (imports: WebAssembly.Imports, receiveInstance: (instance: WebAssembly.Instance) => void) => WebAssembly.Exports;
}

export type EmscriptenFactory = (arg: EmscriptenFactoryArg) => Promise<unknown>;

interface Ready {
  readonly module: CodecInstance;
  readonly getMemory: () => WebAssembly.Memory | null;
  readonly messages: string[];
}

function validInput(data: Uint8Array | Uint8ClampedArray, width: number, height: number, quality: number, maxSide: number): boolean {
  return Number.isInteger(quality) && quality >= 0 && quality <= 100
    && Number.isInteger(width) && Number.isInteger(height) && width >= 1 && height >= 1
    && width <= maxSide && height <= maxSide && data.length === width * height * 4;
}

/** WebP's format limit is 16383 px per side; AVIF (aom) is held to 65535. */
const MAX_SIDE: Record<ModernCodec, number> = { webp: 16_383, avif: 65_535 };

/** Copies the encoder's output out of WASM linear memory so the caller owns it. */
function owned(encoded: Uint8Array, memory: WebAssembly.Memory | null): Uint8Array {
  const needsCopy = !memory || encoded.buffer === memory.buffer
    || encoded.byteOffset !== 0 || encoded.byteLength !== encoded.buffer.byteLength;
  return needsCopy ? encoded.slice() : encoded;
}

function findMemory(instance: WebAssembly.Instance): WebAssembly.Memory | null {
  return Object.values(instance.exports).find((value): value is WebAssembly.Memory => value instanceof WebAssembly.Memory) ?? null;
}

/** Install a closure-free `ImageData` in Node so the glue's own polyfill cannot pin the first instance's heap. */
function ensureImageData(): void {
  const scope = globalThis as { ImageData?: unknown };
  if (scope.ImageData) return;
  scope.ImageData = class ImageData {
    data: Uint8ClampedArray;
    width: number;
    height: number;
    constructor(data: Uint8ClampedArray, width: number, height: number) {
      this.data = data;
      this.width = width;
      this.height = height;
    }
  };
}

const toHex = (buffer: ArrayBuffer): string =>
  Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join('');

// ── Synchronous host (Node CLI) ───────────────────────────────────────────────────────────────────────────────────

/** What the Node CLI supplies: the raw `.wasm` bytes, the glue factory and a SHA-256, all synchronous. */
export interface SyncCodecHost {
  readWasm(specifier: string): Uint8Array;
  requireFactory(specifier: string): EmscriptenFactory;
  sha256Hex(bytes: Uint8Array): string;
  /** One line per codec per process when it falls back. */
  warn?(line: string): void;
}

export interface SyncCodec {
  readonly name: string;
  /** Encoded bytes, or null (bad input, load failure, codec message or trap; the codec then stays off). */
  encode(data: Uint8Array | Uint8ClampedArray, width: number, height: number, quality: number, speed?: number): Uint8Array | null;
}

const SPEC: Record<ModernCodec, { glue: string; wasm: string; sha256: string; name: string }> = {
  webp: { glue: WEBP_ENC_GLUE, wasm: WEBP_ENC_WASM, sha256: WEBP_ENC_WASM_SHA256, name: WEBP_ENCODER_NAME },
  avif: { glue: AVIF_ENC_GLUE, wasm: AVIF_ENC_WASM, sha256: AVIF_ENC_WASM_SHA256, name: AVIF_ENCODER_NAME },
};

/**
 * A lazily instantiated synchronous codec for the Node CLI. Nothing is read until the first encode; the compiled
 * module is kept for the process and the instance rebuilt after a large encode. `expectedSha256` is a test seam.
 */
export function createSyncCodec(codec: ModernCodec, host: SyncCodecHost, expectedSha256: string = SPEC[codec].sha256): SyncCodec {
  const spec = SPEC[codec];
  let compiled = undefined as WebAssembly.Module | null | undefined;
  let factory = null as EmscriptenFactory | null;
  let active = null as Ready | null;
  let failed = false;
  const fail = (reason: unknown): null => {
    if (!failed) host.warn?.(`${codec}-wasm: unavailable (${reason instanceof Error ? reason.message : String(reason)})`);
    failed = true;
    active = null;
    return null;
  };
  const instantiate = (): Ready | null => {
    if (active) return active;
    if (failed) return null;
    try {
      if (compiled === undefined) {
        const bytes = host.readWasm(spec.wasm);
        const digest = host.sha256Hex(bytes);
        if (digest !== expectedSha256) throw new Error(`sha256 ${digest} does not match the pinned ${expectedSha256}`);
        compiled = new WebAssembly.Module(bytes as Uint8Array<ArrayBuffer>);
      }
      ensureImageData();
      factory ??= host.requireFactory(spec.glue);
      const messages: string[] = [];
      let memory = null as WebAssembly.Memory | null;
      const arg: EmscriptenFactoryArg & Partial<CodecInstance> = {
        noInitialRun: true,
        print: (text) => { messages.push(String(text)); },
        printErr: (text) => { messages.push(String(text)); },
        instantiateWasm: (imports, done) => {
          const instance = new WebAssembly.Instance(compiled!, imports);
          memory = findMemory(instance);
          done(instance);
          return instance.exports;
        },
      };
      void factory(arg).catch(() => undefined);
      if (typeof arg.encode !== 'function') throw new Error('missing encode export');
      active = { module: arg as CodecInstance, getMemory: () => memory, messages };
      return active;
    } catch (error) {
      return fail(error);
    }
  };
  return {
    name: spec.name,
    encode(data, width, height, quality, speed) {
      if (!validInput(data, width, height, quality, MAX_SIDE[codec])) return null;
      const ready = instantiate();
      if (!ready) return null;
      try {
        ready.messages.length = 0;
        const options = codec === 'webp' ? webpOptionsFor(quality) : avifOptionsFor(quality, speed);
        const encoded = ready.module.encode(data, width, height, options);
        if (!encoded || encoded.byteLength < 12 || ready.messages.length > 0) return fail(ready.messages[0] ?? 'empty output');
        return owned(encoded, ready.getMemory());
      } catch (error) {
        return fail(error);
      } finally {
        if (active && (active.getMemory()?.buffer.byteLength ?? 0) > RETAIN_MEMORY_BYTES) active = null;
      }
    },
  };
}

// ── Asynchronous loader (export worker, browser; WebP only) ───────────────────────────────────────────────────────

type ModuleSource = () => Promise<BufferSource>;

const webpWasmUrl = () => new URL('../../../node_modules/@jsquash/webp/codec/enc/webp_enc_simd.wasm', import.meta.url);

async function defaultWebpSource(): Promise<BufferSource> {
  const url = webpWasmUrl();
  if (url.protocol === 'file:') {
    // Node (vitest): read from disk. Variable specifiers keep node:* out of browser bundles.
    const fsName = 'node:fs/promises';
    const urlName = 'node:url';
    const fs = await import(/* @vite-ignore */ fsName) as { readFile(path: string): Promise<Uint8Array> };
    const nodeUrl = await import(/* @vite-ignore */ urlName) as { fileURLToPath(fileUrl: URL): string };
    return new Uint8Array(await fs.readFile(nodeUrl.fileURLToPath(url)));
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error(`webp_enc_simd.wasm: HTTP ${String(response.status)}`);
  return response.arrayBuffer();
}

let sourceOverride = null as ModuleSource | null;
let factoryOverride = null as EmscriptenFactory | null;
let expectedWebpSha256 = WEBP_ENC_WASM_SHA256;
let compiledWebp = null as Promise<WebAssembly.Module | null> | null;
let activeWebp = null as Ready | null;
let instantiatingWebp = null as Promise<Ready | null> | null;
let webpLatched = false;
let generation = 0;
let webpEncodeCalls = 0;

async function compileWebp(): Promise<WebAssembly.Module | null> {
  try {
    if (typeof WebAssembly !== 'object' || !globalThis.crypto?.subtle) return null;
    const bytes = await (sourceOverride ?? defaultWebpSource)();
    const digest = toHex(await globalThis.crypto.subtle.digest('SHA-256', bytes));
    if (digest !== expectedWebpSha256) throw new Error(`webp_enc_simd.wasm sha256 ${digest} does not match ${expectedWebpSha256}`);
    return await WebAssembly.compile(bytes);
  } catch {
    return null;
  }
}

function latchWebp(): null {
  webpLatched = true;
  activeWebp = null;
  return null;
}

async function instantiateWebp(): Promise<Ready | null> {
  const started = generation;
  compiledWebp ??= compileWebp();
  const wasmModule = await compiledWebp;
  if (started !== generation) return null;
  if (!wasmModule) return latchWebp();
  ensureImageData();
  const messages: string[] = [];
  let memory = null as WebAssembly.Memory | null;
  let rejectInstantiate = null as ((error: unknown) => void) | null;
  const instantiateError = new Promise<never>((_resolve, reject) => { rejectInstantiate = reject; });
  try {
    const factory = factoryOverride ?? (webpEncFactory as unknown as EmscriptenFactory);
    const mod = await Promise.race([
      factory({
        noInitialRun: true,
        print: (text) => { messages.push(String(text)); },
        printErr: (text) => { messages.push(String(text)); },
        instantiateWasm: (imports, receiveInstance) => {
          // Always asynchronous, so Chromium's main-thread 4 kB synchronous-compile limit never applies.
          void WebAssembly.instantiate(wasmModule, imports).then((instance) => {
            try {
              memory = findMemory(instance);
              receiveInstance(instance);
            } catch (error: unknown) {
              rejectInstantiate?.(error);
            }
          }, (error: unknown) => { rejectInstantiate?.(error); });
          return {};
        },
      }),
      instantiateError,
    ]) as Partial<CodecInstance> | undefined;
    if (started !== generation) return null;
    if (typeof mod?.encode !== 'function') return latchWebp();
    activeWebp = { module: mod as CodecInstance, getMemory: () => memory, messages };
    return activeWebp;
  } catch {
    return started === generation ? latchWebp() : null;
  }
}

async function readyWebp(): Promise<Ready | null> {
  if (webpLatched) return null;
  if (activeWebp) return activeWebp;
  if (!instantiatingWebp) {
    const pending = instantiateWebp().finally(() => {
      if (instantiatingWebp === pending) instantiatingWebp = null;
    });
    instantiatingWebp = pending;
  }
  return instantiatingWebp;
}

/**
 * Lossy WebP from RGBA8 (alpha kept; libwebp writes an ALPH chunk only when some pixel is not opaque), `quality`
 * 0-100. Null when unavailable or on any error, so the caller keeps its own fallback.
 */
export async function encodeWebpWasm(
  data: Uint8Array | Uint8ClampedArray, width: number, height: number, quality: number,
): Promise<Uint8Array | null> {
  if (!validInput(data, width, height, quality, MAX_SIDE.webp)) return null;
  let ready = await readyWebp();
  while (ready && !webpLatched && ready !== activeWebp) ready = await readyWebp();
  if (!ready || webpLatched) return null;
  try {
    ready.messages.length = 0;
    webpEncodeCalls += 1;
    const encoded = ready.module.encode(data, width, height, webpOptionsFor(quality));
    if (!encoded || encoded.byteLength < 12 || ready.messages.length > 0) return latchWebp();
    return owned(encoded, ready.getMemory());
  } catch {
    return latchWebp();
  } finally {
    if (activeWebp && (activeWebp.getMemory()?.buffer.byteLength ?? 0) > RETAIN_MEMORY_BYTES) activeWebp = null;
  }
}

/** Test seam: WebP WASM encode calls made through the asynchronous loader in this process. */
export function webpWasmEncodeCalls(): number {
  return webpEncodeCalls;
}

/** Test seam: replace the WebP `.wasm` source and/or pinned digest and reset compilation, instance and latch. */
export function setWebpWasmSourceForTests(source: ModuleSource | null, sha256: string = WEBP_ENC_WASM_SHA256): void {
  sourceOverride = source;
  expectedWebpSha256 = sha256;
  compiledWebp = null;
  activeWebp = null;
  instantiatingWebp = null;
  webpLatched = false;
  generation += 1;
}

/** Test seam: override the WebP Emscripten factory (e.g. to simulate a trap). */
export function setWebpWasmFactoryForTests(factory: EmscriptenFactory | null): void {
  factoryOverride = factory;
  activeWebp = null;
  instantiatingWebp = null;
  webpLatched = false;
  generation += 1;
}
