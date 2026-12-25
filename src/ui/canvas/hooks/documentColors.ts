import type { QuantizeImage } from '@/lib/medianCut';
import type { Document } from '@/model/Document';

const HEX = /^#[0-9a-f]{6}([0-9a-f]{2})?$/i;
/** A path's points or a mask's samples hold no colors, and may be very long. */
const LONG_LIST = 256;
const PHOTO_COLORS = 8;
const PHOTO_CANDIDATES = 32;
/** RGB distance under which two photo colors read as the same swatch. */
const NEAR = 28;

function collect(value: unknown, into: Set<string>, depth: number): void {
  if (typeof value === 'string') {
    if (HEX.test(value)) into.add(value.slice(0, 7).toLowerCase());
  } else if (depth > 0 && typeof value === 'object' && value !== null && !ArrayBuffer.isView(value)) {
    if (Array.isArray(value) && value.length > LONG_LIST) return;
    for (const entry of Object.values(value)) collect(entry, into, depth - 1);
  }
}

/** The colors a person put in the document: text, shapes, layer styles and color adjustments, topmost layer first. */
export function documentUsedColors(document: Document | null): readonly string[] {
  const colors = new Set<string>();
  for (const layer of [...document?.layers ?? []].reverse()) {
    if (!layer.visible) continue;
    // The text's own words are not a color, even when someone types one.
    if (layer.text) collect({ ...layer.text, content: null }, colors, 5);
    collect(layer.vector, colors, 6);
    collect(layer.styles.map((style) => style.params), colors, 4);
    collect(layer.effects.map((effect) => effect.params), colors, 5);
  }
  return [...colors];
}

/** The small picture of the document's largest photo layer. */
export function documentPhotoThumbnail(document: Document | null, thumbnails: Readonly<Record<string, { layer?: string }>>): string | null {
  let best: { area: number; url: string } | null = null;
  for (const layer of document?.layers ?? []) {
    const url = thumbnails[layer.id]?.layer;
    const area = layer.size.w * layer.size.h;
    if (url && layer.visible && !layer.text && !layer.vector && area > (best?.area ?? 0)) best = { area, url };
  }
  return best?.url ?? null;
}

let lastRead: { url: string; colors: Promise<readonly string[]> } | null = null;

/** The main colors of a small picture of the photo, dark to light. */
export async function pictureMainColors(picture: QuantizeImage): Promise<readonly string[]> {
  const { medianCutPalette } = await import('@/lib/medianCut');
  const candidates = medianCutPalette(picture, { colors: PHOTO_CANDIDATES });
  // Averages of a photo are mostly greys, so each next swatch is the one farthest from those kept, vivid ones first.
  const vivid = (color: readonly number[]) => 60 + Math.max(...color) - Math.min(...color);
  const kept: Array<[number, number, number]> = [];
  while (kept.length < PHOTO_COLORS) {
    let best: { color: [number, number, number]; score: number } | null = null;
    for (const color of candidates) {
      const gap = Math.min(442, ...kept.map((other) => Math.hypot(...other.map((channel, index) => channel - color[index]!))));
      if (gap >= NEAR && gap * vivid(color) > (best?.score ?? 0)) best = { color, score: gap * vivid(color) };
    }
    if (!best) break;
    kept.push(best.color);
  }
  const light = ([r, g, b]: readonly number[]) => 0.299 * r! + 0.587 * g! + 0.114 * b!;
  return kept.sort((a, b) => light(a) - light(b))
    .map((color) => '#' + color.map((channel) => Math.round(channel).toString(16).padStart(2, '0')).join(''));
}

async function readMainColors(url: string): Promise<readonly string[]> {
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return [];
    context.drawImage(image, 0, 0);
    return await pictureMainColors(context.getImageData(0, 0, canvas.width, canvas.height));
  } catch {
    return [];
  }
}

/** The photo's main colors, dark to light, from its thumbnail. Suggestions only: nothing here reads or writes the photo. */
export function photoMainColors(url: string): Promise<readonly string[]> {
  if (lastRead?.url !== url) lastRead = { url, colors: readMainColors(url) };
  return lastRead.colors;
}
