/**
 * Lazy HEIC/HEIF decoder, a format Chromium cannot open itself. Loaded only through
 * `toBrowserDecodableImageFile`, so it never reaches the entry bundle.
 *
 * libheif (LGPL-3.0, via `libheif-js`, WebAssembly) applies the file's rotation and mirror
 * transforms, so the result is upright.
 *
 * The output is a lossless straight-alpha PNG that the existing open path then decodes exactly
 * like a PNG the person picked, so size limits, colour handling and provenance stay in one place.
 */
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import type { ForeignImageFormat } from './foreignImageFormat';

export class ForeignImageDecodeError extends Error {}

interface Rgba { width: number; height: number; data: Uint8Array }

/** Mirrors the browser's own refusal size so a decoder cannot allocate unbounded memory. */
const MAX_FOREIGN_PIXELS = 268_435_456 / 4;

export async function decodeForeignImageToPngFile(file: File, _format: ForeignImageFormat): Promise<File> {
  const image = await decodeHeic(new Uint8Array(await file.arrayBuffer()));
  const png = encodeRgba8Png({ width: image.width, height: image.height, data: image.data }, { level: 1 });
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
