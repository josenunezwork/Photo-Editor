/**
 * Camera RAW to upright sRGB pixels with `native/raw-wasm/raw_decoder.wasm`: the crate's own DNG reader, rawloader
 * (LGPL-2.1, see native/raw-wasm/NOTICE) for NEF and ARW, and the crate's own develop step.
 *
 * Decoded: DNG, NEF and ARW, each proven on camera files (docs/adr, the camera RAW decision). The other containers
 * (CR2, CR3, ORF, RW2, RAF, PEF) are sniffed so callers can say what a file is, and stay refused: CR2's small-RAW
 * variant came out with wrong colour, and the rest were never tried on a real file.
 *
 * The sniff lives in `foreignImageFormat.ts` (on the open path, decoder-free) and is re-exported here.
 * This file is imported only on demand (never by the entry bundle). The binary's sha256 is pinned below and checked before it is
 * instantiated. In Node the caller passes the committed binary's bytes; on the page the build emits it
 * once under a content-hashed name (`SHARED_LAZY_WASM_SPECS` in vite.config.ts) and it is fetched when the first RAW
 * opens (ADR 0011: never install-precached, cached on first use), so an offline first use, a
 * missing file or a wrong binary is a `RawDecoderUnavailableError`, never a hang.
 */

import { RAW_SNIFF_BYTES, isDecodedRawContainer, sniffRawContainer } from './foreignImageFormat';

/** sha256 of native/raw-wasm/raw_decoder.wasm as built by native/raw-wasm/build.sh. */
export const RAW_WASM_SHA256 = '6839f9888b941b77dc84878d5ce9fdf0cd53bec650dd5720bc8e95ad9332b0b0';
/** The committed binary, relative to the repository root (Node callers read it from here). */
export const RAW_WASM_SOURCE_PATH = 'native/raw-wasm/raw_decoder.wasm';

export { RAW_DECODED_EXTENSIONS, RAW_SNIFF_BYTES, RAW_UNDECODED_EXTENSIONS, hasRawImageExtension, sniffRawContainer, type RawContainer } from './foreignImageFormat';

/** `unsupported`: sound, but of a kind this decoder does not read. The open path words its notice from this. */
export type RawDecodeFailure = 'unsupported' | 'damaged' | 'too-large' | 'unavailable';

/** Matched by `name` and `code`: the page gets it relayed from the decode worker, which keeps only those. */
export class RawImageDecodeError extends Error {
  override readonly name: string = 'RawImageDecodeError';
  constructor(message: string, readonly code: RawDecodeFailure = 'damaged', options?: ErrorOptions) { super(message, options); }
}
/**
 * The decoder binary could not be had (not served, offline, or not the pinned binary): the photo is fine, so a retry
 * can work. The message is plain words; the HTTP status or hashes are in `cause`.
 */
export class RawDecoderUnavailableError extends RawImageDecodeError {
  override readonly name = 'RawDecoderUnavailableError';
  constructor(message: string, options?: ErrorOptions) { super(message, 'unavailable', options); }
}

export interface DecodedRaw {
  width: number;
  height: number;
  /** Straight-alpha sRGB RGBA, 8 bits per channel, upright, opaque. */
  data: Uint8Array;
}

export interface DecodedRawLinear16F {
  width: number;
  height: number;
  /** Straight-alpha linear sRGB RGBA16F (IEEE 754 binary16 bit patterns), upright, opaque (alpha = 0x3c00). */
  data: Uint16Array;
  readonly format: 'rgba16f-linear';
}

/** Demosaic algorithm for Bayer mosaics. `'bilinear'` is the default reference path; `'rcd'` selects Ratio-Corrected Demosaicing. */
export type RawDemosaicMode = 'bilinear' | 'rcd';

