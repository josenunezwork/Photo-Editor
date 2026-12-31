import type { Rgba8Pixels } from '@/lib/export/pngWriter';

import { openPng, openPng16, parsePngStructure, PngDecodeError, type Rgba16Pixels, SIGNATURE, SUPPORTED_DEPTHS, SUPPORTED_DEPTHS_16 } from './pngPixels';

/** The writer's exact format. Other PNG encodings still use {@link decodePngPixels}. */
export function isRgba8Png(bytes: Uint8Array): boolean {
  return bytes.length >= 33 && SIGNATURE.every((byte, index) => bytes[index] === byte)
    && bytes[24] === 8 && bytes[25] === 6 && bytes[26] === 0 && bytes[27] === 0 && bytes[28] === 0;
}

/**
 * Native project assets are already sRGB, non-interlaced RGBA8 PNGs. Decode
 * their stored samples without color conversion or premultiplication, including
 * RGB beneath zero alpha. No DOM, bitmap, canvas, or test codec is involved.
 *
 * Kept strict on purpose: a native asset outside the writer's format is an
 * archive integrity failure, and must be rejected rather than quietly widened
 * to the interchange decoder.
 */
export async function decodeRgba8Png(bytes: Uint8Array): Promise<Rgba8Pixels> {
  if (!isRgba8Png(bytes)) throw new PngDecodeError('Expected a non-interlaced RGBA8 PNG image.');
  return unhurried(openPng(bytes, parsePngStructure(bytes, { exactEnd: true })));
}

/**
 * Decode any still PNG this module supports — greyscale, truecolour, palette,
 * greyscale+alpha and RGBA, at bit depths 1/2/4/8, interlaced or not, with
 * `tRNS` transparency — into straight (non-premultiplied) RGBA8, including RGB
 * beneath zero alpha. No DOM, bitmap, canvas, or test codec is involved.
 *
 * Colour management is the caller's boundary, not this decoder's: it reads the
 * stored samples and applies no transform, so it is only correct for a source
 * that declares none. `canDecodePngWithoutColorConversion` is that gate.
 */
export async function decodePngPixels(bytes: Uint8Array): Promise<Rgba8Pixels> {
  return unhurried(openPng(bytes));
}

/** The inflate is synchronous now; yield one macrotask first, as the old stream reads did, so a caller that staged several decodes (collection runtime, UI) keeps its scheduling order and the page can paint. */
async function unhurried(read: () => Rgba8Pixels): Promise<Rgba8Pixels> {
  await new Promise<void>(resolve => { setTimeout(resolve, 0); });
  return read();
}

/**
 * Opt-in 16-bit PNG gate (companion to {@link canDecodePngWithoutColorConversion}).
 * Returns true only for 16-bit still PNGs (greyscale, truecolour, greyscale+alpha, RGBA)
 * that declare no colour transform, orientation, animation, or unknown critical chunk.
 */
export function canDecodePng16WithoutColorConversion(bytes: Uint8Array): boolean {
  if (bytes.length < 33 || !SIGNATURE.every((byte, index) => bytes[index] === byte)) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (String.fromCharCode(...bytes.subarray(12, 16)) !== 'IHDR' || view.getUint32(8) !== 13) return false;
  const bitDepth = bytes[24]!;
  const colorType = bytes[25]!;
  if (!SUPPORTED_DEPTHS_16[colorType]?.includes(bitDepth)) return false;
  if (bytes[26] !== 0 || bytes[27] !== 0 || bytes[28]! > 1) return false;

  for (let offset = 8; offset + 12 <= bytes.length;) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    if (type === 'IEND') break;
    if (['iCCP', 'gAMA', 'cHRM', 'cICP', 'eXIf', 'acTL'].includes(type)) return false;
    if (type !== 'IHDR' && type !== 'IDAT' && type !== 'PLTE'
      && (bytes[offset + 4]! & 32) === 0) return false;
    offset += length + 12;
  }
  return true;
}

/**
 * Opt-in 16-bit PNG decoder: decodes 16-bit greyscale, truecolour, greyscale+alpha, or RGBA
 * PNGs (interlaced or non-interlaced, with optional `tRNS` transparency) into straight-alpha
 * 16-bit RGBA (`Uint16Array`, 0..65535) without reducing to 8 bits.
 */
export async function decodePngPixels16(bytes: Uint8Array): Promise<Rgba16Pixels> {
  const read = openPng16(bytes);
  await yieldMacrotask();
  return read();
}

/**
 * Conservatively retain browser colour and orientation handling for authored
 * PNGs. A PNG that declares a colour transform (`iCCP`, `gAMA`, `cHRM`,
 * `cICP`), an orientation (`eXIf`) or animation (`acTL`), or that this module
 * cannot reproduce exactly (16-bit samples, an unknown critical chunk), is not
 * this decoder's to interpret and keeps its existing browser-decode path.
 */
export function canDecodePngWithoutColorConversion(bytes: Uint8Array): boolean {
  if (bytes.length < 33 || !SIGNATURE.every((byte, index) => bytes[index] === byte)) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (String.fromCharCode(...bytes.subarray(12, 16)) !== 'IHDR' || view.getUint32(8) !== 13) return false;
  const bitDepth = bytes[24]!;
  const colorType = bytes[25]!;
  if (!SUPPORTED_DEPTHS[colorType]?.includes(bitDepth)) return false;
  if (bytes[26] !== 0 || bytes[27] !== 0 || bytes[28]! > 1) return false;

  for (let offset = 8; offset + 12 <= bytes.length;) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    if (type === 'IEND') break;
    if (['iCCP', 'gAMA', 'cHRM', 'cICP', 'eXIf', 'acTL'].includes(type)) return false;
    // An unknown critical chunk changes the pixels in a way this module cannot
    // model; `decodePngPixels` rejects it, so do not route the file here.
    if (type !== 'IHDR' && type !== 'IDAT' && type !== 'PLTE'
      && (bytes[offset + 4]! & 32) === 0) return false;
    offset += length + 12;
  }
  return true;
}

/** Yield one macrotask without relying on `setTimeout` when timers are mocked (`toFake: ['setTimeout']`). */
function yieldMacrotask(): Promise<void> {
  if (typeof setImmediate === 'function') {
    return new Promise<void>(resolve => { setImmediate(resolve); });
  }
  if (typeof MessageChannel === 'function') {
    return new Promise<void>(resolve => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        channel.port1.close();
        channel.port2.close();
        resolve();
      };
      channel.port2.postMessage(null);
    });
  }
  return new Promise<void>(resolve => { setTimeout(resolve, 0); });
}
