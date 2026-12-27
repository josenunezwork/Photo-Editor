import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { createSelectionFromNormalizedMask, selectionBoundsInWindow, type Selection } from '@/model/Selection';

import {
  clearPendingStrokeBounds, isTiledStrokeCoverageReader, strokeCoverageSource, strokePendingDirtyRect, type BrushStroke, type StrokeDirtyRect,
} from './brush';
import { mendRingAmount, traceMend, type MendGuide } from './cutoutMendEdge';
import { composeQuickMaskValue } from './quickMaskStroke';

/** The size of the brush's own coverage tiles, so one coverage tile always lies in one tile here. */
const TILE = 256;
/** What the steps of one mend may hold for Undo. The oldest go first; the newest always stays. */
const STEP_BYTES = 256 * 1024 * 1024;

interface MendStep {
  readonly id: number;
  /** The other side of each changed tile: before the step while it is done, after it while it is undone. */
  readonly tiles: Map<number, Float32Array>;
}

/** What is known to be doubtful about a cut-out before a person has looked at it. */
export type CutoutDoubt =
  | { readonly kind: 'parts'; readonly count: number }
  | { readonly kind: 'several' | 'nothing' | 'all' | 'little' | 'edge' | 'unsure' };

/** Doubts that need an answer on the photo. The rest are worth a look, but the cut-out may well be right. */
export function doubtNeedsMending(doubt: CutoutDoubt | null): boolean {
  return doubt !== null && doubt.kind !== 'edge' && doubt.kind !== 'unsure';
}

const ALMOST_ALL = 0.95;
const ALMOST_NOTHING = 0.005;
/** A part smaller than this share of the largest one is a speck, not a second thing to choose. */
const SPECK = 0.005;
/**
 * A clicked thing with its inside is all that was found there when it covers this share of it: a click may miss a strip
 * of the thing's own edge, while a box behind it or a plate under it is more than that.
 */
const SAME_THING = 0.9;
/** What was found there is a mere piece of the clicked thing below this share of it. Above, the click took in too much. */
const MOST_OF_THING = 0.5;
/**
 * The share of a piece that must have the thing on three sides of it to belong to it, a rim or the wax in a jar (0.44 and
 * more; a box behind it, a plate or its shade 0.3 and less), and how far the seam between the two is filled, in pixels.
 */
const INSIDE = 0.4, SEAM = 4;
/** Share of a cleared opening's area that the earlier cut-out must fill to count as a filled hole rather than a 1-px edge mismatch inside a coarse grid cell. */
const HOLE_FILLED = 0.4;
/** A side of the photo is touched once this much of it is kept; a stray pixel there says nothing. */
const TOUCHED_SIDE = 0.01;
/** How near a side counts as touching it: the finder often stops a few pixels short of the end of the photo. */
const NEAR_SIDE = 0.006;

/**
 * The pixels in each separate part of a cut-out, joined over corners as `labelComponents` joins them. It goes by runs
 * along a row: a label for each pixel took ten times as long on 24 megapixels, while the page stood still.
 */
function partSizes(data: Float32Array, width: number, { x, y, w, h }: NonNullable<Selection['bounds']>): number[] {
  const joinedTo: number[] = [], sizes: number[] = [];
  const partOf = (run: number): number => {
    while (joinedTo[run] !== run) run = joinedTo[run] = joinedTo[joinedTo[run]!]!;
    return run;
  };
  /** Three numbers for each run of the row above: its first column, its last, and which run it is. */
  let above: number[] = [];
  for (let row = 0; row < h; row += 1) {
    const at = (y + row) * width + x, runs: number[] = [];
    let near = 0;
    for (let column = 0; column < w; column += 1) {
      if (data[at + column]! <= 0) continue;
      const from = column, run = sizes.length;
      while (column + 1 < w && data[at + column + 1]! > 0) column += 1;
      joinedTo.push(run);
      sizes.push(column - from + 1);
      while (near < above.length && above[near + 1]! < from - 1) near += 3;
      for (let touching = near; touching < above.length && above[touching]! <= column + 1; touching += 3) {
        const part = partOf(above[touching + 2]!), own = partOf(run);
        if (part === own) continue;
        joinedTo[own] = part;
        sizes[part]! += sizes[own]!;
      }
      runs.push(from, column, run);
    }
    above = runs;
  }
  return sizes.filter((_, run) => joinedTo[run] === run);
}

