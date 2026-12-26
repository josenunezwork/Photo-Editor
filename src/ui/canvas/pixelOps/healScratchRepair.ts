import type { Compositor, ReadbackPixels } from '@/engine/Compositor';
import { fillSmooth } from '@/lib/fill/smoothFill';
import { removeSpotStain } from '@/lib/fill/spotStain';
import { FILL_HOLE, FILL_IGNORED } from '@/lib/fill/textureFill';
import { documentToSourcePoint, prepareSourceToDocumentPoint } from '@/lib/layer/layerTransform';
import type { ScratchCover } from '@/tools/paint/healScratch';
import { findFold } from '@/tools/paint/healShade';
import { findStain } from '@/tools/paint/healStain';
import type { HealSession } from '@/ui/canvas/hooks/interactionTypes';
import { selectionValue } from './coverage';
import { rectOnImage } from './healPastEdge';
import { uploadHealedRect, type HealScratchStroke } from './healScratchStroke';
import type { HealPoint } from './healStroke';
import type { PixelRegionRect } from './regionTileHistory';

/**
 * A stroke along a scratch, healed once more when the pointer comes up. Dab by dab, each patch under the ring comes
 * from somewhere else: a railing smears, a pattern stains, and bits of the scratch still to come are copied along. The
 * scratch itself is thin: with its line known, only that line is filled, from the photo without it, and all else under
 * the ring is as it was before the stroke. Beside a fold lies a soft shade, and that is evened out in the same stroke.
 * Along a stain, the ring of a coffee cup, nothing is filled: the picture under it is whole and gets its colors back.
 * A stroke that shows neither line nor stain keeps its dabs.
 *
 * A single large click is healed again too where its source fitted only half: such a source brings what lies in its
 * middle along, letters or a whole motif, and the fill continues the surroundings instead.
 *
 * No install carries this file: `healScratchStroke.ts` records the stroke and asks for it.
 */

/** The surround the fill looks for its texture in, beyond the ring. */
const SURROUND = 60;
const DRAFT_SURROUND = 20;
/** Larger strokes keep what the dabs made of them: reading the photo under them would take too long to wait for. */
const LARGEST_FILL = 4_000_000;
const LARGEST_STROKE = 9_000_000;
/** A long scratch is filled in pieces of about this length, so many at once. */
const PIECE = 200;
const AT_ONCE = 4;
/** Maximum bounded pieces for one deferred wide stroke before asking the user to draw shorter strokes. */
const MAX_DEFERRED_PIECES = 24;
/** Edge of one checked upload, a multiple of the stroke's history tiles. */
const BLOCK = 256;
/** A spot with more than this share of it outside the ring's path is one of its own, not a piece of the scratch. */
const OWN_SPOT = 0.15;
/** Soft outer feather share of a whole-stroke repair mask (matches HEAL_HARDNESS_MIN_AUTOMATIC = 80%). */
const STROKE_HARDNESS = 0.8;

const cut = (data: Uint8Array, from: PixelRegionRect, part: PixelRegionRect): Uint8Array => {
  const out = new Uint8Array(part.w * part.h * 4);
  for (let y = 0; y < part.h; y += 1) {
    const start = ((part.y - from.y + y) * from.w + part.x - from.x) * 4;
    out.set(data.subarray(start, start + part.w * 4), y * part.w * 4);
  }
  return out;
};

/** Which piece of the way each covered pixel belongs to, -1 where nothing is covered. */
function piecesAlong({ rect, cover }: ScratchCover, way: readonly HealPoint[], pieceLength = PIECE): Int16Array {
  const pieces = new Int16Array(cover.length).fill(-1);
  let length = 0;
  const ofPoint = way.map((point, index) => {
    const before = way[index - 1];
    if (before) length += Math.hypot(point.x - before.x, point.y - before.y);
    return length;
  });
  const count = Math.max(1, Math.round(length / pieceLength));
  for (let i = 0; i < cover.length; i += 1) {
    if (!(cover[i]! > 0)) continue;
    let nearest = Infinity;
    for (let k = 0; k < way.length; k += 1) {
      const away = (way[k]!.x - i % rect.w) ** 2 + (way[k]!.y - Math.floor(i / rect.w)) ** 2;
      if (away < nearest) { nearest = away; pieces[i] = length ? Math.min(count - 1, Math.floor(ofPoint[k]! / length * count)) : 0; }
    }
  }
  return pieces;
}

