import type { ReadbackPixels } from './CompositorReadback';
import type { Texture } from './gl/texture';

interface Extent { readonly w: number; readonly h: number }
interface Rect extends Extent { readonly x: number; readonly y: number }
interface Patch extends Rect { readonly stamp: string; readonly values: Uint8Array }
/** A texture's opacity (its red channel for a mask), and a stamp that changes with its pixels. */
export interface CoverageSource { readonly texture: Texture; readonly stamp: string; readonly mask: boolean }
export type ReadCoverageRegion = (texture: Texture, size: Extent, rect: Rect, mask: boolean) => ReadbackPixels | null;

/** Pixels read beyond the ones asked for: the pointer's next moves are then answered without the GPU. */
const MARGIN = 48;

/** The patch of each texture last read under the pointer. A read waits for the GPU, and with thirty layers a move would wait thirty times. */
export class CoveragePatches {
  private readonly patches = new WeakMap<Texture, Patch>();

  constructor(private readonly read: ReadCoverageRegion) {}

  private patch({ texture, stamp, mask }: CoverageSource, size: Extent, rect: Rect): Patch | null {
    const known = this.patches.get(texture);
    if (known?.stamp === stamp && rect.x >= known.x && rect.y >= known.y
      && rect.x + rect.w <= known.x + known.w && rect.y + rect.h <= known.y + known.h) return known;
    const x = Math.max(0, rect.x - MARGIN), y = Math.max(0, rect.y - MARGIN);
    const area = { x, y, w: Math.min(size.w, rect.x + rect.w + MARGIN) - x, h: Math.min(size.h, rect.y + rect.h + MARGIN) - y };
    const pixels = this.read(texture, size, area, mask);
    if (!pixels) return null;
    const values = new Uint8Array(area.w * area.h);
    for (let at = 0; at < values.length; at += 1) values[at] = pixels.data[at * 4 + (mask ? 0 : 3)]!;
    const patch = { ...area, stamp, values };
    this.patches.set(texture, patch);
    return patch;
  }

  /** The strongest product of the sources at any one pixel within `reach` of `point`, 0 to 1; null when one cannot be read. */
  strongestNear(sources: readonly CoverageSource[], size: Extent, point: { readonly x: number; readonly y: number }, reach: number): number | null {
    const x = Math.max(0, Math.min(size.w - 1, Math.floor(point.x - reach))), y = Math.max(0, Math.min(size.h - 1, Math.floor(point.y - reach)));
    const rect = { x, y, w: Math.max(1, Math.min(size.w, Math.ceil(point.x + reach)) - x), h: Math.max(1, Math.min(size.h, Math.ceil(point.y + reach)) - y) };
    const patches: Patch[] = [];
    for (const source of sources) {
      const patch = this.patch(source, size, rect);
      if (!patch) return null;
      patches.push(patch);
    }
    let strongest = 0;
    for (let row = rect.y; row < rect.y + rect.h; row += 1) {
      for (let column = rect.x; column < rect.x + rect.w; column += 1) {
        let value = 1;
        for (const patch of patches) value *= patch.values[(row - patch.y) * patch.w + column - patch.x]! / 255;
        if (value > strongest) strongest = value;
      }
    }
    return strongest;
  }
}
