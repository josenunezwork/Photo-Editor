import { describe, expect, it } from 'vitest';
import { dilateSquare } from '@/lib/automation/generalImage/criticCoverageKernel';
import type { GenerativeSoftZone } from './composePaidCarrierResult';
import { geminiHardMaskMarginPx } from './geminiHardMask';
import { attachedCastShadow, growThinRemovalMatte } from './layerSourceExecutor';
import { measureRemovalCollateralDraft } from './removalCollateralDraft';

// The speed rewrite of measureRemovalCollateralDraft (per-pixel ratios and flags computed once, no per-pixel arrays)
// must return the same report as before on every scene. The reference below is the function as it was before the
// rewrite (main at ede834d0c3), copied verbatim apart from its name; do not edit it.

// ---- Reference: the function before the rewrite. ---------------------------------------------------------------

/** Below this brightest channel (box mean) a pixel is dark: its colour ratios are noise. At CLIPPED in any channel, clipped. */
const COLOUR_FLOOR = 40;
const CLIPPED = 250;
/** Box radius of the colour means, so wood grain and re-synthesised grain do not read as recolouring. */
const BLUR_RADIUS = 3;
/**
 * A pixel was recoloured when its channel ratios (each channel over the brightest) moved more than this. A shadow lifted
 * off wood moves them about 0.1; the saved bowl reply repainted as wood moved them 0.3 to 0.4.
 */
const RECOLOURED = 0.2;
/**
 * A recoloured piece counts only from this many margin squares (an object two margins across): the 163 saved replies hold
 * recoloured scraps of 300 px around kept objects (a toothbrush cup reply) that are no erased neighbour.
 */
const RECOLOURED_AREAS = 4;
/** An outside pixel continues a recoloured piece when its source ratios are this close to the piece's mean source ratios. */
const CONTINUES = 0.08;
/** A dark pixel was lifted when its brightest channel rose to at least LIFT_TO and at least LIFT_RATIO times its source. */
const LIFT_TO = 50;
const LIFT_RATIO = 2;
/** Share of a dark contact strip that must be lifted. */
const LIFTED_SHARE = 0.5;
/** Width of the border read around a dark strip, and the 90th-percentile ratio spread above which two colours meet there. */
const BORDER_PX = 4;
const TWO_COLOURS = 0.25;
/**
 * A recoloured piece is moved, not erased, when the reply holds its source colour on at least this share of the zone
 * pixels within two margins that held it in the source, and newly puts it there on at least this share of the piece's
 * size. Stripe bands at the zone edge, blended by the composer's fade, hold 0.28 and move 0.41; the erased saved bowl
 * holds 0.60 but moves 0.19, erased cups hold 0.
 */
const MOVED_SHARE = 0.25;
/** Frames above this many pixels are measured on the zone's bounding box, averaged down to at most this size. */
const MAX_WORK_PIXELS = 1_600_000;

/**
 * The removal target on the window grid, as geminiHardMaskPlane builds it: the write zone (`mask` alpha) and the target
 * matte (the soft-zone core) with its thin-matte growth or attached cast shadow.
 */
function referenceRemovalTarget(source: Uint8Array, mask: Uint8Array, width: number, height: number, softZone: GenerativeSoftZone): { zone: Uint8Array; target: Uint8Array } {
  const pixels = width * height;
  const zone = Uint8Array.from({ length: pixels }, (_, i) => (mask[i * 4 + 3]! > 0 ? 1 : 0));
  const target = Uint8Array.from(softZone.core, value => (value ? 1 : 0));
  const thin = growThinRemovalMatte(source, target, width, height);
  if (thin) for (let i = 0; i < pixels; i++) { if (thin.alpha[i]) target[i] = 1; }
  else {
    const shadow = attachedCastShadow(source, Uint8Array.from(target), width, height);
    if (shadow) for (let i = 0; i < pixels; i++) if (shadow[i]) target[i] = 1;
  }
  return { zone, target };
}

