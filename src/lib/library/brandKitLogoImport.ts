/**
 * Turns a logo file into the one form a brand kit stores: a plain PNG (sRGB, straight alpha, no metadata) inside the
 * kit's limits. The header is checked before any pixel is decoded, as for the logo a look carries
 * (projectMethodBrandMarkUi.ts); that one keeps 32 kB for a corner mark, this one keeps enough to place on a photo.
 */
import { encodeRgba8Png, type Rgba8Pixels } from '@/lib/export/pngWriter';
import { readSrgbExportBitmapPixels } from '@/lib/image/readSrgbExportBitmapPixels';
import { preloadExportResizeWasm, resizeExportPixels } from '@/lib/export/resize';
import { inspectPlainPngBytes, probeStillLogoHeader } from '@/lib/image/plainPng';
import { canDecodePngWithoutColorConversion, decodePngPixels } from '@/lib/image/pngDecoder';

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

/** Elements an SVG may draw once every `<use>` is copied out; nested ones multiply, and a few lines can ask for billions. */
const MAX_SVG_ELEMENTS = 200_000;
/** The short namespace names older Illustrator files declare. A longer, nested or linked entity can expand without limit. */
const PLAIN_ENTITY = /<!ENTITY\s+[\w.-]+\s+(["'])[^"'&%<>]{0,100}\1\s*>/g;

const isSvgFile = (file: File) => file.type === 'image/svg+xml' || /\.svg$/i.test(file.name);

function drawnElements(document: Document): number {
  const counted = new Map<Element, number>();
  const count = (element: Element): number => {
    const known = counted.get(element);
    if (known !== undefined) return known;
    counted.set(element, 0);
    let total = 1;
    for (const child of element.children) total += count(child);
    if (element.localName === 'use') {
      const href = element.getAttribute('href') ?? element.getAttributeNS('http://www.w3.org/1999/xlink', 'href') ?? '';
      const target = href.startsWith('#') ? document.getElementById(href.slice(1)) : null;
      if (target) total += count(target);
    }
    counted.set(element, total);
    return total;
  };
  return count(document.documentElement);
}

/**
 * The SVG with its size written out at the longest edge a kit keeps, or null when it says no size at all or would
 * expand past what a logo needs. An image
 * element runs no script and loads nothing an SVG links to, so the drawing cannot reach the network.
 */
export function sizedSvgText(text: string, longestEdge: number): string | null {
  if ((text.match(/<!ENTITY/gi)?.length ?? 0) !== (text.match(PLAIN_ENTITY)?.length ?? 0)) return null;
  const parsed = new DOMParser().parseFromString(text, 'image/svg+xml');
  const root = parsed.documentElement;
  if (root.localName !== 'svg' || root.namespaceURI !== 'http://www.w3.org/2000/svg' || parsed.querySelector('parsererror')) return null;
  if (drawnElements(parsed) > MAX_SVG_ELEMENTS) return null;
  const pixels = (name: string) => {
    const match = /^\s*(\d*\.?\d+)(px)?\s*$/.exec(root.getAttribute(name) ?? '');
    return match ? Number(match[1]) : 0;
  };
  const box = (root.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
  const hasBox = box.length === 4 && box.every(Number.isFinite) && box[2]! > 0 && box[3]! > 0;
  const width = hasBox ? box[2]! : pixels('width');
  const height = hasBox ? box[3]! : pixels('height');
  if (!(width > 0 && height > 0)) return null;
  if (!hasBox) root.setAttribute('viewBox', `0 0 ${width} ${height}`);
  const scale = longestEdge / Math.max(width, height);
  for (const [name, length] of [['width', width], ['height', height]] as const) {
    const size = String(Math.max(1, Math.round(length * scale)));
    root.setAttribute(name, size);
    // The file's own CSS would win over the attribute and could ask for any size.
    (root as unknown as SVGSVGElement).style.setProperty(name, `${size}px`, 'important');
  }
  return new XMLSerializer().serializeToString(parsed);
}

async function bitmapPixels(source: Blob | HTMLImageElement): Promise<Rgba8Pixels> {
  const bitmap = await createImageBitmap(source, { colorSpaceConversion: 'default', imageOrientation: 'from-image', premultiplyAlpha: 'none' });
  try {
    return readSrgbExportBitmapPixels(bitmap);
  } finally {
    bitmap.close();
  }
}

async function svgPixels(file: File): Promise<Rgba8Pixels | null> {
  const sized = sizedSvgText(await file.text(), BRAND_KIT_LIMITS.maxLogoDimension);
  if (sized === null) return null;
  const url = URL.createObjectURL(new Blob([sized], { type: 'image/svg+xml' }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    // Before any pixel is allocated: CSS such as min-width can still ask for more.
    if (Math.max(image.naturalWidth, image.naturalHeight) > BRAND_KIT_LIMITS.maxLogoDimension) return null;
    return await bitmapPixels(image);
  } finally {
    URL.revokeObjectURL(url);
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
    if (svg) pixels = await svgPixels(file);
    else {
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
