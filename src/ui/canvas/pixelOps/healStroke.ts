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

/** One dab, stopping wherever the page may draw before it goes on. `stopped`: the layer can no longer be healed. */
export type HealDab = Generator<void, 'done' | 'refused' | 'stopped'>;

/** Heals a released stroke as a whole, with the dabs still `waiting` to be done; null (or resolving false) leaves it to dabs. */
export type HealAgain = (signal: AbortSignal, waiting: readonly HealPoint[]) => Promise<boolean | void> | null;

/** Each dab reads the previous dab's live pixels. Yield between them so input and painting can run. */
export class HealStrokeDabs {
  private points: HealPoint[] = [];
  private next = 0;
  private started = false;
  /** A large dab that is still under way: it is done in several tasks. */
  private current: HealDab | null = null;
  private currentIsPress = false;
  private closed = false;
  private complete: (() => void) | null = null;
  private again: HealAgain | null = null;
  /** Set while `again` works on the released stroke. */
  private working: AbortController | null = null;
  /** Waiting dabs held while `again` decides whether to take over the stroke. */
  private saved: HealPoint[] = [];
  private takenOver = false;

  constructor(
    private readonly apply: (point: HealPoint) => HealDab | void,
    private readonly rollback: () => void,
    private readonly post = postHealDab,
  ) {}

  /** True until the first dab after the press, which is applied at once, has been followed by another. */
  get first(): boolean { return !this.started; }

  get pending(): boolean {
    return this.current !== null || this.next < this.points.length;
  }

  /** Starts the dab under the press at once and returns how it ended, or null when the rest of it follows in later tasks. */
  press(dab: HealDab): 'done' | 'refused' | 'stopped' | null {
    const step = dab.next();
    if (step.done) return step.value;
    this.current = dab;
    this.currentIsPress = true;
    this.post(this.run);
    return null;
  }

  append(point: HealPoint): void {
    if (this.closed || this.complete) return;
    this.started = true;
    this.points.push(point);
    if (this.points.length === 1 && !this.current) this.post(this.run);
  }

  /**
   * `again` may go over the stroke once more before it is published. It is asked as soon as no dab is under way: a quick
   * stroke is far ahead of its dabs, and those it takes over are never done. If it fails, the whole stroke is taken
   * back. Whoever cannot wait for it gets what it has shown by the time it returns.
   */
  release(complete: () => void, again?: HealAgain): void {
    if (this.closed || this.complete) return;
    this.complete = complete;
    this.again = again ?? null;
    if (!this.current) this.finish();
  }

  /** Called once `again` has drawn a replacement (e.g. a scratch draft), so `settleSync` will not replay waiting dabs on top. */
  tookOver(): void {
    this.takenOver = true;
    this.saved = [];
  }

  /** History and a new press must see the previous released gesture settled first. */
  settleSync(): void {
    if (!this.complete) return;
    while (this.current) this.advance();
    if (!this.closed && this.again) this.finish();
    if (!this.closed && this.working) {
      const waiting = this.saved;
      this.working.abort();
      this.working = null;
      this.saved = [];
      if (waiting.length) {
        this.points = waiting;
        this.next = 0;
      }
    }
    while (this.pending) this.advance();
    if (!this.closed) this.publish();
  }

  cancel(): void {
    this.closed = true;
    this.working?.abort();
    this.working = null;
    this.saved = [];
    this.takenOver = false;
    this.again = null;
    this.points = [];
    this.next = 0;
    this.current = null;
    this.complete = null;
  }

  private advance(): void {
    try {
      if (!this.current) {
        this.currentIsPress = false;
        this.current = this.apply(this.points[this.next++]!) ?? null;
        if (!this.current) return;
      }
      const step = this.current.next();
      if (!step.done || this.closed) return;
      this.current = null;
      if (this.currentIsPress && step.value === 'stopped') {
        this.cancel();
        this.rollback();
      }
    } catch (error) {
      this.cancel();
      this.rollback();
      throw error;
    }
  }

  private readonly run = () => {
    if (!this.pending) return;
    this.advance();
    if (this.closed) return;
    if (!this.current) this.finish();
    if (this.pending) this.post(this.run);
  };

  /** No dab is under way: publishes a released stroke, or leaves it to `again` or to the dabs still waiting. */
  private finish(): void {
    const { again } = this;
    if (this.complete && again) {
      this.again = null;
      this.takenOver = false;
      const working = new AbortController();
      const work = again(working.signal, this.points.slice(this.next));
      if (work) { this.goOver(work, working); return; }
    }
    if (this.pending) return;
    if (this.complete) { this.publish(); return; }
    this.points = [];
    this.next = 0;
  }

  private goOver(work: Promise<boolean | void>, working: AbortController): void {
    this.saved = this.takenOver ? [] : this.points.slice(this.next);
    this.points = [];
    this.next = 0;
    this.working = working;
    work.then((handled) => {
      if (working.signal.aborted) return;
      const waiting = this.saved;
      this.working = null;
      this.saved = [];
      if (handled === false) {
        this.points = waiting;
        this.next = 0;
        if (this.pending) this.post(this.run);
        else this.publish();
        return;
      }
      this.publish();
    }, () => {
      if (working.signal.aborted) return;
      this.cancel();
      this.rollback();
    });
  }

  private publish(): void {
    const complete = this.complete;
    this.cancel();
    complete?.();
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