/** The rectangle around one piece and `margin` beside it, in the pixels `line` is placed in. */
function boundsOf(pieces: Int16Array, line: PixelRegionRect, piece: number, margin: number): PixelRegionRect {
  let [left, top, right, bottom] = [Infinity, Infinity, -1, -1];
  for (let i = 0; i < pieces.length; i += 1) if (pieces[i] === piece) {
    left = Math.min(left, i % line.w);
    right = Math.max(right, i % line.w);
    top = Math.min(top, Math.floor(i / line.w));
    bottom = Math.floor(i / line.w);
  }
  return { x: line.x + left - margin, y: line.y + top - margin, w: right - left + 1 + margin * 2, h: bottom - top + 1 + margin * 2 };
}

/** `healed` is the photo from before the stroke. The spot the stroke began on, wider than its path, stays healed there. */
function keepStart({ start, radius }: HealScratchStroke, healed: Uint8Array, rect: PixelRegionRect, way: readonly HealPoint[]): void {
  if (!start) return;
  const { rect: dab, data, shares } = start;
  let [all, outside] = [0, 0];
  const strengths = shares.map((share, i) => {
    if (!(share > 0)) return 0;
    all += share;
    if (way.some((point) => Math.hypot(dab.x + i % dab.w + 0.5 - point.x, dab.y + Math.floor(i / dab.w) + 0.5 - point.y) < radius)) return share;
    outside += share;
    // Beyond the ring the dab changed the spot alone, and already by its share.
    return 1;
  });
  if (outside > all * OWN_SPOT) strengths.forEach((strength, i) => {
    const at = ((dab.y - rect.y + Math.floor(i / dab.w)) * rect.w + dab.x - rect.x + i % dab.w) * 4;
    if (strength > 0) for (let c = 0; c < 3; c += 1) healed[at + c] = Math.round(healed[at + c]! + (data[i * 4 + c]! - healed[at + c]!) * strength);
  });
}

/** Where a click healed: its disc, and what it reached beyond that to hold the whole spot. */
function clickCover({ way, kept, radius }: HealScratchStroke, rect: PixelRegionRect, now: Uint8Array, before: Uint8Array): ScratchCover {
  const center = way[0]!;
  const pad = Math.ceil(radius) + 2;
  const dab = kept[0]?.rect ?? rectOnImage({
    x: Math.floor(center.x - pad), y: Math.floor(center.y - pad), w: pad * 2 + 1, h: pad * 2 + 1,
  }, { width: rect.x + rect.w, height: rect.y + rect.h }) ?? rect;
  const cover = new Float32Array(dab.w * dab.h);
  const edge = radius * STROKE_HARDNESS;
  for (let y = 0; y < dab.h; y += 1) for (let x = 0; x < dab.w; x += 1) {
    const dist = Math.hypot(dab.x + x + 0.5 - center.x, dab.y + y + 0.5 - center.y);
    const inside = dist >= radius ? 0 : dist <= edge ? 1 : (radius - dist) / Math.max(1, radius - edge);
    const at = ((dab.y - rect.y + y) * rect.w + dab.x - rect.x + x) * 4;
    const reached = kept.length > 0 && (now[at] !== before[at] || now[at + 1] !== before[at + 1] || now[at + 2] !== before[at + 2]);
    cover[y * dab.w + x] = reached ? Math.max(inside, 1) : inside;
  }
  return { rect: { ...dab, x: dab.x - rect.x, y: dab.y - rect.y }, cover };
}

/** Splits a polyline into bounded arc-length segments so long wide strokes never allocate a full-photo bounding box. */
function splitStrokeSegments(rawWay: readonly HealPoint[], maxSegLen: number): HealPoint[][] {
  if (rawWay.length === 0) return [];
  const way: HealPoint[] = [rawWay[0]!];
  for (let i = 1; i < rawWay.length; i += 1) {
    const prev = way[way.length - 1]!, pt = rawWay[i]!;
    if (Math.hypot(pt.x - prev.x, pt.y - prev.y) >= 0.5) way.push(pt);
  }
  if (way.length <= 1) return [way];
  let total = 0;
  for (let i = 1; i < way.length; i += 1) total += Math.hypot(way[i]!.x - way[i - 1]!.x, way[i]!.y - way[i - 1]!.y);
  if (total <= maxSegLen * 1.25) return [way];
  const count = Math.ceil(total / maxSegLen);
  const step = total / count;
  const segments: HealPoint[][] = [];
  let cur: HealPoint[] = [way[0]!];
  let accum = 0;
  let nextSplit = step;
  for (let i = 1; i < way.length; i += 1) {
    let a = way[i - 1]!;
    const b = way[i]!;
    let segDist = Math.hypot(b.x - a.x, b.y - a.y);
    while (segments.length < count - 1 && accum + segDist >= nextSplit && segDist > 1e-6) {
      const need = nextSplit - accum;
      const t = need / segDist;
      const mid = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      cur.push(mid);
      segments.push(cur);
      cur = [mid];
      a = mid;
      accum = nextSplit;
      nextSplit += step;
      segDist = Math.hypot(b.x - a.x, b.y - a.y);
    }
    cur.push(b);
    accum += segDist;
  }
  if (cur.length > 0) segments.push(cur);
  return segments;
}