export interface RawDecodeOptions {
  /** Refused from the header dimensions, before the sensor data is unpacked or demosaiced. */
  readonly maxPixels: number;
  /** The decoder binary (Node: the committed file's bytes). Omitted on the page, which fetches its own copy. */
  readonly wasm?: Uint8Array | (() => Promise<Uint8Array>);
  /** Tests only: the pin the binary is checked against. */
  readonly expectedSha256?: string;
  /** Demosaic mode for 2x2 Bayer mosaics. Defaults to `'bilinear'`. */
  readonly demosaic?: RawDemosaicMode;
  /**
   * `'photo'` (default) is the finished picture: highlights clipped to white, the file's baseline exposure, a base tone
   * curve. `'plain'` is the colorimetric rendering without them, which the colour tests compare against a reference.
   */
  readonly rendering?: 'photo' | 'plain';
}

interface Exports {
  readonly memory: WebAssembly.Memory;
  alloc(len: number): number;
  free(ptr: number, len: number): void;
  out_ptr(): number;
  out_len(): number;
  out_width(): number;
  out_height(): number;
  out_format(): number;
  release_output(): void;
  decode_raw_photo(ptr: number, len: number, maxPixels: number, demosaic: number): number;
  decode_raw_with_demosaic(ptr: number, len: number, maxPixels: number, demosaic: number): number;
  decode_raw_linear_f16(ptr: number, len: number, maxPixels: number, demosaic: number): number;
}

const UNAVAILABLE = 'The camera RAW decoder could not be loaded';
const CANNOT_DECODE = 'This camera RAW file could not be decoded.';
/** WebAssembly memory only grows: past this the instance is dropped after a decode so the memory can be collected. */
const MAX_RETAINED_MEMORY_BYTES = 512 * 1024 * 1024;

let instance = null as Promise<Exports> | null;
let instanceKey = '';

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

/** Kept in this exact form: the build rewrites it to the emitted file, in the page and in each worker. */
const wasmUrl = () => new URL('../../../native/raw-wasm/raw_decoder.wasm', import.meta.url);

async function servedWasmBytes(): Promise<Uint8Array> {
  // Node callers pass the bytes instead.
  if (typeof location === 'undefined') throw new RawDecoderUnavailableError(`${UNAVAILABLE}: there is no page to load it from.`);
  let response: Response;
  try {
    response = await fetch(wasmUrl());
  } catch (error) {
    throw new RawDecoderUnavailableError(`${UNAVAILABLE}: it is downloaded on first use and the network is unavailable.`, { cause: error });
  }
  if (!response.ok) throw new RawDecoderUnavailableError(`${UNAVAILABLE}.`, { cause: new Error(`HTTP ${String(response.status)}`) });
  return new Uint8Array(await response.arrayBuffer());
}

async function loadDecoder(options: RawDecodeOptions): Promise<Exports> {
  const expected = options.expectedSha256 ?? RAW_WASM_SHA256;
  if (instance && instanceKey === expected) return instance;
  instanceKey = expected;
  instance = (async () => {
    const source = options.wasm;
    const bytes = source instanceof Uint8Array ? source : source ? await source() : await servedWasmBytes();
    const digest = await sha256Hex(bytes);
    if (digest !== expected) {
      throw new RawDecoderUnavailableError(`${UNAVAILABLE}: the file downloaded is not the decoder.`, { cause: new Error(`sha256 ${digest} is not the pinned ${expected}`) });
    }
    try {
      const { instance: made } = await WebAssembly.instantiate(bytes as Uint8Array<ArrayBuffer>, {});
      return made.exports as unknown as Exports;
    } catch (error) {
      throw new RawDecoderUnavailableError(`${UNAVAILABLE}.`, { cause: error });
    }
  })();
  instance.catch(() => { instance = null; });
  return instance;
}

