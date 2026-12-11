import { CORNER_MARK_PIECE } from '@/lib/automation/generalImage/methodLocalSubject';
import { squaredDistanceTransform } from './morphology';

/** Alpha at or above which a pixel counts as outline, as `wholeProductBounds` counts it. */
const SPECK_ALPHA = 31;
/** A detached piece under this share of the largest piece's area may be a speck. */
const SPECK_AREA_SHARE = 0.02;
/** Smallest gap (px) between a speck and the largest piece; nearer pieces are edge fragments of the product. */
const SPECK_MIN_GAP = 4;
/** Gap as a share of the shorter frame edge, when that is larger than `SPECK_MIN_GAP`. */
const SPECK_GAP_SHARE = 0.01;
/**
 * A piece under this share of the largest piece needs only `SPECK_MIN_GAP`: base flecks a matte kept (0.003-0.022% of
 * the product, 5-14 px from it) are too small to be a part, and the 1%-of-short-edge gap kept them.
 */
const TINY_SPECK_SHARE = 0.0005;
/** A candidate at least this share of the frame anywhere may be a badge or a part: the whole drop is refused. */
const SPECK_MAX_FRAME_SHARE = 0.002;
/** Most speck area, as a share of the largest piece, that may be dropped; more means the outline is not one product. */
const SPECK_TOTAL_SHARE = 0.005;
/** Furthest (px) a speck's soft fringe (alpha under `SPECK_ALPHA`) is cleared with it. */
const SPECK_FRINGE = 2;

export interface OutlineSpecksOptions {
  /**
   * Drop only pieces under `TINY_SPECK_SHARE` of the largest piece that lie within this many wide gaps
   * (`max(4, 1% of the shorter edge)`) of it: the base flecks measured on held photos, and nothing farther or larger.
   * Larger or farther pieces stay in the outline; the badge gate and caps still see every candidate.
   */
  readonly nearTinyOnly?: number;
}

export interface OutlineSpecksResult {
  /** The input array itself when nothing was dropped; otherwise a copy without the specks. */
  readonly mask: Uint8Array;
  readonly dropped: number;
  readonly droppedArea: number;
}

interface Piece { root: number; area: number; x0: number; y0: number; x1: number; y1: number; frame: boolean }

/** Horizontal runs of outline pixels, joined 8-connected across rows with union-find. */
class Runs {
  y = new Int32Array(256); x0 = new Int32Array(256); x1 = new Int32Array(256); parent = new Int32Array(256); count = 0;
  push(y: number, x0: number, x1: number): number {
    if (this.count === this.y.length) {
      const grow = (a: Int32Array) => { const b = new Int32Array(a.length * 2); b.set(a); return b; };
      this.y = grow(this.y); this.x0 = grow(this.x0); this.x1 = grow(this.x1); this.parent = grow(this.parent);
    }
    const k = this.count++;
    this.y[k] = y; this.x0[k] = x0; this.x1[k] = x1; this.parent[k] = k;
    return k;
  }
  find(k: number): number {
    while (this.parent[k] !== k) { this.parent[k] = this.parent[this.parent[k]!]!; k = this.parent[k]!; }
    return k;
  }
  union(a: number, b: number): void {
    const ra = this.find(a), rb = this.find(b);
    if (ra !== rb) this.parent[Math.max(ra, rb)] = Math.min(ra, rb);
  }
}

/**
 * Removes small detached specks from a subject outline: 8-connected pieces under 2% of the largest piece's area that lie
 * at least `max(4, 1% of the shorter edge)` px from it (4 px for pieces under 0.05% of it). Returns the input unchanged
 * when any such piece touches the frame, is at least 0.2% of the frame, or sits in a corner zone at the size of a corner
 * badge (`CORNER_MARK_PIECE`), or when together they exceed 0.5% of the largest piece. Never drops a badge. With
 * `nearTinyOnly`, only the tiny pieces near the largest piece are dropped (see `OutlineSpecksOptions`).
 */