/** Smooth feathered union of the brush capsule along a polyline inside `box`. */
function capsuleCoverInBox(way: readonly HealPoint[], radius: number, box: PixelRegionRect): Float32Array {
  const cover = new Float32Array(box.w * box.h);
  if (way.length === 0) return cover;
  const edge = radius * STROKE_HARDNESS;
  const r2 = radius * radius;
  const rCeil = Math.ceil(radius);
  const invFeather = 1 / Math.max(1, radius - edge);
  const stampSegment = (ax: number, ay: number, bx: number, by: number): void => {
    const vx = bx - ax, vy = by - ay;
    const lenSq = vx * vx + vy * vy;
    const lx0 = Math.max(0, Math.floor(Math.min(ax, bx) - box.x - rCeil));
    const lx1 = Math.min(box.w - 1, Math.ceil(Math.max(ax, bx) - box.x + rCeil));
    const ly0 = Math.max(0, Math.floor(Math.min(ay, by) - box.y - rCeil));
    const ly1 = Math.min(box.h - 1, Math.ceil(Math.max(ay, by) - box.y + rCeil));
    for (let y = ly0; y <= ly1; y += 1) {
      const py = box.y + y + 0.5;
      const row = y * box.w;
      for (let x = lx0; x <= lx1; x += 1) {
        const px = box.x + x + 0.5;
        let dx: number, dy: number;
        if (lenSq <= 1e-6) {
          dx = px - ax; dy = py - ay;
        } else {
          const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / lenSq));
          dx = px - (ax + t * vx); dy = py - (ay + t * vy);
        }
        const d2 = dx * dx + dy * dy;
        if (d2 >= r2) continue;
        const d = Math.sqrt(d2);
        const w = d <= edge ? 1 : (radius - d) * invFeather;
        if (w > cover[row + x]!) cover[row + x] = w;
      }
    }
  };
  if (way.length === 1) stampSegment(way[0]!.x, way[0]!.y, way[0]!.x, way[0]!.y);
  else for (let i = 1; i < way.length; i += 1) stampSegment(way[i - 1]!.x, way[i - 1]!.y, way[i]!.x, way[i]!.y);
  return cover;
}

/** Smooth feathered union of the brush capsule along a whole stroke (used when no thin scratch or stain was found). */
function strokeCover(way: readonly HealPoint[], radius: number, rect: PixelRegionRect): ScratchCover | null {
  if (way.length === 0) return null;
  const pad = Math.ceil(radius) + 2;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const pt of way) {
    if (pt.x < x0) x0 = pt.x;
    if (pt.x > x1) x1 = pt.x;
    if (pt.y < y0) y0 = pt.y;
    if (pt.y > y1) y1 = pt.y;
  }
  const box = rectOnImage({
    x: Math.floor(x0 - pad), y: Math.floor(y0 - pad),
    w: Math.ceil(x1 + pad) - Math.floor(x0 - pad),
    h: Math.ceil(y1 + pad) - Math.floor(y0 - pad),
  }, { width: rect.w, height: rect.h });
  if (!box) return null;
  return { rect: box, cover: capsuleCoverInBox(way, radius, box) };
}

/**
 * Bounded per-piece worker healing for wide automatic strokes (`radius >= 60`).
 * Splits long paths BEFORE reading pixels, builds masks inside the worker so pointer-up has negligible
 * main-thread sync cost, and runs pieces in parallel even/odd waves so 300 px strokes on 24 MP finish <= 1.5 s.
 */
