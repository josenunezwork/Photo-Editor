import type { RawTextureTileSnapshot } from '@/engine/gl/rasterTileRects';
import { TextureRefusedError } from '@/engine/gl/textureRefusedError';
import { layerSourceSize, type Layer } from '@/model/Layer';
import type { VectorContent } from '@/model/VectorContent';

import type { LayerResourceBridge } from './layerResourceBridge';

/** Half the stroke history's tile: an outline crosses few pixels, and a smaller tile rewrites fewer beside it. */
export const TILE_SIZE = 128;
/** A shape or text change is worked through in blocks of 8 by 8 tiles, so its temporary memory has a fixed ceiling. */
export const BLOCK_SIZE = 8 * TILE_SIZE;
export const TILES_PER_BLOCK = 8 * 8;

/**
 * The most one block holds at once, per pixel, beyond the tiles kept for Undo. S is what a tile read back takes:
 * 8 bytes, or 16 where the device only reads full floats, and the larger is counted.
 *   Drawing: shape canvas 4, outline canvas 4, bytes read 4, their upload 4, the 16-bit stage 8, tile atlas 8, and S
 *   three times (the shared read buffer, the new tiles, the live tiles) = 80.
 *   Writing: tile atlas 8, and S five times (read buffer, both unpacked sides, the check before, the check after) = 88.
 */
export const VECTOR_BLOCK_BYTES_PER_PIXEL = 88;

/**
 * A tile as Undo keeps it: its pixels run by run (how many, then the pixel) where that is smaller, as it is for any
 * shape or text of plain colours, and pixel by pixel otherwise. The same pixels always give the same words.
 */