/** Above 4 MP, doubt checks run on a strided grid (~1500 px long side) so 24 MP masks never stall the main thread. */
const DOUBT_EXACT_MAX_PIXELS = 4_000_000;

/** Reads a found cut-out for what the app can tell is doubtful, most serious first. `unsure` is the finder's own word on it. */
export function cutoutDoubt({ bounds, data, height, width }: Selection, unsure: boolean): CutoutDoubt | null {
  if (!bounds) return { kind: 'nothing' };
  if (width * height > DOUBT_EXACT_MAX_PIXELS) {
    const stride = Math.max(2, Math.ceil(Math.max(width, height) / 1500));
    const sw = Math.max(1, Math.ceil(width / stride)), sh = Math.max(1, Math.ceil(height / stride));
    const small = new Float32Array(sw * sh);
    let minX = sw, minY = sh, maxX = -1, maxY = -1;
    for (let sy = 0; sy < sh; sy += 1) {
      const srcRow = Math.min(height - 1, sy * stride) * width;
      const dstRow = sy * sw;
      for (let sx = 0; sx < sw; sx += 1) {
        const v = data[srcRow + Math.min(width - 1, sx * stride)]!;
        small[dstRow + sx] = v;
        if (v > 0) {
          if (sx < minX) minX = sx;
          if (sx > maxX) maxX = sx;
          if (sy < minY) minY = sy;
          maxY = sy;
        }
      }
    }
    const smallBounds = maxX < 0 ? null : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
    return cutoutDoubt({ id: '', width: sw, height: sh, data: small, feather: 0, bounds: smallBounds }, unsure);
  }
  const { x, y, w, h } = bounds;
  let kept = 0;
  for (let row = 0; row < h; row += 1) {
    const from = (y + row) * width + x, end = from + w;
    for (let i = from; i < end; i += 1) kept += data[i]!;
  }
  const share = kept / (width * height);
  if (share > ALMOST_ALL) return { kind: 'all' };
  const parts = partSizes(data, width, bounds);
  const largest = parts.reduce((most, pixels) => Math.max(most, pixels), 0);
  const count = parts.filter((pixels) => pixels > largest * SPECK).length;
  if (count > 1) return { kind: 'parts', count };
  if (share < ALMOST_NOTHING) return { kind: 'little' };
  const inX = Math.min(width - 1, Math.round(width * NEAR_SIDE)), inY = Math.min(height - 1, Math.round(height * NEAR_SIDE));
  let left = 0, right = 0, top = 0, bottom = 0;
  for (let row = 0; row < height; row += 1) {
    if (data[row * width + inX]! >= 0.5) left += 1;
    if (data[row * width + width - 1 - inX]! >= 0.5) right += 1;
  }
  for (let column = 0; column < width; column += 1) {
    if (data[inY * width + column]! >= 0.5) top += 1;
    if (data[(height - 1 - inY) * width + column]! >= 0.5) bottom += 1;
  }
  if (Math.max(left, right) > height * TOUCHED_SIDE || Math.max(top, bottom) > width * TOUCHED_SIDE) return { kind: 'edge' };
  return unsure ? { kind: 'unsure' } : null;
}

/** The connected area of `plane` around `(x, y)`, corners included, as `labelComponents` joins them. */
function areaAround(plane: Float32Array, width: number, height: number, x: number, y: number): { marks: Uint8Array; rect: StrokeDirtyRect } {
  const marks = new Uint8Array(width * height);
  const stack = [y * width + x];
  let x0 = x, x1 = x, y0 = y, y1 = y;
  while (stack.length > 0) {
    const at = stack.pop()!;
    if (marks[at] || plane[at]! <= 0) continue;
    const row = Math.floor(at / width), start = row * width;
    let from = at, to = at;
    while (from > start && plane[from - 1]! > 0 && !marks[from - 1]) from -= 1;
    while (to < start + width - 1 && plane[to + 1]! > 0 && !marks[to + 1]) to += 1;
    marks.fill(1, from, to + 1);
    x0 = Math.min(x0, from - start); x1 = Math.max(x1, to - start); y0 = Math.min(y0, row); y1 = Math.max(y1, row);
    for (const next of [row - 1, row + 1]) {
      if (next < 0 || next >= height) continue;
      const last = Math.min(width - 1, to - start + 1);
      let inRun = false;
      for (let column = Math.max(0, from - start - 1); column <= last; column += 1) {
        const index = next * width + column;
        const open = plane[index]! > 0 && !marks[index];
        if (open && !inRun) stack.push(index);
        inRun = open;
      }
    }
  }
  return { marks, rect: { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 } };
}

