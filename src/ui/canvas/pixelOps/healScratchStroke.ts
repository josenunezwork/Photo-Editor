import type { Compositor } from '@/engine/Compositor';
import type { Layer } from '@/model/Layer';
import type { HealSession } from '@/ui/canvas/hooks/interactionTypes';
import { commitBoundedRegionPixelOpTransaction } from './boundedRegionPixelOpTransaction';
import { healStrokeTileRects, type HealPoint } from './healStroke';
import { healReadableLayer } from './healTurnedLayer';
import type { PixelRegionRect } from './regionTileHistory';

/** What a healing stroke records while the pointer is down. `healScratchRepair.ts` heals it once more afterwards. */

/** A source this unlike its place fitted only half. Under a ring smaller than this radius one click shows little of that. */
const POOR_SCORE = 1_400;
const CLICK_RADIUS = 32;
const MOST_KEPT_BYTES = 64 * 1024 * 1024;

/** What one automatic stroke must remember to be healed again as a whole. Points and rectangles are layer pixels. */
export class HealScratchStroke {
  readonly way: HealPoint[] = [];
  /** What the dabs replaced, in their order. */
  kept: { readonly rect: PixelRegionRect; readonly data: Uint8Array }[] = [];
  /** The spot the stroke began on: what its dab put there, and how much of each pixel was the spot. */
  start: { readonly rect: PixelRegionRect; readonly data: Uint8Array; readonly shares: Float32Array } | null = null;
  /** Whether its whole way was looked along for a line or a stain already. */
  searched = false;
  private bytes = 0;
  /** How unlike its place the worst source was, Infinity where a dab found none. */
  private worst = 0;

  constructor(readonly radius: number) {}

  /** For a round brush of `radius` document pixels. Undefined on a distorted layer: the ring is not round on its pixels. */
  static on({ quad, size, sourceSize }: Layer, radius: number): HealScratchStroke | undefined {
    // Once more, in case it could not be had when the tool was picked.
    void preloadHealScratchRepair();
    const across = sourceSize.w / size.w;
    return quad || Math.abs(across * size.h / sourceSize.h - 1) > 0.02 ? undefined : new HealScratchStroke(radius * across);
  }

  /** `score` is how unlike its place the dab's source was; undefined when nothing fitted at all. */
  dab(center: HealPoint, score: number | undefined): void {
    this.way.push(center);
    this.worst = Math.max(this.worst, score ?? Infinity);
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

  /** Whether a dab found no source, or not a good one. */
  get poor(): boolean { return this.worst > POOR_SCORE; }

  /** One click that found no source, or a large one that found no good one. */
  get clicked(): boolean {
    return this.way.length === 1 && (this.radius >= CLICK_RADIUS || this.worst === Infinity) && this.poor;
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

type HealScratchRepair = typeof import('./healScratchRepair');
let repair: HealScratchRepair | null = null;
let loading: Promise<HealScratchRepair | null> | null = null;

/** Asked for when the tool is picked, so that it is there when the first stroke ends. A failed request is forgotten. */
export function preloadHealScratchRepair(): Promise<HealScratchRepair | null> {
  return loading ??= import('./healScratchRepair').then((code) => (repair = code), () => (loading = null));
}

/**
 * Null when the dabs' own work stands. `shown` is called after each change to the layer. A rejection leaves some of the
 * stroke replaced: the caller takes all of it back.
 */
export function healScratchAgain(
  session: HealSession, compositor: Compositor | null, signal: AbortSignal, waiting: readonly HealPoint[], shown: () => void,
): Promise<void> | null {
  const { scratch } = session;
  if (!scratch?.doubtful(waiting.length) || !compositor) return null;
  if (repair) return repair.repairStroke(session, scratch, compositor, signal, waiting, shown);
  // A later answer takes the stroke over, and dabs still waiting would then never be done: they stand instead.
  if (waiting.length) return null;
  return preloadHealScratchRepair().then((code) => (signal.aborted ? undefined : code?.repairStroke(session, scratch, compositor, signal, waiting, shown) ?? undefined));
}
