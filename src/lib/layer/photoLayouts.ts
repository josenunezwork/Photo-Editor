import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { RectShape } from '@/model/Selection';
import type { Size } from '@/model/types';

import { isLayoutPart, photoFrameBox, photoFrameRadius, photoFramesInOrder, photoInFrame } from './photoFrame';

/** In memory only: a layout is read back from where its frames stand (`photoLayoutIn`), never from a saved id. */
export type PhotoLayoutId = string;

/** A box cut into parts, side by side (`across`) or one over another (`down`), each a share of the room. A layout means what its name says, whatever the canvas's shape. */
interface Split { readonly along: 'across' | 'down'; readonly parts: readonly (readonly [share: number, inside: Split | null])[] }

const evenly = (along: Split['along'], count: number): Split => ({ along, parts: Array.from({ length: count }, () => [1, null] as const) });
const part = (count: number, along: Split['along']): Split | null => (count === 1 ? null : evenly(along, count));
/** Bands across the canvas, each holding this many photos side by side. */
const rows = (...counts: readonly number[]): Split => ({ along: 'down', parts: counts.map((count) => [1, part(count, 'across')] as const) });
/** Columns, each holding this many photos one over the other. */
const cols = (...counts: readonly number[]): Split => ({ along: 'across', parts: counts.map((count) => [1, part(count, 'down')] as const) });
/** One large photo taking `share` of the room, and the rest beside it (`across`) or under it (`down`). */
const large = (along: Split['along'], share: number, rest: Split): Split => ({ along, parts: [[share, null], [1, rest]] });

interface PhotoLayout { readonly id: PhotoLayoutId; readonly name: string; readonly count: number; readonly split: Split }

const layout = (id: string, name: string, count: number, split: Split): PhotoLayout => ({ id, name, count, split });

/** Four to five layouts for each number of photos, the plainest first: it is where that many photos start. */
export const PHOTO_LAYOUTS: readonly PhotoLayout[] = [
  layout('two', 'Side by side', 2, evenly('across', 2)),
  layout('two-stack', 'One over one', 2, evenly('down', 2)),
  layout('two-large', 'One large', 2, { along: 'across', parts: [[2, null], [1, null]] }),
  layout('before-after', 'Before / after', 2, evenly('across', 2)),
  layout('three', 'One and two', 3, cols(1, 2)),
  layout('three-row', 'Row', 3, evenly('across', 3)),
  layout('three-top', 'One over two', 3, rows(1, 2)),
  layout('three-large', 'One large', 3, large('across', 2, evenly('down', 2))),
  layout('four', 'Grid', 4, rows(2, 2)),
  layout('feature', 'One and three', 4, large('across', 2, evenly('down', 3))),
  layout('four-top', 'One over three', 4, large('down', 2, evenly('across', 3))),
  layout('four-mosaic', 'Mosaic', 4, cols(1, 2, 1)),
  layout('four-row', 'Row', 4, evenly('across', 4)),
  layout('five', 'Rows', 5, rows(2, 3)),
  layout('five-large', 'One and four', 5, large('across', 1, rows(2, 2))),
  layout('five-top', 'One over four', 5, large('down', 2, evenly('across', 4))),
  layout('five-grid', 'One over 2×2', 5, large('down', 1, rows(2, 2))),
  layout('five-mosaic', 'Mosaic', 5, cols(2, 1, 2)),
  layout('six', 'Grid', 6, rows(3, 3)),
  layout('six-tall', 'Tall grid', 6, rows(2, 2, 2)),
  layout('six-large', 'One large', 6, large('down', 2, rows(2, 3))),
  layout('six-mix', 'Rows', 6, rows(2, 4)),
  layout('seven', 'Rows', 7, rows(3, 4)),
  layout('seven-mix', 'Mosaic', 7, rows(2, 3, 2)),
  layout('seven-large', 'One and six', 7, large('across', 2, rows(2, 2, 2))),
  layout('seven-cols', 'Columns', 7, cols(2, 3, 2)),
  layout('eight', 'Grid', 8, rows(4, 4)),
  layout('eight-tall', 'Tall grid', 8, rows(2, 2, 2, 2)),
  layout('eight-mix', 'Mosaic', 8, rows(3, 2, 3)),
  layout('eight-large', 'One large', 8, large('down', 2, rows(3, 4))),
  layout('nine', 'Grid', 9, rows(3, 3, 3)),
  layout('nine-band', 'One across', 9, rows(4, 1, 4)),
  layout('nine-large', 'One and eight', 9, large('across', 2, rows(2, 2, 2, 2))),
  layout('nine-top', 'One over eight', 9, large('down', 1, rows(4, 4))),
  layout('ten', 'Grid', 10, rows(5, 5)),
  layout('ten-tall', 'Tall grid', 10, rows(2, 2, 2, 2, 2)),
  layout('ten-mix', 'Mosaic', 10, rows(3, 4, 3)),
  layout('ten-large', 'One large', 10, large('across', 2, rows(3, 3, 3))),
  layout('eleven', 'Rows', 11, rows(4, 3, 4)),
  layout('eleven-mix', 'Mosaic', 11, rows(3, 4, 4)),
  layout('eleven-cols', 'Columns', 11, cols(3, 5, 3)),
  layout('eleven-large', 'One large', 11, large('down', 2, rows(5, 5))),
  layout('twelve', 'Grid', 12, rows(4, 4, 4)),
  layout('twelve-tall', 'Tall grid', 12, rows(3, 3, 3, 3)),
  layout('twelve-mix', 'Mosaic', 12, rows(3, 6, 3)),
  layout('twelve-large', 'One large', 12, large('across', 2, rows(3, 4, 4))),
  layout('thirteen', 'Rows', 13, rows(4, 5, 4)),
  layout('thirteen-tall', 'Tall grid', 13, rows(3, 4, 3, 3)),
  layout('thirteen-cols', 'Columns', 13, cols(4, 5, 4)),
  layout('thirteen-large', 'One large', 13, large('down', 2, rows(4, 4, 4))),
  layout('fourteen', 'Rows', 14, rows(5, 4, 5)),
  layout('fourteen-tall', 'Tall grid', 14, rows(4, 3, 3, 4)),
  layout('fourteen-mix', 'Mosaic', 14, rows(4, 5, 5)),
  layout('fourteen-large', 'One large', 14, large('across', 2, rows(4, 5, 4))),
  layout('fifteen', 'Grid', 15, rows(5, 5, 5)),
  layout('fifteen-tall', 'Tall grid', 15, rows(3, 3, 3, 3, 3)),
  layout('fifteen-mix', 'Mosaic', 15, rows(4, 7, 4)),
  layout('fifteen-large', 'One large', 15, large('down', 2, rows(4, 5, 5))),
  layout('sixteen', 'Grid', 16, rows(4, 4, 4, 4)),
  layout('sixteen-mix', 'Mosaic', 16, rows(5, 6, 5)),
  layout('sixteen-band', 'Rows', 16, rows(3, 5, 5, 3)),
  layout('sixteen-large', 'One large', 16, large('across', 2, rows(5, 5, 5))),
  layout('seventeen', 'Rows', 17, rows(4, 5, 4, 4)),
  layout('seventeen-mix', 'Mosaic', 17, rows(5, 7, 5)),
  layout('seventeen-cols', 'Columns', 17, cols(4, 5, 4, 4)),
  layout('seventeen-large', 'One large', 17, large('down', 2, rows(4, 4, 4, 4))),
  layout('eighteen', 'Grid', 18, rows(6, 6, 6)),
  layout('eighteen-tall', 'Tall grid', 18, rows(3, 3, 3, 3, 3, 3)),
  layout('eighteen-mix', 'Mosaic', 18, rows(4, 5, 5, 4)),
  layout('eighteen-large', 'One large', 18, large('across', 2, rows(4, 5, 4, 4))),
  layout('nineteen', 'Rows', 19, rows(5, 4, 5, 5)),
  layout('nineteen-mix', 'Mosaic', 19, rows(4, 5, 5, 5)),
  layout('nineteen-cols', 'Columns', 19, cols(5, 4, 5, 5)),
  layout('nineteen-large', 'One large', 19, large('down', 2, rows(6, 6, 6))),
  layout('twenty', 'Grid', 20, rows(5, 5, 5, 5)),
  layout('twenty-tall', 'Tall grid', 20, rows(4, 4, 4, 4, 4)),
  layout('twenty-mix', 'Mosaic', 20, rows(4, 6, 6, 4)),
  layout('twenty-large', 'One large', 20, large('across', 2, rows(5, 5, 5, 4))),
];
/** The fewest and the most photos a layout holds. */
export const LAYOUT_LEAST = 2;
export const LAYOUT_MOST = 20;

