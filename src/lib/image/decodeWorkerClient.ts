import { probeImageDimensionsFast } from './fastHeaderProbe';

export type DeepDecodedPixelFormat = 'rgba16-srgb' | 'rgba16f-linear';

export interface DeepDecodedPixels {
  readonly format: DeepDecodedPixelFormat;
  readonly width: number;
  readonly height: number;
  /**
   * Top-down, straight-alpha, 4 channels per pixel:
   * - `'rgba16-srgb'`: unsigned 16-bit sRGB codes (0..65535), alpha 0..65535.
   * - `'rgba16f-linear'`: IEEE 754 binary16 bit patterns in linear sRGB, alpha `0x3c00` = 1.0.
   */
  readonly data: Uint16Array;
}

export interface DecodedImageSurface {
  bitmap: TexImageSource;
  pixels?: { width: number; height: number; data: Uint8Array };
  /** Present only when the caller opted into `deepSource: true` and the source carried > 8-bit data. */
  deepPixels?: DeepDecodedPixels;
}

export interface ImageDecodeRequest {
  file: File;
  width: number;
  height: number;
  resized: boolean;
  preview: boolean;
  /**
   * The file's bytes when the caller has already read them. A worker decode takes them over (the buffer is
   * transferred, not copied, and is empty afterwards) instead of reading the file again.
   */
  bytes?: Uint8Array;
  /**
   * Opt-in deep-source decode flag (defaults to false). When true at full size (`!preview && !resized`),
   * 16-bit/float TIFF, 16-bit PNG, and DNG RAW sources return `deepPixels` instead of reducing to 8 bits.
   */
  deepSource?: boolean;
  /** Optional RAW decoder WASM bytes (used in Node/worker tests when `deepSource` decodes a DNG). */
  rawWasm?: Uint8Array;
  /** Optional RAW demosaic mode when `deepSource` decodes a DNG (defaults to `'bilinear'`). */
  rawDemosaic?: 'bilinear' | 'rcd';
}

export type DecodedImagePayload =
  | { pixels: NonNullable<DecodedImageSurface['pixels']> }
  | { deepPixels: DeepDecodedPixels }
  | { bitmap: ImageBitmap };

export function unpackDecodedImageSurface(payload: DecodedImagePayload): DecodedImageSurface {
  if ('bitmap' in payload) return payload;
  if ('deepPixels' in payload) {
    const { width, height, data, format } = payload.deepPixels;
    const rgba8 = new Uint8ClampedArray(width * height * 4);
    if (format === 'rgba16-srgb') {
      for (let i = 0; i < data.length; i += 1) rgba8[i] = Math.round((data[i]! * 255) / 65_535);
    } else {
      for (let i = 0; i < data.length; i += 1) {
        const linear = halfBitsToFloat(data[i]!);
        const clamped = linear > 0 ? (linear < 1 ? linear : 1) : 0;
        const encoded = (i & 3) === 3
          ? clamped
          : clamped <= 0.003_130_8 ? clamped * 12.92 : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
        rgba8[i] = Math.round(encoded * 255);
      }
    }
    return {
      bitmap: new ImageData(rgba8, width, height, { colorSpace: 'srgb' }),
      deepPixels: payload.deepPixels,
    };
  }
  const { width, height, data } = payload.pixels;
  return {
    bitmap: new ImageData(new Uint8ClampedArray(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength), width, height, { colorSpace: 'srgb' }),
    pixels: payload.pixels,
  };
}

function halfBitsToFloat(half: number): number {
  const sign = half & 0x8000 ? -1 : 1;
  const exponent = (half >> 10) & 0x1f;
  const fraction = half & 0x3ff;
  if (exponent === 0) return sign * fraction * 2 ** -24;
  if (exponent === 31) return fraction ? 0 : sign * Infinity;
  return sign * (1 + fraction / 1024) * 2 ** (exponent - 15);
}

/**
 * A HEIC decoded off the page's thread (the decoder is seconds of WebAssembly at phone-photo sizes).
 * `'surface'` asks for the pixels the open path would end with. `'png'` asks for the lossless PNG
 * that stands in for the file where a caller needs a browser-decodable `File`. `'pixels'` asks for
 * the decoded pixels when the file has no colour profile and for the PNG when it has one.
 */
