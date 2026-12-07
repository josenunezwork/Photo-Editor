/**
 * Lazy decoders for formats Chromium cannot open itself. Loaded only through
 * `toBrowserDecodableImageFile`, so neither decoder reaches the entry bundle.
 *
 * - HEIC/HEIF: libheif (LGPL-3.0, via `libheif-js`, WebAssembly). libheif applies the file's
 *   rotation and mirror transforms, so the result is upright.
 * - TIFF: `utif2` (MIT). First page only; Orientation (tag 274) is applied here. An RGB TIFF's
 *   embedded ICC profile is carried into the PNG so the normal colour path converts it to sRGB.
 *
 * The output is a lossless straight-alpha PNG that the existing open path then decodes exactly
 * like a PNG the person picked, so size limits, colour handling and provenance stay in one place.
 */
import { zlibSync } from 'fflate';
import * as UTIFModule from 'utif2';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import type { ForeignImageFormat } from './foreignImageFormat';

export class ForeignImageDecodeError extends Error {}

interface Rgba { width: number; height: number; data: Uint8Array; icc?: Uint8Array }

/** Mirrors the browser's own refusal size so a decoder cannot allocate unbounded memory. */
const MAX_FOREIGN_PIXELS = 268_435_456 / 4;

export async function decodeForeignImageToPngFile(file: File, format: ForeignImageFormat): Promise<File> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const image = format === 'heic' ? await decodeHeic(bytes) : decodeTiff(bytes);
  const png = withIccProfile(encodeRgba8Png({ width: image.width, height: image.height, data: image.data }, { level: 1 }), image.icc);
  return new File([png], file.name, { type: 'image/png', lastModified: file.lastModified });
}

function checkSize(width: number, height: number, label: string): void {
  if (!(width > 0 && height > 0) || width * height > MAX_FOREIGN_PIXELS) {
    throw new ForeignImageDecodeError(`${label} is ${String(width)}×${String(height)}, which cannot be opened.`);
  }
}

interface HeifImage {
  get_width(): number;
  get_height(): number;
  display(target: { data: Uint8ClampedArray; width: number; height: number }, done: (result: { data: Uint8ClampedArray } | null) => void): void;
  free?(): void;
}
interface LibHeif { HeifDecoder: new () => { decode(bytes: Uint8Array): HeifImage[] } }

let libheif: Promise<LibHeif> | null = null;

function loadLibheif(): Promise<LibHeif> {
  libheif ??= import('libheif-js/libheif-wasm/libheif-bundle.mjs').then(module => {
    // The factory returns the ready module synchronously when the WebAssembly binary is inlined.
    const factory = (module as { default: () => LibHeif }).default;
    return factory();
  }).catch((error: unknown) => {
    libheif = null;
    throw error;
  });
  return libheif;
}