/** Runs one decode and copies its pixels out: the next call reuses the output buffer. */
async function decodeWith(
  bytes: Uint8Array,
  options: RawDecodeOptions,
  bytesPerPixel: number,
  run: (wasm: Exports, ptr: number, maxPixels: number, demosaic: number) => number,
): Promise<{ width: number; height: number; data: Uint8Array<ArrayBuffer> }> {
  const container = sniffRawContainer(bytes.subarray(0, RAW_SNIFF_BYTES));
  if (!container) throw new RawImageDecodeError('This file is not a camera RAW image.', 'unsupported');
  if (!isDecodedRawContainer(container)) {
    throw new RawImageDecodeError(`Camera RAW (${container.toUpperCase()}) is not supported yet; convert it to DNG first.`, 'unsupported');
  }
  const wasm = await loadDecoder(options);
  let input = 0;
  try {
    input = wasm.alloc(bytes.length);
    if (!input) throw new RawImageDecodeError(`${CANNOT_DECODE} It is too large to read.`, 'too-large');
    new Uint8Array(wasm.memory.buffer, input, bytes.length).set(bytes);
    const status = run(wasm, input, Math.max(0, Math.min(options.maxPixels, 0xffff_ffff)), options.demosaic === 'rcd' ? 1 : 0);
    if (status === 2) throw new RawImageDecodeError(`This camera RAW image is larger than ${String(options.maxPixels)} pixels, which cannot be opened.`, 'too-large');
    if (status === 3) throw new RawImageDecodeError('This kind of camera RAW file is not supported yet.', 'unsupported');
    const width = wasm.out_width();
    const height = wasm.out_height();
    const length = wasm.out_len();
    if (status !== 1 || !(width > 0 && height > 0) || length !== width * height * bytesPerPixel) throw new RawImageDecodeError(CANNOT_DECODE);
    const data = new Uint8Array(wasm.memory.buffer as ArrayBuffer, wasm.out_ptr(), length).slice();
    wasm.release_output();
    return { width, height, data };
  } catch (error) {
    if (error instanceof RawImageDecodeError) throw error;
    // A trap (a panic aborts) leaves the instance unusable.
    instance = null;
    input = 0;
    throw new RawImageDecodeError(CANNOT_DECODE, 'damaged', { cause: error });
  } finally {
    if (input) wasm.free(input, bytes.length);
    if (instance && wasm.memory.buffer.byteLength > MAX_RETAINED_MEMORY_BYTES) instance = null;
  }
}

/**
 * Decodes a camera RAW file to upright straight-alpha sRGB RGBA8. Any failure is a `RawImageDecodeError`: a container
 * or variant this decoder does not read, a file over `maxPixels`, a binary that is missing or not the pinned one, or a
 * decoder trap (the instance is then dropped and the next file starts a new one).
 */
export async function decodeRawImage(bytes: Uint8Array, options: RawDecodeOptions): Promise<DecodedRaw> {
  return decodeWith(bytes, options, 4, (wasm, ptr, maxPixels, demosaic) => options.rendering === 'plain'
    ? wasm.decode_raw_with_demosaic(ptr, bytes.length, maxPixels, demosaic)
    : wasm.decode_raw_photo(ptr, bytes.length, maxPixels, demosaic));
}

/**
 * Opt-in deep-source RAW decode: develops the file directly to upright linear sRGB RGBA16F
 * (IEEE 754 binary16 bit patterns, 8 bytes/pixel, opaque alpha `0x3c00`) without 8-bit sRGB
 * quantisation, preserving highlight headroom (> 1.0 up to 65504.0) for the RGBA16F compositor.
 */
export async function decodeRawImageLinear16F(bytes: Uint8Array, options: RawDecodeOptions): Promise<DecodedRawLinear16F> {
  const { width, height, data } = await decodeWith(bytes, options, 8, (wasm, ptr, maxPixels, demosaic) =>
    wasm.decode_raw_linear_f16(ptr, bytes.length, maxPixels, demosaic));
  return { width, height, data: new Uint16Array(data.buffer), format: 'rgba16f-linear' };
}
