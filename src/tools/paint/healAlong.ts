import { fillSmooth } from '@/lib/fill/smoothFill';
import type { ScratchCover } from './healScratch';
import { rectOnImage, type HealRect } from './healRect';
import { findFold } from './healShade';
import { findStain } from './healStain';

export type FoundFold = NonNullable<ReturnType<typeof findFold>>;

/** Same role bytes as `textureFill.ts`, kept local so `healLineAlong` does not pull the fill bundle into callers. */
const FILL_HOLE = 1;
const FILL_IGNORED = 2;

/**
 * A stroke along a scratch, healed once more when the pointer comes up. Dab by dab, each patch under the ring comes
 * from somewhere else: a railing smears, a pattern stains, and bits of the scratch still to come are copied along. The
 * scratch itself is thin: with its line known, only that line is filled, from the photo without it, and all else under
 * the ring is as it was before the stroke. Beside a fold lies a soft shade, and that is evened out in the same stroke.
 * Along a stain, the ring of a coffee cup, nothing is filled: the picture under it is whole and gets its colors back.
 *
 * A click, or a stroke that shows neither line nor stain, keeps its dabs while each of them found a source that fitted.
 * One that fitted only half brings what lies in its middle along, letters or a whole motif, and over a thing larger than
 * the ring the dabs copy that thing onto itself. Then all the ring went over is filled at once, from its surroundings.
 * So is an area that was rubbed over.
 */

interface HealPixels { readonly width: number; readonly height: number; readonly data: Uint8Array }
interface ScratchPoint { x: number; y: number }

/** The dabs that a stroke has already put on the photo; none when a program asks for the line alone. */
interface HealedDabs {
  readonly radius: number;
  /** The photo as it was under each dab, oldest first. */
  readonly kept: readonly { readonly rect: HealRect; readonly data: Uint8Array }[];
  /** What the first dab made of its place, with the share each pixel of it had. */
  readonly start: { readonly rect: HealRect; readonly data: Uint8Array; readonly shares: Float32Array } | null;
}

/** What a stroke along a scratch left behind. */
export interface HealedStroke extends HealedDabs {
  readonly way: readonly ScratchPoint[];
  readonly clicked: boolean;
  /** Whether a dab found no source, or not a good one. */
  readonly poor: boolean;
  /** Whether its whole way was looked along for a line or a stain already. */
  searched: boolean;
}

/** The surround the fill looks for its texture in, beyond the ring: for a thin scratch, and in radii for all under the ring. */
const SURROUND = 60;
const WIDE_SURROUND = 1.75;
const DRAFT_SURROUND = 20;
/** Larger strokes keep what the dabs made of them: reading the photo under them would take too long to wait for. */
const LARGEST_FILL = 2_500_000;
const LARGEST_STROKE = 9_000_000;
/** More than this is not filled in passing, for something to be seen at once. */
const LARGEST_DRAFT = 250_000;
/** Under a ring of a smaller radius the dabs are quick and mostly good: none is skipped. */
const SMALL_RING = 32;
/** A long scratch is filled in pieces of about this length, a wide stroke in pieces of so many radii; so many at once. */
const PIECE = 200;
const WIDE_PIECE = 8;
const AT_ONCE = 8;
/** A spot with more than this share of it outside the ring's path is one of its own, not a piece of the scratch. */
const OWN_SPOT = 0.15;

export const cut = (data: Uint8Array, from: HealRect, part: HealRect): Uint8Array => {
  const out = new Uint8Array(part.w * part.h * 4);
  for (let y = 0; y < part.h; y += 1) {
    const start = ((part.y - from.y + y) * from.w + part.x - from.x) * 4;
    out.set(data.subarray(start, start + part.w * 4), y * part.w * 4);
  }
  return out;
};

