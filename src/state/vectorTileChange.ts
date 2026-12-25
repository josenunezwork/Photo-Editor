import type { RawTextureTileSnapshot } from '@/engine/gl/rasterTileRects';
import { TextureRefusedError } from '@/engine/gl/textureRefusedError';
import { layerSourceSize, type Layer } from '@/model/Layer';
import type { VectorContent } from '@/model/VectorContent';

import type { LayerResourceBridge } from './layerResourceBridge';

/** Half the stroke history's tile: an outline crosses few pixels, and a smaller tile rewrites fewer beside it. */
const TILE_SIZE = 128;
/** A shape change is worked through in blocks of 8 by 8 tiles, so its temporary memory has a fixed ceiling. */
const BLOCK_SIZE = 8 * TILE_SIZE;
const TILES_PER_BLOCK = 8 * 8;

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
 * shape of plain colours, and pixel by pixel otherwise. The same pixels always give the same words.
 */
interface KeptTile {
  readonly tile: Omit<RawTextureTileSnapshot, 'data'>;
  readonly inRuns: boolean;
  readonly words: Uint32Array;
}
interface TileStep { readonly before: KeptTile; readonly after: KeptTile }
interface Box { x: number; y: number; w: number; h: number }
interface Rect { x: number; y: number; width: number; height: number }
type TileBridge = LayerResourceBridge & Required<Pick<LayerResourceBridge,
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

let runScratch = new Uint32Array(0);

/** Works in whole words, so a value that only looks equal (-0 and 0) is not taken for the same pixel. */
function keepTile({ data, ...tile }: RawTextureTileSnapshot): KeptTile {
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

function wholeTile({ tile, inRuns, words }: KeptTile): RawTextureTileSnapshot {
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
function storeDrawn(bridge: TileBridge, layer: Layer, stageId: string, drawn: Uint8ClampedArray, block: Rect, rects: readonly Rect[]): KeptTile[] {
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
  const height = layerSourceSize(layer).h;
  return rects.map((rect, index) => {
    // The canvas counts rows from the bottom, as `rawTileGlY` does for every other tile.
    const place = { ...rect, glY: height - (rect.y + rect.height) };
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

const sameTile = (a: KeptTile, b: KeptTile) => a.inRuns === b.inRuns && a.words.length === b.words.length
  && a.words.every((word, at) => word === b.words[at]);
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
 * one replaces within a drag, whose Undo pixels it takes over. Null when `admit` refuses: nothing has changed then.
 */
export function prepareVectorTileChange({ bridge, drawing, layer, next, base, stageId, admit }: {
  bridge: TileBridge;
  drawing: VectorDrawing;
  layer: Layer;
  next: VectorContent;
  base: VectorTileChange | null;
  stageId: string;
  /** Asked before each block is allocated, with every byte kept so far and what the block needs meanwhile. */
  admit: (keptBytes: number, workingBytes: number) => boolean;
}): VectorTileChange | null {
  const size = layerSourceSize(layer);
  const start = new Map(base?.steps.map(step => [tileKey(step.before.tile), step.before]));
  // The layer's own pixels are measured, not derived: an archived shape may have been drawn by an older version.
  const box = union([base ? base.box : bridge.readLayerPixelBounds(layer), drawing.paintBounds(next)]);
  const blocks = blocksOf(box ? drawing.tileRects(box, size.w, size.h, TILE_SIZE) : []);
  const shown = new Map<string, KeptTile>();
  const steps: TileStep[] = [];
  const firstSteps: TileStep[] = [];
  let bytes = 0;
  let working = 0;
  for (const rects of blocks) {
    const x = rects[0]!.x, y = rects[0]!.y, last = rects[rects.length - 1]!;
    const width = last.x + last.width - x, height = last.y + last.height - y;
    working = Math.max(working, width * height * VECTOR_BLOCK_BYTES_PER_PIXEL);
    if (!admit(bytes, working)) return null;
    const drawn = drawing.render(next, width, height, { x, y });
    const after = storeDrawn(bridge, layer, stageId, drawn, { x, y, width, height }, rects);
    const live = new Map(base?.shown);
    const unread = rects.filter(rect => !live.has(tileKey(rect)));
    if (unread.length > 0) {
      for (const tile of bridge.captureDrawableTiles(layer.id, 'layer', layer.id, unread, { preferHalfFloat: true })) live.set(tileKey(tile), keepTile(tile));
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
  if (blocks.length > 0 && !admit(bytes, working)) return null;
  return { content: next, steps, firstSteps, shown, box, bytes: tileBytes(steps, shown.values()) };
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