interface HoleGrid { readonly width: number; readonly height: number; readonly data: Uint8Array }

/**
 * `thing` with what it holds of the part found there: the wax in a jar or the coffee in a mug may look like something
 * else to a click, but was found with it and lies inside it. A plate under it, a box behind it, or a background opening
 * explicitly cleared in `holes` (wood seen through a handle) does not.
 */
function withItsInside(thing: Uint8Array, plane: Float32Array, { marks, rect: { h, w, x, y } }: ReturnType<typeof areaAround>, width: number, height: number, holes?: HoleGrid | null): Uint8Array {
  const rest = new Uint8Array(w * h), sides = new Uint8Array(w * h), place = (at: number) => (y + Math.floor(at / w)) * width + x + at % w;
  for (let at = 0; at < rest.length; at += 1) { const index = place(at); if (marks[index] && thing[index]! < 128) rest[at] = 1; }
  // How many of the four ways from a pixel lead to the thing.
  for (const [lines, length, line, step] of [[h, w, w, 1], [w, h, 1, w]] as const) {
    for (let k = 0; k < lines; k += 1) for (const way of [step, -step]) {
      let met = false;
      for (let n = 0, at = k * line + (way > 0 ? 0 : (length - 1) * step); n < length; n += 1, at += way) {
        if (rest[at]) sides[at] = sides[at]! + Number(met); else if (thing[place(at)]! >= 128) met = true;
      }
    }
  }
  const { components, labels } = labelComponents(rest, w, h, 4), held = new Uint32Array(components.length + 1), opened = new Uint32Array(components.length + 1);
  for (let at = 0; at < rest.length; at += 1) {
    const label = labels[at]!;
    if (!label) continue;
    if (sides[at]! >= 3) held[label]! += 1;
    if (holes) {
      const gx = Math.min(holes.width - 1, Math.floor((x + at % w + 0.5) * holes.width / width));
      const gy = Math.min(holes.height - 1, Math.floor((y + Math.floor(at / w) + 0.5) * holes.height / height));
      if (holes.data[gy * holes.width + gx]) opened[label]! += 1;
    }
  }
  const inside = components.map(({ id, pixels }) => held[id]! >= pixels * INSIDE && opened[id]! < pixels * 0.25);
  if (!inside.includes(true)) return thing;
  const out = thing.slice(), take = (index: number) => { if (marks[index]) out[index] = Math.max(out[index]!, Math.round(plane[index]! * 255)); };
  for (let at = 0; at < rest.length; at += 1) {
    if (!labels[at] || !inside[labels[at]! - 1]) continue;
    take(place(at));
    const column = at % w, row = Math.floor(at / w);
    // Its last pixels and those of the thing are soft, which would leave a line between the two.
    if (column > 0 && !rest[at - 1]) for (let k = 1; k <= Math.min(SEAM, column); k += 1) take(place(at - k));
    if (column < w - 1 && !rest[at + 1]) for (let k = 1; k <= Math.min(SEAM, w - 1 - column); k += 1) take(place(at + k));
    if (row > 0 && !rest[at - w]) for (let k = 1; k <= Math.min(SEAM, row); k += 1) take(place(at - k * w));
    if (row < h - 1 && !rest[at + w]) for (let k = 1; k <= Math.min(SEAM, h - 1 - row); k += 1) take(place(at + k * w));
  }
  return out;
}

/**
 * A cut-out while a person mends it: how much of each pixel is kept, with its own steps for Undo. It belongs to the
 * open panel and never touches the document; `toSelection` hands the result to the one command that keeps it.
 */
