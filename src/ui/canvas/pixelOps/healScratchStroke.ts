import type { Compositor, ReadbackPixels } from '@/engine/Compositor';
import { fillSmooth } from '@/lib/fill/smoothFill';
import { FILL_HOLE, FILL_IGNORED } from '@/lib/fill/textureFill';
import { documentToSourcePoint, prepareSourceToDocumentPoint } from '@/lib/layer/layerTransform';
import type { Layer } from '@/model/Layer';
import type { ScratchCover } from '@/tools/paint/healScratch';
import { findFold } from '@/tools/paint/healShade';
import type { HealSession } from '@/ui/canvas/hooks/interactionTypes';
import { commitBoundedRegionPixelOpTransaction } from './boundedRegionPixelOpTransaction';
import { selectionValue } from './coverage';
import { rectOnImage } from './healPastEdge';
import { healStrokeTileRects, type HealPoint } from './healStroke';
import { healReadableLayer } from './healTurnedLayer';
import type { PixelRegionRect } from './regionTileHistory';

/**
 * A stroke along a scratch, healed once more when the pointer comes up. Dab by dab, each patch under the ring comes
 * from somewhere else: a railing smears, a pattern stains, and bits of the scratch still to come are copied along. The
 * scratch itself is thin: with its line known, only that line is filled, from the photo without it, and all else under
 * the ring is as it was before the stroke. Beside a fold lies a soft shade, and that is evened out in the same stroke.
 * A stroke that shows no line keeps its dabs.
 *
 * A single large click is healed again too where its source fitted only half: such a source brings what lies in its
 * middle along, letters or a whole motif, and the fill continues the surroundings instead.
 */

