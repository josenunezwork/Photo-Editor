import type { Compositor, ReadbackPixels } from '@/engine/Compositor';
import { fillSmooth } from '@/lib/fill/smoothFill';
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
 *
 * A click, or a stroke that shows neither line nor stain, keeps its dabs while each of them found a source that fitted.
 * One that fitted only half brings what lies in its middle along, letters or a whole motif, and over a thing larger than
 * the ring the dabs copy that thing onto itself. Then all the ring went over is filled at once, from its surroundings.
 * So is an area that was rubbed over.
 *
 * No install carries this file: `healScratchStroke.ts` records the stroke and asks for it.
 */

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
const AT_ONCE = 4;
/** Edge of one checked upload, a multiple of the stroke's history tiles. */
const BLOCK = 256;
/** A spot with more than this share of it outside the ring's path is one of its own, not a piece of the scratch. */
const OWN_SPOT = 0.15;

const cut = (data: Uint8Array, from: PixelRegionRect, part: PixelRegionRect): Uint8Array => {
  const out = new Uint8Array(part.w * part.h * 4);
  for (let y = 0; y < part.h; y += 1) {
    const start = ((part.y - from.y + y) * from.w + part.x - from.x) * 4;
    out.set(data.subarray(start, start + part.w * 4), y * part.w * 4);
  }
  return out;
};