/** Box mean of RGB over a (2 * radius + 1) square, as floats, through summed-area tables. */
function referenceBoxMeanRgb(rgba: Uint8Array, width: number, height: number, radius: number): Float32Array {
  const stride = width + 1, sums = [0, 1, 2].map(() => new Float64Array(stride * (height + 1)));
  for (let y = 0; y < height; y++) {
    const row = [0, 0, 0];
    for (let x = 0; x < width; x++) for (let c = 0; c < 3; c++) {
      row[c]! += rgba[(y * width + x) * 4 + c]!;
      sums[c]![(y + 1) * stride + x + 1] = sums[c]![y * stride + x + 1]! + row[c]!;
    }
  }
  const out = new Float32Array(width * height * 3);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const x0 = Math.max(0, x - radius), x1 = Math.min(width, x + radius + 1), y0 = Math.max(0, y - radius), y1 = Math.min(height, y + radius + 1);
    const area = (x1 - x0) * (y1 - y0);
    for (let c = 0; c < 3; c++) {
      const t = sums[c]!;
      out[(y * width + x) * 3 + c] = (t[y1 * stride + x1]! - t[y0 * stride + x1]! - t[y1 * stride + x0]! + t[y0 * stride + x0]!) / area;
    }
  }
  return out;
}

interface CollateralDraftRegion {
  /** 'recoloured': a piece whose colour ratios the reply replaced; 'contact': a dark contact strip the reply lifted. */
  readonly kind: 'recoloured' | 'contact';
  readonly pixels: number;
  /** Contacts past the zone edge that continue the piece's source (same colour, or dark), or with the frame edge. */
  readonly continuesOut: number;
  /** Pixels the reply lost (recoloured, or lifted out of the dark) and their share of the piece. */
  readonly lostPixels: number;
  readonly lostShare: number;
  /** For a contact strip: the 90th percentile colour-ratio spread of its border (two colours meet there above 0.25). */
  readonly borderSpread: number;
  /** For a recoloured piece: zone pixels within two margins holding its source colour in the reply, over those in the source. */
  readonly held: number;
  /** For a recoloured piece: nearby zone pixels newly holding its source colour in the reply, over the piece's size. */
  readonly moved: number;
  readonly erased: boolean;
}
interface CollateralDraftReport {
  readonly regions: readonly CollateralDraftRegion[];
  readonly erased: number;
}

/**
 * Pieces of the zone away from the target that the reply did not keep. `zoneMask` is the write zone and `lockMask` what
 * the composer actually wrote (RGBA alpha), `result` the locked reply, all on the target grid. Null when there is no
 * such piece: the caller then behaves exactly as before.
 */
function referenceMeasure(
  source: Uint8Array,
  result: Uint8Array,
  zoneMask: Uint8Array,
  lockMask: Uint8Array,
  width: number,
  height: number,
  softZone: GenerativeSoftZone | null,
): CollateralDraftReport | null {
  const pixels = width * height;
  if (!softZone || source.length !== pixels * 4 || result.length !== pixels * 4 || zoneMask.length !== pixels * 4 || lockMask.length !== pixels * 4) return null;
  const marginPx = geminiHardMaskMarginPx(width, height);
  if (pixels <= MAX_WORK_PIXELS) return referenceMeasureOnGrid(source, result, zoneMask, lockMask, width, height, softZone, marginPx, { left: true, right: true, top: true, bottom: true });
  // A large frame: measure the zone's bounding box (grown by three margins), averaged down to at most MAX_WORK_PIXELS.
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (zoneMask[(y * width + x) * 4 + 3]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  if (x1 < 0) return null;
  const pad = 3 * marginPx;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(width - 1, x1 + pad); y1 = Math.min(height - 1, y1 + pad);
  const factor = Math.max(1, Math.ceil(Math.sqrt(((x1 - x0 + 1) * (y1 - y0 + 1)) / MAX_WORK_PIXELS)));
  const w = Math.floor((x1 - x0 + 1) / factor), h = Math.floor((y1 - y0 + 1) / factor), n = w * h;
  const small = { source: new Uint8Array(n * 4), result: new Uint8Array(n * 4), zone: new Uint8Array(n * 4), lock: new Uint8Array(n * 4), core: new Uint8Array(n), protectedPixels: new Uint8Array(n) };
  const area = factor * factor;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const sums = [0, 0, 0, 0, 0, 0];
    let inZone = 0, written = 0, core = 0, kept = 0;
    for (let dy = 0; dy < factor; dy++) for (let dx = 0; dx < factor; dx++) {
      const i = (y0 + y * factor + dy) * width + x0 + x * factor + dx, at = i * 4;
      for (let c = 0; c < 3; c++) { sums[c]! += source[at + c]!; sums[c + 3]! += result[at + c]!; }
      if (zoneMask[at + 3]) inZone++;
      if (lockMask[at + 3]) written++;
      if (softZone.core[i]) core++;
      if (softZone.protectedPixels?.[i]) kept++;
    }
    const o = y * w + x, at = o * 4;
    for (let c = 0; c < 3; c++) { small.source[at + c] = Math.round(sums[c]! / area); small.result[at + c] = Math.round(sums[c + 3]! / area); }
    small.source[at + 3] = small.result[at + 3] = 255;
    small.zone[at + 3] = 2 * inZone >= area ? 255 : 0;
    small.lock[at + 3] = 2 * written >= area ? 255 : 0;
    small.core[o] = core ? 255 : 0;
    small.protectedPixels[o] = kept ? 255 : 0;
  }
  return referenceMeasureOnGrid(small.source, small.result, small.zone, small.lock, w, h, { core: small.core, protectedPixels: small.protectedPixels },
    Math.max(4, Math.round(marginPx / factor)), { left: x0 === 0, right: x1 === width - 1, top: y0 === 0, bottom: y1 === height - 1 });
}