function healDeferredStroke(
  way: readonly HealPoint[],
  radius: number,
  { size, read, strengthAt, signal, commitPiece, onRefusal }: {
    readonly size: { readonly width: number; readonly height: number };
    readonly read: (rect: PixelRegionRect) => ReadbackPixels | null;
    readonly strengthAt: (x: number, y: number) => number;
    readonly signal: AbortSignal;
    readonly commitPiece?: (rect: PixelRegionRect, now: Uint8Array, healed: Uint8Array) => void;
    readonly onRefusal?: (message: string) => void;
  },
): Promise<{ readonly rect: PixelRegionRect; readonly now: Uint8Array; readonly healed: Uint8Array } | null> | null {
  const segments = splitStrokeSegments(way, Math.max(580, Math.round(radius * 4.2)));
  if (segments.length === 0) return null;
  if (segments.length > MAX_DEFERRED_PIECES) {
    onRefusal?.('That stroke is too long to heal at once. Try healing it in shorter strokes.');
    return null;
  }
  const pad = Math.ceil(radius) + 2;
  const margin = Math.min(144, Math.max(96, Math.round(radius * 0.95)));
  const pieces: { readonly seg: readonly HealPoint[]; readonly box: PixelRegionRect; readonly own: PixelRegionRect }[] = [];
  for (const seg of segments) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const pt of seg) {
      if (pt.x < x0) x0 = pt.x;
      if (pt.x > x1) x1 = pt.x;
      if (pt.y < y0) y0 = pt.y;
      if (pt.y > y1) y1 = pt.y;
    }
    const box = rectOnImage({
      x: Math.floor(x0 - pad), y: Math.floor(y0 - pad),
      w: Math.ceil(x1 + pad) - Math.floor(x0 - pad),
      h: Math.ceil(y1 + pad) - Math.floor(y0 - pad),
    }, size);
    const own = box && rectOnImage({
      x: box.x - margin, y: box.y - margin, w: box.w + margin * 2, h: box.h + margin * 2,
    }, size);
    if (!box || !own || own.w * own.h > LARGEST_STROKE) {
      onRefusal?.('This area is too large to heal in one stroke. Try a smaller brush or shorter strokes.');
      return null;
    }
    pieces.push({ seg, box, own });
  }

  return (async () => {
    const engine = await import('./selectionFillWorkerFactory').catch(() => null);
    if (!engine || signal.aborted) return null;

    type DonePiece = { readonly box: PixelRegionRect; readonly before: Uint8Array; readonly after: Uint8Array; readonly cover: Float32Array };
    const completed = new Map<number, DonePiece>();
    const overlayCompletedInto = (target: Uint8ClampedArray, targetRect: PixelRegionRect): void => {
      for (const done of completed.values()) {
        const ix0 = Math.max(targetRect.x, done.box.x);
        const iy0 = Math.max(targetRect.y, done.box.y);
        const ix1 = Math.min(targetRect.x + targetRect.w, done.box.x + done.box.w);
        const iy1 = Math.min(targetRect.y + targetRect.h, done.box.y + done.box.h);
        if (ix0 >= ix1 || iy0 >= iy1) continue;
        for (let y = iy0; y < iy1; y += 1) {
          for (let x = ix0; x < ix1; x += 1) {
            const ci = (y - done.box.y) * done.box.w + (x - done.box.x);
            if (!(done.cover[ci]! > 0)) continue;
            const so = ci * 4;
            const to = ((y - targetRect.y) * targetRect.w + (x - targetRect.x)) * 4;
            target[to] = done.after[so]!; target[to + 1] = done.after[so + 1]!; target[to + 2] = done.after[so + 2]!;
          }
        }
      }
    };

    const runPiece = async (index: number, turn: 0 | 1): Promise<boolean> => {
      if (signal.aborted) return false;
      const { seg, box, own } = pieces[index]!;
      const readPx = read(own);
      if (!readPx || signal.aborted) return false;
      const workerPixels = new Uint8ClampedArray(readPx.data);
      if (turn === 1) overlayCompletedInto(workerPixels, own);
      const exclude: { x: number; y: number }[][] = [];
      if (turn === 0) {
        if (index > 0) exclude.push(pieces[index - 1]!.seg.map((pt) => ({ x: pt.x - own.x, y: pt.y - own.y })));
        if (index + 1 < pieces.length) exclude.push(pieces[index + 1]!.seg.map((pt) => ({ x: pt.x - own.x, y: pt.y - own.y })));
      }
      const result = await engine.runSelectionFillWorker(engine.createSelectionFillWorker, {
        kind: 'texture',
        region: own,
        pixels: workerPixels,
        state: new Uint8Array(0),
        skipBars: true,
        wideStroke: true,
        strokeMask: {
          radius,
          points: seg.map((pt) => ({ x: pt.x - own.x, y: pt.y - own.y })),
          ...(exclude.length > 0 ? { exclude } : {}),
        },
      }, { signal });
      if (result.kind !== 'ok' || signal.aborted) {
        if (result.kind === 'failed' && !signal.aborted) onRefusal?.(result.reason);
        return false;
      }
      // Feather-blend inside the tight capsule box asynchronously (never blocks pointer-up).
      const cover = capsuleCoverInBox(seg, radius, box);
      const before = cut(readPx.data, own, box);
      if (turn === 1) {
        // Keep base pixels consistent with Wave 0 where capsules overlap at segment joints.
        const beforeClamped = new Uint8ClampedArray(before);
        overlayCompletedInto(beforeClamped, box);
        before.set(beforeClamped);
      }
      const after = before.slice();
      for (let y = 0; y < box.h; y += 1) {
        for (let x = 0; x < box.w; x += 1) {
          const ci = y * box.w + x;
          const cov = cover[ci]!;
          if (!(cov > 0)) continue;
          const bo = ci * 4;
          if (before[bo + 3] === 0) continue;
          const fo = ((box.y - own.y + y) * own.w + (box.x - own.x + x)) * 4;
          const strength = cov * strengthAt(box.x + x, box.y + y);
          if (!(strength > 0)) continue;
          for (let c = 0; c < 3; c += 1) {
            after[bo + c] = Math.round(before[bo + c]! + (result.pixels[fo + c]! - before[bo + c]!) * strength);
          }
        }
      }
      completed.set(index, { box, before, after, cover });
      return true;
    };

    for (const turn of [0, 1] as const) {
      const waiting = pieces.map((_, idx) => idx).filter((idx) => idx % 2 === turn);
      const work = async (): Promise<boolean> => {
        for (let idx = waiting.shift(); idx !== undefined; idx = waiting.shift()) {
          if (!await runPiece(idx, turn)) return false;
        }
        return true;
      };
      if ((await Promise.all(Array.from({ length: Math.min(AT_ONCE, waiting.length) }, work))).includes(false)) return null;
    }
    if (signal.aborted) return null;

    if (commitPiece) {
      // Upload Wave 0 then Wave 1 so overlapping segment joints match the exact pixels Wave 1 read.
      for (const turn of [0, 1] as const) {
        for (let idx = turn; idx < pieces.length; idx += 2) {
          const done = completed.get(idx);
          if (done) commitPiece(done.box, done.before, done.after);
        }
      }
      return null;
    }

    // Direct callers (`healAlong` tests and benchmarks): assemble the union rectangle across all pieces (including surround for 1-piece calls).
    let ux0 = Infinity, uy0 = Infinity, ux1 = -Infinity, uy1 = -Infinity;
    for (const { box, own } of pieces) {
      const r = pieces.length === 1 ? own : box;
      ux0 = Math.min(ux0, r.x); uy0 = Math.min(uy0, r.y);
      ux1 = Math.max(ux1, r.x + r.w); uy1 = Math.max(uy1, r.y + r.h);
    }
    const union: PixelRegionRect = { x: ux0, y: uy0, w: ux1 - ux0, h: uy1 - uy0 };
    const base = read(union);
    if (!base) return null;
    const now = new Uint8Array(base.data);
    const healed = now.slice();
    for (const turn of [0, 1] as const) {
      for (let idx = turn; idx < pieces.length; idx += 2) {
        const done = completed.get(idx);
        if (!done) continue;
        for (let y = 0; y < done.box.h; y += 1) {
          for (let x = 0; x < done.box.w; x += 1) {
            const ci = y * done.box.w + x;
            if (!(done.cover[ci]! > 0)) continue;
            const so = ci * 4;
            const to = ((done.box.y - union.y + y) * union.w + (done.box.x - union.x + x)) * 4;
            healed[to] = done.after[so]!; healed[to + 1] = done.after[so + 1]!; healed[to + 2] = done.after[so + 2]!;
          }
        }
      }
    }
    return { rect: union, now, healed };
  })();
}

