/**
 * Gesture-lifetime CPU cache of Clone's fixed GPU source, read in 256-pixel tiles.
 *
 * When Clone cannot paint on the GPU (an active selection or a quad layer), each pointer
 * frame re-samples the stroke's whole cumulative dirty rect from the source snapshot. Reading
 * that rect straight from the GPU is a synchronous `readPixels` stall that grows with the
 * stroke: a selection-clipped stroke at 15 MP spent most of its time there and dropped to
 * two frames a second. The source never changes during a gesture — `createRasterStrokeSource`
 * retains a private copy (Sample Merged) or the stroke's own backup, whose lazily copied
 * tiles are fixed once copied — so each tile is read once and every later frame copies it
 * from memory.
 *
 * Tiles sit on the same 256-pixel grid as the compositor's lazy backup, so reading a tile
 * copies exactly the backup tiles an uncached read of any pixel in it would have copied, in
 * the same frame. Regional readback samples each texel independently, so a pixel read as part
 * of a tile is the same byte as that pixel read as part of a larger rect: the assembled region
 * is byte-identical to a direct read.
 */
import type { ReadbackPixels } from '@/engine/CompositorReadback';

export const CLONE_SOURCE_TILE_SIZE = 256;

export interface CloneSourceRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CloneSourceRegionReader {
  readonly width: number;
  readonly height: number;
  readRegion: (rect: CloneSourceRect) => ReadbackPixels | null;
}

export interface CloneSourceTileCache {
  /** The integer `rect` (inside the source) as a packed RGBA8 buffer, or null when the source cannot be read. */
  readRegion: (rect: CloneSourceRect) => ReadbackPixels | null;
}

export function createCloneSourceTileCache(reader: CloneSourceRegionReader): CloneSourceTileCache {
  const size = CLONE_SOURCE_TILE_SIZE;
  const tilesX = Math.ceil(reader.width / size);
  const tiles = new Map<number, Uint8Array>();
  const tileWidth = (tx: number) => Math.min(size, reader.width - tx * size);

  const fill = (tx0: number, ty0: number, tx1: number, ty1: number): boolean => {
    let mx0 = Infinity;
    let my0 = Infinity;
    let mx1 = -1;
    let my1 = -1;
    for (let ty = ty0; ty <= ty1; ty += 1) {
      for (let tx = tx0; tx <= tx1; tx += 1) {
        if (tiles.has(ty * tilesX + tx)) continue;
        if (tx < mx0) mx0 = tx;
        if (ty < my0) my0 = ty;
        if (tx > mx1) mx1 = tx;
        if (ty > my1) my1 = ty;
      }
    }
    if (mx1 < 0) return true;

    // One readback for the missing tiles' bounding box: a stroke front usually adds a short
    // run of neighbours, and one GPU round trip beats several. Cached tiles inside the box
    // read back identical bytes and are kept as they are.
    const box = { x: mx0 * size, y: my0 * size, w: Math.min(reader.width, (mx1 + 1) * size) - mx0 * size, h: Math.min(reader.height, (my1 + 1) * size) - my0 * size };
    const pixels = reader.readRegion(box);
    if (!pixels || pixels.width !== box.w || pixels.height !== box.h) return false;

    for (let ty = my0; ty <= my1; ty += 1) {
      for (let tx = mx0; tx <= mx1; tx += 1) {
        const key = ty * tilesX + tx;
        if (tiles.has(key)) continue;
        const tw = tileWidth(tx);
        const th = Math.min(size, reader.height - ty * size);
        const tile = new Uint8Array(tw * th * 4);
        const left = (tx * size - box.x) * 4;
        for (let row = 0; row < th; row += 1) {
          const start = ((ty * size - box.y + row) * box.w) * 4 + left;
          tile.set(pixels.data.subarray(start, start + tw * 4), row * tw * 4);
        }
        tiles.set(key, tile);
      }
    }
    return true;
  };

  return {
    readRegion: (rect) => {
      const x0 = rect.x;
      const y0 = rect.y;
      const x1 = rect.x + rect.w;
      const y1 = rect.y + rect.h;
      if (!Number.isSafeInteger(x0) || !Number.isSafeInteger(y0) || !Number.isSafeInteger(rect.w) || !Number.isSafeInteger(rect.h)
        || rect.w <= 0 || rect.h <= 0 || x0 < 0 || y0 < 0 || x1 > reader.width || y1 > reader.height) {
        return reader.readRegion(rect);
      }
      const tx0 = Math.floor(x0 / size);
      const ty0 = Math.floor(y0 / size);
      const tx1 = Math.floor((x1 - 1) / size);
      const ty1 = Math.floor((y1 - 1) / size);
      if (!fill(tx0, ty0, tx1, ty1)) return null;

      const data = new Uint8Array(rect.w * rect.h * 4);
      for (let ty = ty0; ty <= ty1; ty += 1) {
        const tileY0 = ty * size;
        const rowStart = Math.max(y0, tileY0);
        const rowEnd = Math.min(y1, tileY0 + size);
        for (let tx = tx0; tx <= tx1; tx += 1) {
          const tile = tiles.get(ty * tilesX + tx);
          if (!tile) return null;
          const tw = tileWidth(tx);
          const tileX0 = tx * size;
          const colStart = Math.max(x0, tileX0);
          const colEnd = Math.min(x1, tileX0 + size);
          const span = (colEnd - colStart) * 4;
          for (let y = rowStart; y < rowEnd; y += 1) {
            const from = ((y - tileY0) * tw + (colStart - tileX0)) * 4;
            data.set(tile.subarray(from, from + span), ((y - y0) * rect.w + (colStart - x0)) * 4);
          }
        }
      }
      return { width: rect.w, height: rect.h, data };
    },
  };
}