/** The measure on one grid; `frameEdges` says which sides of the grid are the frame's (a zone edge an object continues past). */
function referenceMeasureOnGrid(
  source: Uint8Array,
  result: Uint8Array,
  zoneMask: Uint8Array,
  lockMask: Uint8Array,
  width: number,
  height: number,
  softZone: GenerativeSoftZone,
  marginPx: number,
  frameEdges: Readonly<{ left: boolean; right: boolean; top: boolean; bottom: boolean }>,
): CollateralDraftReport | null {
  const pixels = width * height;
  const { zone, target } = referenceRemovalTarget(source, zoneMask, width, height, softZone);
  const minimumArea = Math.max(64, marginPx * marginPx);
  const nearTarget = dilateSquare(target, width, height, marginPx);
  const sourceMean = referenceBoxMeanRgb(source, width, height, BLUR_RADIUS), resultMean = referenceBoxMeanRgb(result, width, height, BLUR_RADIUS);
  const brightest = (rgb: Float32Array, i: number) => Math.max(rgb[i * 3]!, rgb[i * 3 + 1]!, rgb[i * 3 + 2]!);
  const usable = (rgb: Float32Array, i: number) => {
    const r = rgb[i * 3]!, g = rgb[i * 3 + 1]!, b = rgb[i * 3 + 2]!;
    return Math.max(r, g, b) >= COLOUR_FLOOR && r < CLIPPED && g < CLIPPED && b < CLIPPED;
  };
  const ratios = (rgb: Float32Array, i: number) => { const m = brightest(rgb, i); return [rgb[i * 3]! / m, rgb[i * 3 + 1]! / m, rgb[i * 3 + 2]! / m] as const; };
  /** Distance between two pixels' channel ratios (each channel over that pixel's brightest): blind to luminance. */
  const ratioDistance = (a: Float32Array, i: number, b: Float32Array, j: number) => {
    const p = ratios(a, i), q = ratios(b, j);
    return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  };
  const away = (i: number) => zone[i] === 1 && !nearTarget[i] && !softZone.protectedPixels?.[i];
  const dark = (i: number) => brightest(sourceMean, i) < COLOUR_FLOOR;
  const written = (i: number) => lockMask[i * 4 + 3]! > 0;
  const recoloured = (i: number) => written(i) && usable(sourceMean, i) && usable(resultMean, i) && ratioDistance(sourceMean, i, resultMean, i) > RECOLOURED;
  const lifted = (i: number) => written(i) && brightest(resultMean, i) >= LIFT_TO && brightest(resultMean, i) >= LIFT_RATIO * brightest(sourceMean, i);
  const neighbours4 = (at: number) => { const x = at % width; return [at - width, at + width, x > 0 ? at - 1 : -1, x < width - 1 ? at + 1 : -1]; };
  const onFrameEdge = (at: number) => { const x = at % width; return (frameEdges.left && x === 0) || (frameEdges.right && x === width - 1) || (frameEdges.top && at < width) || (frameEdges.bottom && at >= pixels - width); };
  const seen = new Uint8Array(pixels), queue = new Int32Array(pixels), regions: CollateralDraftRegion[] = [];
  /** Grows the piece of `member` pixels away from the target from `start`; counts contacts past the zone edge. */
  const grow = (start: number, member: (i: number) => boolean, continues: (inside: number, outside: number) => boolean) => {
    let tail = 0, continuesOut = 0;
    queue[tail++] = start;
    seen[start] = 1;
    for (let head = 0; head < tail; head++) {
      const at = queue[head]!;
      if (onFrameEdge(at)) continuesOut++;
      for (const next of neighbours4(at)) {
        if (next < 0 || next >= pixels) continue;
        if (!zone[next]) { if (continues(at, next)) continuesOut++; continue; }
        if (seen[next] || !away(next) || !member(next)) continue;
        seen[next] = 1;
        queue[tail++] = next;
      }
    }
    return { tail, continuesOut };
  };
  /** The piece in `queue[0..tail)`, its bounding box grown by `radius`, and the piece dilated by `radius` inside it. */
  const neighbourhood = (tail: number, radius: number) => {
    let x0 = width, y0 = height, x1 = 0, y1 = 0;
    for (let k = 0; k < tail; k++) { const i = queue[k]!, x = i % width, y = (i - x) / width; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    x0 = Math.max(0, x0 - radius); y0 = Math.max(0, y0 - radius); x1 = Math.min(width - 1, x1 + radius); y1 = Math.min(height - 1, y1 + radius);
    const boxWidth = x1 - x0 + 1, boxHeight = y1 - y0 + 1, piece = new Uint8Array(boxWidth * boxHeight);
    for (let k = 0; k < tail; k++) { const i = queue[k]!, x = i % width, y = (i - x) / width; piece[(y - y0) * boxWidth + x - x0] = 1; }
    const grown = dilateSquare(piece, boxWidth, boxHeight, radius);
    /** Calls `visit(i, inPiece)` for every frame pixel of the grown piece. */
    const each = (visit: (i: number, inPiece: boolean) => void) => {
      for (let y = 0; y < boxHeight; y++) for (let x = 0; x < boxWidth; x++) if (grown[y * boxWidth + x]) visit((y + y0) * width + x + x0, piece[y * boxWidth + x] === 1);
    };
    return each;
  };
  // 1. Recoloured pieces: the reply replaced the colour (not only the brightness) of a piece of the zone, and the same
  // source colour continues past the zone edge within a margin of it (the soft zone's fade keeps the reply near source
  // along the edge, so the piece itself may stop short of it).
  for (let start = 0; start < pixels; start++) {
    if (seen[start] || !away(start) || !recoloured(start)) continue;
    const { tail } = grow(start, recoloured, () => false);
    if (tail < minimumArea) continue;
    // The piece's colour is its median source ratios: the blurred rim (the piece's colour mixed with the ground's) must
    // not pull it away from the piece's colour outside the zone.
    const mean = [0, 1, 2].map(c => {
      const values = new Float32Array(tail);
      for (let k = 0; k < tail; k++) values[k] = ratios(sourceMean, queue[k]!)[c]!;
      return values.sort()[tail >> 1]!;
    });
    const fromMean = (rgb: Float32Array, i: number) => { const r = ratios(rgb, i); return Math.hypot(r[0] - mean[0]!, r[1] - mean[1]!, r[2] - mean[2]!); };
    // Whether the piece was moved, not erased: the reply still holds its colour on the zone near it (against the source),
    // and holds it on pixels that did not have it, as a stripe band out of phase does. An erased object holds neither; a
    // strip bitten off a kept neighbour keeps the neighbour's remainder but puts its colour nowhere new.
    let continuesOut = 0, heldBefore = 0, heldAfter = 0, moved = 0;
    neighbourhood(tail, marginPx)(i => { if (!zone[i] && usable(sourceMean, i) && fromMean(sourceMean, i) <= CONTINUES) continuesOut++; });
    // A band out of phase puts its colour back up to a band's width away: look two margins out.
    neighbourhood(tail, 2 * marginPx)((i, inPiece) => {
      if (!away(i)) return;
      const before = usable(sourceMean, i) && fromMean(sourceMean, i) < RECOLOURED, after = usable(resultMean, i) && fromMean(resultMean, i) < RECOLOURED;
      if (before) heldBefore++;
      if (after) heldAfter++;
      if (after && !before && !inPiece) moved++;
    });
    const held = heldAfter / Math.max(1, heldBefore);
    // The frame or window edge is a zone edge too: a cup cut by it continues past it.
    for (let k = 0; k < tail; k++) {
      const i = queue[k]!, x = i % width, y = (i - x) / width;
      if ((frameEdges.left && x < marginPx) || (frameEdges.right && x >= width - marginPx) || (frameEdges.top && y < marginPx) || (frameEdges.bottom && y >= height - marginPx)) continuesOut++;
    }
    regions.push({ kind: 'recoloured', pixels: tail, continuesOut, lostPixels: tail, lostShare: 1, borderSpread: 0, held, moved: moved / tail,
      erased: tail >= RECOLOURED_AREAS * minimumArea && continuesOut >= minimumArea && (held < MOVED_SHARE || moved < MOVED_SHARE * tail) });
  }
  // 2. Contact strips: a dark piece where two colours meet (a bowl's foot on wood), continuing past the zone, lifted.
  seen.fill(0);
  for (let start = 0; start < pixels; start++) {
    if (seen[start] || !away(start) || !dark(start)) continue;
    const { tail, continuesOut } = grow(start, dark, (_inside, outside) => dark(outside));
    if (tail < minimumArea || continuesOut < marginPx) continue;
    let lost = 0;
    for (let k = 0; k < tail; k++) if (lifted(queue[k]!)) lost++;
    if (lost < minimumArea || lost < LIFTED_SHARE * tail) continue;
    const border: (readonly [number, number, number])[] = [];
    neighbourhood(tail, BORDER_PX)((i, inPiece) => { if (!inPiece && !nearTarget[i] && usable(sourceMean, i)) border.push(ratios(sourceMean, i)); });
    if (border.length < marginPx) continue;
    const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1]!;
    const centre = [0, 1, 2].map(c => median(border.map(r => r[c]!)));
    const spread = border.map(r => Math.hypot(r[0] - centre[0]!, r[1] - centre[1]!, r[2] - centre[2]!)).sort((a, b) => a - b);
    const borderSpread = spread[Math.floor(spread.length * 0.9)]!;
    regions.push({ kind: 'contact', pixels: tail, continuesOut, lostPixels: lost, lostShare: lost / tail, borderSpread, held: 0, moved: 0, erased: borderSpread > TWO_COLOURS });
  }
  if (regions.length === 0) return null;
  return { regions, erased: regions.filter(region => region.erased).length };
}

