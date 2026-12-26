/** Draws an SVG as a picture: for a brand kit, and for a drawing that a shape layer cannot hold (`svgShapes.ts`). */
import type { Rgba8Pixels } from '@/lib/export/pngWriter';

import { readSrgbExportBitmapPixels } from './readSrgbExportBitmapPixels';

export const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

/** Elements an SVG may draw once every `<use>` is copied out; nested ones multiply, and a few lines can ask for billions. */
const MAX_SVG_ELEMENTS = 200_000;
/** The short namespace names older Illustrator files declare. A longer, nested or linked entity can expand without limit. */
const PLAIN_ENTITY = /<!ENTITY\s+[\w.-]+\s+(["'])[^"'&%<>]{0,100}\1\s*>/g;

/** The file as XML, or null when it is not an SVG. */
export function parseSvgText(text: string): Document | null {
  if ((text.match(/<!ENTITY/gi)?.length ?? 0) !== (text.match(PLAIN_ENTITY)?.length ?? 0)) return null;
  const parsed = new DOMParser().parseFromString(text, 'image/svg+xml');
  const root = parsed.documentElement;
  return root.localName !== 'svg' || root.namespaceURI !== SVG_NAMESPACE || parsed.querySelector('parsererror') ? null : parsed;
}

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

const UNITS: Readonly<Record<string, number>> = { '': 1, px: 1, pt: 4 / 3, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96 };

/** In user units; null when the unit depends on something a drawing alone does not say. */
export function readSvgLength(value: string | null | undefined, whole?: number): number | null {
  const match = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*([a-z%]*)\s*$/i.exec(value ?? '');
  if (!match) return null;
  const unit = match[2]!.toLowerCase();
  const scale = unit === '%' ? (whole === undefined ? undefined : whole / 100) : UNITS[unit];
  return scale === undefined ? null : Number(match[1]) * scale;
}

/**
 * The SVG with its size written out at `longestEdge`, or null when it says no size at all (`svgPage.ts` finds one) or
 * would expand past what a logo needs. An image
 * element runs no script and loads nothing an SVG links to, so the drawing cannot reach the network.
 */
export function sizedSvgText(text: string, longestEdge: number): string | null {
  const parsed = parseSvgText(text);
  if (!parsed) return null;
  const root = parsed.documentElement;
  if (drawnElements(parsed) > MAX_SVG_ELEMENTS) return null;
  const box = (root.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
  const hasBox = box.length === 4 && box.every(Number.isFinite) && box[2]! > 0 && box[3]! > 0;
  const width = hasBox ? box[2]! : readSvgLength(root.getAttribute('width')) ?? 0;
  const height = hasBox ? box[3]! : readSvgLength(root.getAttribute('height')) ?? 0;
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

/** The drawing `longestEdge` pixels long, or null when it cannot be drawn. */
export async function drawSvgPicture(text: string, longestEdge: number): Promise<Rgba8Pixels | null> {
  const sized = sizedSvgText(text, longestEdge);
  if (sized === null) return null;
  const url = URL.createObjectURL(new Blob([sized], { type: 'image/svg+xml' }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    // Before any pixel is allocated: CSS such as min-width can still ask for more.
    if (Math.max(image.naturalWidth, image.naturalHeight) > longestEdge) return null;
    const bitmap = await createImageBitmap(image, { colorSpaceConversion: 'default', premultiplyAlpha: 'none' });
    try {
      return readSrgbExportBitmapPixels(bitmap);
    } finally {
      bitmap.close();
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}