/** Which piece of the way each covered pixel belongs to, -1 where nothing is covered. */
function piecesAlong({ rect, cover }: ScratchCover, way: readonly ScratchPoint[], long: number): Int16Array {
  const pieces = new Int16Array(cover.length).fill(-1);
  let length = 0;
  const ofPoint = new Float64Array(way.length);
  for (let index = 1; index < way.length; index += 1) {
    const point = way[index]!, before = way[index - 1]!;
    length += Math.hypot(point.x - before.x, point.y - before.y);
    ofPoint[index] = length;
  }
  const count = Math.max(1, Math.round(length / long));
  if (count === 1) {
    for (let i = 0; i < cover.length; i += 1) if (cover[i]! > 0) pieces[i] = 0;
    return pieces;
  }
  // A point here and there is enough to tell the pieces apart.
  const every = Math.max(1, Math.floor(way.length / count / 16));
  const samples = Math.ceil(way.length / every);
  const sx = new Float32Array(samples), sy = new Float32Array(samples), sp = new Int16Array(samples);
  let m = 0;
  for (let k = 0; k < way.length; k += every) {
    sx[m] = way[k]!.x; sy[m] = way[k]!.y;
    sp[m] = Math.min(count - 1, Math.floor(ofPoint[k]! / length * count));
    m += 1;
  }
  const { w, h } = rect;
  // Bucket samples into 64 px cells so covered pixels check only nearby 3x3 cells; nearest < 64^2 guarantees bit-exactness.
  const shift = 6, cellSq = 4096, gw = (w >> shift) + 1, gh = (h >> shift) + 1;
  const head = new Int32Array(gw * gh).fill(-1), next = new Int32Array(m);
  for (let k = m - 1; k >= 0; k -= 1) {
    const cx = Math.min(gw - 1, Math.max(0, sx[k]! >> shift)), cy = Math.min(gh - 1, Math.max(0, sy[k]! >> shift));
    const cell = cy * gw + cx;
    next[k] = head[cell]!; head[cell] = k;
  }
  for (let y = 0; y < h; y += 1) {
    const row = y * w, cy = y >> shift, y0 = Math.max(0, cy - 1), y1 = Math.min(gh - 1, cy + 1);
    for (let x = 0; x < w; x += 1) {
      const i = row + x;
      if (!(cover[i]! > 0)) continue;
      let nearest = Infinity, best = 0;
      const cx = x >> shift, x0 = Math.max(0, cx - 1), x1 = Math.min(gw - 1, cx + 1);
      for (let gy = y0; gy <= y1; gy += 1) {
        const gRow = gy * gw;
        for (let gx = x0; gx <= x1; gx += 1) {
          for (let k = head[gRow + gx]!; k >= 0; k = next[k]!) {
            const dx = sx[k]! - x, dy = sy[k]! - y, away = dx * dx + dy * dy;
            if (away < nearest) { nearest = away; best = sp[k]!; }
          }
        }
      }
      if (nearest >= cellSq) {
        for (let k = 0; k < m; k += 1) {
          const dx = sx[k]! - x, dy = sy[k]! - y, away = dx * dx + dy * dy;
          if (away < nearest) { nearest = away; best = sp[k]!; }
        }
      }
      pieces[i] = best;
    }
  }
  return pieces;
}

/** The rectangle around each piece, in the pixels `line` is placed in. */
function boundsOf(pieces: Int16Array, line: HealRect): Map<number, HealRect> {
  const bounds = new Map<number, { x: number; y: number; w: number; h: number }>();
  const { x: lx, y: ly, w: lw, h: lh } = line;
  for (let py = 0; py < lh; py += 1) {
    const row = py * lw, y = ly + py;
    for (let px = 0; px < lw; px += 1) {
      const id = pieces[row + px]!;
      if (id < 0) continue;
      const x = lx + px, box = bounds.get(id);
      if (!box) { bounds.set(id, { x, y, w: 1, h: 1 }); continue; }
      if (x < box.x) { box.w += box.x - x; box.x = x; } else if (x >= box.x + box.w) box.w = x - box.x + 1;
      box.h = y - box.y + 1;
    }
  }
  return bounds;
}