export interface ForeignImageDecodeRequest {
  foreign: 'surface' | 'png' | 'pixels';
  file: File;
  /** A `'surface'` request for a larger image is answered with the PNG, which the open path then resizes. */
  maxTextureSize?: number;
  /**
   * A `'surface'` request answered with exactly what the `'png'` stand-in opens as: libheif, then the browser's own
   * conversion of a colour profile. Without it a profile may be converted by `iccTransformWasm.ts`, whose rounding differs.
   */
  browserColour?: boolean;
}

/** What the open path needs besides the pixels: the size, and the profile the stand-in PNG would carry. */
export interface ForeignImageDetails {
  width: number;
  height: number;
  iccProfile: Uint8Array | null;
}

export type ForeignImageDecodeReply = { png: File; width: number; height: number } | (DecodedImagePayload & { foreign: ForeignImageDetails });

/**
 * Decodes and resizes a photo for a collage inside the decode worker, covering JPEG, PNG, WebP,
 * AVIF, TIFF, HEIC and Camera RAW without PNG round-trips on the page thread.
 */
export interface CollageDecodeRequest {
  readonly collage: 'thumb' | 'preview' | 'fit';
  readonly file: File;
  readonly frame?: { readonly w: number; readonly h: number };
  readonly exactSize?: { readonly w: number; readonly h: number };
  readonly maxEdge?: number;
  readonly maxTextureSize?: number;
}

export interface CollageDecodeMeta {
  readonly width: number;
  readonly height: number;
  readonly originalWidth: number;
  readonly originalHeight: number;
}

export type CollageDecodeReply =
  | (CollageDecodeMeta & { readonly thumb: Blob | null })
  | (CollageDecodeMeta & DecodedImagePayload);

export interface CollageDecodedResult extends CollageDecodeMeta {
  readonly surface: DecodedImageSurface;
}

export type ImageWorkerDecoder = (request: ImageDecodeRequest) => Promise<DecodedImageSurface | null>;

/**
 * A decode worker that died without an error event (out of memory, killed by the
 * browser) never answers. This error settles that wait so the open's busy state
 * clears; the next decode starts a fresh worker, so trying again can succeed.
 */
export class ImageDecodeStalledError extends Error {
  readonly retryable = true;
  constructor(readonly fileName: string, readonly waitedMs: number) {
    super(`Opening ${fileName} stopped responding.`);
    this.name = 'ImageDecodeStalledError';
  }
}

/**
 * Silence allowed before a decode counts as stalled. Measured 2026-12-07 on an
 * Apple-silicon Mac: a 100 MP PNG or 85 MB JPEG decodes in the worker in under
 * 1 s, so 30 s + 1 s per source megapixel (130 s at 100 MP) leaves two orders of
 * magnitude for a slow machine. Scale on the SOURCE size, never the target: a
 * preview asks for a small target but the worker still decodes every pixel.
 */
export const DECODE_STALL_BASE_MS = 30_000;
export const DECODE_STALL_PER_MEGAPIXEL_MS = 1_000;
const DECODE_STALL_MAX_MS = 10 * 60_000;
/** Without a readable header, a byte count stands in: 0.25 bytes per pixel over-reads every common photo format. */
const ESTIMATED_BYTES_PER_PIXEL = 0.25;

export function decodeStallTimeoutMs(sourceMegapixels: number): number {
  return Math.min(DECODE_STALL_MAX_MS, DECODE_STALL_BASE_MS + Math.ceil(Math.max(0, sourceMegapixels)) * DECODE_STALL_PER_MEGAPIXEL_MS);
}

async function sourceMegapixels(request: { file: File; width: number; height: number }): Promise<number> {
  const target = (request.width * request.height) / 1e6;
  const probed = await probeImageDimensionsFast(request.file);
  if (probed) return Math.max(target, (probed.width * probed.height) / 1e6);
  return Math.max(target, request.file.size / ESTIMATED_BYTES_PER_PIXEL / 1e6);
}

interface DecodeExchange {
  /** Null when this context has no worker to decode in. */
  post<Reply>(message: ImageDecodeRequest | ForeignImageDecodeRequest | CollageDecodeRequest, megapixels: number, read: (data: object) => Reply | undefined): Promise<Reply | null>;
  dispose(): void;
}

