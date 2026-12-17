// Export and re-decode (MKT1 lane C). The checker always reads the bytes that were written, so
// JPEG ringing at the product edge and any chroma loss show up in the exact-255 metric instead of
// being hidden by checking the in-memory canvas.
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';

import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { activeJpegDecoder, decodeJpegRgbaFast } from './jpegWasmDecode';
import { JPEG_WASM_ENCODER_NAME, jpegEncoderSetting, jpegWasmMode, loadJpegWasmEncoder, type JpegWasmEncoder } from './jpegWasmEncoder';

export interface ExportedImage {
  readonly format: 'png' | 'jpeg';
  readonly bytes: Uint8Array;
  /** Encoder facts recorded in the report. */
  readonly encoder: Readonly<{ name: string; quality?: number; subsampling?: '4:4:4' }>;
}

/**
 * Both JPEG encoders write 1×1 sampling factors for Y, Cb and Cr (jpeg-js hard-codes 0x11 in SOF0; the wasm encoder
 * sets `SamplingFactor::F_1_1`), so every JPEG written here is baseline 4:4:4, which is what the profiles ask for.
 * Pinned by tests that read the SOF0 sampling bytes back.
 */
export const JPEG_SUBSAMPLING = '4:4:4' as const;

/**
 * The JPEG encoder for this call: the pinned Rust/WASM jpeg-encoder (standard Huffman tables, so one interleaved
 * baseline scan, the container `inspectSource` accepts) unless
 * `GIMPSHOP_JPEG_ENCODER=js`, or the wasm fails to load (one stderr line), when jpeg-js writes it. `loader` is a test seam.
 */
export function jpegEncoderFor(env: NodeJS.ProcessEnv = process.env, loader: () => JpegWasmEncoder | null = loadJpegWasmEncoder): JpegWasmEncoder | null {
  return jpegEncoderSetting(env) === 'wasm' ? loader() : null;
}

/**
 * `options.optimizeHuffman` (web-delivery-v3 only) writes per-image Huffman tables: the same quantised coefficients, so
 * the decoded pixels are identical and the file is smaller; still one interleaved baseline scan. It has no effect on
 * the jpeg-js fallback, which has fixed tables, and defaults off so every other caller's bytes are unchanged.
 */
export function encodeOutput(rgba: Uint8Array, width: number, height: number, format: 'png' | 'jpeg', quality: number,
  wasm: JpegWasmEncoder | null = jpegEncoderFor(), options: { readonly optimizeHuffman?: boolean } = {}): ExportedImage {
  if (format === 'png') return { format, bytes: encodeRgba8Png({ width, height, data: rgba }), encoder: { name: 'encodeRgba8Png' } };
  if (wasm && Number.isInteger(quality) && quality >= 1 && quality <= 100) {
    const bytes = wasm.encodeRgba8(rgba, width, height, jpegWasmMode(quality, { optimizeHuffman: options.optimizeHuffman === true }));
    if (bytes) return { format, bytes, encoder: { name: JPEG_WASM_ENCODER_NAME, quality, subsampling: JPEG_SUBSAMPLING } };
  }
  const encoded = jpeg.encode({ width, height, data: rgba }, quality);
  return { format, bytes: new Uint8Array(encoded.data.buffer, encoded.data.byteOffset, encoded.data.byteLength), encoder: { name: 'jpeg-js', quality, subsampling: JPEG_SUBSAMPLING } };
}

/** Decodes the written bytes back to RGBA8 (the checker's input). */
export function redecode(image: ExportedImage): { width: number; height: number; rgba: Uint8Array } {
  if (image.format === 'png') {
    const png = PNG.sync.read(Buffer.from(image.bytes.buffer, image.bytes.byteOffset, image.bytes.byteLength));
    return { width: png.width, height: png.height, rgba: new Uint8Array(png.data.buffer, png.data.byteOffset, png.data.byteLength).slice() };
  }
  const decoded = jpeg.decode(image.bytes, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: 100, maxMemoryUsageInMB: 2048 });
  return { width: decoded.width, height: decoded.height, rgba: decoded.data };
}

/** `redecode`'s jpeg-js resolution limit, which the checker's fast path keeps. */
const REDECODE_MAX_PIXELS = 100 * 1000 * 1000;

/**
 * The release checker's decode of written bytes: the fast libjpeg decoder (add-on, else WASM) for an 8-bit baseline,
 * extended or progressive grey/YCbCr JPEG within `redecode`'s 100 MP limit, else `redecode` itself. Any fast-path throw
 * or warning (a corrupt file) also goes to `redecode`, which then accepts or fails exactly as before. libjpeg's pixels can
 * differ from jpeg-js by a few levels, so only the checker uses this: `redecode` stays jpeg-js for every caller whose
 * pixels feed output (presentation marks, the export stages). jpeg-js truncates its YCbCr->RGB conversion where libjpeg
 * rounds, so halo and residual metrics read slightly lower here (about 0.1 median, under 0.8 at most on the release
 * photos); a check sitting that close to its limit can pass where jpeg-js held it.
 */
export function redecodeForCheck(image: ExportedImage): { width: number; height: number; rgba: Uint8Array } {
  if (image.format !== 'jpeg' || activeJpegDecoder() === 'js') return redecode(image);
  const frame = jpegFrameHeader(image.bytes);
  if (frame && frame.precision === 8 && (frame.components === 1 || frame.components === 3) && frame.width * frame.height <= REDECODE_MAX_PIXELS) {
    try {
      const fast = decodeJpegRgbaFast(image.bytes);
      if (fast.backend !== 'js' && fast.width === frame.width && fast.height === frame.height) return { width: fast.width, height: fast.height, rgba: fast.data };
    } catch { /* redecode below decides */ }
  }
  return redecode(image);
}

/** The first SOF0/SOF1/SOF2 header (the frames jpeg-js decodes), or null when there is none before another frame type or the scan. */
function jpegFrameHeader(bytes: Uint8Array): { precision: number; width: number; height: number; components: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  for (let offset = 2; offset + 9 < bytes.length;) {
    if (bytes[offset] !== 0xff) return null;
    const marker = bytes[offset + 1]!;
    if (marker === 0xff) { offset += 1; continue; }
    if (marker >= 0xc0 && marker <= 0xc2) {
      return { precision: bytes[offset + 4]!, height: (bytes[offset + 5]! << 8) | bytes[offset + 6]!,
        width: (bytes[offset + 7]! << 8) | bytes[offset + 8]!, components: bytes[offset + 9]! };
    }
    if ((marker >= 0xc3 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) || marker === 0xda || marker === 0xd9) return null;
    offset += 2 + ((bytes[offset + 2]! << 8) | bytes[offset + 3]!);
  }
  return null;
}

/** Reads the luma and chroma sampling factors from the first SOF segment (test and report aid). */
export function jpegSamplingFactors(bytes: Uint8Array): number[] | null {
  for (let offset = 2; offset + 4 < bytes.length;) {
    if (bytes[offset] !== 0xff) return null;
    const marker = bytes[offset + 1]!;
    const length = (bytes[offset + 2]! << 8) | bytes[offset + 3]!;
    if (marker >= 0xc0 && marker <= 0xc2) {
      const components = bytes[offset + 9]!;
      return Array.from({ length: components }, (_, index) => bytes[offset + 11 + index * 3]!);
    }
    offset += 2 + length;
  }
  return null;
}
