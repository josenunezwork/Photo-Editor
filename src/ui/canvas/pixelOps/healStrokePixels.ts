import type { ReadbackPixels } from '@/engine/Compositor';
import type { Layer } from '@/model/Layer';
import { canvasRows } from './coverage';
import type { PixelRegionRect } from './regionTileHistory';

/** Edge of one cached square of layer pixels. A dab step exposes at most one new strip of these. */
const TILE = 128;
/** 16 MiB of sRGB bytes. Dropped tiles are simply read again, so the bound costs speed only. */
const MAX_TILES = 256;

/**
 * The target layer's sRGB pixels as one Healing gesture sees them.
 *
 * Each dab reads its target, its source and (Spot Healing) a wide search area
 * from the layer, and each of those reads stalls on the GPU. Consecutive dabs
 * overlap almost completely, so this keeps what was read for the life of the
 * gesture and reads only the strip a dab newly reaches.
 *
 * It stays exact because the only writer during a gesture is the dab itself:
 * `write` must be called with the bytes of every upload whose readback was
 * checked, and with nothing else. Never fill it from unverified pixels, and
 * never keep one across gestures.
 */
export class HealStrokePixels {
  private readonly tiles = new Map<number, Uint8Array>();
  private readonly columns: number;

  constructor(
    private readonly width: number,
    private readonly height: number,
    private readonly readLayer: (rect: PixelRegionRect) => ReadbackPixels | null,
    /** Set when what a crop cut away of the layer is not to be healed from. */
    private readonly shownOn?: { readonly layer: Layer; readonly canvas: { readonly width: number; readonly height: number } },
  ) {
    this.columns = Math.ceil(width / TILE);
  }

  /**
   * Tightly packed copy of `rect`, see-through where the canvas ends, or `null` when it leaves the layer or the layer
   * cannot be read.
   */
  read(rect: PixelRegionRect): ReadbackPixels | null {
    const pixels = this.stored(rect);
    if (pixels) this.eachHidden(rect, (from, to) => { for (let at = from; at < to; at += 4) pixels.data[at + 3] = 0; });
    return pixels;
  }

  /** `data` for `rect` with the pixels the canvas does not show as the layer holds them, so that an upload keeps them. */
  keepHidden(rect: PixelRegionRect, data: Uint8Array): Uint8Array {
    let kept = data;
    let stored: Uint8Array | undefined;
    this.eachHidden(rect, (from, to) => {
      if (!stored) {
        stored = this.stored(rect)?.data;
        if (!stored) throw new Error('The cut-away part of the photo could not be read.');
        kept = data.slice();
      }
      kept.set(stored.subarray(from, to), from);
    });
    return kept;
  }

  /** The byte ranges of `rect` that the canvas does not show. */
  private eachHidden(rect: PixelRegionRect, visit: (from: number, to: number) => void): void {
    const rows = this.shownOn && canvasRows(this.shownOn.layer, rect, this.shownOn.canvas);
    if (!rows) return;
    for (let y = 0; y < rect.h; y += 1) {
      const row = y * rect.w;
      if (rows[y * 2]! > 0) visit(row * 4, (row + rows[y * 2]!) * 4);
      if (rows[y * 2 + 1]! < rect.w) visit((row + rows[y * 2 + 1]!) * 4, (row + rect.w) * 4);
    }
  }