/** A source this unlike its place, for one click with a ring of at least this radius, fitted only half. */
const POOR_CLICK_SCORE = 3_500;
const CLICK_RADIUS = 40;
/** The surround the fill looks for its texture in, beyond the ring. */
const SURROUND = 60;
const DRAFT_SURROUND = 20;
/** Larger strokes keep what the dabs made of them: reading the photo under them would take too long to wait for. */
const LARGEST_FILL = 2_500_000;
const LARGEST_STROKE = 9_000_000;
/** A long scratch is filled in pieces of about this length, so many at once. */
const PIECE = 200;
const AT_ONCE = 4;
const MOST_KEPT_BYTES = 64 * 1024 * 1024;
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
function piecesAlong({ rect, cover }: ScratchCover, way: readonly HealPoint[]): Int16Array {
  const pieces = new Int16Array(cover.length).fill(-1);
  let length = 0;
  const ofPoint = way.map((point, index) => {
    const before = way[index - 1];
    if (before) length += Math.hypot(point.x - before.x, point.y - before.y);
    return length;
  });
  const count = Math.max(1, Math.round(length / PIECE));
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

/** What one automatic stroke must remember to be healed again as a whole. Points and rectangles are layer pixels. */
export class HealScratchStroke {
  private readonly way: HealPoint[] = [];
  private kept: { readonly rect: PixelRegionRect; readonly data: Uint8Array }[] = [];
  /** The spot the stroke began on: what its dab put there, and how much of each pixel was the spot. */
  private start: { readonly rect: PixelRegionRect; readonly data: Uint8Array; readonly shares: Float32Array } | null = null;
  private bytes = 0;
  private worst = 0;

  constructor(private readonly radius: number) {}

  /** For a round brush of `radius` document pixels. Undefined on a distorted layer: the ring is not round on its pixels. */
  static on({ quad, size, sourceSize }: Layer, radius: number): HealScratchStroke | undefined {
    const across = sourceSize.w / size.w;
    return quad || Math.abs(across * size.h / sourceSize.h - 1) > 0.02 ? undefined : new HealScratchStroke(radius * across);
  }

  /** `score` is how unlike its place the dab's source was; undefined when nothing fitted at all. */
  dab(center: HealPoint, score: number | undefined): void {
    this.way.push(center);
    this.worst = Math.max(this.worst, score ?? 0);
  }

  /** The bytes a dab replaced; for one that grew to hold a whole spot also those it put there, and the spot. */
  keep(rect: PixelRegionRect, data: Uint8Array, spot?: { readonly data: Uint8Array; readonly spotAt: (x: number, y: number) => number }): void {
    this.bytes += data.length;
    if (this.bytes <= MOST_KEPT_BYTES) this.kept.push({ rect, data });
    else this.kept = [];
    // Pressing on a spot asks for it, as a click does. One that a later dab grew for, a dot or a letter, comes back.
    const [press, ...further] = this.way;
    if (spot && press && !further.length && spot.spotAt(Math.floor(press.x) - rect.x, Math.floor(press.y) - rect.y) > 0) {
      this.start = { rect, data: spot.data, shares: Float32Array.from({ length: rect.w * rect.h }, (_, i) => spot.spotAt(i % rect.w, Math.floor(i / rect.w))) };
    }
  }

  /** Whether the dabs may not be left as they are: a stroke may have a line to it, a click may have fitted badly. */
  doubtful(waiting = 0): boolean {
    if (this.bytes > MOST_KEPT_BYTES) return false;
    return this.way.length + waiting > 1 || this.clicked;
  }

  /** One click that found a source, but not a good one. A refused click has kept nothing and stays refused. */
  private get clicked(): boolean {
    return this.way.length === 1 && this.radius >= CLICK_RADIUS && this.kept.length === 1 && this.worst > POOR_CLICK_SCORE;
  }

  /** `healed` is the photo from before the stroke. The spot the stroke began on, wider than its path, stays healed there. */
  private keepStart(healed: Uint8Array, rect: PixelRegionRect, way: readonly HealPoint[]): void {
    if (!this.start) return;
    const { rect: dab, data, shares } = this.start;
    let [all, outside] = [0, 0];
    const strengths = shares.map((share, i) => {
      if (!(share > 0)) return 0;
      all += share;
      if (way.some((point) => Math.hypot(dab.x + i % dab.w + 0.5 - point.x, dab.y + Math.floor(i / dab.w) + 0.5 - point.y) < this.radius)) return share;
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
  private clickCover(rect: PixelRegionRect, now: Uint8Array, before: Uint8Array): { readonly rect: PixelRegionRect; readonly cover: Float32Array } {
    const [center] = this.way as [HealPoint];
    const { rect: dab } = this.kept[0]!;
    const cover = new Float32Array(dab.w * dab.h);
    for (let y = 0; y < dab.h; y += 1) for (let x = 0; x < dab.w; x += 1) {
      const inside = this.radius - Math.hypot(dab.x + x + 0.5 - center.x, dab.y + y + 0.5 - center.y) + 0.5;
      const at = ((dab.y - rect.y + y) * rect.w + dab.x - rect.x + x) * 4;
      const reached = now[at] !== before[at] || now[at + 1] !== before[at + 1] || now[at + 2] !== before[at + 2];
      cover[y * dab.w + x] = reached ? 1 : Math.max(0, Math.min(1, inside));
    }
    return { rect: { ...dab, x: dab.x - rect.x, y: dab.y - rect.y }, cover };
  }

  /**
   * The layer around the stroke now and with only its scratch or its click filled. Null at once when no scratch was
   * found, null later when it could not be filled.
   */
  heal({ draft, rest, size, read, strengthAt, signal }: {
    /** Shows a first repair, in the tones beside the scratch, while the full one is worked out. */
    readonly draft?: (rect: PixelRegionRect, now: Uint8Array, healed: Uint8Array) => void;
    /** The way after the last dab, to where the pointer came up. */
    readonly rest: readonly HealPoint[];
    readonly size: { readonly width: number; readonly height: number };
    readonly read: (rect: PixelRegionRect) => ReadbackPixels | null;
    /** Brush opacity and selection at a layer pixel. */
    readonly strengthAt: (x: number, y: number) => number;
    readonly signal: AbortSignal;
  }): Promise<{ readonly rect: PixelRegionRect; readonly now: Uint8Array; readonly healed: Uint8Array } | null> | null {
    const clicked = this.clicked && rest.length < 2;
    const way = clicked ? this.way : [...this.way, ...rest];
    const margin = Math.ceil(clicked ? Math.max(SURROUND, this.radius * 1.75) : SURROUND);
    const reach = Math.ceil(this.radius) + margin;
    // A dab that grew to hold a whole spot reaches further than the ring: all it changed must lie inside.
    const beside = clicked ? margin : 0;
    const x = Math.floor(Math.min(...way.map((point) => point.x - reach), ...this.kept.map((dab) => dab.rect.x - beside)));
    const y = Math.floor(Math.min(...way.map((point) => point.y - reach), ...this.kept.map((dab) => dab.rect.y - beside)));
    const rect = rectOnImage({
      x, y,
      w: Math.ceil(Math.max(...way.map((point) => point.x + reach), ...this.kept.map((dab) => dab.rect.x + dab.rect.w + beside))) - x,
      h: Math.ceil(Math.max(...way.map((point) => point.y + reach), ...this.kept.map((dab) => dab.rect.y + dab.rect.h + beside))) - y,
    }, size);
    if (!rect || rect.w * rect.h > (clicked ? LARGEST_FILL : LARGEST_STROKE)) return null;
    const shown = read(rect);
    if (!shown) return null;
    const now = new Uint8Array(shown.data);
    const healed = now.slice();
    // The last dab goes first: each one kept what the dabs before it had left.
    for (const { rect: dab, data } of [...this.kept].reverse()) {
      const part = rectOnImage({ ...dab, x: dab.x - rect.x, y: dab.y - rect.y }, { width: rect.w, height: rect.h });
      if (!part) continue;
      for (let row = 0; row < part.h; row += 1) {
        const start = ((part.y + rect.y - dab.y + row) * dab.w + part.x + rect.x - dab.x) * 4;
        healed.set(data.subarray(start, start + part.w * 4), ((part.y + row) * rect.w + part.x) * 4);
      }
    }
    if (!clicked) this.keepStart(healed, rect, way);
    const fold = clicked ? null : findFold({ width: rect.w, height: rect.h, data: healed }, way.map((point) => ({ x: point.x - rect.x, y: point.y - rect.y })), this.radius);
    const scratch = clicked ? this.clickCover(rect, now, healed) : fold?.line;
    if (!scratch) return null;
    const { rect: line, cover } = scratch;
    const near = clicked ? this.way : way.map((point) => ({ x: point.x - rect.x - line.x, y: point.y - rect.y - line.y }));
    const pieceOf = piecesAlong(scratch, near);
    /** What the scratch is filled from: the photo without the shade beside it. */
    const ground = fold?.evened?.data ?? healed;
    const filled = ground.slice();
    const pieces = [...new Set(pieceOf)].filter((piece) => piece >= 0).sort((a, b) => a - b);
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
    const evened = fold?.evened ? blend(healed.slice(), ground, fold.evened.rect) : healed;
    /** The photo with `filled` where the scratch was. */
    const blended = (): Uint8Array => blend(evened.slice(), filled, line, cover);
    /** One piece with its surroundings; the pieces `left` out are neither filled nor copied from. */
    const pieceAt = (piece: number, margin: number, left: (other: number) => boolean) => {
      const own = rectOnImage(boundsOf(pieceOf, line, piece, margin), { width: rect.w, height: rect.h })!;
      const state = new Uint8Array(own.w * own.h);
      const pixels = new Uint8ClampedArray(cut(filled, { ...rect, x: 0, y: 0 }, own));
      for (let i = 0; i < state.length; i += 1) {
        const x = own.x + i % own.w - line.x;
        const y = own.y + Math.floor(i / own.w) - line.y;
        const other = x < 0 || y < 0 || x >= line.w || y >= line.h ? -1 : pieceOf[y * line.w + x]!;
        if (other === piece) state[i] = FILL_HOLE;
        else if (pixels[i * 4 + 3] !== 255 || (other >= 0 && left(other))) state[i] = FILL_IGNORED;
      }
      const put = (from: Uint8ClampedArray) => {
        for (let i = 0; i < pieceOf.length; i += 1) if (pieceOf[i] === piece) {
          const x = line.x + i % line.w;
          const y = line.y + Math.floor(i / line.w);
          for (let c = 0; c < 3; c += 1) filled[(y * rect.w + x) * 4 + c] = from[((y - own.y) * own.w + x - own.x) * 4 + c]!;
        }
      };
      return { own, state, pixels, put };
    };
    let shownNow: Uint8Array = now;
    if (draft && !clicked) {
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
    const fill = async () => {
      const engine = await import('./selectionFillWorkerFactory').catch(() => null);
      if (!engine || signal.aborted) return null;
      /** Fills one piece from the photo and the pieces already filled; those still to come are left out of it. */
      const fillPiece = async (piece: number, done: (other: number) => boolean): Promise<boolean> => {
        const { own, state, pixels, put } = pieceAt(piece, margin, (other) => !done(other));
        const result = await engine.runSelectionFillWorker(engine.createSelectionFillWorker, { kind: 'texture', region: own, pixels, state }, { signal });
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
}

/**
 * Puts `healed` on the stroke's layer over `rect`, checked, and adds the change to the stroke's one History step. What
 * a crop cut away stays as it is on the layer: the stroke never saw it.
 */
export function uploadHealedRect(session: HealSession, compositor: Compositor, rect: PixelRegionRect, before: Uint8Array, healed: Uint8Array): void {
  const { bridge, document, target } = session;
  const original = session.pixels.keepHidden(rect, before);
  const data = session.pixels.keepHidden(rect, healed);
  const id = target.layer.id;
  const captureLive = (rects: readonly { x: number; y: number; width: number; height: number }[]) =>
    bridge.captureDrawableTiles!(id, 'layer', id, rects, { preferHalfFloat: true });
  // The transaction's first capture is the before grid; every later one must read the live layer.
  let beforeCaptured = false;
  commitBoundedRegionPixelOpTransaction({
    expectedDocumentId: document.id, expectedRevision: document.revision,
    original: { width: rect.w, height: rect.h, data: original }, expected: { width: rect.w, height: rect.h, data },
    rects: healStrokeTileRects(rect, target.width, target.height),
    captureTiles: (rects) => {
      if (beforeCaptured) return captureLive(rects);
      beforeCaptured = true;
      return session.tiles.before(rects, captureLive);
    },
    uploadReplaceRegion: () => bridge.applyImageRegion!(id, 'layer', id, target.width, target.height, rect, data, 1, true),
    readbackRegion: () => compositor.readLayerRegionPixelsSrgb(healReadableLayer(target.layer), rect),
    restoreTilesChecked: (desired, current) => bridge.restoreDrawableTilesChecked!(id, 'layer', desired, current),
    commit: (diff) => {
      session.tiles.append(diff);
      return { documentId: document.id, revision: document.revision };
    },
  });
  session.pixels.write(rect, data);
}

/**
 * Null when the dabs' own work stands. `shown` is called after each change to the layer. A rejection leaves some of the
 * stroke replaced: the caller takes all of it back.
 */
export function healScratchAgain(
  session: HealSession, compositor: Compositor | null, signal: AbortSignal, waiting: readonly HealPoint[], shown: () => void,
): Promise<void> | null {
  const { document, options, scratch, target } = session;
  if (!scratch?.doubtful(waiting.length) || !compositor) return null;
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
    return scratch.heal({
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