export async function decodeHeic(bytes: Uint8Array): Promise<Rgba> {
  const lib = await loadLibheif();
  const images = new lib.HeifDecoder().decode(bytes);
  const image = images[0];
  if (!image) throw new ForeignImageDecodeError('This HEIC file holds no image libheif can decode.');
  try {
    const width = image.get_width();
    const height = image.get_height();
    checkSize(width, height, 'This HEIC image');
    const data = await new Promise<Uint8ClampedArray>((resolve, reject) => {
      image.display({ data: new Uint8ClampedArray(width * height * 4), width, height }, result => {
        if (result) resolve(result.data); else reject(new ForeignImageDecodeError('This HEIC image could not be decoded.'));
      });
    });
    return { width, height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
  } finally {
    for (const each of images) each.free?.();
  }
}

type TiffIfd = Record<string, unknown> & { width: number; height: number; data?: Uint8Array };
interface Utif {
  decode(buffer: ArrayBuffer): TiffIfd[];
  decodeImage(buffer: ArrayBuffer, ifd: TiffIfd): void;
  toRGBA8(ifd: TiffIfd): Uint8Array;
}

// utif2 is CommonJS: bundlers expose it either as the namespace or as its default export.
const UTIF = ((UTIFModule as unknown as { default?: Utif }).default ?? UTIFModule) as unknown as Utif;

export function decodeTiff(bytes: Uint8Array): Rgba {
  const buffer = bytes.slice().buffer;
  const ifds = UTIF.decode(buffer);
  const ifd = ifds.find(each => numberTag(each, 't256') !== null) ?? ifds[0];
  if (!ifd) throw new ForeignImageDecodeError('This TIFF file holds no image.');
  UTIF.decodeImage(buffer, ifd);
  checkSize(ifd.width, ifd.height, 'This TIFF image');
  const photometric = numberTag(ifd, 't262');
  const rgba = photometric === 5 ? cmykToRgba(ifd) : UTIF.toRGBA8(ifd);
  const icc = photometric === 2 ? iccTag(ifd) : undefined;
  return { ...orient({ width: ifd.width, height: ifd.height, data: rgba }, numberTag(ifd, 't274') ?? 1), ...(icc ? { icc } : {}) };
}

function numberTag(ifd: TiffIfd, tag: string): number | null {
  const value = ifd[tag];
  return Array.isArray(value) && typeof value[0] === 'number' ? value[0] : null;
}

function iccTag(ifd: TiffIfd): Uint8Array | undefined {
  const value = ifd.t34675;
  return value instanceof Uint8Array && value.length > 128 ? value : undefined;
}

/** Naive CMYK (8-bit, inverted ink) without a profile; good enough to open, flagged as a next step. */
function cmykToRgba(ifd: TiffIfd): Uint8Array {
  const data = ifd.data;
  const samples = numberTag(ifd, 't277') ?? 4;
  if (!data || (numberTag(ifd, 't258') ?? 8) !== 8) throw new ForeignImageDecodeError('Only 8-bit CMYK TIFF files can be opened.');
  const area = ifd.width * ifd.height;
  const out = new Uint8Array(area * 4);
  for (let i = 0; i < area; i += 1) {
    const s = i * samples;
    const k = 1 - data[s + 3]! / 255;
    out[i * 4] = Math.round((255 - data[s]!) * k);
    out[i * 4 + 1] = Math.round((255 - data[s + 1]!) * k);
    out[i * 4 + 2] = Math.round((255 - data[s + 2]!) * k);
    out[i * 4 + 3] = samples > 4 ? data[s + 4]! : 255;
  }
  return out;
}

/** Applies a TIFF/EXIF orientation (1–8) so the pixels come out upright. */
export function orient(image: { width: number; height: number; data: Uint8Array }, orientation: number): { width: number; height: number; data: Uint8Array } {
  if (orientation < 2 || orientation > 8) return image;
  const { width: w, height: h, data } = image;
  const swap = orientation >= 5;
  const ow = swap ? h : w;
  const oh = swap ? w : h;
  const out = new Uint8Array(data.length);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let dx: number;
      let dy: number;
      switch (orientation) {
        case 2: dx = w - 1 - x; dy = y; break;
        case 3: dx = w - 1 - x; dy = h - 1 - y; break;
        case 4: dx = x; dy = h - 1 - y; break;
        case 5: dx = y; dy = x; break;
        case 6: dx = h - 1 - y; dy = x; break;
        case 7: dx = h - 1 - y; dy = w - 1 - x; break;
        default: dx = y; dy = w - 1 - x; break;
      }
      out.set(data.subarray((y * w + x) * 4, (y * w + x) * 4 + 4), (dy * ow + dx) * 4);
    }
  }
  return { width: ow, height: oh, data: out };
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Inserts an `iCCP` chunk right after IHDR (which always ends at byte 33). */
export function withIccProfile(png: Uint8Array<ArrayBuffer>, icc: Uint8Array | undefined): Uint8Array<ArrayBuffer> {
  if (!icc) return png;
  const body = new Uint8Array([...new TextEncoder().encode('ICC'), 0, 0, ...zlibSync(icc)]);
  const chunk = new Uint8Array(12 + body.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, body.length);
  chunk.set(new TextEncoder().encode('iCCP'), 4);
  chunk.set(body, 8);
  view.setUint32(8 + body.length, crc32(chunk.subarray(4, 8 + body.length)));
  const out = new Uint8Array(png.length + chunk.length);
  out.set(png.subarray(0, 33));
  out.set(chunk, 33);
  out.set(png.subarray(33), 33 + chunk.length);
  return out;
}