/**
 * The layer around the stroke now and with only its scratch or its click filled, or its stain taken off. Null at once
 * when nothing of the kind was found, null later when it could not be filled.
 */
export function healAlong(stroke: HealScratchStroke, { draft, rest, size, read, strengthAt, signal, commitPiece, onRefusal }: {
  /** Shows a first repair, in the tones beside the scratch, while the full one is worked out. */
  readonly draft?: (rect: PixelRegionRect, now: Uint8Array, healed: Uint8Array) => void;
  /** The way after the last dab, to where the pointer came up. */
  readonly rest: readonly HealPoint[];
  readonly size: { readonly width: number; readonly height: number };
  readonly read: (rect: PixelRegionRect) => ReadbackPixels | null;
  /** Brush opacity and selection at a layer pixel. */
  readonly strengthAt: (x: number, y: number) => number;
  readonly signal: AbortSignal;
  /** Optional per-piece uploader for wide deferred strokes so long diagonal strokes never allocate a full-photo buffer. */
  readonly commitPiece?: (rect: PixelRegionRect, now: Uint8Array, healed: Uint8Array) => void;
  /** Plain user-facing refusal message when a stroke exceeds bounds or lacks surround. */
  readonly onRefusal?: (message: string) => void;
}): Promise<{ readonly rect: PixelRegionRect; readonly now: Uint8Array; readonly healed: Uint8Array } | null> | null {
  const { kept, radius, deferredWorker } = stroke;
  const movedFromStart = (pt: HealPoint) => stroke.way.length > 0 && Math.hypot(pt.x - stroke.way[0]!.x, pt.y - stroke.way[0]!.y) > 1.5;
  const clicked = deferredWorker
    ? stroke.way.length === 1 && !rest.some(movedFromStart)
    : stroke.clicked && rest.length < 2;
  const way = clicked ? stroke.way : [...stroke.way, ...rest];
  if (deferredWorker) {
    return healDeferredStroke(way, radius, { size, read, strengthAt, signal, commitPiece, onRefusal });
  }
  const margin = Math.ceil(clicked || radius >= 30 ? Math.max(120, Math.min(200, radius * 2.2)) : SURROUND);
  const reach = Math.ceil(radius) + margin;
  // A dab that grew to hold a whole spot reaches further than the ring: all it changed must lie inside.
  const beside = clicked ? margin : 0;
  const x = Math.floor(Math.min(...way.map((point) => point.x - reach), ...kept.map((dab) => dab.rect.x - beside)));
  const y = Math.floor(Math.min(...way.map((point) => point.y - reach), ...kept.map((dab) => dab.rect.y - beside)));
  const rect = rectOnImage({
    x, y,
    w: Math.ceil(Math.max(...way.map((point) => point.x + reach), ...kept.map((dab) => dab.rect.x + dab.rect.w + beside))) - x,
    h: Math.ceil(Math.max(...way.map((point) => point.y + reach), ...kept.map((dab) => dab.rect.y + dab.rect.h + beside))) - y,
  }, size);
  if (!rect || rect.w * rect.h > (clicked ? LARGEST_FILL : LARGEST_STROKE)) return null;
  const shown = read(rect);
  if (!shown) return null;
  const now = new Uint8Array(shown.data);
  const healed = now.slice();
  // The last dab goes first: each one kept what the dabs before it had left.
  for (const { rect: dab, data } of [...kept].reverse()) {
    const part = rectOnImage({ ...dab, x: dab.x - rect.x, y: dab.y - rect.y }, { width: rect.w, height: rect.h });
    if (!part) continue;
    for (let row = 0; row < part.h; row += 1) {
      const start = ((part.y + rect.y - dab.y + row) * dab.w + part.x + rect.x - dab.x) * 4;
      healed.set(data.subarray(start, start + part.w * 4), ((part.y + row) * rect.w + part.x) * 4);
    }
  }
  if (!clicked) keepStart(stroke, healed, rect, way);
  /** Puts `from` on `to` where `part` says, as strongly as the brush and the selection allow. */
  const blend = (to: Uint8Array, from: Uint8Array, part: PixelRegionRect, share?: Float32Array): Uint8Array => {
    for (let i = 0; i < part.w * part.h; i += 1) {
      const px = part.x + i % part.w;
      const py = part.y + Math.floor(i / part.w);
      const offset = (py * rect.w + px) * 4;
      const same = from[offset] === to[offset] && from[offset + 1] === to[offset + 1] && from[offset + 2] === to[offset + 2];
      if (same || share?.[i] === 0 || healed[offset + 3] === 0) continue;
      const strength = (share?.[i] ?? 1) * strengthAt(rect.x + px, rect.y + py);
      for (let c = 0; c < 3; c += 1) to[offset + c] = Math.round(to[offset + c]! + (from[offset + c]! - to[offset + c]!) * strength);
    }
    return to;
  };
  const photo = { width: rect.w, height: rect.h, data: healed };
  const onPhoto = way.map((point) => ({ x: point.x - rect.x, y: point.y - rect.y }));
  const stain = clicked ? null : findStain(photo, onPhoto, radius);
  if (stain) return Promise.resolve({ rect, now, healed: blend(healed.slice(), stain.data, stain.rect) });
  const fold = clicked ? null : findFold(photo, onPhoto, radius);
  // Keep multi-source dabs when they already fitted cleanly; check translucent blotch/arc stain before returning null,
  // and only replace the whole stroke capsule in the worker when dabs fitted poorly.
  let strokeLen = 0;
  for (let i = 1; i < onPhoto.length; i += 1) strokeLen += Math.hypot(onPhoto[i]!.x - onPhoto[i - 1]!.x, onPhoto[i]!.y - onPhoto[i - 1]!.y);
  if (!clicked && !fold?.line && strokeLen <= 1200) {
    const capsule = strokeCover(onPhoto, radius, rect);
    if (capsule) {
      const roles = new Uint8Array(rect.w * rect.h);
      for (let i = 0; i < roles.length; i += 1) if (healed[i * 4 + 3] !== 255) roles[i] = FILL_IGNORED;
      for (let y = 0; y < capsule.rect.h; y += 1) for (let x = 0; x < capsule.rect.w; x += 1) {
        if (capsule.cover[y * capsule.rect.w + x]! > 0) {
          const p = (capsule.rect.y + y) * rect.w + capsule.rect.x + x;
          if (healed[p * 4 + 3] === 255) roles[p] = FILL_HOLE;
        }
      }
      const spotLift = removeSpotStain({ width: rect.w, height: rect.h, data: new Uint8ClampedArray(healed) }, roles);
      if (spotLift) return Promise.resolve({ rect, now, healed: blend(healed.slice(), new Uint8Array(spotLift), { x: 0, y: 0, w: rect.w, h: rect.h }) });
    }
  }
  const useWholeStroke = !clicked && !fold?.line && stroke.poorStroke;
  const scratch = clicked ? clickCover(stroke, rect, now, healed) : fold?.line ?? (useWholeStroke ? strokeCover(onPhoto, radius, rect) : null);
  if (!scratch) return null;
  const { rect: line, cover } = scratch;
  const singlePiece = clicked || (useWholeStroke && strokeLen <= Math.max(480, radius * 6));
  const near = clicked ? stroke.way : onPhoto.map((point) => ({ x: point.x - line.x, y: point.y - line.y }));
  const pieceOf = singlePiece
    ? Int16Array.from(cover, (v) => (v > 0 ? 0 : -1))
    : piecesAlong(scratch, near, useWholeStroke ? Math.max(PIECE, Math.round(radius * 2.5)) : PIECE);
  /** What the scratch is filled from: the photo without the shade beside it. */
  const ground = fold?.evened?.data ?? healed;
  const filled = ground.slice();
  const pieces = [...new Set(pieceOf)].filter((piece) => piece >= 0).sort((a, b) => a - b);
  const evened = fold?.evened ? blend(healed.slice(), ground, fold.evened.rect) : healed;
  /** The photo with `filled` where the scratch was. */
  const blended = (): Uint8Array => blend(evened.slice(), filled, line, cover);
  /** One piece with its surroundings; the pieces `left` out are neither filled nor copied from. */
  const pieceAt = (piece: number, around: number, left: (other: number) => boolean) => {
    const own = rectOnImage(boundsOf(pieceOf, line, piece, around), { width: rect.w, height: rect.h })!;
    const state = new Uint8Array(own.w * own.h);
    const pixels = new Uint8ClampedArray(cut(filled, { ...rect, x: 0, y: 0 }, own));
    for (let i = 0; i < state.length; i += 1) {
      const px = own.x + i % own.w - line.x;
      const py = own.y + Math.floor(i / own.w) - line.y;
      const other = px < 0 || py < 0 || px >= line.w || py >= line.h ? -1 : pieceOf[py * line.w + px]!;
      if (other === piece) state[i] = FILL_HOLE;
      else if (pixels[i * 4 + 3] !== 255 || (other >= 0 && left(other))) state[i] = FILL_IGNORED;
    }
    const put = (from: Uint8ClampedArray) => {
      for (let i = 0; i < pieceOf.length; i += 1) if (pieceOf[i] === piece) {
        const px = line.x + i % line.w;
        const py = line.y + Math.floor(i / line.w);
        for (let c = 0; c < 3; c += 1) filled[(py * rect.w + px) * 4 + c] = from[((py - own.y) * own.w + px - own.x) * 4 + c]!;
      }
    };
    return { own, state, pixels, put };
  };
  let shownNow: Uint8Array = now;
  // Thin scratches show an instant smooth draft; clicks and whole-stroke replacements keep their painted dabs on screen until the worker finishes.
  if (draft && !clicked && !useWholeStroke) {
    for (const piece of pieces) {
      const { own, state, pixels, put } = pieceAt(piece, DRAFT_SURROUND, (other) => other > piece);
      const smooth = fillSmooth({ width: own.w, height: own.h, data: pixels }, state);
      if (smooth) put(smooth);
    }
    const first = blended();
    draft(rect, now, first);
    shownNow = first;
    filled.set(ground);
  }
  const skipBars = clicked || useWholeStroke;
  const fill = async () => {
    const engine = await import('./selectionFillWorkerFactory').catch(() => null);
    if (!engine || signal.aborted) return null;
    /** Fills one piece from the photo and the pieces already filled; those still to come are left out of it. */
    const fillPiece = async (piece: number, done: (other: number) => boolean): Promise<boolean> => {
      const { own, state, pixels, put } = pieceAt(piece, margin, (other) => !done(other));
      const result = await engine.runSelectionFillWorker(engine.createSelectionFillWorker, {
        kind: 'texture', region: own, pixels, state, ...(skipBars ? { skipBars: true } : {}),
      }, { signal });
      if (result.kind !== 'ok' || signal.aborted) return false;
      put(result.pixels);
      return true;
    };
    // Every other piece first, side by side; the ones between them then join filled ground at both ends.
    for (const turn of [0, 1]) {
      const waiting = pieces.filter((piece) => piece % 2 === turn);
      const work = async (): Promise<boolean> => {
        for (let piece = waiting.shift(); piece !== undefined; piece = waiting.shift()) {
          if (!await fillPiece(piece, (other) => turn === 1 && other % 2 === 0)) return false;
        }
        return true;
      };
      if ((await Promise.all(Array.from({ length: Math.min(AT_ONCE, waiting.length) }, work))).includes(false)) return null;
    }
    return { rect, now: shownNow, healed: blended() };
  };
  return fill();
}

