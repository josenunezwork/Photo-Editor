import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { RectShape } from '@/model/Selection';
import type { Size } from '@/model/types';

import { isLayoutPart, photoFrameBox, photoFrameRadius, photoFramesInOrder, photoInFrame } from './photoFrame';

export type PhotoLayoutId = 'two' | 'three' | 'four' | 'feature' | 'before-after' | 'row';

/** A box cut into parts, side by side along the canvas's long side or across it, each a share of the room. */
interface Split { readonly along: 'long' | 'short'; readonly parts: readonly (readonly [share: number, inside: Split | null])[] }

const evenly = (along: Split['along'], count: number): Split => ({ along, parts: Array.from({ length: count }, () => [1, null] as const) });

interface PhotoLayout { readonly id: PhotoLayoutId; readonly name: string; readonly count: number; readonly split: (count: number) => Split }

export const PHOTO_LAYOUTS: readonly PhotoLayout[] = [
  { id: 'two', name: 'Two', count: 2, split: () => evenly('long', 2) },
  { id: 'three', name: 'Three', count: 3, split: () => ({ along: 'long', parts: [[1, null], [1, evenly('short', 2)]] }) },
  { id: 'four', name: 'Four', count: 4, split: () => ({ along: 'short', parts: [[1, evenly('long', 2)], [1, evenly('long', 2)]] }) },
  { id: 'feature', name: 'One and three', count: 4, split: () => ({ along: 'long', parts: [[2, null], [1, evenly('short', 3)]] }) },
  { id: 'before-after', name: 'Before / after', count: 2, split: () => evenly('long', 2) },
  { id: 'row', name: 'Row', count: 3, split: (count) => evenly('long', count) },
];
/** A row takes this many photos at most; past that each is a sliver. */
const ROW_MOST = 6;
/** A canvas this much taller than wide stacks what would stand side by side. */
const TALL = 1.2;

export const photoLayout = (id: PhotoLayoutId): PhotoLayout => PHOTO_LAYOUTS.find((layout) => layout.id === id)!;
export const layoutPhotoCount = (id: PhotoLayoutId, photos: number): number => (
  id === 'row' ? Math.min(ROW_MOST, Math.max(photoLayout(id).count, photos)) : photoLayout(id).count);
/** The layout these many photos start in. */
export const layoutForPhotos = (photos: number): PhotoLayoutId => (photos <= 2 ? 'two' : photos === 3 ? 'three' : photos === 4 ? 'four' : 'row');

export interface PhotoLayoutSpacing { readonly gap: number; readonly margin: number }

/** Every photo's box in whole pixels, in reading order: each gap is exactly the gap, and the boxes take up the rounding. */
export function photoLayoutCells(id: PhotoLayoutId, count: number, canvas: Size, { gap, margin }: PhotoLayoutSpacing): RectShape[] {
  const tall = canvas.h > canvas.w * TALL;
  const cut = (box: RectShape, split: Split | null): RectShape[] => {
    if (!split) return [box];
    const across = (split.along === 'long') !== tall;
    const room = (across ? box.w : box.h) - gap * (split.parts.length - 1);
    const whole = split.parts.reduce((sum, [share]) => sum + share, 0);
    let before = 0;
    return split.parts.flatMap(([share, inside], index) => {
      const from = Math.round(room * before / whole);
      before += share;
      const length = Math.max(1, Math.round(room * before / whole) - from);
      const at = from + gap * index;
      return cut(across ? { x: box.x + at, y: box.y, w: length, h: box.h } : { x: box.x, y: box.y + at, w: box.w, h: length }, inside);
    });
  };
  const box = { x: margin, y: margin, w: Math.max(1, canvas.w - 2 * margin), h: Math.max(1, canvas.h - 2 * margin) };
  return cut(box, photoLayout(id).split(count));
}

/** The line between before and after, as wide as the gap. */
export function photoLayoutLine(id: PhotoLayoutId, cells: readonly RectShape[]): RectShape | null {
  const [first, second] = cells;
  if (id !== 'before-after' || !first || !second) return null;
  return second.x > first.x ? { x: first.x + first.w, y: first.y, w: second.x - first.x - first.w, h: first.h }
    : { x: first.x, y: first.y + first.h, w: first.w, h: second.y - first.y - first.h };
}

/** The most room the sliders give, so that every photo keeps the larger part of the canvas. */
export const mostSpacing = (canvas: Size): number => Math.round(Math.min(canvas.w, canvas.h) * 0.12);
export const mostRadius = (cells: readonly RectShape[]): number => Math.floor(Math.min(...cells.flatMap(({ w, h }) => [w, h])) / 2);

export function startingSpacing(id: PhotoLayoutId, canvas: Size): PhotoLayoutSpacing {
  const short = Math.min(canvas.w, canvas.h);
  return id === 'before-after' ? { gap: Math.max(2, Math.round(short * 0.006)), margin: 0 } : { gap: Math.round(short * 0.02), margin: Math.round(short * 0.02) };
}

export interface PhotoLayoutFound extends PhotoLayoutSpacing {
  /** Null when the frames stand in no layout known here. */
  readonly id: PhotoLayoutId | null;
  readonly radius: number;
  readonly background: string | null;
  /** The photos in reading order. */
  readonly photos: readonly Layer[];
  readonly frames: number;
}

const sameBox = (a: RectShape, b: RectShape): boolean => [a.x - b.x, a.y - b.y, a.w - b.w, a.h - b.h].every((far) => Math.abs(far) <= 1);

/** The free space between two boxes that face each other, or null. */
function gapBetween(a: RectShape, b: RectShape): number | null {
  const beside = Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w), below = Math.max(a.y, b.y) - Math.min(a.y + a.h, b.y + b.h);
  if (beside >= 0 && below < 0) return beside;
  return below >= 0 && beside < 0 ? below : null;
}

/** The layout an open photo is in, read back from where its frames are. Null without two frames. */
export function photoLayoutIn(document: Document): PhotoLayoutFound | null {
  const frames = photoFramesInOrder(document);
  if (frames.length < 2) return null;
  const canvas = { w: document.width, h: document.height };
  const boxes = frames.map(photoFrameBox);
  const gaps = boxes.flatMap((a, index) => boxes.slice(index + 1).map((b) => gapBetween(a, b))).filter((gap) => gap !== null);
  const spacing = { gap: Math.max(0, Math.min(mostSpacing(canvas), ...gaps)), margin: Math.max(0, Math.min(...boxes.flatMap(({ x, y }) => [x, y]))) };
  const hasLine = document.layers.some((layer) => isLayoutPart(layer, 'line'));
  const id = PHOTO_LAYOUTS.find((layout) => (layout.id === 'before-after') === hasLine && layoutPhotoCount(layout.id, frames.length) === frames.length
    && photoLayoutCells(layout.id, frames.length, canvas, spacing).every((cell) => boxes.some((box) => sameBox(box, cell))))?.id ?? null;
  return {
    id, ...(id ? spacing : startingSpacing('two', canvas)),
    radius: Math.round(photoFrameRadius(frames[0]!) ?? 0),
    background: document.layers.find((layer) => isLayoutPart(layer, 'background'))?.vector?.shapes[0]?.fill.color ?? null,
    photos: frames.flatMap((frame) => photoInFrame(document.layers, frame) ?? []),
    frames: frames.length,
  };
}
