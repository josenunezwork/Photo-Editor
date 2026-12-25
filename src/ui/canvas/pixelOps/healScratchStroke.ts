import type { Compositor, ReadbackPixels } from '@/engine/Compositor';
import { FILL_HOLE, FILL_IGNORED } from '@/lib/fill/textureFill';
import { findScratch } from '@/tools/paint/healScratch';
import type { HealSession } from '@/ui/canvas/hooks/interactionTypes';
import { commitBoundedRegionPixelOpTransaction } from './boundedRegionPixelOpTransaction';
import { selectionValue } from './coverage';
import { rectOnImage } from './healPastEdge';
import { healStrokeTileRects, type HealPoint } from './healStroke';
import { healReadableLayer } from './healTurnedLayer';
import type { PixelRegionRect } from './regionTileHistory';

/**
 * A scratch across print, a face or an edge, healed once more as one piece when the pointer comes up. Dab by dab,
 * each patch under the ring comes from somewhere else, and where nothing nearby fits they smear. The scratch itself
 * is thin: with its line known, only that line is filled and all else under the ring is as it was before the stroke.
 *
 * A single large click is healed again too where its source fitted only half: such a source brings what lies in its
 * middle along, letters or a whole motif, and the fill continues the surroundings instead.
 */

/** A source this unlike its place, for this share of the dabs: the ground is not one that dabs heal without a trace. */
const POOR_SCORE = 8_500;
const POOR_SHARE = 0.2;
/** The same for one click with a ring of at least this radius. */
const POOR_CLICK_SCORE = 3_500;
const CLICK_RADIUS = 40;
/** The surround the fill looks for its texture in, beyond the ring. */
const SURROUND = 60;
/** Larger strokes keep what the dabs made of them: the fill would take too long to wait for. */
const LARGEST_FILL = 2_500_000;
const MOST_KEPT_BYTES = 64 * 1024 * 1024;
/** Edge of one checked upload, a multiple of the stroke's history tiles. */
const BLOCK = 256;

const cut = (data: Uint8Array, from: PixelRegionRect, part: PixelRegionRect): Uint8Array => {
  const out = new Uint8Array(part.w * part.h * 4);
  for (let y = 0; y < part.h; y += 1) {
    const start = ((part.y - from.y + y) * from.w + part.x - from.x) * 4;
    out.set(data.subarray(start, start + part.w * 4), y * part.w * 4);
  }
  return out;
};

/** What one automatic stroke must remember to be healed again as a whole. Points and rectangles are layer pixels. */
export class HealScratchStroke {
  private readonly way: HealPoint[] = [];
  private kept: { readonly rect: PixelRegionRect; readonly data: Uint8Array }[] = [];
  private bytes = 0;
  private poor = 0;
  private worst = 0;

  constructor(private readonly radius: number) {}

  /** `score` is how unlike its place the dab's source was; undefined when nothing fitted at all. */
  dab(center: HealPoint, score: number | undefined): void {
    this.way.push(center);
    this.worst = Math.max(this.worst, score ?? 0);
    if (score === undefined || score > POOR_SCORE) this.poor += 1;
  }

  /** The bytes a dab replaced. */
  keep(rect: PixelRegionRect, data: Uint8Array): void {
    this.bytes += data.length;
    if (this.bytes <= MOST_KEPT_BYTES) this.kept.push({ rect, data });
    else this.kept = [];
  }

  /** Whether the dabs fitted too badly to be left as they are. */
  get doubtful(): boolean {
    if (this.bytes > MOST_KEPT_BYTES) return false;
    return this.clicked || (this.way.length > 1 && this.poor > this.way.length * POOR_SHARE);
  }