/** Which piece of the way each covered pixel belongs to, -1 where nothing is covered. */
function piecesAlong({ rect, cover }: ScratchCover, way: readonly HealPoint[], long: number): Int16Array {
  const pieces = new Int16Array(cover.length).fill(-1);
  let length = 0;
  const ofPoint = way.map((point, index) => {
    const before = way[index - 1];
    if (before) length += Math.hypot(point.x - before.x, point.y - before.y);
    return length;
  });
  const count = Math.max(1, Math.round(length / long));
  for (let i = 0; i < cover.length; i += 1) {
    if (!(cover[i]! > 0)) continue;
    if (count === 1) { pieces[i] = 0; continue; }
    let nearest = Infinity;
    for (let k = 0; k < way.length; k += 1) {
      const away = (way[k]!.x - i % rect.w) ** 2 + (way[k]!.y - Math.floor(i / rect.w)) ** 2;
      if (away < nearest) { nearest = away; pieces[i] = Math.min(count - 1, Math.floor(ofPoint[k]! / length * count)); }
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

/**
 * Whether an area was rubbed over: on most of the way the ring passed close beside where it had been. A scratch is
 * followed once, or there and back on the same line; once round a small stain has about half of its way across from it.
 */
function isRubbed(way: readonly HealPoint[], radius: number): boolean {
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
function roomAround({ kept, radius }: HealScratchStroke, way: readonly HealPoint[]): number {
  const [w, h] = (['x', 'y'] as const).map((axis) => {
    const [from, to] = [way.map((point) => point[axis] - radius), way.map((point) => point[axis] + radius)];
    for (const { rect } of kept) { from.push(rect[axis]); to.push(rect[axis] + (axis === 'x' ? rect.w : rect.h)); }
    return Math.max(...to) - Math.min(...from) + 2;
  }) as [number, number];
  return Math.floor((Math.hypot(w - h, 2 * Math.sqrt(LARGEST_FILL)) - w - h) / 4);
}

interface Repair { readonly rect: PixelRegionRect; readonly now: Uint8Array; readonly healed: Uint8Array }

interface Asked {
  /** Shows a first repair, in the tones beside the scratch, while the full one is worked out. */
  readonly draft?: (rect: PixelRegionRect, now: Uint8Array, healed: Uint8Array) => void;
  /** The way after the last dab, to where the pointer came up. */
  readonly rest: readonly HealPoint[];
  readonly size: { readonly width: number; readonly height: number };
  readonly read: (rect: PixelRegionRect) => ReadbackPixels | null;
  /** Brush opacity and selection at a layer pixel. */
  readonly strengthAt: (x: number, y: number) => number;
  readonly signal: AbortSignal;
}

/** The layer around a stroke: as it is now and as it was before, and the way of the stroke on it. */
interface Under {
  readonly rect: PixelRegionRect;
  readonly now: Uint8Array;
  readonly before: Uint8Array;
  readonly way: readonly HealPoint[];
  /** Puts `from` on `to` where `part` says, as strongly as the brush and the selection allow. */
  readonly blend: (to: Uint8Array, from: Uint8Array, part: PixelRegionRect, share?: Float32Array) => Uint8Array;
}

/** `beside` is how much more is read around the dabs themselves. Null where that is more than `largest`. */
function layerUnder(stroke: HealScratchStroke, way: readonly HealPoint[], surround: number, beside: number, largest: number, { size, read, strengthAt }: Asked): Under | null {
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
  const now = new Uint8Array(shown.data), before = now.slice();
  // The last dab goes first: each one kept what the dabs before it had left.
  for (const { rect: dab, data } of [...kept].reverse()) {
    const part = rectOnImage({ ...dab, x: dab.x - rect.x, y: dab.y - rect.y }, { width: rect.w, height: rect.h });
    if (!part) continue;
    for (let row = 0; row < part.h; row += 1) {
      const start = ((part.y + rect.y - dab.y + row) * dab.w + part.x + rect.x - dab.x) * 4;
      before.set(data.subarray(start, start + part.w * 4), ((part.y + row) * rect.w + part.x) * 4);
    }
  }
  if (way.length > 1) keepStart(stroke, before, rect, way);
  return {
    rect, now, before,
    way: way.map((point) => ({ x: point.x - rect.x, y: point.y - rect.y })),
    blend(to, from, part, share) {
      for (let i = 0; i < part.w * part.h; i += 1) {
        const px = part.x + i % part.w;
        const py = part.y + Math.floor(i / part.w);
        const offset = (py * rect.w + px) * 4;
        const same = from[offset] === to[offset] && from[offset + 1] === to[offset + 1] && from[offset + 2] === to[offset + 2];
        if (same || share?.[i] === 0 || before[offset + 3] === 0) continue;
        const strength = (share?.[i] ?? 1) * strengthAt(rect.x + px, rect.y + py);
        for (let c = 0; c < 3; c += 1) to[offset + c] = Math.round(to[offset + c]! + (from[offset + c]! - to[offset + c]!) * strength);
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
  readonly kind: 'texture' | 'healing';
  readonly surround: number;
}

async function fillUnder({ rect, now, blend }: Under, { cover: { rect: line, cover }, pieceOf, ground, evened, kind, surround }: ToFill, signal: AbortSignal, draft: Asked['draft']): Promise<Repair | null> {
  const filled = ground.slice();
  const pieces = [...new Set(pieceOf)].filter((piece) => piece >= 0).sort((a, b) => a - b);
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
  let shownNow = now;
  if (draft) {
    for (const piece of pieces) {
      const { own, state, pixels, put } = pieceAt(piece, DRAFT_SURROUND, (other) => other > piece);
      const smooth = fillSmooth({ width: own.w, height: own.h, data: pixels }, state);
      if (smooth) put(smooth);
    }
    shownNow = blended();
    draft(rect, now, shownNow);
    filled.set(ground);
  }
  const engine = await import('./selectionFillWorkerFactory').catch(() => null);
  if (!engine || signal.aborted) return null;
  /** Fills one piece from the photo and the pieces already filled; those still to come are left out of it. */
  const fillPiece = async (piece: number, done: (other: number) => boolean): Promise<boolean> => {
    const { own, state, pixels, put } = pieceAt(piece, surround, (other) => !done(other));
    const result = await engine.runSelectionFillWorker(engine.createSelectionFillWorker, { kind, region: own, pixels, state }, { signal, idea: 'if-here' });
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
}

/** Takes the stain off that a stroke was drawn along, or fills its scratch or fold. Null at once when there is none. */
function healLine(stroke: HealScratchStroke, way: readonly HealPoint[], asked: Asked): Promise<Repair | null> | null {
  const { radius } = stroke, under = layerUnder(stroke, way, SURROUND, 0, LARGEST_STROKE, asked);
  if (!under) return null;
  const { rect, now, before, blend } = under, photo = { width: rect.w, height: rect.h, data: before };
  // First: the dark rim of a stain is a line too, and filled by itself it would leave the rest of the stain.
  const stain = findStain(photo, under.way, radius);
  if (stain) return Promise.resolve({ rect, now, healed: blend(before.slice(), stain.data, stain.rect) });
  const fold = findFold(photo, under.way, radius);
  if (!fold) return null;
  const { line, evened } = fold, ground = evened?.data ?? before;
  return fillUnder(under, {
    cover: line, pieceOf: piecesAlong(line, under.way.map((point) => ({ x: point.x - line.rect.x, y: point.y - line.rect.y })), PIECE),
    ground, evened: evened ? blend(before.slice(), ground, evened.rect) : before, kind: 'texture', surround: SURROUND,
  }, asked.signal, asked.draft);
}

/**
 * The layer around the stroke now and with only its scratch filled, its stain taken off, or all of it filled. Null at
 * once when the dabs may stay as they are, null later when it could not be filled.
 */
export function healAlong(stroke: HealScratchStroke, asked: Asked): Promise<Repair | null> | null {
  const { radius } = stroke, { rest, signal } = asked;
  const clicked = stroke.clicked && rest.length < 2;
  const way = clicked ? stroke.way : [...stroke.way, ...rest];
  const followed = !clicked && !isRubbed(way, radius);
  if (followed) {
    const healed = stroke.searched ? null : healLine(stroke, way, asked);
    stroke.searched = true;
    if (healed || !stroke.poor) return healed;
  }
  // Dabs still to come are skipped only where a first repair is shown in their place: the next press keeps no more than what is shown.
  const early = rest.length > 1;
  if (early && radius < SMALL_RING) return null;
  const surround = Math.max(SURROUND, Math.min(Math.ceil(radius * WIDE_SURROUND), roomAround(stroke, way)));
  // A dab that grew to hold a whole spot reaches further than the ring: all it changed must lie inside.
  const under = layerUnder(stroke, way, surround, surround, LARGEST_FILL, asked);
  if (!under) return null;
  const cover = ringCover(under, radius), pieceOf = piecesAlong(cover, followed ? under.way.filter((_, index) => index % 3 === 0) : under.way.slice(0, 1), radius * WIDE_PIECE);
  const quick = pieceOf.reduce((sum, piece) => sum + (piece < 0 ? 0 : 1), 0) < LARGEST_DRAFT;
  if (early && !quick) return null;
  return fillUnder(under, { cover, pieceOf, ground: under.before, evened: under.before, kind: 'healing', surround }, signal, quick && (early || stroke.kept.length === 0) ? asked.draft : undefined);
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
      if (!after.some((value, index) => value !== before[index])) continue;
      uploadHealedRect(session, compositor, block, before, after);
      // What a dab could not heal is healed now. On an empty layer nothing is, and its message stays.
      session.refusal = undefined;
    }
    shown();
  };
  try {
    return healAlong(stroke, {
      draft: show,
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