export interface KeptTile {
  readonly tile: Omit<RawTextureTileSnapshot, 'data'>;
  readonly inRuns: boolean;
  readonly words: Uint32Array;
}
interface TileStep { readonly before: KeptTile; readonly after: KeptTile }
interface Box { x: number; y: number; w: number; h: number }
interface Rect { x: number; y: number; width: number; height: number }
interface Grid { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
export type TileBridge = LayerResourceBridge & Required<Pick<LayerResourceBridge,
  'captureDrawableTiles' | 'restoreDrawableTilesChecked' | 'installLayerPixelsChecked' | 'readLayerPixelBounds'>>;

/** The pixels a shape edit replaces, on both sides, and nothing else of its layer. */
export interface VectorTileChange {
  /** The shape the layer shows once this change is in place. */
  readonly content: VectorContent;
  /** Tiles from the pixels Undo returns to, to the new shape. */
  readonly steps: readonly TileStep[];
  /** Tiles from what the layer shows now; differs from `steps` only while one drag replaces its own last step. */
  readonly firstSteps: readonly TileStep[];
  /** What the layer shows in place, for the next step of the same drag: a tile of `box` that is not listed is read back. */
  readonly shown: ReadonlyMap<string, KeptTile>;
  /** Holds every pixel of the layer that is not empty. */
  readonly box: Box | null;
  /** The part of the layer Undo leaves of it; null while the layer has kept its size since then. */
  readonly start: Grid | null;
  readonly bytes: number;
}

/** Drawing and tile helpers, handed in by the store: importing them here would make the start-up and store chunks load each other. */
export interface VectorDrawing {
  render: (content: VectorContent, width: number, height: number, origin?: { x: number; y: number }) => Uint8ClampedArray;
  /** A box no painted pixel can fall outside of. */
  paintBounds: (content: VectorContent) => Box | null;
  /** The history's tile grid over a box, clamped to the layer. */
  tileRects: (box: Box, width: number, height: number, tileSize: number) => Rect[];
}

export function canChangeVectorTiles(bridge: LayerResourceBridge): bridge is TileBridge {
  return Boolean(bridge.captureDrawableTiles && bridge.restoreDrawableTilesChecked && bridge.installLayerPixelsChecked
    && bridge.readLayerPixelBounds);
}

/** Whether a shape may be given a larger layer in the step that needs it. */
export function canGrowVectorLayer(bridge: LayerResourceBridge): boolean {
  return canChangeVectorTiles(bridge) && Boolean(bridge.regridLayer);
}

let runScratch = new Uint32Array(0);

/** Works in whole words, so a value that only looks equal (-0 and 0) is not taken for the same pixel. */
export function keepTile({ data, ...tile }: RawTextureTileSnapshot): KeptTile {
  const words = new Uint32Array(data.buffer, data.byteOffset, data.byteLength >>> 2);
  const step = data.BYTES_PER_ELEMENT;
  if (runScratch.length < words.length) runScratch = new Uint32Array(words.length);
  const runs = runScratch;
  let end = 0;
  for (let at = 0; at < words.length;) {
    let next = at + step;
    while (next < words.length && words[next] === words[next - step]) next += 1;
    // The scan stops inside a pixel when only part of it differs.
    next -= (next - at) % step;
    if (end + 1 + step >= words.length) return { tile, inRuns: false, words: words.slice() };
    runs[end] = (next - at) / step;
    for (let part = 0; part < step; part += 1) runs[end + 1 + part] = words[at + part]!;
    end += 1 + step;
    at = next;
  }
  return { tile, inRuns: true, words: runs.slice(0, end) };
}

export function wholeTile({ tile, inRuns, words }: KeptTile): RawTextureTileSnapshot {
  const step = tile.storage === 'rgba16f-half' ? 2 : tile.storage === 'rgba16f-float32' ? 4 : 1;
  let pixels = words;
  if (inRuns) {
    pixels = new Uint32Array(tile.width * tile.height * step);
    let at = 0;
    for (let run = 0; run < words.length; run += 1 + step) {
      const end = at + words[run]! * step;
      for (let part = 0; part < step; part += 1) {
        const word = words[run + 1 + part]!;
        for (let to = at + part; to < end; to += step) pixels[to] = word;
      }
      at = end;
    }
  }
  const { buffer } = pixels;
  return { ...tile, data: step === 2 ? new Uint16Array(buffer) : step === 4 ? new Float32Array(buffer) : new Uint8Array(buffer) };
}

/** A tile as it lies once its layer is cut or widened to `rect`; one that ended with the layer is filled up with empty pixels. */
function tileOnRect(kept: KeptTile, rect: Grid): KeptTile {
  const { tile } = kept;
  const x = tile.x - rect.x, y = tile.y - rect.y;
  const width = Math.min(TILE_SIZE, rect.w - x), height = Math.min(TILE_SIZE, rect.h - y);
  const place = { x, y, width, height, glY: rect.h - (y + height) };
  if (width === tile.width && height === tile.height) return { ...kept, tile: { ...tile, ...place } };
  const { data } = wholeTile(kept);
  const step = data.length / (tile.width * tile.height);
  const wide = data instanceof Uint16Array ? new Uint16Array(width * height * step)
    : data instanceof Float32Array ? new Float32Array(width * height * step) : new Uint8Array(width * height * step);
  // Rows run bottom up, so the new ones come first.
  for (let row = 0; row < tile.height; row += 1) {
    wide.set(data.subarray(row * tile.width * step, (row + 1) * tile.width * step), (height - tile.height + row) * width * step);
  }
  return keepTile({ ...tile, ...place, data: wide });
}

/** A change counted from the corner its layer has once it is widened to `rect`. */
function changeOnRect(change: VectorTileChange, rect: Grid): VectorTileChange {
  const moved = ({ before, after }: TileStep): TileStep => ({ before: tileOnRect(before, rect), after: tileOnRect(after, rect) });
  const shown = [...change.shown.values()].map((tile) => tileOnRect(tile, rect));
  const shift = <T extends Grid>(box: T): T => ({ ...box, x: box.x - rect.x, y: box.y - rect.y });
  return {
    ...change, steps: change.steps.map(moved), shown: new Map(shown.map((tile) => [tileKey(tile.tile), tile])),
    box: change.box && shift(change.box), start: change.start && shift(change.start),
  };
}

/** What the layer's own storage holds for each drawn colour. It is asked of the canvas once per colour, never worked out here. */
interface StoredColours {
  readonly tile: Pick<RawTextureTileSnapshot, 'role' | 'storage'>;
  readonly step: number;
  readonly words: Map<number, Uint32Array>;
}
const storedColours = new WeakMap<LayerResourceBridge, StoredColours>();
const MAX_STORED_COLOURS = 65_536;

/** Runs drawn pixels through the canvas's own conversion on a layer of their own size, and reads `rects` of it back. */
function convertPixels(bridge: TileBridge, layer: Layer, stageId: string, bytes: Uint8Array, w: number, h: number, rects: readonly Rect[]) {
  try {
    if (!bridge.installLayerPixelsChecked({ ...layer, id: stageId, size: { w, h }, sourceSize: { w, h } }, w, h, bytes)) {
      throw new TextureRefusedError('Vector pixels could not be drawn beside their layer.');
    }
    return bridge.captureDrawableTiles(stageId, 'layer', stageId, rects, { preferHalfFloat: true });
  } finally {
    bridge.disposeBackup(stageId);
  }
}

function learnColours(bridge: TileBridge, layer: Layer, stageId: string, colours: Iterable<number>): StoredColours {
  let known = storedColours.get(bridge);
  const missing = [...colours].filter(colour => !known?.words.has(colour));
  for (let from = 0; from < missing.length; from += 1024) {
    const part = Uint32Array.from(missing.slice(from, from + 1024));
    const [read] = convertPixels(bridge, layer, stageId, new Uint8Array(part.buffer), part.length, 1, [{ x: 0, y: 0, width: part.length, height: 1 }]);
    const { role, storage, data } = read!;
    const step = data.BYTES_PER_ELEMENT;
    const words = new Uint32Array(data.slice().buffer);
    known ??= { tile: { role, storage }, step, words: new Map() };
    part.forEach((colour, at) => known!.words.set(colour, words.slice(at * step, (at + 1) * step)));
  }
  if (!known) throw new Error('No colour was asked for.');
  storedColours.set(bridge, known);
  return known;
}

/** Runs of [how many, drawn colour] in a tile's own order, bottom row first; null where `keepTile` would keep every pixel. */
function drawnRuns(pixels: Uint32Array, stride: number, rect: Rect, step: number): Uint32Array | null {
  const limit = Math.ceil((rect.width * rect.height * step - 1 - step) / (1 + step)) * 2;
  if (runScratch.length < limit + 2) runScratch = new Uint32Array(limit + 2);
  let end = 0;
  let colour = 0;
  let count = 0;
  for (let row = rect.y + rect.height - 1; row >= rect.y; row -= 1) {
    const stop = row * stride + rect.x + rect.width;
    for (let at = stop - rect.width; at < stop; at += 1) {
      const pixel = pixels[at]!;
      if (pixel === colour) { count += 1; continue; }
      if (count > 0) {
        if (end >= limit) return null;
        runScratch[end] = count;
        runScratch[end + 1] = colour;
        end += 2;
      }
      colour = pixel;
      count = 1;
    }
  }
  if (end >= limit) return null;
  runScratch[end] = count;
  runScratch[end + 1] = colour;
  return runScratch.slice(0, end + 2);
}

/** The tiles of one freshly drawn block as the layer will store them. Plain colours are looked up; only the rest is converted whole. */
export function storeDrawn(bridge: TileBridge, layer: Layer, stageId: string, drawn: Uint8ClampedArray, block: Rect, rects: readonly Rect[], layerHeight: number): KeptTile[] {
  const pixels = new Uint32Array(drawn.buffer, drawn.byteOffset, drawn.byteLength >>> 2);
  const local = rects.map(rect => ({ ...rect, x: rect.x - block.x, y: rect.y - block.y }));
  if ((storedColours.get(bridge)?.words.size ?? 0) > MAX_STORED_COLOURS) storedColours.delete(bridge);
  const { step } = learnColours(bridge, layer, stageId, storedColours.has(bridge) ? [] : [0]);
  const runs = local.map(rect => drawnRuns(pixels, block.width, rect, step));
  const used = new Set<number>();
  for (const run of runs) if (run) for (let at = 1; at < run.length; at += 2) used.add(run[at]!);
  const { tile, words } = learnColours(bridge, layer, stageId, used);
  const rest = local.filter((_, index) => !runs[index]);
  const converted = rest.length === 0 ? [] : convertPixels(bridge, layer, stageId,
    new Uint8Array(drawn.buffer, drawn.byteOffset, drawn.byteLength), block.width, block.height, rest);
  return rects.map((rect, index) => {
    // The canvas counts rows from the bottom, as `rawTileGlY` does for every other tile.
    const place = { ...rect, glY: layerHeight - (rect.y + rect.height) };
    const run = runs[index];
    if (!run) return keepTile({ ...converted.shift()!, ...place });
    const kept = new Uint32Array(run.length / 2 * (1 + step));
    for (let at = 0, to = 0; at < run.length; at += 2, to += 1 + step) {
      kept[to] = run[at]!;
      kept.set(words.get(run[at + 1]!)!, to + 1);
    }
    return { tile: { ...tile, ...place }, inRuns: true, words: kept };
  });
}

export const sameTile = (a: KeptTile, b: KeptTile) => a.inRuns === b.inRuns && a.words.length === b.words.length
  && a.words.every((word, at) => word === b.words[at]);
/** Nothing at all is drawn on the tile; in runs, the first word only counts its pixels. */
export const isEmptyTile = ({ inRuns, words }: KeptTile) => words.every((word, at) => word === 0 || (inRuns && at === 0));
const tileKey = (tile: { x: number; y: number }) => `${tile.x.toString()},${tile.y.toString()}`;

function tileBytes(steps: Iterable<TileStep>, shown: Iterable<KeptTile>): number {
  const kept = new Set(shown);
  for (const step of steps) kept.add(step.before).add(step.after);
  let bytes = 0;
  for (const { words } of kept) bytes += words.byteLength;
  return bytes;
}

function union(boxes: readonly (Box | null)[]): Box | null {
  let all: Box | null = null;
  for (const box of boxes) {
    if (!box) continue;
    if (!all) { all = { ...box }; continue; }
    const x = Math.min(all.x, box.x), y = Math.min(all.y, box.y);
    all = { x, y, w: Math.max(all.x + all.w, box.x + box.w) - x, h: Math.max(all.y + all.h, box.y + box.h) - y };
  }
  return all;
}

/** Counted from the first tile, not from the layer's corner, so a shape no larger than a block is one block. */
function blocksOf<T extends { x: number; y: number }>(tiles: readonly T[]): T[][] {
  const left = tiles.reduce((least, tile) => Math.min(least, tile.x), Infinity);
  const top = tiles.reduce((least, tile) => Math.min(least, tile.y), Infinity);
  const blocks = new Map<string, T[]>();
  for (const tile of tiles) {
    const key = tileKey({ x: Math.floor((tile.x - left) / BLOCK_SIZE), y: Math.floor((tile.y - top) / BLOCK_SIZE) });
    const block = blocks.get(key);
    if (block) block.push(tile); else blocks.set(key, [tile]);
  }
  return [...blocks.values()];
}

/**
 * Draws `next` beside the layer and works out which tiles change, without touching the layer. `base` is the change this
 * one replaces within a drag, whose Undo pixels it takes over. With `rect` the layer is first widened to it: `next` and
 * every tile are counted from its corner. Null when `admit` refuses: nothing has changed then.
 */
export function prepareVectorTileChange({ bridge, drawing, layer, next, base: earlier, rect, stageId, admit }: {
  bridge: TileBridge;
  drawing: VectorDrawing;
  layer: Layer;
  next: VectorContent;
  base: VectorTileChange | null;
  rect?: Grid | null;
  stageId: string;
  /** Asked before each block is allocated, with every byte kept so far and what the block needs meanwhile. */
  admit: (keptBytes: number, workingBytes: number) => boolean;
}): VectorTileChange | null {
  const own = layerSourceSize(layer);
  const size = rect ? { w: rect.w, h: rect.h } : own;
  const base = earlier && rect ? changeOnRect(earlier, rect) : earlier;
  const start = new Map(base?.steps.map(step => [tileKey(step.before.tile), step.before]));
  // The layer's own pixels are measured, not derived: an archived shape may have been drawn by an older version.
  const measured = base ? null : bridge.readLayerPixelBounds(layer);
  const box = union([base ? base.box : measured && rect ? { ...measured, x: measured.x - rect.x, y: measured.y - rect.y } : measured, drawing.paintBounds(next)]);
  const blocks = blocksOf(box ? drawing.tileRects(box, size.w, size.h, TILE_SIZE) : []);
  const shown = new Map<string, KeptTile>();
  const steps: TileStep[] = [];
  const firstSteps: TileStep[] = [];
  let bytes = 0;
  // The widened copy that is read, and then the widened layer beside the old one, each with its mask.
  const room = rect ? size.w * size.h * (layer.hasMask ? 24 : 16) : 0;
  let working = room;
  const wideId = stageId + '-wide';
  let widened = false;
  /** The layer's present tiles, for a layer about to grow from a widened copy. */
  const readLive = (rects: readonly Rect[]) => {
    if (rect && !widened) {
      bridge.copyLayer(layer.id, wideId);
      widened = true;
      bridge.resampleDrawable(wideId, 'layer', { ...rect }, rect.w, rect.h);
    }
    const id = rect ? wideId : layer.id;
    return bridge.captureDrawableTiles(id, 'layer', id, rects, { preferHalfFloat: true });
  };
  try {
    for (const rects of blocks) {
      const x = rects[0]!.x, y = rects[0]!.y, last = rects[rects.length - 1]!;
      const width = last.x + last.width - x, height = last.y + last.height - y;
      working = Math.max(working, room + width * height * VECTOR_BLOCK_BYTES_PER_PIXEL);
      if (!admit(bytes, working)) return null;
      const drawn = drawing.render(next, width, height, { x, y });
      const after = storeDrawn(bridge, layer, stageId, drawn, { x, y, width, height }, rects, size.h);
      const live = new Map(base?.shown);
      const unread = rects.filter(rect => !live.has(tileKey(rect)));
      if (unread.length > 0) {
        for (const tile of readLive(unread)) live.set(tileKey(tile), keepTile(tile));
      }
      for (const tile of after) {
        const key = tileKey(tile.tile);
        const now = live.get(key)!;
        const before = start.get(key) ?? now;
        // Only what is small in runs is kept past this edit; a gradient or a photo is read back instead.
        if (tile.inRuns) shown.set(key, tile);
        const step = { before, after: tile };
        if (!sameTile(before, tile)) steps.push(step);
        if (!sameTile(now, tile)) firstSteps.push(before === now ? step : { before: now, after: tile });
      }
      bytes = tileBytes([...steps, ...firstSteps], shown.values());
    }
  } finally {
    if (widened) bridge.disposeBackup(wideId);
  }
  if (blocks.length > 0 && !admit(bytes, working)) return null;
  const startAt = base?.start ?? (rect ? { x: -rect.x, y: -rect.y, w: own.w, h: own.h } : null);
  return { content: next, steps, firstSteps, shown, box, start: startAt, bytes: tileBytes(steps, shown.values()) };
}

/** Writes one side of the tiles into the layer, a block's worth at a time; on any failure those already written go back. */
export function writeVectorTiles(bridge: LayerResourceBridge, layerId: string, steps: readonly TileStep[], to: 'before' | 'after'): void {
  if (!canChangeVectorTiles(bridge)) throw new Error('Vector history requires checked tile restoration.');
  const from = to === 'after' ? 'before' : 'after';
  const write = (block: readonly TileStep[], side: typeof to, expected: typeof to) => {
    bridge.restoreDrawableTilesChecked(layerId, 'layer', block.map(step => wholeTile(step[side])), block.map(step => wholeTile(step[expected])));
  };
  const written: (readonly TileStep[])[] = [];
  try {
    // As many tiles at once as a block has, wherever they lie: an outline's are far apart, and each write waits for the canvas.
    for (let at = 0; at < steps.length; at += TILES_PER_BLOCK) {
      const block = steps.slice(at, at + TILES_PER_BLOCK);
      write(block, to, from);
      written.push(block);
    }
  } catch (error) {
    for (const block of written.reverse()) write(block, from, to);
    throw error;
  }
}
