/**
 * Lazy-loaded MozJPEG WASM encoder (`@jsquash/jpeg` 1.6.0, Apache-2.0 wrapper around MozJPEG:
 * BSD-3-Clause / IJG / zlib) for high-compression 4:4:4 JPEG exports in the browser, export worker,
 * and Node CLI.
 *
 * Never imported at boot: reached only through `await import('./mozjpegEncode')` when the user or
 * CLI explicitly selects high-compression JPEG mode (`jpegCompression: 'mozjpeg' | 'mozjpeg-baseline'`).
 * The `.wasm` binary is verified against `MOZJPEG_WASM_SHA256` before compiling. Every failure
 * (fetch, digest, compile, instantiate, libjpeg warning/error, or WASM trap) resolves to `null` and
 * latches the session so subsequent exports stay on the fallback encoder deterministically
 * (ADR 0011 rule 2). After any encode that grows linear memory past 256 MiB (e.g. 12 MP / 24 MP),
 * the instance is dropped while retaining the compiled `WebAssembly.Module`.
 */

import mozjpegEncFactory from '@jsquash/jpeg/codec/enc/mozjpeg_enc.js';

/** Exact SHA-256 of `node_modules/@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm` (pinned by tests and bundle gate). */
export const MOZJPEG_WASM_SHA256 = '24d4177f1c4963e2058b107189249651c61fdef125570e79b1dfb63c8bb49326';

/** Exact raw byte size of `node_modules/@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm`. */
export const MOZJPEG_WASM_BYTES = 251_524;

/** Encoder identity recorded in CLI reports and diagnostics. */
export const MOZJPEG_ENCODER_NAME = '@jsquash/jpeg@1.6.0-mozjpeg';

/** Compression scan mode: `'progressive'` (SOF2 + trellis + optimised tables) or `'baseline'` (SOF0 single scan + trellis + optimised tables). */
export type MozjpegMode = 'progressive' | 'baseline';

/** MozJPEG YCbCr color space code (`MozJpegColorSpace.YCbCr === 3`; numeric literal avoids isolatedModules const-enum emit). */
const MOZJPEG_COLOR_SPACE_YCBCR = 3;

/** After an encode leaves linear memory above this, the instance is dropped (WASM memory cannot shrink) and rebuilt on demand. */
const RETAIN_MEMORY_BYTES = 256 * 1024 * 1024;

export interface MozjpegRawOptions {
  readonly quality: number;
  readonly baseline: boolean;
  readonly arithmetic: boolean;
  readonly progressive: boolean;
  readonly optimize_coding: boolean;
  readonly smoothing: number;
  readonly color_space: number;
  readonly quant_table: number;
  readonly trellis_multipass: boolean;
  readonly trellis_opt_zero: boolean;
  readonly trellis_opt_table: boolean;
  readonly trellis_loops: number;
  readonly auto_subsample: boolean;
  readonly chroma_subsample: number;
  readonly separate_chroma_quality: boolean;
  readonly chroma_quality: number;
}

export interface MozjpegInstance {
  encode(data: Uint8Array | Uint8ClampedArray, width: number, height: number, options: MozjpegRawOptions): Uint8Array;
}

export interface MozjpegFactoryArg {
  noInitialRun?: boolean;
  print?: (text: string) => void;
  printErr?: (text: string) => void;
  instantiateWasm?: (
    imports: WebAssembly.Imports,
    receiveInstance: (instance: WebAssembly.Instance) => void,
  ) => WebAssembly.Exports;
}

export type MozjpegFactory = (arg: MozjpegFactoryArg) => Promise<MozjpegInstance>;

type ModuleSource = () => Promise<BufferSource>;

/**
 * Pure MozJPEG encode option builder shared by browser, worker, and CLI callers so all targets
 * produce byte-identical output for the same pixels, quality, and mode.
 *
 * Uses `quant_table: 0` (IJG Annex K) so quality steps (98/95/92/88) preserve PSNR/SSIM parity
 * with `jpeg-js` and `jpeg-encoder-wasm`, while trellis quantisation, optimised Huffman tables,
 * and (in `'progressive'` mode) progressive scan optimisation reduce file size.
 * Always writes 4:4:4 (`auto_subsample: false`, `chroma_subsample: 1`).
 */
export function mozjpegOptionsFor(quality: number, mode: MozjpegMode = 'progressive'): MozjpegRawOptions {
  const progressive = mode === 'progressive';
  return {
    quality,
    baseline: !progressive,
    arithmetic: false,
    progressive,
    optimize_coding: true,
    smoothing: 0,
    color_space: MOZJPEG_COLOR_SPACE_YCBCR,
    quant_table: 0,
    // `trellis_multipass` relies on progressive multi-scan passes; enabling it with `progressive: false`
    // degrades baseline trellis by up to ~5 dB on sharp-edge backdrops for ~1 byte saved.
    trellis_multipass: progressive,
    trellis_opt_zero: true,
    trellis_opt_table: true,
    trellis_loops: 1,
    auto_subsample: false,
    chroma_subsample: 1,
    separate_chroma_quality: false,
    chroma_quality: quality,
  };
}