export class CutoutMend {
  /** What is kept now, a stroke in progress included. */
  readonly data: Float32Array;
  private done: MendStep[] = [];
  private undone: MendStep[] = [];
  private open: Map<number, Float32Array> | null = null;
  private dirty: StrokeDirtyRect | null = null;
  /** The stroke in progress that follows edges, for the last look on release. */
  private traced: { readonly stroke: BrushStroke; readonly keeps: boolean; readonly guide: MendGuide; readonly rect: StrokeDirtyRect } | null = null;
  private nextStep = 1;
  /** The thing clicked last, what comes along with the next click on it, and the state that click left. */
  private clicked: { readonly mark: number; readonly thing: Uint8Array; readonly more: Uint8Array | null } | null = null;
  /** The state the oldest step still held began from. */
  private floor = 0;
  private version = 0;
  private readonly listeners = new Set<() => void>();

  constructor(readonly width: number, readonly height: number, readonly found: Selection | null) {
    this.data = found ? found.data.slice() : new Float32Array(width * height);
  }

  // ── Steps ─────────────────────────────────────────────────────────────────

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  readonly getVersion = (): number => this.version;

  /** Names the state the steps are at: 0 as it was found, otherwise its newest step. */
  get mark(): number { return this.done.at(-1)?.id ?? this.floor; }

  get canUndo(): boolean { return this.done.length > 0; }

  get canRedo(): boolean { return this.undone.length > 0; }

  undo(): number | null { return this.step(this.done, this.undone); }

  redo(): number | null { return this.step(this.undone, this.done); }

  /** The step Redo brings back next. */
  get nextRedo(): number | null { return this.undone.at(-1)?.id ?? null; }

  private step(from: MendStep[], to: MendStep[]): number | null {
    this.cancel();
    const step = from.pop();
    if (!step) return null;
    this.swap(step.tiles);
    to.push(step);
    this.changed();
    return step.id;
  }

  /** Takes the steps made since `mark` was read back again. */
  returnTo(mark: number): void {
    this.cancel();
    while (this.canUndo && this.mark > mark) this.undo();
  }

  /** Drops what has been painted since the last `commit`. */
  cancel(): void {
    this.traced = null;
    if (!this.open) return;
    const tiles = this.open;
    this.open = null;
    this.swap(tiles);
    this.changed();
  }

  /** Makes what has been painted since the last `commit` one step; a stroke that changed nothing is none. */
  commit(): void {
    if (this.traced) this.trace(this.traced.rect, true);
    this.traced = null;
    const tiles = this.open;
    this.open = null;
    if (!tiles) return;
    for (const [key, before] of tiles) if (!this.tileDiffers(key, before)) tiles.delete(key);
    if (tiles.size === 0) return;
    this.done.push({ id: this.nextStep, tiles });
    this.nextStep += 1;
    this.undone = [];
    let bytes = this.done.reduce((sum, step) => sum + step.tiles.size * TILE * TILE * 4, 0);
    while (bytes > STEP_BYTES && this.done.length > 1) {
      const oldest = this.done.shift()!;
      this.floor = oldest.id;
      bytes -= oldest.tiles.size * TILE * TILE * 4;
    }
    this.changed();
  }

  private changed(): void {
    this.version += 1;
    for (const listener of [...this.listeners]) listener();
  }

  private tileDiffers(key: number, before: Float32Array): boolean {
    const { x, y, w, h } = this.tileRect(key);
    for (let row = 0; row < h; row += 1) {
      const from = (y + row) * this.width + x;
      for (let column = 0; column < w; column += 1) if (this.data[from + column] !== before[row * TILE + column]) return true;
    }
    return false;
  }

  private tileRect(key: number): StrokeDirtyRect {
    const across = Math.ceil(this.width / TILE);
    const x = (key % across) * TILE, y = Math.floor(key / across) * TILE;
    return { x, y, w: Math.min(TILE, this.width - x), h: Math.min(TILE, this.height - y) };
  }

  /** The tile at a pixel as it was when the open step began. */
  private before(x: number, y: number): Float32Array {
    const key = Math.floor(y / TILE) * Math.ceil(this.width / TILE) + Math.floor(x / TILE);
    this.open ??= new Map();
    let copy = this.open.get(key);
    if (!copy) {
      copy = new Float32Array(TILE * TILE);
      const rect = this.tileRect(key);
      for (let row = 0; row < rect.h; row += 1) {
        const from = (rect.y + row) * this.width + rect.x;
        copy.set(this.data.subarray(from, from + rect.w), row * TILE);
      }
      this.open.set(key, copy);
    }
    return copy;
  }