/** `healed` is the photo from before the stroke. The spot the stroke began on, wider than its path, stays healed there. */
function keepStart({ start, radius }: HealedDabs, healed: Uint8Array, rect: HealRect, way: readonly ScratchPoint[]): void {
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

/**
 * Whether an area was rubbed over: on most of the way the ring passed close beside where it had been. A scratch is
 * followed once, or there and back on the same line; once round a small stain has about half of its way across from it.
 */
function isRubbed(way: readonly ScratchPoint[], radius: number): boolean {
  // Dabs lie two fifths of the radius apart, so that eight of them are a good way on.
  const every = Math.ceil(way.length / 1_500), points = way.filter((_, index) => index % every === 0);
  const beside = points.filter((one, n) => points.some((other, k) => {
    if (Math.abs(n - k) * every < 8) return false;
    const away = Math.hypot(other.x - one.x, other.y - one.y);
    return away > radius * 0.5 && away < radius * 1.9;
  }));
  return beside.length > points.length * 0.5;
}

/** How far around all that a stroke went over the photo can be read before it is `LARGEST_FILL`. */
function roomAround({ kept, radius }: HealedDabs, way: readonly ScratchPoint[]): number {
  const [w, h] = (['x', 'y'] as const).map((axis) => {
    const [from, to] = [way.map((point) => point[axis] - radius), way.map((point) => point[axis] + radius)];
    for (const { rect } of kept) { from.push(rect[axis]); to.push(rect[axis] + (axis === 'x' ? rect.w : rect.h)); }
    return Math.max(...to) - Math.min(...from) + 2;
  }) as [number, number];
  return Math.floor((Math.hypot(w - h, 2 * Math.sqrt(LARGEST_FILL)) - w - h) / 4);
}

interface Repair { readonly rect: HealRect; readonly now: Uint8Array; readonly healed: Uint8Array }

/** `healing` also takes a cable that crosses the place with nothing on it, instead of carrying it on. */
type FillKind = 'texture' | 'healing';

interface Asked {
  /** Shows a first repair, in the tones beside the scratch, while the full one is worked out. */
  readonly draft?: (rect: HealRect, now: Uint8Array, healed: Uint8Array) => void;
  readonly size: { readonly width: number; readonly height: number };
  readonly read: (rect: HealRect) => HealPixels | null;
  /** Brush opacity and selection at a layer pixel. */
  readonly strengthAt: (x: number, y: number) => number;
  readonly signal: AbortSignal;
  /** What covers the line on this photo, from a program that has measured it; without an answer the brush looks for a scratch itself. */
  readonly cover?: (photo: HealPixels, way: readonly ScratchPoint[]) => ScratchCover | null;
  /** The line is known to hide the photo under it: no stain and no fold is looked for. */
  readonly solid?: boolean;
  /** Target piece length for splitting long lines on high-resolution photos (defaults to `PIECE`). */
  readonly pieceLength?: number;
  /** Texture surround margin in pixels around each piece (defaults to `SURROUND`). */
  readonly surround?: number;
  /** Optional async fold detector so `healLineAlong` callers can offload `findFold` to a worker that already bundles it. */
  readonly fold?: (photo: HealPixels, way: readonly ScratchPoint[], radius: number) => Promise<FoundFold | null>;
  /** Fills the pixels of `rect` marked as a hole from the others; several run side by side. */
  readonly fill: (rect: HealRect, pixels: Uint8ClampedArray<ArrayBuffer>, state: Uint8Array<ArrayBuffer>, kind: FillKind) => Promise<Uint8ClampedArray | null>;
}

/** The layer around a stroke: as it is now and as it was before, and the way of the stroke on it. */
interface Under {
  readonly rect: HealRect;
  readonly now: Uint8Array;
  readonly before: Uint8Array;
  readonly way: readonly ScratchPoint[];
  /** Puts `from` on `to` where `part` says, as strongly as the brush and the selection allow. */
  readonly blend: (to: Uint8Array, from: Uint8Array, part: HealRect, share?: Float32Array) => Uint8Array;
}

/** `beside` is how much more is read around the dabs themselves. Null where that is more than `largest`. */
function layerUnder(
  stroke: HealedDabs,
  way: readonly ScratchPoint[],
  surround: number,
  beside: number,
  largest: number,
  { size, read, strengthAt }: Asked,
  keepFirst?: typeof keepStart,
): Under | null {
  const { kept } = stroke, reach = Math.ceil(stroke.radius) + surround;
  const x = Math.floor(Math.min(...way.map((point) => point.x - reach), ...kept.map((dab) => dab.rect.x - beside)));
  const y = Math.floor(Math.min(...way.map((point) => point.y - reach), ...kept.map((dab) => dab.rect.y - beside)));
  const rect = rectOnImage({
    x, y,
    w: Math.ceil(Math.max(...way.map((point) => point.x + reach), ...kept.map((dab) => dab.rect.x + dab.rect.w + beside))) - x,
    h: Math.ceil(Math.max(...way.map((point) => point.y + reach), ...kept.map((dab) => dab.rect.y + dab.rect.h + beside))) - y,
  }, size);
  const shown = rect && rect.w * rect.h <= largest ? read(rect) : null;
  if (!rect || !shown) return null;
  const now = new Uint8Array(shown.data);
  const needsCopy = kept.length > 0 || (keepFirst !== undefined && stroke.start !== null && way.length > 1);
  const before = needsCopy ? now.slice() : now;
  // The last dab goes first: each one kept what the dabs before it had left.
  for (const { rect: dab, data } of [...kept].reverse()) {
    const part = rectOnImage({ ...dab, x: dab.x - rect.x, y: dab.y - rect.y }, { width: rect.w, height: rect.h });
    if (!part) continue;
    for (let row = 0; row < part.h; row += 1) {
      const start = ((part.y + rect.y - dab.y + row) * dab.w + part.x + rect.x - dab.x) * 4;
      before.set(data.subarray(start, start + part.w * 4), ((part.y + row) * rect.w + part.x) * 4);
    }
  }
  if (keepFirst && way.length > 1) keepFirst(stroke, before, rect, way);
  return {
    rect, now, before,
    way: way.map((point) => ({ x: point.x - rect.x, y: point.y - rect.y })),
    blend(to, from, part, share) {
      const { x: px0, y: py0, w: pw, h: ph } = part;
      for (let dy = 0; dy < ph; dy += 1) {
        const row = dy * pw, dstRow = (py0 + dy) * rect.w + px0, gy = rect.y + py0 + dy;
        for (let dx = 0; dx < pw; dx += 1) {
          const s = share ? share[row + dx]! : 1;
          if (s === 0) continue;
          const offset = (dstRow + dx) * 4;
          if (before[offset + 3] === 0) continue;
          const r0 = to[offset]!, g0 = to[offset + 1]!, b0 = to[offset + 2]!;
          const r1 = from[offset]!, g1 = from[offset + 1]!, b1 = from[offset + 2]!;
          if (r0 === r1 && g0 === g1 && b0 === b1) continue;
          const strength = s * strengthAt(rect.x + px0 + dx, gy);
          to[offset] = Math.round(r0 + (r1 - r0) * strength);
          to[offset + 1] = Math.round(g0 + (g1 - g0) * strength);
          to[offset + 2] = Math.round(b0 + (b1 - b0) * strength);
        }
      }
      return to;
    },
  };
}

/** Everything the ring went over on its way, and what the dabs reached beyond it to hold a whole spot. */
function ringCover({ rect: { w, h }, now, before, way }: Under, radius: number): ScratchCover {
  const cover = new Float32Array(w * h);
  way.forEach((to, index) => {
    const from = way[index - 1] ?? to;
    const [vx, vy] = [to.x - from.x, to.y - from.y];
    const long = vx * vx + vy * vy || 1;
    const y1 = Math.min(h, Math.max(from.y, to.y) + radius + 1);
    const x1 = Math.min(w, Math.max(from.x, to.x) + radius + 1);
    for (let y = Math.max(0, Math.floor(Math.min(from.y, to.y) - radius)); y < y1; y += 1) {
      for (let x = Math.max(0, Math.floor(Math.min(from.x, to.x) - radius)); x < x1; x += 1) {
        const along = Math.max(0, Math.min(1, ((x + 0.5 - from.x) * vx + (y + 0.5 - from.y) * vy) / long));
        const inside = radius - Math.hypot(x + 0.5 - from.x - along * vx, y + 0.5 - from.y - along * vy) + 0.5;
        if (inside > cover[y * w + x]!) cover[y * w + x] = Math.min(1, inside);
      }
    }
  });
  for (let i = 0, at = 0; i < cover.length; i += 1, at += 4) {
    if (now[at] !== before[at] || now[at + 1] !== before[at + 1] || now[at + 2] !== before[at + 2]) cover[i] = 1;
  }
  return { rect: { x: 0, y: 0, w, h }, cover };
}

/** What is to be filled: the pieces of `cover`, from `ground`, the photo without the shade beside a scratch. */
interface ToFill {
  readonly cover: ScratchCover;
  readonly pieceOf: Int16Array;
  readonly ground: Uint8Array;
  /** The photo as it is to be beside what is filled. */
  readonly evened: Uint8Array;
  readonly kind: FillKind;
  readonly surround: number;
}

async function fillUnder(
  { rect, now, blend }: Under,
  { cover: { rect: line, cover }, pieceOf, ground, evened, kind, surround }: ToFill,
  { signal, fill }: Asked,
  draft?: Asked['draft'],
  smoothFill?: typeof fillSmooth,
): Promise<Repair | null> {
  const filled = ground.slice();
  const bounds = boundsOf(pieceOf, line), pieces = [...bounds.keys()].sort((a, b) => a - b);
  /** The photo with `filled` where the scratch was. */
  const blended = (): Uint8Array => blend(evened.slice(), filled, line, cover);
  /** One piece with its surroundings; the pieces `left` out are neither filled nor copied from. */
  const pieceAt = (piece: number, around: number, left: (other: number) => boolean) => {
    const { x, y, w, h } = bounds.get(piece)!, own = rectOnImage({ x: x - around, y: y - around, w: w + around * 2, h: h + around * 2 }, { width: rect.w, height: rect.h })!;
    const state = new Uint8Array(own.w * own.h);
    const pixels = new Uint8ClampedArray(cut(filled, { ...rect, x: 0, y: 0 }, own));
    for (let oy = 0; oy < own.h; oy += 1) {
      const py = own.y + oy - line.y;
      const inY = py >= 0 && py < line.h;
      const lineRow = py * line.w, ownRow = oy * own.w;
      for (let ox = 0; ox < own.w; ox += 1) {
        const i = ownRow + ox, px = own.x + ox - line.x;
        const other = inY && px >= 0 && px < line.w ? pieceOf[lineRow + px]! : -1;
        if (other === piece) state[i] = FILL_HOLE;
        else if (pixels[i * 4 + 3] !== 255 || (other >= 0 && left(other))) state[i] = FILL_IGNORED;
      }
    }
    // Reads `pieceOf` rather than `state` so callers may transfer `state.buffer` to a fill worker without copying.
    const put = (from: Uint8ClampedArray) => {
      const yStart = Math.max(0, line.y - own.y), yEnd = Math.min(own.h, line.y + line.h - own.y);
      const xStart = Math.max(0, line.x - own.x), xEnd = Math.min(own.w, line.x + line.w - own.x);
      for (let oy = yStart; oy < yEnd; oy += 1) {
        const lineRow = (own.y + oy - line.y) * line.w + own.x - line.x;
        const dstRow = (own.y + oy) * rect.w + own.x;
        const srcRow = oy * own.w;
        for (let ox = xStart; ox < xEnd; ox += 1) {
          if (pieceOf[lineRow + ox] !== piece) continue;
          const to = (dstRow + ox) * 4, at = (srcRow + ox) * 4;
          filled[to] = from[at]!; filled[to + 1] = from[at + 1]!; filled[to + 2] = from[at + 2]!;
        }
      }
    };
    return { own, state, pixels, put };
  };
  let shownNow = now;
  if (draft && smoothFill) {
    for (const piece of pieces) {
      const { own, state, pixels, put } = pieceAt(piece, DRAFT_SURROUND, (other) => other > piece);
      const smooth = smoothFill({ width: own.w, height: own.h, data: pixels }, state);
      if (smooth) put(smooth);
    }
    shownNow = blended();
    draft(rect, now, shownNow);
    filled.set(ground);
  }
  if (signal.aborted) return null;
  /** Fills one piece from the photo and the pieces already filled; those still to come are left out of it. */
  const fillPiece = async (piece: number, done: (other: number) => boolean): Promise<boolean> => {
    const { own, state, pixels, put } = pieceAt(piece, surround, (other) => !done(other));
    const result = await fill(own, pixels, state, kind);
    if (!result || signal.aborted) return false;
    put(result);
    return true;
  };
  // Every other piece first; each piece between them begins as soon as all even pieces within its surround have finished.
  const evenPieces = pieces.filter((piece) => piece % 2 === 0);
  const oddDeps = new Map<number, number[]>();
  for (const odd of pieces) {
    if (odd % 2 === 0) continue;
    const b = bounds.get(odd)!;
    oddDeps.set(odd, evenPieces.filter((p) => {
      const o = bounds.get(p)!;
      return o.x < b.x + b.w + surround && o.x + o.w > b.x - surround && o.y < b.y + b.h + surround && o.y + o.h > b.y - surround;
    }));
  }
  const finished = new Set<number>(), ready = [...evenPieces];
  for (const [odd, deps] of oddDeps) if (!deps.length) { oddDeps.delete(odd); ready.push(odd); }
  let failed = false, active = 0;
  await new Promise<void>((resolve) => {
    const launch = (): void => {
      while (!failed && active < AT_ONCE && ready.length > 0) {
        const piece = ready.shift()!;
        active += 1;
        void fillPiece(piece, (other) => piece % 2 === 1 && other % 2 === 0).then((ok) => {
          active -= 1;
          if (!ok) failed = true;
          else {
            finished.add(piece);
            if (piece % 2 === 0) for (const [odd, deps] of oddDeps) {
              if (deps.every((d) => finished.has(d))) { oddDeps.delete(odd); ready.push(odd); }
            }
          }
          if (failed || (active === 0 && ready.length === 0)) resolve();
          else launch();
        });
      }
      if (!failed && active === 0 && ready.length === 0) resolve();
    };
    launch();
  });
  if (failed || oddDeps.size > 0) return null;
  return { rect, now: shownNow, healed: blended() };
}

function finishLine(under: Under, fold: FoundFold | null, asked: Asked, smoothFill?: typeof fillSmooth): Promise<Repair | null> | null {
  const { rect, before, blend } = under, photo = { width: rect.w, height: rect.h, data: before };
  const evened = fold?.evened, ground = evened?.data ?? before;
  const line = asked.cover?.({ ...photo, data: ground }, under.way) ?? fold?.line;
  if (!line) return null;
  return fillUnder(under, {
    cover: line, pieceOf: piecesAlong(line, under.way.map((point) => ({ x: point.x - line.rect.x, y: point.y - line.rect.y })), asked.pieceLength ?? PIECE),
    ground, evened: evened ? blend(before.slice(), ground, evened.rect) : before, kind: 'texture', surround: asked.surround ?? SURROUND,
  }, asked, asked.draft, smoothFill);
}

/** Takes the stain off that a stroke was drawn along, or fills its scratch or fold. Null at once when there is none. */
export async function healLineAlong(stroke: HealedDabs, way: readonly ScratchPoint[], asked: Asked): Promise<Repair | null> {
  const { radius } = stroke, under = layerUnder(stroke, way, SURROUND, 0, asked.cover ? Infinity : LARGEST_STROKE, asked);
  if (!under) return null;
  const { rect, now, before, blend } = under, photo = { width: rect.w, height: rect.h, data: before };
  const stain = asked.solid ? null : findStain(photo, under.way, radius);
  if (stain) return { rect, now, healed: blend(before.slice(), stain.data, stain.rect) };
  const fold = asked.solid || !asked.fold ? null : await asked.fold(photo, under.way, radius);
  return finishLine(under, fold, asked);
}

function healLineWith(stroke: HealedDabs, way: readonly ScratchPoint[], asked: Asked, smoothFill?: typeof fillSmooth, keepFirst?: typeof keepStart, detectFold?: typeof findFold): Promise<Repair | null> | null {
  // Nobody holds a brush and waits for it while a program heals a line.
  const { radius } = stroke, under = layerUnder(stroke, way, SURROUND, 0, asked.cover ? Infinity : LARGEST_STROKE, asked, keepFirst);
  if (!under) return null;
  const { rect, now, before, blend } = under, photo = { width: rect.w, height: rect.h, data: before };
  // First: the dark rim of a stain is a line too, and filled by itself it would leave the rest of the stain.
  const stain = asked.solid ? null : findStain(photo, under.way, radius);
  if (stain) return Promise.resolve({ rect, now, healed: blend(before.slice(), stain.data, stain.rect) });
  const fold = asked.solid || !detectFold ? null : detectFold(photo, under.way, radius);
  return finishLine(under, fold, asked, smoothFill);
}

/**
 * The layer around the stroke now and with only its scratch filled, its stain taken off, or all of it filled. `rest` is
 * the way after the last dab, to where the pointer came up. Null at once when the dabs may stay as they are, null later
 * when it could not be filled.
 */
export function healAlong(stroke: HealedStroke, { rest, ...asked }: Asked & { readonly rest: readonly ScratchPoint[] }): Promise<Repair | null> | null {
  const { radius } = stroke;
  const clicked = stroke.clicked && rest.length < 2;
  const way = clicked ? stroke.way : [...stroke.way, ...rest];
  const followed = !clicked && !isRubbed(way, radius);
  if (followed) {
    const healed = stroke.searched ? null : healLineWith(stroke, way, asked, fillSmooth, keepStart, findFold);
    stroke.searched = true;
    if (healed || !stroke.poor) return healed;
  }
  // Dabs still to come are skipped only where a first repair is shown in their place: the next press keeps no more than what is shown.
  const early = rest.length > 1;
  if (early && radius < SMALL_RING) return null;
  const surround = Math.max(SURROUND, Math.min(Math.ceil(radius * WIDE_SURROUND), roomAround(stroke, way)));
  // A dab that grew to hold a whole spot reaches further than the ring: all it changed must lie inside.
  const under = layerUnder(stroke, way, surround, surround, LARGEST_FILL, asked, keepStart);
  if (!under) return null;
  const cover = ringCover(under, radius), pieceOf = piecesAlong(cover, followed ? under.way.filter((_, index) => index % 3 === 0) : under.way.slice(0, 1), radius * WIDE_PIECE);
  const quick = pieceOf.reduce((sum, piece) => sum + (piece < 0 ? 0 : 1), 0) < LARGEST_DRAFT;
  if (early && !quick) return null;
  return fillUnder(under, { cover, pieceOf, ground: under.before, evened: under.before, kind: 'healing', surround }, asked, quick && (early || stroke.kept.length === 0) ? asked.draft : undefined, fillSmooth);
}
