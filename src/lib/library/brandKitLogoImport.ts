/**
 * Turns a logo file into the one form a brand kit stores: a plain PNG (sRGB, straight alpha, no metadata) inside the
 * kit's limits. The header is checked before any pixel is decoded, as for the logo a look carries
 * (projectMethodBrandMarkUi.ts); that one keeps 32 kB for a corner mark, this one keeps enough to place on a photo.
 */
import { encodeRgba8Png, type Rgba8Pixels } from '@/lib/export/pngWriter';
import { isSvgFile } from '@/lib/image/imageFileSupport';
import { readSrgbExportBitmapPixels } from '@/lib/image/readSrgbExportBitmapPixels';
import { preloadExportResizeWasm, resizeExportPixels } from '@/lib/export/resize';
import { inspectPlainPngBytes, probeStillLogoHeader } from '@/lib/image/plainPng';
import { canDecodePngWithoutColorConversion, decodePngPixels } from '@/lib/image/pngDecoder';

import { uprightImageSource } from '@/lib/image/uprightImageSource';
import { BRAND_KIT_LIMITS } from './brandKitStore';

export const BRAND_LOGO_FILE_LIMITS = Object.freeze({
  maxBytes: 20 * 1024 * 1024,
  maxSvgBytes: 1024 * 1024,
  /** Longest edge of a PNG, JPEG or WebP before it is decoded. */
  maxSourceDimension: 8_192,
});

export type BrandLogoImportError = 'unsupported' | 'animated' | 'too-large' | 'unreadable' | 'blank' | 'too-detailed';
export type BrandLogoImport =
  | { readonly ok: true; readonly png: Uint8Array<ArrayBuffer>; readonly width: number; readonly height: number }
  | { readonly ok: false; readonly error: BrandLogoImportError };

/** Tried in turn until the PNG fits the byte limit; each step halves the pixels. */
const LONGEST_EDGES = [BRAND_KIT_LIMITS.maxLogoDimension, 1_448, 1_024];
const refuse = (error: BrandLogoImportError): BrandLogoImport => ({ ok: false, error });

async function bitmapPixels(source: Blob): Promise<Rgba8Pixels> {
  const bitmap = await createImageBitmap(await uprightImageSource(source), { colorSpaceConversion: 'default', imageOrientation: 'from-image', premultiplyAlpha: 'none' });
  try {
    return readSrgbExportBitmapPixels(bitmap);
  } finally {
    bitmap.close();
  }
}

function hasVisiblePixel(data: Uint8Array): boolean {
  for (let index = 3; index < data.length; index += 4) if (data[index] !== 0) return true;
  return false;
}

export async function importBrandLogoFile(file: File): Promise<BrandLogoImport> {
  const svg = isSvgFile(file);
  if (file.size > (svg ? BRAND_LOGO_FILE_LIMITS.maxSvgBytes : BRAND_LOGO_FILE_LIMITS.maxBytes)) return refuse('too-large');
  let pixels: Rgba8Pixels | null = null;
  try {
    if (svg) {
      const { drawSvgPicture } = await import('@/lib/image/svgPicture');
      const text = await file.text();
      pixels = await drawSvgPicture(text, BRAND_KIT_LIMITS.maxLogoDimension);
      if (!pixels) {
        const page = await (await import('@/lib/image/svgPage')).withPageAroundDrawing(text);
        if (!page) return refuse('blank');
        pixels = await drawSvgPicture(page.text, BRAND_KIT_LIMITS.maxLogoDimension);
      }
    } else {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const header = probeStillLogoHeader(bytes);
      if (!header.ok) return refuse(header.reason === 'animated' ? 'animated' : 'unsupported');
      if (Math.max(header.width, header.height) > BRAND_LOGO_FILE_LIMITS.maxSourceDimension) return refuse('too-large');
      pixels = header.format === 'png' && canDecodePngWithoutColorConversion(bytes)
        ? await decodePngPixels(bytes)
        : await bitmapPixels(new Blob([bytes], { type: `image/${header.format}` }));
    }
  } catch {
    return refuse('unreadable');
  }
  if (!pixels) return refuse('unreadable');
  if (!hasVisiblePixel(pixels.data)) return refuse('blank');
  try {
    return await fitToKit(pixels);
  } catch {
    return refuse('unreadable');
  }
}

async function fitToKit(pixels: Rgba8Pixels): Promise<BrandLogoImport> {
  await preloadExportResizeWasm();
  const longest = Math.max(pixels.width, pixels.height);
  let tried = 0;
  for (const edge of LONGEST_EDGES) {
    const scale = Math.min(1, edge / longest);
    const width = Math.max(1, Math.round(pixels.width * scale));
    const height = Math.max(1, Math.round(pixels.height * scale));
    if (width * height === tried) continue;
    tried = width * height;
    const png = encodeRgba8Png(resizeExportPixels(pixels, width, height));
    if (inspectPlainPngBytes(png, { maxBytes: BRAND_KIT_LIMITS.maxLogoBytes, maxDimension: BRAND_KIT_LIMITS.maxLogoDimension })) {
      return { ok: true, png, width, height };
    }
  }
  return refuse('too-detailed');
}
