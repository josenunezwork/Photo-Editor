/**
 * Camera RAW: recognising the containers by their first bytes, and decoding a DNG to upright sRGB pixels with
 * `native/raw-wasm/raw_decoder.wasm` (rawloader, LGPL-2.1, plus the crate's own develop step: camera white balance
 * as shot, bilinear (default) or Ratio-Corrected Demosaicing (RCD), camera-to-sRGB matrix, 8-bit sRGB, orientation
 * applied). See native/raw-wasm/NOTICE.
 *
 * Only DNG is decoded. The proprietary containers (CR2, CR3, NEF, ARW, ORF, RW2, RAF, PEF) are sniffed so callers can
 * say what a file is, but no local tool can write a synthetic one to prove the decoder on, so they stay refused.
 *
 * The sniff lives in `foreignImageFormat.ts` (on the open path, decoder-free) and is re-exported here.
 * This file is imported only on demand (never by the entry bundle). The binary's sha256 is pinned below and checked before it is
 * instantiated. In Node the caller passes the committed binary's bytes; on the page the decoder is fetched from the
 * on-demand `raw-wasm/` root (ADR 0011: never install-precached, cached on first use), so an offline first use, a
 * missing file or a wrong binary is a `RawImageDecodeError` with a plain reason, never a hang.
 */

import { RAW_SNIFF_BYTES, sniffRawContainer } from './foreignImageFormat';

/** sha256 of native/raw-wasm/raw_decoder.wasm as built by native/raw-wasm/build.sh. */
export const RAW_WASM_SHA256 = 'a43559cc1d7e946e382414aae92d149dbd8fd47c0877a0fbde5a36811dfb3f70';
/** The committed binary, relative to the repository root (Node callers read it from here). */
export const RAW_WASM_SOURCE_PATH = 'native/raw-wasm/raw_decoder.wasm';
/** Where the page fetches the binary, relative to the app's base URL: ADR 0011's on-demand decoder root. */
export const RAW_WASM_SERVED_PATH = 'raw-wasm/raw_decoder.wasm';

export { RAW_DECODED_EXTENSIONS, RAW_SNIFF_BYTES, RAW_UNDECODED_EXTENSIONS, hasRawImageExtension, sniffRawContainer, type RawContainer } from './foreignImageFormat';

export class RawImageDecodeError extends Error {}
/**
 * The decoder binary could not be had (not served, offline, or not the pinned binary). The open path then keeps the
 * route a DNG had before RAW support. The message is plain words; the HTTP status or hashes are in `cause`.
 */
export class RawDecoderUnavailableError extends RawImageDecodeError {
  override readonly name = 'RawDecoderUnavailableError';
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
  /** The decoder binary (Node: the committed file's bytes). Omitted on the page: fetched from `RAW_WASM_SERVED_PATH`. */
  readonly wasm?: Uint8Array | (() => Promise<Uint8Array>);
  /** Tests only: the pin the binary is checked against. */
  readonly expectedSha256?: string;
  /** Demosaic mode for 2x2 Bayer mosaics. Defaults to `'bilinear'`. */
  readonly demosaic?: RawDemosaicMode;
}