  private swap(tiles: ReadonlyMap<number, Float32Array>): void {
    for (const [key, other] of tiles) {
      const rect = this.tileRect(key);
      for (let row = 0; row < rect.h; row += 1) {
        const from = (rect.y + row) * this.width + rect.x;
        const now = this.data.slice(from, from + rect.w);
        this.data.set(other.subarray(row * TILE, row * TILE + rect.w), from);
        other.set(now, row * TILE);
      }
      this.touch(rect);
    }
  }

  // ── Changes ───────────────────────────────────────────────────────────────

  private touch({ x, y, w, h }: StrokeDirtyRect): void {
    if (!this.dirty) { this.dirty = { x, y, w, h }; return; }
    const x0 = Math.min(this.dirty.x, x), y0 = Math.min(this.dirty.y, y);
    const x1 = Math.max(this.dirty.x + this.dirty.w, x + w), y1 = Math.max(this.dirty.y + this.dirty.h, y + h);
    this.dirty = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  /** What changed since the last call, for the one screen texture that follows this mask. */
  takeDirty(): StrokeDirtyRect | null {
    const { dirty } = this;
    this.dirty = null;
    return dirty;
  }

  /**
   * Lays the dabs a stroke has gained since the last call. With `guide` the stroke stops at the edges of the thing it lies
   * on; `commit` takes the last, exact look. Without it everything under the brush goes, by the Quick Mask rule.
   */
  paint(stroke: BrushStroke, keeps: boolean, guide: MendGuide | null = null): void {
    const rect = strokePendingDirtyRect(stroke);
    if (!rect) return;
    clearPendingStrokeBounds([stroke]);
    if (guide?.photo.width === this.width && guide.photo.height === this.height) { this.follow(stroke, keeps, guide, rect); return; }
    const gray = keeps ? 1 : 0;
    const lay = (x0: number, y0: number, x1: number, y1: number, coverage: Float32Array, stride: number, originX: number, originY: number) => {
      const before = this.before(x0, y0);
      const tileX = Math.floor(x0 / TILE) * TILE, tileY = Math.floor(y0 / TILE) * TILE;
      for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          const amount = coverage[(y - originY) * stride + x - originX]!;
          if (amount > 0) this.data[y * this.width + x] = composeQuickMaskValue(before[(y - tileY) * TILE + x - tileX]!, amount, gray, 'brush', 1);
        }
      }
    };
    const source = strokeCoverageSource(stroke);
    if (isTiledStrokeCoverageReader(source)) source.forEachAllocatedTile(rect, lay);
    else if (source instanceof Float32Array) this.eachTile(rect, (x0, y0, x1, y1) => { lay(x0, y0, x1, y1, source, this.width, 0, 0); });
    this.touch(rect);
  }

  private follow(stroke: BrushStroke, keeps: boolean, guide: MendGuide, rect: StrokeDirtyRect): void {
    const { x, y, w, h } = this.traced?.stroke === stroke ? this.traced.rect : rect;
    const x0 = Math.min(x, rect.x), y0 = Math.min(y, rect.y);
    this.traced = { stroke, keeps, guide, rect: { x: x0, y: y0, w: Math.max(x + w, rect.x + rect.w) - x0, h: Math.max(y + h, rect.y + rect.h) - y0 } };
    this.trace(rect, false);
  }

  private trace(rect: StrokeDirtyRect, settled: boolean): void {
    if (!this.traced) return;
    const { guide, keeps, stroke } = this.traced;
    const source = strokeCoverageSource(stroke);
    const covered = source instanceof Float32Array ? (x: number, y: number) => source[y * this.width + x]! : (x: number, y: number) => source.coverageAt(x, y);
    const across = Math.ceil(this.width / TILE);
    const keptBefore = (x: number, y: number) => {
      const copy = this.open?.get(Math.floor(y / TILE) * across + Math.floor(x / TILE));
      return copy ? copy[(y % TILE) * TILE + x % TILE]! : this.data[y * this.width + x]!;
    };
    const goes = traceMend({ ...guide, rect, covered, keptBefore, keeps, settled });
    this.eachTile(rect, (x0, y0, x1, y1) => {
      const before = this.before(x0, y0);
      for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          const ring = mendRingAmount(covered(x, y));
          if (ring === 0) continue;
          const was = before[(y % TILE) * TILE + x % TILE]!, amount = ring * goes[(y - rect.y) * rect.w + x - rect.x]!;
          this.data[y * this.width + x] = keeps ? Math.max(was, amount) : Math.min(was, 1 - amount);
        }
      }
    });
    this.touch(rect);
  }

  private eachTile({ x, y, w, h }: StrokeDirtyRect, visit: (x0: number, y0: number, x1: number, y1: number) => void): void {
    for (let y0 = y; y0 < y + h;) {
      const y1 = Math.min(y + h, (Math.floor(y0 / TILE) + 1) * TILE);
      for (let x0 = x; x0 < x + w;) {
        const x1 = Math.min(x + w, (Math.floor(x0 / TILE) + 1) * TILE);
        visit(x0, y0, x1, y1);
        x0 = x1;
      }
      y0 = y1;
    }
  }

  /** One step that gives every pixel in `rect` the value `next` names. */
  private rewrite(rect: StrokeDirtyRect, next: (index: number, value: number) => number): void {
    this.cancel();
    this.eachTile(rect, (x0, y0, x1, y1) => {
      let copied = false;
      for (let y = y0; y < y1; y += 1) {
        for (let index = y * this.width + x0; index < y * this.width + x1; index += 1) {
          const value = this.data[index]!, wanted = next(index, value);
          if (wanted === value) continue;
          if (!copied) { this.before(x0, y0); copied = true; }
          this.data[index] = wanted;
        }
      }
    });
    this.touch(rect);
    this.commit();
  }

  private get whole(): StrokeDirtyRect { return { x: 0, y: 0, w: this.width, h: this.height }; }

  /**
   * A click on a thing in the photo. While every found part is still kept, the first click keeps the clicked one alone;
   * after that a click takes a part away or brings it back. False where nothing was found, for the caller to look there.
   */
  click(x: number, y: number): boolean {
    const column = Math.floor(x), row = Math.floor(y);
    if (column < 0 || row < 0 || column >= this.width || row >= this.height) return true;
    const at = row * this.width + column;
    if (this.data[at]! >= 0.5) {
      const { marks, rect } = areaAround(this.data, this.width, this.height, column, row);
      if (this.mark === 0 && this.data.some((value, index) => value > 0 && !marks[index])) {
        this.rewrite(this.whole, (index, value) => (marks[index] ? value : 0));
      } else this.rewrite(rect, (index, value) => (marks[index] ? 0 : value));
      return true;
    }
    const { found } = this;
    if (!found || found.data[at]! <= 0) return false;
    const { marks, rect } = areaAround(found.data, this.width, this.height, column, row);
    this.rewrite(rect, (index, value) => (marks[index] ? Math.max(value, found.data[index]!) : value));
    return true;
  }

  /**
   * A click where `thing` stands by itself in the photo, 0 to 255 as everything here is given from outside. It is taken
   * without what it stands on, which comes along with the next click on it; one more drops it (`clickAgain`). A part that
   * was found as this very thing, or as most of it, stays as it was found and is kept or dropped as `click` does.
   */
  clickThing(x: number, y: number, { thing: seen, larger, holes }: { readonly thing: Uint8Array; readonly larger: Uint8Array | null; readonly holes?: HoleGrid | null }): void {
    const column = Math.floor(x), row = Math.floor(y), at = row * this.width + column;
    if (seen.length !== this.data.length || column < 0 || row < 0 || column >= this.width || row >= this.height) return;
    const kept = this.data[at]! >= 0.5, plane = kept ? this.data : this.found && this.found.data[at]! > 0 ? this.found.data : null;
    const around = plane && areaAround(plane, this.width, this.height, column, row), round = around?.marks;
    const thing = plane && around ? withItsInside(seen, plane, around, this.width, this.height, holes) : seen;
    const holeCell = (index: number): number => {
      const px = index % this.width, py = (index - px) / this.width;
      return Math.min(holes!.height - 1, Math.floor((py + 0.5) * holes!.height / this.height)) * holes!.width
        + Math.min(holes!.width - 1, Math.floor((px + 0.5) * holes!.width / this.width));
    };
    let part = 0, own = 0, both = 0, anyHoleFilled = false;
    const holeFilled = holes ? new Uint32Array(holes.width * holes.height) : null;
    for (let index = 0; index < thing.length; index += 1) {
      const on = thing[index]! >= 128, there = round?.[index] === 1 && plane![index]! >= 0.5;
      if (on) own += 1;
      if (!there) continue;
      if (on) { part += 1; both += 1; continue; }
      if (holes) {
        const g = holeCell(index);
        if (holes.data[g]) { holeFilled![g]! += 1; anyHoleFilled = true; continue; }
      }
      part += 1;
    }
    let filledHole = false;
    if (holes && holeFilled && anyHoleFilled) {
      const { components, labels } = labelComponents(holes.data, holes.width, holes.height, 4);
      const compFilled = new Uint32Array(components.length + 1);
      for (let g = 0; g < holeFilled.length; g += 1) if (holeFilled[g] && labels[g]) compFilled[labels[g]!]! += holeFilled[g]!;
      const cellArea = (this.width / holes.width) * (this.height / holes.height);
      filledHole = components.some(({ id, pixels }) => compFilled[id]! >= pixels * cellArea * HOLE_FILLED);
    }
    const covered = both >= part * SAME_THING;
    let more = larger;
    if (covered && !filledHole && part >= own * MOST_OF_THING) {
      this.click(x, y);
      more = both >= own * SAME_THING ? null : thing;
    } else {
      if (plane && round && !covered) {
        more = new Uint8Array(thing.length);
        for (let index = 0; index < more.length; index += 1) if (round[index]) more[index] = Math.round(plane[index]! * 255);
      }
      // The first click keeps the clicked thing alone, as `click` does.
      const alone = kept && this.mark === 0;
      this.rewrite(this.whole, (index, value) => {
        const wanted = Math.fround(thing[index]! / 255);
        return alone || (kept && round![index]) ? wanted : Math.max(value, wanted);
      });
    }
    this.clicked = this.data[at]! >= 0.5 ? { mark: this.mark, thing, more } : null;
  }

  /** What one more click on the thing clicked last does, or null when something else was done since. */
  get nextClick(): 'more' | 'drop' | null { return this.clicked?.mark === this.mark ? (this.clicked.more ? 'more' : 'drop') : null; }

  /** One more click on the thing clicked last: what it stands on comes along, and then it goes. False for a click anywhere else on the photo. */
  clickAgain(x: number, y: number): boolean {
    const column = Math.floor(x), row = Math.floor(y), at = row * this.width + column;
    if (column < 0 || row < 0 || column >= this.width || row >= this.height) return true;
    const { clicked, nextClick } = this;
    if (!clicked || !nextClick || clicked.thing[at]! < 128 || this.data[at]! < 0.5) return false;
    const { more, thing } = clicked;
    if (more) this.rewrite(this.whole, (index, value) => Math.max(value, Math.fround(more[index]! / 255)));
    // What came along may hold nothing new.
    if (!more || this.mark === clicked.mark) return this.click(x, y);
    this.clicked = { mark: this.mark, thing, more: null };
    return true;
  }

  /** Adds an area found under a click. */
  add(area: Float32Array): void {
    if (area.length === this.data.length) this.rewrite(this.whole, (index, value) => Math.max(value, area[index]!));
  }

  /** Puts back everything that was found. */
  keepAllFound(): void {
    const { found } = this;
    if (found) this.rewrite(this.whole, (index, value) => Math.max(value, found.data[index]!));
  }

  // ── Result ────────────────────────────────────────────────────────────────

  get keepsSomething(): boolean { return this.data.some((value) => value > 0); }

  /** The mended cut-out, or null when nothing is kept. */
  toSelection(): Selection | null {
    this.cancel();
    const bounds = selectionBoundsInWindow(this.width, this.data, 0, this.width, 0, this.height);
    return bounds ? createSelectionFromNormalizedMask(this.width, this.height, this.data.slice(), this.found?.feather ?? 0, bounds) : null;
  }
}
