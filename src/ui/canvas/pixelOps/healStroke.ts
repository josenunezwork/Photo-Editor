import {
  pruneIdenticalRawTextureTilePairs,
  rawTextureTilesByteLength,
  type RawTextureTileSnapshot,
} from '@/engine/gl/rasterTileRects';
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

  /** The last pointer position taken in, which may lie past the last dab. */
  get last(): HealPoint { return this.point; }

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

function postHealDab(run: () => void): void {
  if (typeof MessageChannel === 'undefined') {
    setTimeout(run, 0);
    return;
  }
  const channel = new MessageChannel();
  channel.port1.onmessage = () => {
    channel.port1.close();
    channel.port2.close();
    run();
  };
  channel.port2.postMessage(null);
}

/** Each dab reads the previous dab's live pixels. Yield between them so input and painting can run. */
export class HealStrokeDabs {
  private points: HealPoint[] = [];
  private next = 0;
  private started = false;
  private closed = false;
  private complete: (() => void) | null = null;

  constructor(
    private readonly apply: (point: HealPoint) => void,
    private readonly rollback: () => void,
    private readonly post = postHealDab,
  ) {}

  /** True until the first dab after the press, which is applied at once, has been followed by another. */
  get first(): boolean { return !this.started; }

  get pending(): boolean {
    return this.next < this.points.length;
  }

  append(point: HealPoint): void {
    if (this.closed || this.complete) return;
    this.started = true;
    this.points.push(point);
    if (this.points.length === 1) this.post(this.run);
  }

  release(complete: () => void): void {
    if (this.closed || this.complete) return;
    this.complete = complete;
    if (!this.pending) this.finish();
  }

  /** History and a new press must see the previous released gesture settled first. */
  settleSync(): void {
    if (!this.complete) return;
    while (this.pending) this.applyNext();
    this.finish();
  }

  cancel(): void {
    this.closed = true;
    this.points = [];
    this.next = 0;
    this.complete = null;
  }

  private applyNext(): void {
    try {
      this.apply(this.points[this.next++]!);
    } catch (error) {
      this.cancel();
      this.rollback();
      throw error;
    }
  }

  private readonly run = () => {
    if (!this.pending) return;
    this.applyNext();
    if (this.pending) this.post(this.run);
    else this.finish();
  };

  private finish(): void {
    const complete = this.complete;
    if (complete) {
      this.cancel();
      complete();
    } else {
      this.points = [];
      this.next = 0;
    }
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

  /**
   * Before tiles for the next dab. A tile this gesture already changed is still
   * exactly its latest after (nothing else writes the layer while the gesture
   * is open), so only tiles the gesture has not changed yet are captured.
   */
  before(
    rects: readonly { x: number; y: number; width: number; height: number }[],
    capture: (rects: readonly { x: number; y: number; width: number; height: number }[]) => RawTextureTileSnapshot[],
  ): RawTextureTileSnapshot[] {
    const known = rects.map((rect) => {
      const after = this.tiles.get(`${rect.x},${rect.y}`)?.after;
      return after && after.width === rect.width && after.height === rect.height ? after : null;
    });
    const missing = rects.filter((_, index) => !known[index]);
    const captured = missing.length ? capture(missing) : [];
    // A short capture is the caller's failure to report; never pad it with held tiles.
    if (captured.length !== missing.length) return [];
    let next = 0;
    return known.map((tile) => tile ?? captured[next++]!);
  }

  diff(): RegionTileDiff {
    const pairs = [...this.tiles.values()];
    const { before, after } = pruneIdenticalRawTextureTilePairs(pairs.map((pair) => pair.before), pairs.map((pair) => pair.after));
    return { before, after, bytes: rawTextureTilesByteLength(before) + rawTextureTilesByteLength(after) };
  }
}