interface Exports {
  readonly memory: WebAssembly.Memory;
  alloc(len: number): number;
  free(ptr: number, len: number): void;
  out_ptr(): number;
  out_len(): number;
  out_width(): number;
  out_height(): number;
  out_format?(): number;
  release_output(): void;
  decode_raw(ptr: number, len: number, maxPixels: number): number;
  decode_raw_with_demosaic?(ptr: number, len: number, maxPixels: number, demosaic: number): number;
  decode_raw_linear_f16?(ptr: number, len: number, maxPixels: number, demosaic: number): number;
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

/**
 * The served binary's URL. A relative base (the build's './') names the app root, which is the origin: inside the decode
 * worker `location` is the worker script under `worker-lazy/`, so resolving against it would miss the root (the LiteRT
 * worker resolves its root the same way).
 */
export function rawWasmServedUrl(): URL {
  const base = (import.meta.env?.BASE_URL as string | undefined) ?? '/';
  return new URL(base.replace(/^\.\//u, '/') + RAW_WASM_SERVED_PATH, location.origin);
}

async function servedWasmBytes(): Promise<Uint8Array> {
  // Node callers pass the bytes instead.
  if (typeof location === 'undefined') throw new RawDecoderUnavailableError(`${UNAVAILABLE}: there is no page to load it from.`);
  let response: Response;
  try {
    response = await fetch(rawWasmServedUrl());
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

/**
 * Decodes a DNG to upright straight-alpha sRGB RGBA8. Any failure is a `RawImageDecodeError`: a container this
 * decoder does not read, a file over `maxPixels`, a binary that is missing or not the pinned one, or a decoder trap
 * (the instance is then dropped and the next file starts a new one).
 */
export async function decodeRawImage(bytes: Uint8Array, options: RawDecodeOptions): Promise<DecodedRaw> {
  const container = sniffRawContainer(bytes.subarray(0, RAW_SNIFF_BYTES));
  if (container !== 'dng') {
    throw new RawImageDecodeError(container
      ? `Camera RAW (${container.toUpperCase()}) is not supported yet; convert it to DNG first.`
      : 'This file is not a camera RAW image.');
  }
  const wasm = await loadDecoder(options);
  let input = 0;
  try {
    input = wasm.alloc(bytes.length);
    if (!input) throw new RawImageDecodeError(`${CANNOT_DECODE} It is too large to read.`);
    new Uint8Array(wasm.memory.buffer, input, bytes.length).set(bytes);
    const clampedMax = Math.max(0, Math.min(options.maxPixels, 0xffff_ffff));
    let status: number;
    if (options.demosaic === 'rcd') {
      if (typeof wasm.decode_raw_with_demosaic !== 'function') {
        throw new RawDecoderUnavailableError(`${UNAVAILABLE}: the loaded decoder does not support RCD demosaic.`);
      }
      status = wasm.decode_raw_with_demosaic(input, bytes.length, clampedMax, 1);
    } else {
      status = wasm.decode_raw(input, bytes.length, clampedMax);
    }
    if (status === 2) throw new RawImageDecodeError(`This camera RAW image is larger than ${String(options.maxPixels)} pixels, which cannot be opened.`);
    if (status !== 1) throw new RawImageDecodeError(CANNOT_DECODE);
    const width = wasm.out_width();
    const height = wasm.out_height();
    const length = wasm.out_len();
    if (!(width > 0 && height > 0) || length !== width * height * 4) throw new RawImageDecodeError(CANNOT_DECODE);
    // Copied out: the next call reuses the output buffer.
    const data = new Uint8Array(wasm.memory.buffer, wasm.out_ptr(), length).slice();
    wasm.release_output();
    return { width, height, data };
  } catch (error) {
    if (error instanceof RawImageDecodeError) throw error;
    // A trap (a panic aborts) leaves the instance unusable.
    instance = null;
    input = 0;
    throw new RawImageDecodeError(CANNOT_DECODE, { cause: error });
  } finally {
    if (input) wasm.free(input, bytes.length);
    if (instance && wasm.memory.buffer.byteLength > MAX_RETAINED_MEMORY_BYTES) instance = null;
  }
}

/**
 * Opt-in deep-source RAW decode: develops a DNG directly to upright linear sRGB RGBA16F
 * (IEEE 754 binary16 bit patterns, 8 bytes/pixel, opaque alpha `0x3c00`) without 8-bit sRGB
 * quantisation, preserving highlight headroom (> 1.0 up to 65504.0) for the RGBA16F compositor.
 */
export async function decodeRawImageLinear16F(bytes: Uint8Array, options: RawDecodeOptions): Promise<DecodedRawLinear16F> {
  const container = sniffRawContainer(bytes.subarray(0, RAW_SNIFF_BYTES));
  if (container !== 'dng') {
    throw new RawImageDecodeError(container
      ? `Camera RAW (${container.toUpperCase()}) is not supported yet; convert it to DNG first.`
      : 'This file is not a camera RAW image.');
  }
  const wasm = await loadDecoder(options);
  if (typeof wasm.decode_raw_linear_f16 !== 'function') {
    throw new RawDecoderUnavailableError(`${UNAVAILABLE}: the loaded decoder does not support linear 16F output.`);
  }
  let input = 0;
  try {
    input = wasm.alloc(bytes.length);
    if (!input) throw new RawImageDecodeError(`${CANNOT_DECODE} It is too large to read.`);
    new Uint8Array(wasm.memory.buffer, input, bytes.length).set(bytes);
    const clampedMax = Math.max(0, Math.min(options.maxPixels, 0xffff_ffff));
    const demosaicCode = options.demosaic === 'rcd' ? 1 : 0;
    const status = wasm.decode_raw_linear_f16(input, bytes.length, clampedMax, demosaicCode);
    if (status === 2) throw new RawImageDecodeError(`This camera RAW image is larger than ${String(options.maxPixels)} pixels, which cannot be opened.`);
    if (status !== 1) throw new RawImageDecodeError(CANNOT_DECODE);
    const width = wasm.out_width();
    const height = wasm.out_height();
    const length = wasm.out_len();
    if (!(width > 0 && height > 0) || length !== width * height * 8 || (typeof wasm.out_format === 'function' && wasm.out_format() !== 1)) {
      throw new RawImageDecodeError(CANNOT_DECODE);
    }
    const copy = new Uint8Array(wasm.memory.buffer, wasm.out_ptr(), length).slice();
    wasm.release_output();
    return {
      width,
      height,
      data: new Uint16Array(copy.buffer, 0, length >> 1),
      format: 'rgba16f-linear',
    };
  } catch (error) {
    if (error instanceof RawImageDecodeError) throw error;
    instance = null;
    input = 0;
    throw new RawImageDecodeError(CANNOT_DECODE, { cause: error });
  } finally {
    if (input) wasm.free(input, bytes.length);
    if (instance && wasm.memory.buffer.byteLength > MAX_RETAINED_MEMORY_BYTES) instance = null;
  }
}