// ---- Scenes: synthetic pixels only. -------------------------------------------------------------------------------

type Scene = Parameters<typeof measureRemovalCollateralDraft>;
type Rgb = readonly number[];
const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

/** Builds a scene from pixel functions; the reply equals the source outside the zone; lock = zone unless `written` says. */
function scene(width: number, height: number, source: (x: number, y: number) => Rgb, reply: (x: number, y: number) => Rgb,
  inZone: (x: number, y: number) => boolean, inCore: (x: number, y: number) => boolean, written: (x: number, y: number) => boolean = () => true,
  inProtected: (x: number, y: number) => boolean = () => false): Scene {
  const p = width * height, src = new Uint8Array(p * 4), out = new Uint8Array(p * 4), zone = new Uint8Array(p * 4), lock = new Uint8Array(p * 4);
  const core = new Uint8Array(p), protectedPixels = new Uint8Array(p);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x, at = i * 4, s = source(x, y), z = inZone(x, y), r = z ? reply(x, y) : s;
    src[at] = s[0]!; src[at + 1] = s[1]!; src[at + 2] = s[2]!; src[at + 3] = 255;
    out[at] = r[0]!; out[at + 1] = r[1]!; out[at + 2] = r[2]!; out[at + 3] = 255;
    if (z) { zone[at + 3] = 255; if (written(x, y)) lock[at + 3] = 255; }
    if (inCore(x, y)) core[i] = 255;
    if (inProtected(x, y)) protectedPixels[i] = 255;
  }
  return [src, out, zone, lock, width, height, { core, protectedPixels }];
}