  /** One click that found a source, but not a good one. A refused click has kept nothing and stays refused. */
  private get clicked(): boolean {
    return this.way.length === 1 && this.radius >= CLICK_RADIUS && this.kept.length === 1 && this.worst > POOR_CLICK_SCORE;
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

  /** The layer around the stroke now and with only its scratch or its click filled, or null when no scratch was found. */
  async heal({ end, size, read, strengthAt, signal }: {
    readonly end: HealPoint;
    readonly size: { readonly width: number; readonly height: number };
    readonly read: (rect: PixelRegionRect) => ReadbackPixels | null;
    /** Brush opacity and selection at a layer pixel. */
    readonly strengthAt: (x: number, y: number) => number;
    readonly signal: AbortSignal;
  }): Promise<{ readonly rect: PixelRegionRect; readonly now: Uint8Array; readonly healed: Uint8Array } | null> {
    const { clicked } = this;
    const way = clicked ? this.way : [...this.way, end];
    const reach = Math.ceil(this.radius + (clicked ? Math.max(SURROUND, this.radius * 1.75) : SURROUND));
    const x = Math.floor(Math.min(...way.map((point) => point.x))) - reach;
    const y = Math.floor(Math.min(...way.map((point) => point.y))) - reach;
    const rect = rectOnImage({
      x, y,
      w: Math.ceil(Math.max(...way.map((point) => point.x))) + reach - x,
      h: Math.ceil(Math.max(...way.map((point) => point.y))) + reach - y,
    }, size);
    if (!rect || rect.w * rect.h > LARGEST_FILL) return null;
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
    const scratch = clicked ? this.clickCover(rect, now, healed) : findScratch({ width: rect.w, height: rect.h, data: healed }, way.map((point) => ({ x: point.x - rect.x, y: point.y - rect.y })), this.radius);
    if (!scratch) return null;
    const { rect: line, cover } = scratch;
    const state = new Uint8Array(rect.w * rect.h);
    for (let i = 0; i < state.length; i += 1) if (healed[i * 4 + 3] !== 255) state[i] = FILL_IGNORED;
    for (let i = 0; i < cover.length; i += 1) if (cover[i]! > 0) state[(line.y + Math.floor(i / line.w)) * rect.w + line.x + i % line.w] = FILL_HOLE;
    const engine = await import('./selectionFillWorkerFactory').catch(() => null);
    if (!engine || signal.aborted) return null;
    const filled = await engine.runSelectionFillWorker(engine.createSelectionFillWorker, {
      kind: 'texture', region: rect, original: { width: rect.w, height: rect.h, data: now }, pixels: new Uint8ClampedArray(healed), state,
      coverage: cover, changed: { ...line, x: rect.x + line.x, y: rect.y + line.y },
    }, { signal });
    if (filled.kind !== 'ok' || signal.aborted) return null;
    for (let i = 0; i < cover.length; i += 1) {
      const px = line.x + i % line.w;
      const py = line.y + Math.floor(i / line.w);
      const offset = (py * rect.w + px) * 4;
      if (!(cover[i]! > 0) || healed[offset + 3] === 0) continue;
      const strength = cover[i]! * strengthAt(rect.x + px, rect.y + py);
      for (let c = 0; c < 3; c += 1) healed[offset + c] = Math.round(healed[offset + c]! + (filled.pixels[offset + c]! - healed[offset + c]!) * strength);
    }
    return { rect, now, healed };
  }
}

/** Puts `data` on the stroke's layer over `rect`, checked, and adds the change to the stroke's one History step. */
export function uploadHealedRect(session: HealSession, compositor: Compositor, rect: PixelRegionRect, original: Uint8Array, data: Uint8Array): void {
  const { bridge, document, target } = session;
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

/** Null when the dabs' own work stands. A rejection leaves some of the stroke replaced: the caller takes all of it back. */
export function healScratchAgain(session: HealSession, compositor: Compositor | null, signal: AbortSignal): Promise<void> | null {
  const { document, options, scratch, target } = session;
  if (!scratch?.doubtful || !compositor) return null;
  const { offset } = target.layer;
  return scratch.heal({
    end: { x: session.endpoint.x - offset.x, y: session.endpoint.y - offset.y },
    size: target,
    read: (rect) => session.pixels.read(rect),
    strengthAt: (x, y) => options.brushOpacity / 100 * selectionValue(document.selection, offset.x + x + 0.5, offset.y + y + 0.5),
    signal,
  }).then((result) => {
    if (!result || signal.aborted) return;
    const { healed, now, rect } = result;
    for (let y = Math.floor(rect.y / BLOCK) * BLOCK; y < rect.y + rect.h; y += BLOCK) for (let x = Math.floor(rect.x / BLOCK) * BLOCK; x < rect.x + rect.w; x += BLOCK) {
      const x0 = Math.max(x, rect.x);
      const y0 = Math.max(y, rect.y);
      const block = { x: x0, y: y0, w: Math.min(x + BLOCK, rect.x + rect.w) - x0, h: Math.min(y + BLOCK, rect.y + rect.h) - y0 };
      const before = cut(now, rect, block);
      const after = cut(healed, rect, block);
      if (after.some((value, index) => value !== before[index])) uploadHealedRect(session, compositor, block, before, after);
    }
    session.refusal = undefined;
  });
}