/** The worker's error as the page sees it: its message, plus the name and string code it had in the worker. */
function relayedDecodeError(result: { error?: unknown; name?: unknown; code?: unknown }): Error {
  const error = new Error(String(result.error));
  if (typeof result.name === 'string' && result.name !== 'ImageDecodeStalledError') error.name = result.name;
  return typeof result.code === 'string' ? Object.assign(error, { code: result.code }) : error;
}

/** Tells the decode worker that nobody needs it, or anything it drew, any more. */
export type DecodeWorkerEnd = 'end';

/** Lets go of the worker behind a bitmap that was dropped without `close()`. */
const collected = new FinalizationRegistry<() => void>((letGo) => { letGo(); });

/**
 * A decode worker lives as long as the bitmaps it handed over. What it drew lies in graphics memory of its own, which
 * Chromium frees when the worker ends: an upload the graphics card has not carried out by then copies nothing, and no
 * error reaches the page. Uploading in the same task is no safeguard, because the worker ends on a thread of its own
 * (measured 2026-12-26: 8 of 80 photos opened as an empty canvas).
 */
function startDecodeWorker() {
  const worker = new Worker(new URL('./decode.worker.ts', import.meta.url), { type: 'module' });
  const holds = new Set<symbol>();
  let released = false;
  // Asked to end, not terminated: the message reaches the worker behind the release of its bitmaps, and that release
  // waits for the copies made of them.
  const endOnceFree = () => { if (released && holds.size === 0) worker.postMessage('end' satisfies DecodeWorkerEnd); };
  const hold = () => {
    const mine = Symbol();
    holds.add(mine);
    return () => { if (holds.delete(mine)) endOnceFree(); };
  };
  return {
    worker,
    hold,
    holdFor(bitmap: ImageBitmap) {
      const letGo = hold();
      const close = bitmap.close.bind(bitmap);
      bitmap.close = () => { close(); letGo(); };
      collected.register(bitmap, letGo);
    },
    release() { released = true; endOnceFree(); },
  };
}

function createDecodeExchange(): DecodeExchange {
  let decoder: ReturnType<typeof startDecodeWorker> | undefined;
  return {
    async post<Reply>(message: ImageDecodeRequest | ForeignImageDecodeRequest | CollageDecodeRequest, megapixels: number, read: (data: object) => Reply | undefined) {
      if (typeof Worker !== 'function' || typeof OffscreenCanvas !== 'function') return null;
      const stallMs = decodeStallTimeoutMs(megapixels);
      const { worker: active, hold, holdFor } = decoder ??= startDecodeWorker();
      if (active.onmessage) throw new Error('The image decoder is busy.');
      const answered = hold();
      let watchdog: ReturnType<typeof setTimeout> | undefined;
      try {
        return await new Promise<Reply>((resolve, reject) => {
          const fail = (error: Error) => {
            // Terminated, not reused: a silent or garbled worker may still be holding the last file.
            active.terminate();
            decoder = undefined;
            reject(error);
          };
          const arm = () => {
            clearTimeout(watchdog);
            watchdog = setTimeout(() => fail(new ImageDecodeStalledError(message.file.name, stallMs)), stallMs);
          };
          active.onmessage = (event: MessageEvent<object>) => {
            arm();
            const result = event.data;
            if ('error' in result) { reject(relayedDecodeError(result)); return; }
            if ('bitmap' in result) holdFor(result.bitmap as ImageBitmap);
            const reply = read(result);
            if (reply === undefined) reject(new Error('The image decoder returned no pixels.'));
            else resolve(reply);
          };
          active.onmessageerror = () => fail(new Error('The image decoder reply could not be read.'));
          active.onerror = (event) => {
            event.preventDefault();
            fail(new Error(event.message || 'The image decoder could not start.'));
          };
          arm();
          const bytes = 'bytes' in message ? message.bytes : undefined;
          const handOver = transferableBytes(bytes);
          // A view into a larger buffer is not handed over: posting it would copy the whole buffer.
          if (handOver) active.postMessage(message, [handOver]);
          else active.postMessage(bytes ? { ...message, bytes: undefined } : message);
        });
      } finally {
        clearTimeout(watchdog);
        active.onmessage = null;
        active.onmessageerror = null;
        active.onerror = null;
        answered();
      }
    },
    dispose() {
      decoder?.release();
      decoder = undefined;
    },
  };
}