export function dropOutlineSpecks(mask: Uint8Array, width: number, height: number, options: OutlineSpecksOptions = {}): OutlineSpecksResult {
  const unchanged = { mask, dropped: 0, droppedArea: 0 };
  if (mask.length !== width * height || width < 1 || height < 1) return unchanged;
  // One pass: runs per row (rowStart[y]..rowStart[y + 1]), each joined to the overlapping or diagonal runs above it.
  const runs = new Runs(), rowStart = new Int32Array(height + 1);
  for (let y = 0; y < height; y += 1) {
    rowStart[y] = runs.count;
    const row = y * width, above = y > 0 ? rowStart[y - 1]! : 0, aboveEnd = rowStart[y]!;
    let p = above;
    for (let x = 0; x < width; x += 1) {
      if (mask[row + x]! < SPECK_ALPHA) continue;
      const start = x;
      while (x + 1 < width && mask[row + x + 1]! >= SPECK_ALPHA) x += 1;
      const k = runs.push(y, start, x);
      while (p < aboveEnd && runs.x1[p]! < start - 1) p += 1;
      for (let q = p; q < aboveEnd && runs.x0[q]! <= x + 1; q += 1) runs.union(k, q);
    }
  }
  rowStart[height] = runs.count;
  if (runs.count === 0) return unchanged;
  const pieceOf = new Map<number, Piece>();
  for (let k = 0; k < runs.count; k += 1) {
    const root = runs.find(k), y = runs.y[k]!, x0 = runs.x0[k]!, x1 = runs.x1[k]!;
    let piece = pieceOf.get(root);
    if (!piece) { piece = { root, area: 0, x0, y0: y, x1, y1: y, frame: false }; pieceOf.set(root, piece); }
    piece.area += x1 - x0 + 1;
    if (x0 < piece.x0) piece.x0 = x0;
    if (x1 > piece.x1) piece.x1 = x1;
    if (y > piece.y1) piece.y1 = y;
    if (x0 === 0 || y === 0 || x1 === width - 1 || y === height - 1) piece.frame = true;
  }
  if (pieceOf.size < 2) return unchanged;
  let main = null as Piece | null;
  for (const piece of pieceOf.values()) if (!main || piece.area > main.area) main = piece;
  const mainRoot = main!.root, mainArea = main!.area;
  const shortEdge = Math.min(width, height), frameArea = width * height;
  const wideGap = Math.max(SPECK_MIN_GAP, Math.round(SPECK_GAP_SHARE * shortEdge));
  const cornerZone = CORNER_MARK_PIECE.cornerZone * shortEdge;
  const reach = options.nearTinyOnly !== undefined ? Math.max(0, options.nearTinyOnly) * wideGap : 0;
  const specks: { piece: Piece; wx0: number; wy0: number; ww: number; wh: number; distance: Float64Array; fringe: number }[] = [];
  // Every detached candidate counts toward the cap, dropped or not: a cluster over it is not one product's specks.
  let droppedArea = 0, candidateArea = 0;
  for (const piece of pieceOf.values()) {
    if (piece.root === mainRoot || piece.area >= SPECK_AREA_SHARE * mainArea) continue;
    const tiny = piece.area < TINY_SPECK_SHARE * mainArea, gap = tiny ? SPECK_MIN_GAP : wideGap, grow = Math.max(gap, reach);
    // Distance from the piece over its box grown by the gap: any pixel of the largest piece nearer than the gap keeps it.
    const wx0 = Math.max(0, piece.x0 - grow), wy0 = Math.max(0, piece.y0 - grow);
    const wx1 = Math.min(width - 1, piece.x1 + grow), wy1 = Math.min(height - 1, piece.y1 + grow);
    const ww = wx1 - wx0 + 1, wh = wy1 - wy0 + 1, sites = new Uint8Array(ww * wh);
    for (let y = piece.y0; y <= piece.y1; y += 1) {
      for (let k = rowStart[y]!; k < rowStart[y + 1]!; k += 1) {
        if (runs.find(k) !== piece.root) continue;
        sites.fill(1, (y - wy0) * ww + runs.x0[k]! - wx0, (y - wy0) * ww + runs.x1[k]! - wx0 + 1);
      }
    }
    const distance = squaredDistanceTransform(sites, ww, wh);
    let near = false, within = false;
    for (let y = wy0; y <= wy1 && !near; y += 1) {
      for (let k = rowStart[y]!; k < rowStart[y + 1]! && !near; k += 1) {
        if (runs.x1[k]! < wx0 || runs.x0[k]! > wx1 || runs.find(k) !== mainRoot) continue;
        for (let x = Math.max(wx0, runs.x0[k]!); x <= Math.min(wx1, runs.x1[k]!); x += 1) {
          const d = distance[(y - wy0) * ww + x - wx0]!;
          if (d < gap * gap) { near = true; break; }
          if (d <= reach * reach) within = true;
        }
      }
    }
    if (near) continue;
    // A piece cut by the frame may be the visible part of something larger: never drop it.
    if (piece.frame) return unchanged;
    // Badge gate: a piece the size of a corner badge, in a corner or anywhere, is evidence, not a speck.
    if (piece.area >= SPECK_MAX_FRAME_SHARE * frameArea) return unchanged;
    const inCorner = (piece.x1 < cornerZone || piece.x0 >= width - cornerZone) && (piece.y1 < cornerZone || piece.y0 >= height - cornerZone);
    if (inCorner && piece.area >= CORNER_MARK_PIECE.minimumBridgedFrameShare * frameArea) return unchanged;
    candidateArea += piece.area;
    if (options.nearTinyOnly !== undefined && (!tiny || !within)) continue;
    specks.push({ piece, wx0, wy0, ww, wh, distance, fringe: Math.min(SPECK_FRINGE, Math.floor((gap - 1) / 2)) });
    droppedArea += piece.area;
  }
  if (!specks.length || candidateArea > SPECK_TOTAL_SHARE * mainArea) return unchanged;
  const out = mask.slice();
  for (const { wx0, wy0, ww, wh, distance, fringe } of specks) {
    for (let y = 0; y < wh; y += 1) {
      for (let x = 0; x < ww; x += 1) {
        const i = (y + wy0) * width + x + wx0, d = distance[y * ww + x]!;
        // The speck itself, and its faint fringe (under the outline alpha, so it belongs to no other piece).
        if (d === 0 || d <= fringe * fringe && mask[i]! < SPECK_ALPHA) out[i] = 0;
      }
    }
  }
  return { mask: out, dropped: specks.length, droppedArea };
}