// The existing test file's scenes (removalCollateralDraft.test.ts), 512 x 512.
const W = 512, H = 512;
const grain = (x: number, y: number) => {
  const hash = ((x * 73856093) ^ (y * 19349663)) >>> 0;
  return 28 * Math.sin(y / 3 + Math.sin(x / 40) * 2) + (hash % 31) - 15;
};
const wood = (x: number, y: number, light = 1) => { const g = grain(x, y); return [120 + g, 72 + g * 0.6, 40 + g * 0.3].map(v => clamp(v * light)); };
const inZone = (x: number, y: number) => x >= 100 && x < 400 && y >= 180 && y < 340;
const bar = (x: number, y: number) => x >= 150 && x < 330 && y >= 240 && y < 260;
const inCup = (x: number, y: number) => Math.hypot(x - 430, y - 260) < 70;
const cup = (x: number, y: number, light = 1) => [200 + (x - 430) / 10, 190 + (y - 260) / 10, 172].map(v => clamp(v * light));
const BAR = [232, 230, 226], RED = [200, 60, 60];
const on = (source: (x: number, y: number) => Rgb, reply: (x: number, y: number) => Rgb, written?: (x: number, y: number) => boolean) => scene(W, H, source, reply, inZone, bar, written);

function existingScenes(): [string, () => Scene][] {
  const cupSource = (x: number, y: number) => bar(x, y) ? BAR : inCup(x, y) ? cup(x, y) : wood(x, y);
  const strip = (x: number, y: number) => y >= 330 && y < 345 && x >= 250 && x < 470;
  const footCup = (x: number, y: number) => x >= 360 && x < 480 && y >= 290 && y < 330;
  const mat = (x: number, y: number) => x >= 352 && y >= 120 && y < 420;
  const matScene = (x: number, y: number) => bar(x, y) ? BAR : mat(x, y) ? [200, 190, 172] : wood(x, y);
  const crumb = (x: number, y: number) => y >= 300 && y < 320 && x >= 120 && x < 260 && Math.floor((x - 120) / 20) % 2 === 0;
  const grey = (x: number, y: number) => [150, 150, 150].map(v => clamp(v + grain(x, y) / 4));
  const list: [string, () => Scene][] = [
    ['cup repainted as wood', () => on(cupSource, (x, y) => inCup(x, y) ? [120, 72, 40] : wood(x, y))],
    ['cup kept', () => on(cupSource, (x, y) => inCup(x, y) ? cup(x, y) : wood(x, y))],
    ['cup shadow lifted', () => on((x, y) => bar(x, y) ? BAR : inCup(x, y) ? cup(x, y, 0.6) : wood(x, y), (x, y) => inCup(x, y) ? cup(x, y) : wood(x, y))],
    ['cup erased, only the bar written', () => on(cupSource, (x, y) => inCup(x, y) ? [120, 72, 40] : wood(x, y), bar)],
    ['contact strip lifted at a kept cup', () => on((x, y) => bar(x, y) ? BAR : strip(x, y) ? [12, 9, 6] : footCup(x, y) ? cup(x, y) : wood(x, y), (x, y) => footCup(x, y) ? cup(x, y) : wood(x, y))],
    ['dark strip lifted on wood', () => on((x, y) => bar(x, y) ? BAR : strip(x, y) ? [12, 9, 6] : wood(x, y), wood)],
    ['grey cup on grey', () => on((x, y) => bar(x, y) ? BAR : inCup(x, y) ? [210 + (x - 430) / 10, 210 + (y - 260) / 10, 210].map(Math.round) : grey(x, y), grey)],
    ['black bowl on wood', () => on((x, y) => bar(x, y) ? BAR : inCup(x, y) ? [16, 14, 14] : wood(x, y), wood)],
    ['near-black shadow at a kept mat', () => {
      const m = (x: number, y: number) => x >= 380 && y >= 150 && y < 400, s = (x: number, y: number) => x >= 340 && x < 380 && y >= 150 && y < 400;
      return on((x, y) => bar(x, y) ? BAR : m(x, y) ? [200, 190, 172] : s(x, y) ? [12, 9, 6] : wood(x, y), (x, y) => m(x, y) ? [200, 190, 172] : wood(x, y));
    }],
    ['sun stripe removed', () => {
      const stripe = (x: number, y: number) => Math.abs(y - 200 - (x - 100) * 0.3) < 14;
      return on((x, y) => bar(x, y) ? BAR : stripe(x, y) ? wood(x, y).map(v => clamp(v + 80)) : wood(x, y), wood);
    }],
    ['cup erased beside four crumbs', () => on((x, y) => bar(x, y) ? BAR : inCup(x, y) ? cup(x, y) : crumb(x, y) ? [70, 110, 60] : wood(x, y), wood)],
  ];
  for (const [from, to] of [[352, 400], [360, 388], [370, 386], [372, 386], [374, 386]] as const) {
    const bite = (x: number, y: number) => x >= from && x < to && y >= 200 && y < 320;
    list.push([`strip ${from}..${to - 1} bitten from a mat`, () => on(matScene, (x, y) => mat(x, y) && !bite(x, y) ? [200, 190, 172] : wood(x, y))]);
  }
  for (const [name, pale, colour] of [
    ['pale cup', [235, 215, 180], [200, 190, 172]], ['white mug', [228, 226, 220], [240, 238, 232]], ['cream cup', [235, 215, 180], [225, 200, 150]],
  ] as const) {
    const bands = (shift: number) => (_x: number, y: number) => (Math.floor((y + shift) / 32) % 2 ? RED : pale);
    const source = (x: number, y: number) => bar(x, y) ? BAR : inCup(x, y) ? colour : bands(0)(x, y);
    for (const shift of [0, 2, 5, 8, 12, 16, 24, 32, 36, 40, 48]) list.push([`${name} on bands, erased, ${shift} px`, () => on(source, bands(shift))]);
    list.push([`${name} on bands, kept, 16 px`, () => on(source, (x, y) => inCup(x, y) ? colour : bands(16)(x, y))]);
  }
  return list;
}