function hasSurface(data: object): data is DecodedImagePayload {
  return 'pixels' in data || 'deepPixels' in data || 'bitmap' in data;
}

/** Reuses the decoder for sequential batch reads. A corrupt file leaves it available for the next photo; a dead, silent or garbled worker is replaced on the next decode. A bitmap it gave stays readable after `dispose`, until it is closed. */
export function createImageDecodeSession(): { decode: ImageWorkerDecoder; dispose: () => void } {
  const exchange = createDecodeExchange();
  return {
    async decode(request) {
      if (typeof Worker !== 'function' || typeof OffscreenCanvas !== 'function') return null;
      return exchange.post(request, await sourceMegapixels(request), data => hasSurface(data) ? unpackDecodedImageSurface(data) : undefined);
    },
    dispose: exchange.dispose,
  };
}

/**
 * Decodes a HEIC in a worker of its own, ended with what it answered so the decoder's memory goes with it.
 * Null means there is no worker here (a test, or code already running in a worker): decode in place.
 */
export async function decodeForeignImageInWorker(request: ForeignImageDecodeRequest): Promise<ForeignImageDecodeReply | null> {
  const exchange = createDecodeExchange();
  try {
    // No header probe reads HEIC, so the byte count sets the stall allowance.
    return await exchange.post(request, request.file.size / ESTIMATED_BYTES_PER_PIXEL / 1e6, (data): ForeignImageDecodeReply | undefined => {
      return ('png' in data && data.png instanceof File) || (hasSurface(data) && 'foreign' in data) ? data as ForeignImageDecodeReply : undefined;
    });
  } finally {
    exchange.dispose();
  }
}

function transferableBytes(bytes: Uint8Array | undefined): ArrayBuffer | null {
  if (!bytes || !(bytes.buffer instanceof ArrayBuffer)) return null;
  return bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer : null;
}

/** Reuses one decode worker for sequential collage decodes (thumbs, previews, and frame-sized photos). */
export function createCollageDecodeSession(): {
  decode: (request: CollageDecodeRequest) => Promise<CollageDecodedResult | null>;
  thumb: (file: File, maxEdge?: number) => Promise<(CollageDecodeMeta & { readonly thumb: Blob | null }) | null>;
  dispose: () => void;
} {
  const exchange = createDecodeExchange();
  const megapixelsOf = async (file: File) => {
    const probed = await probeImageDimensionsFast(file);
    return probed ? (probed.width * probed.height) / 1e6 : file.size / ESTIMATED_BYTES_PER_PIXEL / 1e6;
  };
  return {
    async decode(request) {
      if (typeof Worker !== 'function' || typeof OffscreenCanvas !== 'function') return null;
      return exchange.post(request, await megapixelsOf(request.file), (data) => {
        if (!hasSurface(data) || !('originalWidth' in data) || !('originalHeight' in data) || !('width' in data) || !('height' in data)) return undefined;
        const meta = data as unknown as CollageDecodeMeta;
        return {
          width: meta.width, height: meta.height,
          originalWidth: meta.originalWidth, originalHeight: meta.originalHeight,
          surface: unpackDecodedImageSurface(data),
        };
      });
    },
    async thumb(file, maxEdge) {
      if (typeof Worker !== 'function' || typeof OffscreenCanvas !== 'function') return null;
      return exchange.post({ collage: 'thumb', file, ...(maxEdge ? { maxEdge } : {}) }, await megapixelsOf(file), (data) => {
        return 'thumb' in data && 'originalWidth' in data ? data as CollageDecodeMeta & { readonly thumb: Blob | null } : undefined;
      });
    },
    dispose: exchange.dispose,
  };
}

/** A worker owns decode and colour normalization; transferable pixels never visit a main-thread canvas. */
export async function decodeImageInWorker(request: ImageDecodeRequest): Promise<DecodedImageSurface | null> {
  const session = createImageDecodeSession();
  try {
    return await session.decode(request);
  } finally {
    session.dispose();
  }
}
