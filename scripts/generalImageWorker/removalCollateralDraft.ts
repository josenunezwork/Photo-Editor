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
 * Known limits (pinned by tests in collateralGate.test.ts): a neighbour that differs from its surround only in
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

export const COLLATERAL_OBJECT_ERASED = 'collateral-object-erased';
const COLOUR_FLOOR = 40;
const CLIPPED = 250;
/** Box radius of the colour means, so wood grain and re-synthesised grain do not read as recolouring. */
const BLUR_RADIUS = 3;
// Measured channel-ratio shift threshold: lifted shadows on wood move ~0.1, whereas repainted neighbours move 0.3-0.4.
const RECOLOURED = 0.2;
// Measured minimum size (4 margin squares): saved replies contain ~300 px recoloured scraps around kept objects that are not erased neighbours.
const RECOLOURED_AREAS = 4;
const CONTINUES = 0.08;
const LIFT_TO = 50;
const LIFT_RATIO = 2;
const LIFTED_SHARE = 0.5;
const BORDER_PX = 4;
const TWO_COLOURS = 0.25;
// Measured threshold between erased and shifted regions: faded stripe bands hold 0.28 and move 0.41; erased objects move at most 0.19.
const MOVED_SHARE = 0.25;
const MAX_WORK_PIXELS = 1_600_000;

function removalTarget(source: Uint8Array, mask: Uint8Array, width: number, height: number, softZone: GenerativeSoftZone): { zone: Uint8Array; target: Uint8Array } {
  const pixels = width * height;
  const zone = new Uint8Array(pixels), target = new Uint8Array(pixels), core = softZone.core;
  for (let i = 0; i < pixels; i++) { if (mask[i * 4 + 3]! > 0) zone[i] = 1; if (core[i]) target[i] = 1; }
  const thin = growThinRemovalMatte(source, target, width, height);
  if (thin) { const alpha = thin.alpha; for (let i = 0; i < pixels; i++) { if (alpha[i]) target[i] = 1; } }
  else {
    const shadow = attachedCastShadow(source, target.slice(), width, height);
    if (shadow) for (let i = 0; i < pixels; i++) if (shadow[i]) target[i] = 1;
  }
  return { zone, target };
}

function boxMeanRgb(rgba: Uint8Array, width: number, height: number, radius: number): Float32Array {
  const stride = width + 1, size = stride * (height + 1);
  const sumR = new Float64Array(size), sumG = new Float64Array(size), sumB = new Float64Array(size);
  for (let y = 0; y < height; y++) {
    let rowR = 0, rowG = 0, rowB = 0;
    const above = y * stride + 1, here = (y + 1) * stride + 1;
    for (let x = 0, at = y * width * 4; x < width; x++, at += 4) {
      rowR += rgba[at]!; rowG += rgba[at + 1]!; rowB += rgba[at + 2]!;
      sumR[here + x] = sumR[above + x]! + rowR;
      sumG[here + x] = sumG[above + x]! + rowG;
      sumB[here + x] = sumB[above + x]! + rowB;
    }
  }
  const out = new Float32Array(width * height * 3);
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - radius), y1 = Math.min(height, y + radius + 1), top = y0 * stride, bottom = y1 * stride;
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - radius), x1 = Math.min(width, x + radius + 1);
      const area = (x1 - x0) * (y1 - y0), o = (y * width + x) * 3;
      const a = bottom + x1, b = top + x1, c = bottom + x0, d = top + x0;
      out[o] = (sumR[a]! - sumR[b]! - sumR[c]! + sumR[d]!) / area;
      out[o + 1] = (sumG[a]! - sumG[b]! - sumG[c]! + sumG[d]!) / area;
      out[o + 2] = (sumB[a]! - sumB[b]! - sumB[c]! + sumB[d]!) / area;
    }
  }
  return out;
}

