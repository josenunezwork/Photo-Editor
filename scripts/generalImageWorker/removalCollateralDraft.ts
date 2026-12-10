/**
 * Object-level collateral check for paid removal replies, by reference difference. A hard-mask or envelope reply may
 * erase a neighbouring object (a bowl beside a watch cable) where the write zone cuts through it. Instead of guessing what
 * a neighbour is, this compares the reply with the reference known to keep it, the source, over the zone away from the
 * target (soft-zone core with thin-matte growth or attached cast shadow, as the hard-mask plane builds it, widened by
 * the hard-mask margin), and refuses two kinds of loss:
 *
 * - Recoloured piece: the reply changed the colour, not only the brightness, of a connected piece (box-mean channel
 *   ratios, each channel over the brightest, moved more than 0.2), at least four margin squares, whose source colour
 *   continues past the zone edge (or the frame edge) within a margin of it. Channel ratios do not move when only
 *   luminance does, so a cast shadow lifted off a kept neighbour is never a loss, whether the neighbour is paler or darker
 *   than the surround; a clipped sun stripe (a channel at 250) has no ratios and is never judged.
 * - Lifted contact strip: a dark piece (brightest channel under 40) running past the zone edge, at least half of it lifted
 *   out of the dark, where two colours meet along its border (a bowl's foot on wood: 90th-percentile ratio spread over
 *   0.25). A deep cast shadow on one surface has one colour along its border and is never judged.
 *
 * A recoloured piece was moved, not erased (a stripe or tile pattern regenerated out of phase), and does not refuse, when
 * the reply still holds its source colour on at least a quarter of the zone within two margins of it that held it in
 * the source, and newly puts it there on pixels that did not hold it, at least a quarter of the piece's size. Each piece
 * is judged on its own: an erased cup holds none of its colour, whatever the pattern around it does. A piece's colour
 * is its median source ratios, so the blurred rim does not hide a saturated cup. Frames over 1.6 MP are measured on the
 * zone's bounding box averaged down to 1.6 MP (about 0.5 s at 12 MP).
 *
 * Known limits (pinned by tests in removalCollateralDraft.test.ts): a neighbour that differs from its surround only in
 * brightness (a grey cup on a grey counter, a white cup on linen) or whose colour ratios sit within 0.2 of the surround's
 * (terracotta on oak), or a dark one (a black bowl), is not protected; a near-black cast shadow of the target lifted where
 * it touches a kept neighbour reads as that neighbour's contact strip and is refused; a strong sun stripe (+80 or more)
 * that the reply removes reads as a recoloured piece and is refused; a stripe band along the zone's top or bottom edge
 * that the composed reply keeps but puts nowhere new, and wide bands (four margins or more) regenerated in exact
 * inversion, read as erased bands and are refused. Each of those costs one paid reply and the local draft, never
 * a wrong pixel.
 *
 * One limit lets an erasure through, as before this check existed: a neighbour whose colour ratios are within 0.2 of one
 * colour of a banded ground (a white mug on red and white bands) is not protected when the reply regenerates the bands
 * from a quarter to just over half a period out of phase (16 to 36 px of a 64 px period, exact inversion included), or
 * in a narrow gap near 5 px. The shifted band puts the neighbour's colour on new pixels beside its footprint, so the
 * piece reads as moved. On the test scenes the composer's other checks refuse most of that window (from 20 px on); at
 * 16 and 18 px the erasure is accepted end to end. The same scene with the neighbour kept and the bands a quarter
 * period off is refused (the band along the zone edge reads as erased). Bands in phase or an eighth of a period off
 * refuse the erasure. Balancing lost against gained colour along the zone edge does not separate the two: stripes
 * parallel to an edge lose or gain along its whole length.
 *
 * The local draft for the same zone would be a second reference; neither the composer nor its caller
 * (geminiImageService) holds one, so the check is source-only. Null when no piece qualifies: the caller then behaves
 * exactly as before.
 */
import { dilateSquare } from '@/lib/automation/generalImage/criticCoverageKernel';
import type { GenerativeSoftZone } from './composePaidCarrierResult';
import { geminiHardMaskMarginPx } from './geminiHardMask';
import { attachedCastShadow, growThinRemovalMatte } from './layerSourceExecutor';

/** The named check (trace `rejectedCheck` and the failure message) a reply refused by this check carries. */
export const COLLATERAL_OBJECT_ERASED = 'collateral-object-erased';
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
function removalTarget(source: Uint8Array, mask: Uint8Array, width: number, height: number, softZone: GenerativeSoftZone): { zone: Uint8Array; target: Uint8Array } {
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
function boxMeanRgb(rgba: Uint8Array, width: number, height: number, radius: number): Float32Array {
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

export interface CollateralDraftRegion {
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
export interface CollateralDraftReport {
  readonly regions: readonly CollateralDraftRegion[];
  readonly erased: number;
}

/**
 * Pieces of the zone away from the target that the reply did not keep. `zoneMask` is the write zone and `lockMask` what
 * the composer actually wrote (RGBA alpha), `result` the locked reply, all on the target grid. Null when there is no
 * such piece: the caller then behaves exactly as before.
 */
export function measureRemovalCollateralDraft(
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
  if (pixels <= MAX_WORK_PIXELS) return measureOnGrid(source, result, zoneMask, lockMask, width, height, softZone, marginPx, { left: true, right: true, top: true, bottom: true });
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
  return measureOnGrid(small.source, small.result, small.zone, small.lock, w, h, { core: small.core, protectedPixels: small.protectedPixels },
    Math.max(4, Math.round(marginPx / factor)), { left: x0 === 0, right: x1 === width - 1, top: y0 === 0, bottom: y1 === height - 1 });
}

/** The measure on one grid; `frameEdges` says which sides of the grid are the frame's (a zone edge an object continues past). */
function measureOnGrid(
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
  const { zone, target } = removalTarget(source, zoneMask, width, height, softZone);
  const minimumArea = Math.max(64, marginPx * marginPx);
  const nearTarget = dilateSquare(target, width, height, marginPx);
  const sourceMean = boxMeanRgb(source, width, height, BLUR_RADIUS), resultMean = boxMeanRgb(result, width, height, BLUR_RADIUS);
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
