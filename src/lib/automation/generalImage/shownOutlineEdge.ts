import { labelComponents } from '@/lib/marketplace/morphology';
import { mendOutline, type OutlinePlace } from '@/lib/marketplace/outlineFromPhoto';
import type { ShownPhoto } from './shownOutline';

/** What the last look at the edge of a shown outline gives: the outline a person sees and the look then takes. */
export interface SettledOutline {
  /** 0 or 255. */
  readonly mask: Uint8Array;
  /** Where the photo does not show the edge clearly, the most doubtful first. None where it does everywhere. */
  readonly places: readonly OutlinePlace[];
}

/** More places than this nobody looks at; what is doubtful past them still holds the photo. */
const MOST_PLACES = 3;
/** Doubt, as a share of what holds a photo, from which a place is worth a look, and from which a cell belongs to it. */
const WORTH = 0.25, FAINT = 0.03;
/** The side of a cell and the air round a place, as shares of the product's longer side. */
const CELL = 0.05, AIR = 0.03;

type Doubts = ReturnType<NonNullable<ReturnType<typeof mendOutline>>['doubts']>;

/** Doubtful pixels that lie together, as places on the photo. */
function placesOf(doubts: Doubts, { width, height }: ShownPhoto, side: number): OutlinePlace[] {
  const cell = Math.max(4, side * CELL), w = Math.ceil(width / cell), h = Math.ceil(height / cell), cells = new Float64Array(w * h), at = (x: number, y: number) => Math.min(h - 1, Math.floor(y * height / cell)) * w + Math.min(w - 1, Math.floor(x * width / cell));
  for (const { x, y, weight } of doubts) cells[at(x, y)]! += weight;
  const { labels } = labelComponents(Uint8Array.from(cells, v => Number(v >= FAINT)), w, h, 8), found = new Map<number, { weight: number; left: number; top: number; right: number; bottom: number }>();
  for (const { x, y, weight } of doubts) {
    const id = labels[at(x, y)]!;
    if (!id) continue;
    const place = found.get(id) ?? { weight: 0, left: 1, top: 1, right: 0, bottom: 0 };
    found.set(id, { weight: place.weight + weight, left: Math.min(place.left, x), top: Math.min(place.top, y), right: Math.max(place.right, x), bottom: Math.max(place.bottom, y) });
  }
  const ax = side * AIR / width, ay = side * AIR / height;
  return [...found.values()].filter(one => one.weight >= WORTH).sort((a, b) => b.weight - a.weight).slice(0, MOST_PLACES)
    .map(({ left, top, right, bottom }) => ({ left: Math.max(0, left - ax), top: Math.max(0, top - ay), right: Math.min(1, right + ax), bottom: Math.min(1, bottom + ay) }));
}

/**
 * Lays a shown outline on the photo's own edge, a hair's breadth at most, and says where a person should look once more.
 * What a touch just changed (`mask` against `before`) stays as the person made it.
 */
export function settledOutline(photo: ShownPhoto, mask: Uint8Array, background: readonly [number, number, number], before: Uint8Array | null = null): SettledOutline {
  let left = photo.width, right = 0, top = photo.height, bottom = 0;
  for (let i = 0; i < mask.length; i += 1) if (mask[i]! >= 128) { const x = i % photo.width, y = (i - x) / photo.width; left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1); }
  const mended = mendOutline(photo, mask, background, true);
  if (!mended) return { mask, places: [] };
  return { places: placesOf(mended.doubts(), photo, Math.max(right - left, bottom - top)),
    mask: mended.mask.map((v, i) => before && (before[i]! >= 128) !== (mask[i]! >= 128) ? mask[i]! : v >= 128 ? 255 : 0) };
}