export interface CollateralDraftRegion {
  readonly kind: 'recoloured' | 'contact';
  readonly pixels: number;
  readonly continuesOut: number;
  readonly lostPixels: number;
  readonly lostShare: number;
  readonly borderSpread: number;
  readonly held: number;
  readonly moved: number;
  readonly erased: boolean;
}
export interface CollateralDraftReport {
  readonly regions: readonly CollateralDraftRegion[];
  readonly erased: number;
}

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
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let first = 0;
    while (first < width && !zoneMask[(row + first) * 4 + 3]) first++;
    if (first === width) continue;
    let last = width - 1;
    while (!zoneMask[(row + last) * 4 + 3]) last--;
    if (first < x0) x0 = first;
    if (last > x1) x1 = last;
    if (y < y0) y0 = y;
    y1 = y;
  }
  if (x1 < 0) return null;
  const pad = 3 * marginPx;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(width - 1, x1 + pad); y1 = Math.min(height - 1, y1 + pad);
  const factor = Math.max(1, Math.ceil(Math.sqrt(((x1 - x0 + 1) * (y1 - y0 + 1)) / MAX_WORK_PIXELS)));
  const w = Math.floor((x1 - x0 + 1) / factor), h = Math.floor((y1 - y0 + 1) / factor), n = w * h;
  const small = { source: new Uint8Array(n * 4), result: new Uint8Array(n * 4), zone: new Uint8Array(n * 4), lock: new Uint8Array(n * 4), core: new Uint8Array(n), protectedPixels: new Uint8Array(n) };
  const area = factor * factor;
  const protectedSource = softZone.protectedPixels, coreSource = softZone.core;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let sr = 0, sg = 0, sb = 0, rr = 0, rg = 0, rb = 0, inZone = 0, written = 0, core = 0, kept = 0;
    for (let dy = 0; dy < factor; dy++) {
      const rowStart = (y0 + y * factor + dy) * width + x0 + x * factor;
      for (let dx = 0; dx < factor; dx++) {
        const i = rowStart + dx, at = i * 4;
        sr += source[at]!; sg += source[at + 1]!; sb += source[at + 2]!;
        rr += result[at]!; rg += result[at + 1]!; rb += result[at + 2]!;
        if (zoneMask[at + 3]) inZone++;
        if (lockMask[at + 3]) written++;
        if (coreSource[i]) core++;
        if (protectedSource?.[i]) kept++;
      }
    }
    const o = y * w + x, at = o * 4;
    small.source[at] = Math.round(sr / area); small.source[at + 1] = Math.round(sg / area); small.source[at + 2] = Math.round(sb / area);
    small.result[at] = Math.round(rr / area); small.result[at + 1] = Math.round(rg / area); small.result[at + 2] = Math.round(rb / area);
    small.source[at + 3] = small.result[at + 3] = 255;
    small.zone[at + 3] = 2 * inZone >= area ? 255 : 0;
    small.lock[at + 3] = 2 * written >= area ? 255 : 0;
    small.core[o] = core ? 255 : 0;
    small.protectedPixels[o] = kept ? 255 : 0;
  }
  return measureOnGrid(small.source, small.result, small.zone, small.lock, w, h, { core: small.core, protectedPixels: small.protectedPixels },
    Math.max(4, Math.round(marginPx / factor)), { left: x0 === 0, right: x1 === width - 1, top: y0 === 0, bottom: y1 === height - 1 });
}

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
  const sourceBrightest = new Float32Array(pixels), resultBrightest = new Float32Array(pixels);
  const sourceUsable = new Uint8Array(pixels), resultUsable = new Uint8Array(pixels);
  for (const [rgb, top, ok] of [[sourceMean, sourceBrightest, sourceUsable], [resultMean, resultBrightest, resultUsable]] as const) {
    for (let i = 0, o = 0; i < pixels; i++, o += 3) {
      const r = rgb[o]!, g = rgb[o + 1]!, b = rgb[o + 2]!, m = Math.max(r, g, b);
      top[i] = m;
      ok[i] = m >= COLOUR_FLOOR && r < CLIPPED && g < CLIPPED && b < CLIPPED ? 1 : 0;
    }
  }
  const ratio = (rgb: Float32Array, top: Float32Array, i: number, c: number) => rgb[i * 3 + c]! / top[i]!;
  const fromRatios = (rgb: Float32Array, top: Float32Array, i: number, r0: number, r1: number, r2: number) => {
    const m = top[i]!, o = i * 3;
    return Math.hypot(rgb[o]! / m - r0, rgb[o + 1]! / m - r1, rgb[o + 2]! / m - r2);
  };
  const awayFlags = new Uint8Array(pixels), recolouredFlags = new Uint8Array(pixels), darkFlags = new Uint8Array(pixels);
  const protectedPixels = softZone.protectedPixels;
  for (let i = 0; i < pixels; i++) {
    if (zone[i] === 1 && !nearTarget[i] && !protectedPixels?.[i]) awayFlags[i] = 1;
    if (sourceBrightest[i]! < COLOUR_FLOOR) darkFlags[i] = 1;
    if (lockMask[i * 4 + 3]! > 0 && sourceUsable[i] && resultUsable[i]
      && fromRatios(sourceMean, sourceBrightest, i, ratio(resultMean, resultBrightest, i, 0), ratio(resultMean, resultBrightest, i, 1), ratio(resultMean, resultBrightest, i, 2)) > RECOLOURED) recolouredFlags[i] = 1;
  }
  const away = (i: number) => awayFlags[i] === 1;
  const dark = (i: number) => darkFlags[i] === 1;
  const written = (i: number) => lockMask[i * 4 + 3]! > 0;
  const recoloured = (i: number) => recolouredFlags[i] === 1;
  const lifted = (i: number) => written(i) && resultBrightest[i]! >= LIFT_TO && resultBrightest[i]! >= LIFT_RATIO * sourceBrightest[i]!;
  const onFrameEdge = (at: number) => { const x = at % width; return (frameEdges.left && x === 0) || (frameEdges.right && x === width - 1) || (frameEdges.top && at < width) || (frameEdges.bottom && at >= pixels - width); };
  const seen = new Uint8Array(pixels), queue = new Int32Array(pixels), regions: CollateralDraftRegion[] = [];
  const grow = (start: number, member: (i: number) => boolean, continues: (inside: number, outside: number) => boolean) => {
    let tail = 0, continuesOut = 0;
    queue[tail++] = start;
    seen[start] = 1;
    for (let head = 0; head < tail; head++) {
      const at = queue[head]!;
      if (onFrameEdge(at)) continuesOut++;
      const x = at % width;
      for (let n = 0; n < 4; n++) {
        const next = n === 0 ? at - width : n === 1 ? at + width : n === 2 ? (x > 0 ? at - 1 : -1) : (x < width - 1 ? at + 1 : -1);
        if (next < 0 || next >= pixels) continue;
        if (!zone[next]) { if (continues(at, next)) continuesOut++; continue; }
        if (seen[next] || !awayFlags[next] || !member(next)) continue;
        seen[next] = 1;
        queue[tail++] = next;
      }
    }
    return { tail, continuesOut };
  };
  const neighbourhood = (tail: number, radius: number) => {
    let x0 = width, y0 = height, x1 = 0, y1 = 0;
    for (let k = 0; k < tail; k++) { const i = queue[k]!, x = i % width, y = (i - x) / width; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    x0 = Math.max(0, x0 - radius); y0 = Math.max(0, y0 - radius); x1 = Math.min(width - 1, x1 + radius); y1 = Math.min(height - 1, y1 + radius);
    const boxWidth = x1 - x0 + 1, boxHeight = y1 - y0 + 1, piece = new Uint8Array(boxWidth * boxHeight);
    for (let k = 0; k < tail; k++) { const i = queue[k]!, x = i % width, y = (i - x) / width; piece[(y - y0) * boxWidth + x - x0] = 1; }
    const grown = dilateSquare(piece, boxWidth, boxHeight, radius);
    const each = (visit: (i: number, inPiece: boolean) => void) => {
      for (let y = 0; y < boxHeight; y++) for (let x = 0; x < boxWidth; x++) if (grown[y * boxWidth + x]) visit((y + y0) * width + x + x0, piece[y * boxWidth + x] === 1);
    };
    return each;
  };
  for (let start = 0; start < pixels; start++) {
    if (seen[start] || !away(start) || !recoloured(start)) continue;
    const { tail } = grow(start, recoloured, () => false);
    if (tail < minimumArea) continue;
    const mean = [0, 1, 2].map(c => {
      const values = new Float32Array(tail);
      for (let k = 0; k < tail; k++) values[k] = ratio(sourceMean, sourceBrightest, queue[k]!, c);
      return values.sort()[tail >> 1]!;
    });
    const m0 = mean[0]!, m1 = mean[1]!, m2 = mean[2]!;
    let continuesOut = 0, heldBefore = 0, heldAfter = 0, moved = 0;
    neighbourhood(tail, marginPx)(i => { if (!zone[i] && sourceUsable[i] && fromRatios(sourceMean, sourceBrightest, i, m0, m1, m2) <= CONTINUES) continuesOut++; });
    neighbourhood(tail, 2 * marginPx)((i, inPiece) => {
      if (!away(i)) return;
      const before = sourceUsable[i] === 1 && fromRatios(sourceMean, sourceBrightest, i, m0, m1, m2) < RECOLOURED, after = resultUsable[i] === 1 && fromRatios(resultMean, resultBrightest, i, m0, m1, m2) < RECOLOURED;
      if (before) heldBefore++;
      if (after) heldAfter++;
      if (after && !before && !inPiece) moved++;
    });
    const held = heldAfter / Math.max(1, heldBefore);
    for (let k = 0; k < tail; k++) {
      const i = queue[k]!, x = i % width, y = (i - x) / width;
      if ((frameEdges.left && x < marginPx) || (frameEdges.right && x >= width - marginPx) || (frameEdges.top && y < marginPx) || (frameEdges.bottom && y >= height - marginPx)) continuesOut++;
    }
    regions.push({ kind: 'recoloured', pixels: tail, continuesOut, lostPixels: tail, lostShare: 1, borderSpread: 0, held, moved: moved / tail,
      erased: tail >= RECOLOURED_AREAS * minimumArea && continuesOut >= minimumArea && (held < MOVED_SHARE || moved < MOVED_SHARE * tail) });
  }
  seen.fill(0);
  for (let start = 0; start < pixels; start++) {
    if (seen[start] || !away(start) || !dark(start)) continue;
    const { tail, continuesOut } = grow(start, dark, (_inside, outside) => dark(outside));
    if (tail < minimumArea || continuesOut < marginPx) continue;
    let lost = 0;
    for (let k = 0; k < tail; k++) if (lifted(queue[k]!)) lost++;
    if (lost < minimumArea || lost < LIFTED_SHARE * tail) continue;
    const border: (readonly [number, number, number])[] = [];
    neighbourhood(tail, BORDER_PX)((i, inPiece) => { if (!inPiece && !nearTarget[i] && sourceUsable[i]) border.push([ratio(sourceMean, sourceBrightest, i, 0), ratio(sourceMean, sourceBrightest, i, 1), ratio(sourceMean, sourceBrightest, i, 2)]); });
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