  private stored(rect: PixelRegionRect): ReadbackPixels | null {
    const { x, y, w, h } = rect;
    if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(w) || !Number.isInteger(h)
      || x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > this.width || y + h > this.height) return null;
    const tx0 = Math.floor(x / TILE);
    const ty0 = Math.floor(y / TILE);
    const tx1 = Math.floor((x + w - 1) / TILE);
    const ty1 = Math.floor((y + h - 1) / TILE);
    if (!this.load(tx0, ty0, tx1, ty1)) return null;
    const data = new Uint8Array(w * h * 4);
    this.eachOverlap(rect, tx0, ty0, tx1, ty1, (tile, tileOffset, rectOffset, bytes) => {
      data.set(tile.subarray(tileOffset, tileOffset + bytes), rectOffset);
    });
    return { width: w, height: h, data };
  }

  /** Records a checked upload of `data` (tightly packed `rect`) so the next dab sees this one. */
  write(rect: PixelRegionRect, data: Uint8Array): void {
    if (!Number.isInteger(rect.x) || !Number.isInteger(rect.y) || !Number.isInteger(rect.w) || !Number.isInteger(rect.h)
      || data.length !== rect.w * rect.h * 4) {
      // Not a rectangle this cache can place: forget everything rather than serve stale pixels.
      this.tiles.clear();
      return;
    }
    const tx0 = Math.floor(rect.x / TILE);
    const ty0 = Math.floor(rect.y / TILE);
    const tx1 = Math.floor((rect.x + rect.w - 1) / TILE);
    const ty1 = Math.floor((rect.y + rect.h - 1) / TILE);
    // A tile that is not held is left alone: its next read comes from the layer.
    this.eachOverlap(rect, tx0, ty0, tx1, ty1, (tile, tileOffset, rectOffset, bytes) => {
      tile.set(data.subarray(rectOffset, rectOffset + bytes), tileOffset);
    });
  }

  /** Drops every held tile `rect` reaches, so the next read of it comes from the source again. */
  forget(rect: PixelRegionRect): void {
    if (rect.w <= 0 || rect.h <= 0) return;
    const tx0 = Math.max(0, Math.floor(rect.x / TILE));
    const ty0 = Math.max(0, Math.floor(rect.y / TILE));
    const tx1 = Math.min(this.columns - 1, Math.floor((rect.x + rect.w - 1) / TILE));
    const ty1 = Math.min(Math.ceil(this.height / TILE) - 1, Math.floor((rect.y + rect.h - 1) / TILE));
    for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) this.tiles.delete(ty * this.columns + tx);
  }

  /** One layer read covering every missing tile of the range. */
  private load(tx0: number, ty0: number, tx1: number, ty1: number): boolean {
    let left = Infinity;
    let top = Infinity;
    let right = -1;
    let bottom = -1;
    for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) {
      if (this.tiles.has(ty * this.columns + tx)) continue;
      left = Math.min(left, tx);
      top = Math.min(top, ty);
      right = Math.max(right, tx);
      bottom = Math.max(bottom, ty);
    }
    if (right < 0) return true;
    const x = left * TILE;
    const y = top * TILE;
    const w = Math.min(this.width, (right + 1) * TILE) - x;
    const h = Math.min(this.height, (bottom + 1) * TILE) - y;
    const pixels = this.readLayer({ x, y, w, h });
    if (!pixels || pixels.width !== w || pixels.height !== h) return false;
    for (let ty = top; ty <= bottom; ty++) for (let tx = left; tx <= right; tx++) {
      const key = ty * this.columns + tx;
      // A held tile inside the box may carry dabs the read also shows; keep the held one.
      if (this.tiles.has(key)) continue;
      const tileWidth = Math.min(TILE, this.width - tx * TILE);
      const tileHeight = Math.min(TILE, this.height - ty * TILE);
      const tile = new Uint8Array(tileWidth * tileHeight * 4);
      for (let row = 0; row < tileHeight; row++) {
        const from = ((ty * TILE - y + row) * w + tx * TILE - x) * 4;
        tile.set(pixels.data.subarray(from, from + tileWidth * 4), row * tileWidth * 4);
      }
      this.tiles.set(key, tile);
    }
    // Oldest first; the tiles of the range being served are never the ones dropped.
    for (const key of this.tiles.keys()) {
      if (this.tiles.size <= MAX_TILES) break;
      const tx = key % this.columns;
      const ty = (key - tx) / this.columns;
      if (tx < tx0 || tx > tx1 || ty < ty0 || ty > ty1) this.tiles.delete(key);
    }
    return true;
  }

  private eachOverlap(
    rect: PixelRegionRect,
    tx0: number,
    ty0: number,
    tx1: number,
    ty1: number,
    visit: (tile: Uint8Array, tileOffset: number, rectOffset: number, bytes: number) => void,
  ): void {
    for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) {
      const tile = this.tiles.get(ty * this.columns + tx);
      if (!tile) continue;
      const tileX = tx * TILE;
      const tileY = ty * TILE;
      const tileWidth = Math.min(TILE, this.width - tileX);
      const x0 = Math.max(rect.x, tileX);
      const x1 = Math.min(rect.x + rect.w, tileX + tileWidth);
      const y0 = Math.max(rect.y, tileY);
      const y1 = Math.min(rect.y + rect.h, tileY + Math.min(TILE, this.height - tileY));
      if (x0 >= x1) continue;
      const bytes = (x1 - x0) * 4;
      for (let row = y0; row < y1; row++) {
        visit(tile, ((row - tileY) * tileWidth + x0 - tileX) * 4, ((row - rect.y) * rect.w + x0 - rect.x) * 4, bytes);
      }
    }
  }
}