const moduleUrl = () => new URL('../../../node_modules/@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm', import.meta.url);

async function defaultSource(): Promise<BufferSource> {
  const url = moduleUrl();
  if (url.protocol === 'file:') {
    // Node (vitest, CLI): read from disk. Variable specifiers keep node:* out of browser bundles.
    const fsName = 'node:fs/promises';
    const urlName = 'node:url';
    const fs = await import(/* @vite-ignore */ fsName) as { readFile(path: string): Promise<Uint8Array> };
    const nodeUrl = await import(/* @vite-ignore */ urlName) as { fileURLToPath(fileUrl: URL): string };
    return new Uint8Array(await fs.readFile(nodeUrl.fileURLToPath(url)));
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error(`mozjpeg_enc.wasm: HTTP ${String(response.status)}`);
  return response.arrayBuffer();
}

/**
 * Install a closure-free `ImageData` polyfill in Node when absent. Without this, `mozjpeg_enc.js`
 * defines `globalThis.ImageData` inside its factory closure, pinning the first instance's grown
 * WASM heap (up to ~474 MiB at 24 MP) for the lifetime of the process.
 */
export function ensureClosureFreeImageData(): void {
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

interface ReadyMozjpeg {
  readonly module: MozjpegInstance;
  readonly getMemory: () => WebAssembly.Memory | null;
  readonly messages: string[];
}

let sourceOverride = null as ModuleSource | null;
let factoryOverride = null as MozjpegFactory | null;
let expectedSha256 = MOZJPEG_WASM_SHA256;
let compiled = null as Promise<WebAssembly.Module | null> | null;
let active = null as ReadyMozjpeg | null;
/** Shared in-flight instantiation so concurrent preview/export calls never build separate instances. */
let instantiating = null as Promise<ReadyMozjpeg | null> | null;
/** Session latch set on any load failure or trap so every later export stays on the fallback path. */
let latched = false;
/** Bumped by test seams so an instantiation started before a reset cannot install itself afterwards. */
let generation = 0;
let encodeCalls = 0;
let instancesDropped = 0;

const toHex = (buffer: ArrayBuffer): string =>
  Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join('');

async function compile(): Promise<WebAssembly.Module | null> {
  try {
    if (typeof WebAssembly !== 'object' || !globalThis.crypto?.subtle) return null;
    const bytes = await (sourceOverride ?? defaultSource)();
    const digest = toHex(await globalThis.crypto.subtle.digest('SHA-256', bytes));
    if (digest !== expectedSha256) {
      throw new Error(`mozjpeg_enc.wasm sha256 ${digest} does not match pinned ${expectedSha256}`);
    }
    return await WebAssembly.compile(bytes);
  } catch {
    return null;
  }
}

function latch(): null {
  latched = true;
  active = null;
  return null;
}

async function instantiate(): Promise<ReadyMozjpeg | null> {
  const started = generation;
  compiled ??= compile();
  const wasmModule = await compiled;
  if (started !== generation) return null;
  if (!wasmModule) return latch();

  ensureClosureFreeImageData();
  const messages: string[] = [];
  let memory = null as WebAssembly.Memory | null;
  let rejectAsyncInstantiate = null as ((error: unknown) => void) | null;
  const instantiateError = new Promise<never>((_resolve, reject) => {
    rejectAsyncInstantiate = reject;
  });

  try {
    const factory = factoryOverride ?? (mozjpegEncFactory as unknown as MozjpegFactory);
    const mod = await Promise.race([
      factory({
        noInitialRun: true,
        print: (text: string) => { messages.push(String(text)); },
        printErr: (text: string) => { messages.push(String(text)); },
        instantiateWasm: (imports, receiveInstance) => {
          // Always instantiate asynchronously so Chromium's main-thread 4 kB sync limit never triggers.
          void WebAssembly.instantiate(wasmModule, imports).then(
            (inst) => {
              // Emscripten runs initRuntime/static constructors inside receiveInstance; a throw there must
              // reject the race below, not escape as an unhandled rejection that hangs every encode.
              try {
                memory = Object.values(inst.exports).find(
                  (value): value is WebAssembly.Memory => value instanceof WebAssembly.Memory,
                ) ?? null;
                receiveInstance(inst);
              } catch (error: unknown) {
                rejectAsyncInstantiate?.(error);
              }
            },
            (error: unknown) => {
              rejectAsyncInstantiate?.(error);
            },
          );
          return {};
        },
      }),
      instantiateError,
    ]);
    if (started !== generation) return null;
    if (typeof mod?.encode !== 'function') return latch();
    active = { module: mod, getMemory: () => memory, messages };
    return active;
  } catch {
    return started === generation ? latch() : null;
  }
}

async function readyInstance(): Promise<ReadyMozjpeg | null> {
  if (latched) return null;
  if (active) return active;
  if (!instantiating) {
    const pending = instantiate().finally(() => {
      if (instantiating === pending) instantiating = null;
    });
    instantiating = pending;
  }
  return instantiating;
}

/**
 * Runs one encode; a progressive file whose DQT is 16-bit is encoded again in the baseline mode.
 * Progressive mode does not force-baseline the tables, so low qualities write Pq=1 tables under an 8-bit SOF2,
 * which T.81 B.2.4.1 forbids (and `inspectSource` rejects). Browser, worker and CLI encoders all go through here.
 */
export function encodeWithTableGuard<T extends Uint8Array | null | undefined>(
  encode: (options: MozjpegRawOptions) => T, quality: number, mode: MozjpegMode,
): T {
  const first = encode(mozjpegOptionsFor(quality, mode));
  return mode === 'progressive' && first && hasWideQuantTable(first) ? encode(mozjpegOptionsFor(quality, 'baseline')) : first;
}

/** True when any DQT segment before the first scan declares 16-bit precision (Pq=1). */
export function hasWideQuantTable(jpeg: Uint8Array): boolean {
  let offset = 2;
  while (offset + 4 <= jpeg.length && jpeg[offset] === 0xff && jpeg[offset + 1] !== 0xda) {
    const length = (jpeg[offset + 2]! << 8) | jpeg[offset + 3]!;
    if (jpeg[offset + 1] === 0xdb) {
      for (let at = offset + 4; at < offset + 2 + length; at += 1 + (jpeg[at]! >> 4 ? 128 : 64)) {
        if (jpeg[at]! >> 4 !== 0) return true;
      }
    }
    offset += 2 + length;
  }
  return false;
}

/**
 * Encode RGBA8 pixels (alpha ignored, opaque matte expected from caller) as 4:4:4 JPEG using
 * MozJPEG WASM with trellis quantisation and optimised Huffman tables (`'progressive'` or
 * `'baseline'`). Returns `null` when unavailable, refused, or on any error/trap so the caller
 * falls back to the Rust WASM / `jpeg-js` encoder.
 */
export async function encodeMozjpeg(
  data: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  quality: number,
  mode: MozjpegMode = 'progressive',
): Promise<Uint8Array | null> {
  if (!Number.isInteger(quality) || quality < 1 || quality > 100) return null;
  if (width < 1 || height < 1 || width > 0xffff || height > 0xffff || data.length !== width * height * 4) return null;
  let ready = await readyInstance();
  // Re-check after awaiting in case a concurrent export trapped (latched) or dropped the instance.
  while (ready && !latched && ready !== active) ready = await readyInstance();
  if (!ready || latched) return null;

  try {
    ready.messages.length = 0;
    const encoded = encodeWithTableGuard((options) => {
      encodeCalls += 1;
      return ready.module.encode(data, width, height, options);
    }, quality, mode);
    if (!encoded || encoded.byteLength < 4 || ready.messages.length > 0) {
      return latch();
    }
    // Always return an owned buffer detached from WASM linear memory.
    const memory = ready.getMemory();
    const needsCopy = !memory || encoded.buffer === memory.buffer
      || encoded.byteOffset !== 0 || encoded.byteLength !== encoded.buffer.byteLength;
    return needsCopy ? encoded.slice() : encoded;
  } catch {
    return latch();
  } finally {
    const heapBytes = active?.getMemory()?.buffer.byteLength ?? 0;
    if (active && heapBytes > RETAIN_MEMORY_BYTES) {
      active = null;
      instancesDropped += 1;
    }
  }
}

/** Test seam: number of MozJPEG WASM encode calls made in this process. */
export function mozjpegEncodeCalls(): number {
  return encodeCalls;
}

/** Test seam: number of MozJPEG WASM instances dropped after exceeding the memory retention ceiling. */
export function mozjpegInstancesDropped(): number {
  return instancesDropped;
}

/** Test seam: current linear memory byte length of the active MozJPEG instance (0 when dropped/unloaded). */
export function mozjpegHeapBytes(): number {
  return active?.getMemory()?.buffer.byteLength ?? 0;
}

/** Test seam: replace the `.wasm` source and/or pinned digest, and reset cached compilation/instance/latch state. */
export function setMozjpegSourceForTests(source: ModuleSource | null, sha256: string = MOZJPEG_WASM_SHA256): void {
  sourceOverride = source;
  expectedSha256 = sha256;
  compiled = null;
  active = null;
  instantiating = null;
  latched = false;
  generation += 1;
}

/** Test seam: override the Emscripten JS factory (e.g., to simulate a runtime trap or broken export). */
export function setMozjpegFactoryForTests(factory: MozjpegFactory | null): void {
  factoryOverride = factory;
  active = null;
  instantiating = null;
  latched = false;
  generation += 1;
}
