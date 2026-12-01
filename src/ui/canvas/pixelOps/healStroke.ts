import {
  pruneIdenticalRawTextureTilePairs,
  rawTextureTilesByteLength,
  type RawTextureTileSnapshot,
} from '@/engine/gl/rawTextureTileSnapshot';
import { regionTileRects, type PixelRegionRect, type RegionTileDiff } from './regionTileHistory';

export interface HealPoint { x: number; y: number; }

export function healStrokeTileRects(rect: PixelRegionRect, width: number, height: number) {
  // Each dab captures tiles twice while the pointer is down. A finer fixed
  // grid limits those readbacks and gives overlapping dabs the same tile keys.
  return regionTileRects(rect, width, height, 64);
}

/** Carries distance across pointer events so input frequency cannot change dab density. */
export class HealStrokeSpacing {
  private point: HealPoint;
  private remaining: number;
  readonly spacing: number;

  constructor(start: HealPoint, diameter: number) {
    this.point = { ...start };
    this.spacing = Math.max(1, diameter * 0.2);
    this.remaining = this.spacing;
  }

  extend(end: HealPoint, dab: (point: HealPoint) => void): void {
    let from = this.point;
    let distance = Math.hypot(end.x - from.x, end.y - from.y);
    while (distance >= this.remaining) {
      const t = this.remaining / distance;
      from = { x: from.x + (end.x - from.x) * t, y: from.y + (end.y - from.y) * t };
      dab(from);
      distance = Math.hypot(end.x - from.x, end.y - from.y);
      this.remaining = this.spacing;
    }
    this.remaining -= distance;
    this.point = { ...end };
  }
}

/** Retains the first before and latest after of each overlapping tile, once per gesture. */
export class HealStrokeTiles {
  private readonly tiles = new Map<string, { before: RawTextureTileSnapshot; after: RawTextureTileSnapshot }>();

  append(diff: RegionTileDiff): void {
    diff.before.forEach((before, index) => {
      const after = diff.after[index];
      if (!after) throw new Error('Healing tile pair is incomplete.');
      const key = `${before.x},${before.y}`;
      this.tiles.set(key, { before: this.tiles.get(key)?.before ?? before, after });
    });
  }

  diff(): RegionTileDiff {
    const pairs = [...this.tiles.values()];
    const { before, after } = pruneIdenticalRawTextureTilePairs(pairs.map((pair) => pair.before), pairs.map((pair) => pair.after));
    return { before, after, bytes: rawTextureTilesByteLength(before) + rawTextureTilesByteLength(after) };
  }
}