/** Heals the stroke of `session` again and shows it. See `healScratchAgain`, which calls it. */
export function repairStroke(
  session: HealSession, stroke: HealScratchStroke, compositor: Compositor, signal: AbortSignal, waiting: readonly HealPoint[], shown: () => void,
): Promise<void> | null {
  const { document, options, target } = session;
  const toDocument = prepareSourceToDocumentPoint(target.layer);
  const at = { x: 0, y: 0 };
  const show = (rect: PixelRegionRect, now: Uint8Array, healed: Uint8Array): void => {
    for (let y = Math.floor(rect.y / BLOCK) * BLOCK; y < rect.y + rect.h; y += BLOCK) for (let x = Math.floor(rect.x / BLOCK) * BLOCK; x < rect.x + rect.w; x += BLOCK) {
      const x0 = Math.max(x, rect.x);
      const y0 = Math.max(y, rect.y);
      const block = { x: x0, y: y0, w: Math.min(x + BLOCK, rect.x + rect.w) - x0, h: Math.min(y + BLOCK, rect.y + rect.h) - y0 };
      const before = cut(now, rect, block);
      const after = cut(healed, rect, block);
      if (after.some((value, index) => value !== before[index])) uploadHealedRect(session, compositor, block, before, after);
    }
    session.refusal = undefined;
    shown();
  };
  try {
    return healAlong(stroke, {
      draft: show,
      commitPiece: show,
      onRefusal: (message) => { session.refusal = { message }; },
      rest: [...waiting, session.endpoint].map((point) => documentToSourcePoint(target.layer, point)),
      size: target,
      read: (rect) => session.pixels.read(rect),
      strengthAt: (x, y) => (toDocument(x + 0.5, y + 0.5, at) ? options.brushOpacity / 100 * selectionValue(document.selection, at.x, at.y) : 0),
      signal,
    })?.then((result) => {
      if (result && !signal.aborted) show(result.rect, result.now, result.healed);
    }) ?? null;
  } catch (error) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}