/** Seeded scenes: random grounds (wood, flat, bands either way), cups, dark strips and replies that erase, recolour, shift or lift. */
function randomScene(seed: number): Scene {
  let state = seed * 2654435761 >>> 0;
  const rand = () => { state = (state + 0x6d2b79f5) >>> 0; let t = state; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const int = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
  const colour = (): Rgb => [int(20, 250), int(20, 250), int(20, 250)];
  // One in five scenes is over 1.6 MP, so the averaged-down path is compared too.
  const big = seed % 5 === 4, width = big ? int(1300, 1500) : int(160, 320), height = big ? int(1240, 1400) : int(160, 320);
  const zx0 = int(0, width >> 2), zx1 = int((width * 3) >> 2, width), zy0 = int(0, height >> 2), zy1 = int((height * 3) >> 2, height);
  const zone = (x: number, y: number) => x >= zx0 && x < zx1 && y >= zy0 && y < zy1;
  const cx = (zx0 + zx1) >> 1, cy = (zy0 + zy1) >> 1, bw = int(10, (zx1 - zx0) >> 2), bh = int(4, Math.max(5, (zy1 - zy0) >> 3));
  const core = (x: number, y: number) => Math.abs(x - cx) < bw && Math.abs(y - cy) < bh;
  const [ga, gb] = [colour(), colour()], period = int(8, 80), vertical = rand() < 0.5, kind = int(0, 2);
  const ground = (shift: number) => (x: number, y: number): Rgb => kind === 0 ? wood(x, y)
    : kind === 1 ? ga : (Math.floor(((vertical ? x : y) + shift) / (period >> 1)) % 2 ? ga : gb);
  const scale = big ? 4 : 1;
  const cups = Array.from({ length: int(1, 4) }, () => ({ x: int(0, width), y: int(0, height), r: int(10, 60) * scale, c: colour(), fate: int(0, 3) }));
  const strips = Array.from({ length: int(0, 2) }, () => ({ x0: int(0, width), y0: int(0, height), w: int(20, 200) * scale, h: int(6, 20) * scale, lift: rand() < 0.7 }));
  const shift = rand() < 0.5 ? 0 : int(1, period);
  const protect = rand() < 0.3 ? { x: int(zx0, zx1), y: int(zy0, zy1), r: int(5, 30) * scale } : null;
  const cupAt = (x: number, y: number) => cups.find(c => Math.hypot(x - c.x, y - c.y) < c.r);
  const stripAt = (x: number, y: number) => strips.find(s => x >= s.x0 && x < s.x0 + s.w && y >= s.y0 && y < s.y0 + s.h);
  const source = (x: number, y: number): Rgb => {
    if (core(x, y)) return BAR;
    const c = cupAt(x, y); if (c) return c.c;
    if (stripAt(x, y)) return [10, 8, 6];
    return ground(0)(x, y);
  };
  const reply = (x: number, y: number): Rgb => {
    if (core(x, y)) return ground(shift)(x, y);
    const c = cupAt(x, y);
    if (c) return c.fate === 0 ? c.c : c.fate === 1 ? ground(shift)(x, y) : c.fate === 2 ? c.c.map(v => clamp(v * 0.6)) : [c.c[2]!, c.c[0]!, c.c[1]!];
    const s = stripAt(x, y);
    if (s) return s.lift ? ground(shift)(x, y) : [10, 8, 6];
    return ground(shift)(x, y);
  };
  const written = rand() < 0.15 ? (x: number, y: number) => (x + y) % 7 !== 0 : () => true;
  return scene(width, height, source, reply, zone, core, written, protect ? (x, y) => Math.hypot(x - protect.x, y - protect.y) < protect.r : () => false);
}

const median3 = (run: () => void) => {
  const times = [0, 1, 2].map(() => { const t = performance.now(); run(); return performance.now() - t; }).sort((a, b) => a - b);
  return times[1]!;
};

describe('measureRemovalCollateralDraft speed rewrite', () => {
  it('returns the same report as before on every existing scene', { timeout: 300_000 }, () => {
    let reports = 0, regions = 0;
    for (const [name, make] of existingScenes()) {
      const args = make(), before = referenceMeasure(...args), after = measureRemovalCollateralDraft(...args);
      expect(after, name).toEqual(before);
      if (after) { reports++; regions += after.regions.length; }
    }
    console.log(`existing scenes: ${reports} reports, ${regions} regions compared`);
    expect(reports).toBeGreaterThanOrEqual(20);
  });

  it('returns the same report as before on 20 seeded random scenes', { timeout: 300_000 }, () => {
    let reports = 0, regions = 0, erased = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const args = randomScene(seed), before = referenceMeasure(...args), after = measureRemovalCollateralDraft(...args);
      expect(after, `seed ${seed}`).toEqual(before);
      if (after) { reports++; regions += after.regions.length; erased += after.erased; }
    }
    console.log(`random scenes: ${reports} reports, ${regions} regions, ${erased} erased compared`);
    expect(reports).toBeGreaterThanOrEqual(5);
  });

  it('is faster than before on the banded scene (median of 3, generous slack)', { timeout: 120_000 }, () => {
    const pale = [228, 226, 220], mug = [240, 238, 232], bands = (shift: number) => (_x: number, y: number) => (Math.floor((y + shift) / 32) % 2 ? RED : pale);
    const args = on((x, y) => bar(x, y) ? BAR : inCup(x, y) ? mug : bands(0)(x, y), bands(16));
    const before = median3(() => referenceMeasure(...args)), after = median3(() => measureRemovalCollateralDraft(...args));
    console.log(`512 x 512 banded: before ${Math.round(before)} ms, after ${Math.round(after)} ms`);
    expect(after).toBeLessThan(before * 1.5);
    expect(after).toBeLessThan(3000);
  });
});