export const photoLayout = (id: PhotoLayoutId): PhotoLayout => PHOTO_LAYOUTS.find((entry) => entry.id === id) ?? PHOTO_LAYOUTS[0]!;
export const layoutPhotoCount = (id: PhotoLayoutId): number => photoLayout(id).count;
/** How many frames a layout for these many photos has: one or none ask for two, more than twenty leave the rest out. */
export const layoutFrameCount = (photos: number): number => Math.min(LAYOUT_MOST, Math.max(LAYOUT_LEAST, photos));
/** The layouts that hold exactly this many photos. */
export const layoutsForCount = (count: number): readonly PhotoLayout[] => PHOTO_LAYOUTS.filter((entry) => entry.count === count);
/** The layout these many photos start in. */
export const layoutForPhotos = (photos: number): PhotoLayoutId => layoutsForCount(layoutFrameCount(photos))[0]!.id;

export interface PhotoLayoutSpacing { readonly gap: number; readonly margin: number }

/** Every photo's box in whole pixels, in reading order: each gap is exactly the gap, and the boxes take up the rounding. */
export function photoLayoutCells(id: PhotoLayoutId, canvas: Size, { gap, margin }: PhotoLayoutSpacing): RectShape[] {
  const cut = (box: RectShape, split: Split | null): RectShape[] => {
    if (!split) return [box];
    const across = split.along === 'across';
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
  return cut(box, photoLayout(id).split).sort((a, b) => a.y - b.y || a.x - b.x);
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
  const id = PHOTO_LAYOUTS.find((layout) => (layout.id === 'before-after') === hasLine && layout.count === frames.length
    && photoLayoutCells(layout.id, canvas, spacing).every((cell) => boxes.some((box) => sameBox(box, cell))))?.id ?? null;
  return {
    id, ...(id ? spacing : startingSpacing('two', canvas)),
    radius: Math.round(photoFrameRadius(frames[0]!) ?? 0),
    background: document.layers.find((layer) => isLayoutPart(layer, 'background'))?.vector?.shapes[0]?.fill.color ?? null,
    photos: frames.flatMap((frame) => photoInFrame(document.layers, frame) ?? []),
    frames: frames.length,
  };
}
