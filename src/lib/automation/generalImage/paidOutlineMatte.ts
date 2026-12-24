import {
  admittedMatteConfidence,
  assessSubjectMatte,
  consolidateSubjectMatte,
  countSubjectMattePieces,
  localMethodWorkingSource,
  resampleAlphaArea,
  SUBJECT_MATTE_ADMISSION,
  type SubjectMatteMeasures,
} from './methodLocalSubject';
import { refineSilhouette } from './matteEdge';
import { SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { upsampleAlpha8Bilinear } from '@/lib/selection/subjectMattePreparation';

/**
 * Admission of a provider's cutout ("paid outline") as a subject matte. Only the reply's alpha can leave this module,
 * with its edge redrawn from the original where the original is larger than the canvas; the reply's RGB is read once, to
 * prove the reply is the photo that was sent, and never copied. Pure: no I/O, no clock.
 */

export interface PaidOutlineRaster {
  readonly width: number;
  readonly height: number;
  /** Straight RGBA, `width * height * 4` bytes. */
  readonly rgba: Uint8Array;
}

/**
 * Where the source sits on the requested canvas. `content` is the canvas rectangle the source was resized into; in
 * `pad` mode the rest of the canvas is edge-replicated photo and its alpha is discarded.
 */
export interface OutlineMapping {
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly canvasWidth: number;
  readonly canvasHeight: number;
  readonly mode: 'resize' | 'pad';
  readonly content: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
}

export type PaidOutlineRefusal = 'reply-size' | 'reply-not-rgba' | 'photo-mismatch' | 'registration-shift'
  | 'empty' | 'frame-filling' | 'split-subject' | 'translucent-product' | 'edge-disagreement'
  | 'cropped-at-source-frame' | 'implausible-subject-size';

export type PaidOutlineMeasures = SubjectMatteMeasures & {
  readonly shiftPx: number;
  readonly interiorOpaqueShare: number;
  readonly traceClamped: number;
  /** Mean absolute RGB error (0..255) between reply and carrier inside the product, at the applied shift. */
  readonly interiorError: number;
};

export type PaidOutlineResult =
  | {
    readonly status: 'admitted';
    /** Source-grid alpha (`sourceWidth * sourceHeight`). */
    readonly alpha: Uint8Array;
    readonly width: number;
    readonly height: number;
    readonly sourcePixelDigest: string;
    readonly confidence: number;
    readonly measures: PaidOutlineMeasures;
  }
  | { readonly status: 'refused'; readonly reason: PaidOutlineRefusal; readonly measures: Readonly<Record<string, number>> };

/**
 * Thresholds, calibrated on the 12 saved Nano Banana 3 probe replies (synthetic composites with truth mattes,
 * 2026-12-08): see the notes under the outlinecore receipts.
 */
export const PAID_OUTLINE_ADMISSION = Object.freeze({
  /** Trace alpha the model leaves across the backdrop (hundreds to thousands of pixels per reply). */
  traceAlpha: 16,
  /** Alpha at or above this is solid product: the registration samples and the coverage measure. */
  solidAlpha: 128,
  /** Alpha at or above this is opaque. */
  opaqueAlpha: 240,
  /** Integer shift searched each way when registering the reply against the carrier. */
  searchRadius: 4,
  /** Largest translation admitted (Chebyshev, carrier pixels); it is applied to the alpha as a pure translation. */
  maximumShift: 1,
  /** Pixels the solid matte is eroded by before RGB is compared, so antialiased rims do not count. */
  registrationErosion: 2,
  /** Fewest registration samples for the RGB check to mean anything. */
  minimumRegistrationSamples: 400,
  /** Largest mean absolute RGB error (0..255 per channel) between reply and carrier inside the product. */
  maximumInteriorError: 14,
  /** Per-channel gains a removed colour cast may have; outside it the reply is not this photo re-toned. */
  toneGainRange: [0.6, 1.6] as readonly [number, number],
  /** A tile whose own best shift differs from the global one by more than this is a warp (zoom, reframe). */
  maximumTileShiftSpread: 1,
  /** A move (global, or a tile's away from the global) counts only when it lowers the error by this much and this ratio. */
  shiftGain: 1.5, shiftRatio: 0.8,
  /**
   * A contour move counts only when the carrier edge under it is this many times stronger than at the RGB shift. The
   * contour pixel sits just inside the edge, so genuine replies read 1.0-1.25 at a 1-2 px move (probes); a plain
   * product moved 3 px reads well above 2.
   */
  contourShiftRatio: 1.6,
  /** Fewest samples for a tile to take part in the warp check. */
  minimumTileSamples: 300,
  /**
   * The opacity test reads the body, not the rim: the visible matte eroded by the larger of 3 px and this share of its
   * equivalent radius. A soft fringe (fur, fluff, grass tips) is legitimately partial alpha; a see-through product is
   * partial all the way in. Probe numbers: glass 0.00-0.37 opaque at every depth; a pompom 0.80 at 3 px, 0.97 at 0.1 r,
   * 1.00 at 0.2 r; opaque products 1.00 at every depth.
   */
  opacityErosion: 3, opacityCoreFraction: 0.2,
  /** Largest share of that interior below `opaqueAlpha`; probe glass cores read 0.34-0.41 alpha. */
  maximumTranslucentShare: 0.02,
});

const refuse = (reason: PaidOutlineRefusal, measures: Record<string, number> = {}): PaidOutlineResult => ({ status: 'refused', reason, measures });

/** Chebyshev erosion of a 0/1 mask by `radius` pixels (separable min); outside the frame counts as off. */
function erode(on: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  if (radius <= 0) return on.slice();
  const rows = new Uint8Array(on.length);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let run = 0;
    // Distance to the nearest off pixel on the left, then the right; on iff both exceed the radius.
    const left = new Int32Array(width);
    for (let x = 0; x < width; x++) { run = on[row + x] ? run + 1 : 0; left[x] = run; }
    run = 0;
    for (let x = width - 1; x >= 0; x--) {
      run = on[row + x] ? run + 1 : 0;
      rows[row + x] = left[x]! > radius && run > radius ? 1 : 0;
    }
  }
  const out = new Uint8Array(on.length);
  const up = new Int32Array(width * height);
  for (let x = 0; x < width; x++) {
    let run = 0;
    for (let y = 0; y < height; y++) { const i = y * width + x; run = rows[i] ? run + 1 : 0; up[i] = run; }
    run = 0;
    for (let y = height - 1; y >= 0; y--) {
      const i = y * width + x;
      run = rows[i] ? run + 1 : 0;
      out[i] = up[i]! > radius && run > radius ? 1 : 0;
    }
  }
  return out;
}

interface Registration {
  readonly samples: number;
  readonly dx: number;
  readonly dy: number;
  readonly error: number;
  readonly zeroError: number;
  readonly warpTiles: number;
}

const moveOf = (k: number, r: number) => Math.max(Math.abs((k % (2 * r + 1)) - r), Math.abs(Math.floor(k / (2 * r + 1)) - r));

interface ToneMatch { readonly reply: PaidOutlineRaster; readonly gains: readonly number[]; readonly offsets: readonly number[] }

/**
 * The reply with one least-squares gain and offset per channel applied so its product pixels best match the carrier's.
 * Null when a channel has no spread to fit or a gain falls outside `toneGainRange` (that is not a colour cast).
 */
function matchReplyTone(carrier: PaidOutlineRaster, reply: PaidOutlineRaster, sample: Uint8Array): ToneMatch | null {
  const [low, high] = PAID_OUTLINE_ADMISSION.toneGainRange;
  const gains: number[] = [], offsets: number[] = [];
  for (let channel = 0; channel < 3; channel++) {
    let count = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (let i = 0; i < sample.length; i += 1) {
      if (!sample[i]) continue;
      const x = reply.rgba[i * 4 + channel]!, y = carrier.rgba[i * 4 + channel]!;
      count += 1; sx += x; sy += y; sxx += x * x; sxy += x * y;
    }
    const spread = count * sxx - sx * sx;
    // A flat channel carries no gain; a pure offset is the whole map.
    const gain = spread > count * count ? (count * sxy - sx * sy) / spread : 1;
    if (!count || !(gain >= low && gain <= high)) return null;
    gains.push(gain); offsets.push((sy - gain * sx) / count);
  }
  const rgba = new Uint8Array(reply.rgba);
  for (let i = 0; i < rgba.length; i += 4) for (let channel = 0; channel < 3; channel++) {
    rgba[i + channel] = Math.max(0, Math.min(255, Math.round(rgba[i + channel]! * gains[channel]! + offsets[channel]!)));
  }
  return { reply: { width: reply.width, height: reply.height, rgba }, gains, offsets };
}

/**
 * Finds the integer translation that best maps reply RGB onto carrier RGB inside the product, per 3x3 tile and in
 * total, in one pass. Samples every second pixel, so the cost is bounded by the carrier (at most a 1K canvas). A move
 * counts only when it clearly beats staying put: on a plain or finely repeating product every shift scores alike and
 * the minimum is noise (a black speaker "moved" 1 px, a grass bouquet 3 px, in the probe replies).
 */
function registerReply(carrier: PaidOutlineRaster, reply: PaidOutlineRaster, sample: Uint8Array): Registration {
  const { width, height } = carrier;
  const limits = PAID_OUTLINE_ADMISSION;
  const r = limits.searchRadius, span = 2 * r + 1, shifts = span * span, still = r * span + r;
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y += 2) for (let x = 0; x < width; x += 2) {
    if (!sample[y * width + x]) continue;
    minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  if (maxX < 0) return { samples: 0, dx: 0, dy: 0, error: Infinity, zeroError: Infinity, warpTiles: 0 };
  const tileW = (maxX - minX + 1) / 3, tileH = (maxY - minY + 1) / 3;
  const sums = new Float64Array(9 * shifts), counts = new Float64Array(9 * shifts);
  let samples = 0;
  const c = carrier.rgba, p = reply.rgba;
  for (let y = minY; y <= maxY; y += 2) for (let x = minX; x <= maxX; x += 2) {
    const i = y * width + x;
    if (!sample[i]) continue;
    samples++;
    const tile = Math.min(2, Math.floor((y - minY) / tileH)) * 3 + Math.min(2, Math.floor((x - minX) / tileW));
    const cr = c[i * 4]!, cg = c[i * 4 + 1]!, cb = c[i * 4 + 2]!;
    for (let sy = -r; sy <= r; sy++) {
      const ry = y + sy;
      if (ry < 0 || ry >= height) continue;
      for (let sx = -r; sx <= r; sx++) {
        const rx = x + sx;
        if (rx < 0 || rx >= width) continue;
        const j = (ry * width + rx) * 4, k = tile * shifts + (sy + r) * span + sx + r;
        sums[k] = sums[k]! + Math.abs(p[j]! - cr) + Math.abs(p[j + 1]! - cg) + Math.abs(p[j + 2]! - cb);
        counts[k] = counts[k]! + 1;
      }
    }
  }
  const errorAt = (tile: number | null, k: number) => {
    if (tile !== null) return counts[tile * shifts + k] ? sums[tile * shifts + k]! / counts[tile * shifts + k]! / 3 : Infinity;
    let s = 0, n = 0;
    for (let t = 0; t < 9; t++) { s += sums[t * shifts + k]!; n += counts[t * shifts + k]!; }
    return n ? s / n / 3 : Infinity;
  };
  /** Best shift for a tile (or all), kept only when it clearly beats `base`. */
  const bestShift = (tile: number | null, base: number) => {
    let best = 0, bestError = Infinity;
    for (let k = 0; k < shifts; k++) {
      const e = errorAt(tile, k);
      if (e < bestError - 1e-9 || (Math.abs(e - bestError) <= 1e-9 && moveOf(k, r) < moveOf(best, r))) { best = k; bestError = e; }
    }
    const atBase = errorAt(tile, base);
    return atBase - bestError >= limits.shiftGain && bestError <= atBase * limits.shiftRatio ? { k: best, error: bestError } : { k: base, error: atBase };
  };
  const global = bestShift(null, still);
  const gdx = (global.k % span) - r, gdy = Math.floor(global.k / span) - r;
  let warpTiles = 0;
  for (let t = 0; t < 9; t++) {
    if ((counts[t * shifts + global.k] ?? 0) < limits.minimumTileSamples) continue;
    const own = bestShift(t, global.k);
    const dx = (own.k % span) - r, dy = Math.floor(own.k / span) - r;
    if (Math.max(Math.abs(dx - gdx), Math.abs(dy - gdy)) > limits.maximumTileShiftSpread) warpTiles++;
  }
  return { samples, dx: gdx, dy: gdy, error: global.error, zeroError: errorAt(null, still), warpTiles };
}

/**
 * Registration from the outline itself, for products too plain for the RGB test: the shift of the reply's contour
 * that puts it on the strongest carrier edges. Returns the best shift and the edge strength there and at zero.
 */
function registerContour(carrier: PaidOutlineRaster, solidMask: Uint8Array, content: OutlineMapping['content']): { dx: number; dy: number; score: number; points: number; scoreAt: (dx: number, dy: number) => number } {
  const { width, height, rgba } = carrier;
  const r = PAID_OUTLINE_ADMISSION.searchRadius, span = 2 * r + 1, still = r * span + r, margin = r + 2;
  const sums = new Float64Array(span * span);
  let points = 0;
  const lum = (x: number, y: number) => { const q = (y * width + x) * 4; return rgba[q]! + rgba[q + 1]! + rgba[q + 2]!; };
  const grad = (x: number, y: number) => {
    const gx = lum(x + 1, y - 1) + 2 * lum(x + 1, y) + lum(x + 1, y + 1) - lum(x - 1, y - 1) - 2 * lum(x - 1, y) - lum(x - 1, y + 1);
    const gy = lum(x - 1, y + 1) + 2 * lum(x, y + 1) + lum(x + 1, y + 1) - lum(x - 1, y - 1) - 2 * lum(x, y - 1) - lum(x + 1, y - 1);
    return Math.hypot(gx, gy) / 12;
  };
  for (let y = Math.max(content.y + margin, 1); y < Math.min(content.y + content.height - margin, height - 1); y++) {
    for (let x = Math.max(content.x + margin, 1); x < Math.min(content.x + content.width - margin, width - 1); x++) {
      const i = y * width + x;
      if (!solidMask[i] || (solidMask[i - 1] && solidMask[i + 1] && solidMask[i - width] && solidMask[i + width])) continue;
      points++;
      // Reply pixel q is carrier pixel q - d.
      for (let k = 0; k < span * span; k++) sums[k] = sums[k]! + grad(x - ((k % span) - r), y - (Math.floor(k / span) - r));
    }
  }
  if (!points) return { dx: 0, dy: 0, score: 0, points, scoreAt: () => 0 };
  let best = still;
  for (let k = 0; k < span * span; k++) if (sums[k]! > sums[best]! + 1e-9 || (Math.abs(sums[k]! - sums[best]!) <= 1e-9 && moveOf(k, r) < moveOf(best, r))) best = k;
  const scoreAt = (dx: number, dy: number) => sums[(dy + r) * span + dx + r]! / points;
  return { dx: (best % span) - r, dy: Math.floor(best / span) - r, score: sums[best]! / points, points, scoreAt };
}

/** 3x3 dilation of a binary (0/255) mask, so the kept piece never trims the reply's own soft rim. */
function dilateOnce(mask: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let v = 0;
    for (let dy = -1; dy <= 1 && !v; dy++) {
      const yy = y + dy;
      if (yy < 0 || yy >= height) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx;
        if (xx >= 0 && xx < width && mask[yy * width + xx]) { v = 255; break; }
      }
    }
    out[y * width + x] = v;
  }
  return out;
}

/** Downscales by area average, upscales bilinearly. */
function resampleAlpha(src: Uint8Array, sw: number, sh: number, dw: number, dh: number): Uint8Array {
  return dw <= sw && dh <= sh ? resampleAlphaArea(src, sw, sh, dw, dh) : upsampleAlpha8Bilinear(src, sw, sh, dw, dh);
}

/** Used in full up to the first value; not at all from the second on, or when there was nothing to measure (NaN). */
type Limits = readonly [number, number];
const share = (value: number, [full, none]: Limits) => (value < none ? Math.min(1, (none - value) / (none - full)) : 0);

/** Set on drawn products with known edges (`paidOutlineMatte.edge.heavy.test.ts`); distances are in outline pixels. */
const PHOTO_EDGE = Object.freeze({
  /** Photo pixels per outline pixel up to which the enlarged outline stays as it is: about as sharp as the photo. */
  enlargement: 1.25,
  /** Each stretch of edge is judged on the square this far around it. */
  reach: 3,
  /** The share of the plain edge's misfit to the photo that the new edge may leave. */
  misfit: [0.3, 0.6] as Limits,
  /** The share of the plain edge's half-covered pixels that it may keep: more is an unsharp photo's edge, or no edge. */
  smear: [0.6, 0.8] as Limits,
  /**
   * How far the new edge may lie inside the outline's own. Further in, the photo cannot tell an outline drawn too large
   * from a product whose rim has the backdrop's colour.
   */
  inward: [0.25, 0.35] as Limits,
  /** The same outside it: an outline can lie half a pixel off, and past that something else may touch the product. */
  outward: [0.6, 0.7] as Limits,
});

/** Alpha that marks a photo pixel without a fit; the smallest above 0 that `refineSilhouette` gives is 4. */
const NO_FIT = 1;
/** What a photo pixel is to the edge step: one it may change, or one of those in question just now; 0 is any other. */
const OPEN = 1, WAITING = 2;

/** The outline's pixels ("cells") laid over the photo's. */
function cellGrid(cw: number, ch: number, width: number, height: number) {
  const columns = cellStarts(cw, width), rows = cellStarts(ch, height);
  return {
    /** Visits the cells at most `radius` away, `cell` itself included. */
    around(cell: number, radius: number, visit: (other: number) => void) {
      const x = cell % cw, y = (cell - x) / cw, left = Math.max(0, x - radius), right = Math.min(cw - 1, x + radius);
      for (let j = Math.max(0, y - radius); j <= Math.min(ch - 1, y + radius); j++) for (let i = left; i <= right; i++) visit(j * cw + i);
    },
    /** Visits the photo pixels under a cell. */
    pixels(cell: number, visit: (i: number) => void) {
      const x = cell % cw, y = (cell - x) / cw, left = columns[x]!, right = columns[x + 1]!;
      for (let row = rows[y]! * width; row < rows[y + 1]! * width; row += width) for (let i = row + left; i < row + right; i++) visit(i);
    },
    /** The rectangle of cells at most `margin` away from any of `cells`. */
    bounds(cells: readonly number[], margin: number) {
      let left = cw, right = 0, top = ch, bottom = 0;
      for (const cell of cells) {
        const x = cell % cw, y = (cell - x) / cw;
        left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
      }
      const x = Math.max(0, left - margin), y = Math.max(0, top - margin);
      return { x, y, width: Math.min(cw, right + margin + 1) - x, height: Math.min(ch, bottom + margin + 1) - y };
    },
    /** The photo pixels under a rectangle of cells. */
    photoBox({ x, y, width: w, height: h }: OutlineMapping['content']) {
      return { x: columns[x]!, y: rows[y]!, width: columns[x + w]! - columns[x]!, height: rows[y + h]! - rows[y]! };
    },
  };
}

/**
 * `plain`, the outline enlarged to the photo, with its edge taken from the photo; `plain` itself where the photo is no
 * larger than the canvas or shows nothing better. Enlarged, the outline's edge is a ramp several photo pixels wide and up
 * to half an outline pixel off. `refineSilhouette` finds the real edge, on the copy that was sent and then on the photo,
 * but it leaves some pixels without a fit, takes a contact shadow for product, scatters where the two sides hardly differ
 * and follows the backdrop's colour into the product. So the rest is settled by depth, and each stretch is used only as
 * far as the photo bears it out: it explains the pixels much better than the plain edge does, it is a step and not a
 * smear, and it lies where the outline can have meant it. Nothing it adds or cuts may float free of that edge.
 */
export function edgeFromPhoto(
  source: PaidOutlineRaster, carrier: PaidOutlineRaster, content: OutlineMapping['content'], outline: Uint8Array, plain: Uint8Array,
  working: ReturnType<typeof localMethodWorkingSource>,
): Uint8Array {
  const { width, height, rgba } = source, { width: cw, height: ch } = content, { traceAlpha, solidAlpha, opaqueAlpha } = PAID_OUTLINE_ADMISSION;
  const { enlargement, reach, misfit, smear, inward, outward } = PHOTO_EDGE;
  if (Math.max(width / cw, height / ch) <= enlargement) return plain;
  const { around, pixels, bounds, photoBox } = cellGrid(cw, ch, width, height);

  // `edge`: the outline's outermost solid cells. `band`: two cells either side of its edge, whose pixels may change.
  // `deeper`: one cell further into the product, where pixels stay as drawn or become solid.
  const edge: number[] = [], band: number[] = [], deeper: number[] = [], zone = new Uint8Array(cw * ch), solid = new Uint8Array(cw * ch);
  for (let c = 0; c < solid.length; c++) if (outline[c]! >= solidAlpha) solid[c] = 1;
  for (let y = 0, c = 0; y < ch; y++) for (let x = 0; x < cw; x++, c++) {
    if (solid[c] && ((x > 0 && !solid[c - 1]) || (x + 1 < cw && !solid[c + 1]) || (y > 0 && !solid[c - cw]) || (y + 1 < ch && !solid[c + cw]))) edge.push(c);
  }
  if (!edge.length) return plain;
  for (const cell of edge) around(cell, 1, c => { if (!zone[c]) { zone[c] = 1; band.push(c); } });
  for (const cell of edge) around(cell, 2, c => { if (!zone[c]) { zone[c] = 1; (solid[c] ? deeper : band).push(c); } });

  // The fit on the copy that was sent, then on the photo for the cells that got one there; the refiner looks seven cells
  // away for the colour of each side. The colours it writes are not used.
  const part = bounds(band, 8), sent = carrier.rgba.slice(), cut = rgba.slice(), allowed = new Uint8Array(carrier.width * carrier.height), clear = new Uint8Array(part.width * part.height);
  for (let y = 0, k = 0; y < part.height; y++) for (let x = 0, c = (part.y + y) * cw + part.x, i = (content.y + part.y + y) * carrier.width + content.x + part.x; x < part.width; x++, c++, i++, k++) {
    sent[i * 4 + 3] = outline[c]!;
    clear[k] = 255 - outline[c]!;
  }
  for (const cell of band) {
    const x = cell % cw;
    allowed[(content.y + (cell - x) / cw) * carrier.width + content.x + x] = 255;
    pixels(cell, i => { cut[i * 4 + 3] = NO_FIT; });
  }
  const coverage = refineSilhouette({ width: carrier.width, height: carrier.height, data: carrier.rgba }, { ...part, x: content.x + part.x, y: content.y + part.y }, clear,
    { width: carrier.width, height: carrier.height, data: sent }, null, 1, null, undefined, allowed)!;
  // Bit 256 lets the pixels of a cell through to the fit on the photo. The refiner never sets it for a cell drawn opaque,
  // but enlarged, the rim of such a cell is only about 80% opaque and would stay as a light line beside the new edge.
  for (let k = 0; k < clear.length; k++) if (clear[k]! <= 255 - opaqueAlpha) coverage[k]! |= 256;
  const box = photoBox(part), uncovered = new Uint8Array(box.width * box.height);
  for (let y = 0, i = 0; y < box.height; y++) for (let from = (box.y + y) * width + box.x, x = 0; x < box.width; x++, i++) uncovered[i] = 255 - plain[from + x]!;
  refineSilhouette({ width, height, data: rgba }, box, uncovered, { width, height, data: cut }, null, 1, null,
    { coverage, roi: part, size: { width: cw, height: ch } });

  const fine = plain.slice(), state = new Uint8Array(width * height), open: number[] = [], gaps: number[] = [];
  for (const cell of band) pixels(cell, i => {
    const a = cut[i * 4 + 3]!;
    open.push(i);
    if (a === NO_FIT) gaps.push(i);
    else fine[i] = a;
  });
  for (const cell of deeper) pixels(cell, i => { open.push(i); });
  for (const i of open) state[i] = OPEN;
  /** Whether `found` accepts one of the pixels at and around `i` that may change. */
  const beside = (i: number, found: (other: number) => boolean) => {
    const x = i % width, y = (i - x) / width, left = Math.max(0, x - 1), right = Math.min(width - 1, x + 1);
    for (let j = Math.max(0, y - 1); j <= Math.min(height - 1, y + 1); j++) for (let other = j * width + left; other <= j * width + right; other++) {
      if (state[other] && found(other)) return true;
    }
    return false;
  };
  /** Takes each pixel of `some` that `joins` one beside it, then those that join a taken one, and returns the rest. */
  const grow = (some: number[], joins: (i: number, other: number) => boolean, take: (i: number) => void = () => {}) => {
    const taken: number[] = [], accept = (i: number) => { state[i] = OPEN; take(i); taken.push(i); };
    for (const i of some) state[i] = WAITING;
    for (const i of some) if (beside(i, other => joins(i, other))) accept(i);
    for (let k = 0; k < taken.length; k++) beside(taken[k]!, other => { if (state[other] === WAITING && joins(other, taken[k]!)) accept(other); return false; });
    const rest = some.filter(i => state[i] === WAITING);
    for (const i of rest) state[i] = OPEN;
    return rest;
  };
  // Coverage only grows with depth, and the plain edge gives the depth: what lies beside a solid pixel and no less deep is
  // solid, what lies beside an empty one and no deeper is empty.
  const settle = (value: 0 | 255, some: number[]) => grow(some, (i, other) => (value
    ? fine[other]! >= 250 && plain[i]! >= plain[other]!
    : !fine[other] && plain[i]! <= plain[other]!), i => { fine[i] = value; });
  settle(0, settle(255, gaps));

  // Per cell near the edge, the edge's own first: count and tone of the sure product, the same of the sure backdrop,
  // half-covered before and after, area gained, length of the outline's edge.
  const slot = new Int32Array(cw * ch).fill(-1), near = edge.slice(), columns = 12;
  edge.forEach((cell, k) => { slot[cell] = k; });
  for (const cell of edge) around(cell, reach, c => { if (slot[c]! < 0) { slot[c] = near.length; near.push(c); } });
  const onEdge = (cell: number) => slot[cell]! >= 0 && slot[cell]! < edge.length;
  const sums = new Float64Array(near.length * columns), misses = new Float64Array(near.length * 2);
  near.forEach((cell, k) => {
    const at = k * columns, x = cell % cw;
    let count = 0, gained = 0;
    pixels(cell, i => {
      const before = plain[i]!, after = fine[i]!, side = after >= 250 ? at : after <= 5 ? at + 4 : -1;
      if (side >= 0) { sums[side]!++; for (let c = 0; c < 3; c++) sums[side + 1 + c]! += SRGB8_TO_LINEAR[rgba[i * 4 + c]!]!; }
      sums[at + 8]! += Math.min(before, 255 - before);
      sums[at + 9]! += Math.min(after, 255 - after);
      gained += after - before;
      count++;
    });
    sums[at + 10] = count && gained / count;
    const across = x + 1 < cw ? outline[cell + 1]! - outline[cell]! : 0, down = cell + cw < outline.length ? outline[cell + cw]! - outline[cell]! : 0;
    sums[at + 11] = Math.sqrt(across * across + down * down);
  });
  const windows = (table: Float64Array, stride: number) => {
    const out = new Float64Array(edge.length * stride);
    edge.forEach((cell, k) => {
      const x = cell % cw, y = (cell - x) / cw, left = Math.max(0, x - reach), right = Math.min(cw - 1, x + reach), to = k * stride;
      for (let j = Math.max(0, y - reach); j <= Math.min(ch - 1, y + reach); j++) for (let c = j * cw + left; c <= j * cw + right; c++) {
        const from = slot[c]! * stride;
        for (let v = 0; v < stride; v++) out[to + v]! += table[from + v]!;
      }
    });
    return out;
  };
  // Then how far each edge is from explaining the photo's pixels as a mix of the product's and the backdrop's colour here.
  const seen = windows(sums, columns);
  for (const cell of band) {
    let at = -1;
    for (let radius = 1; at < 0; radius++) around(cell, radius, c => { if (at < 0 && onEdge(c)) at = slot[c]! * columns; });
    if (!seen[at] || !seen[at + 4]) continue;
    const front = [1, 2, 3].map(v => seen[at + v]! / seen[at]!), back = [5, 6, 7].map(v => seen[at + v]! / seen[at + 4]!), to = slot[cell]! * 2;
    pixels(cell, i => {
      const before = plain[i]! / 255, after = fine[i]! / 255;
      for (let c = 0; c < 3; c++) {
        const light = SRGB8_TO_LINEAR[rgba[i * 4 + c]!]!;
        misses[to]! += (light - before * front[c]! - (1 - before) * back[c]!) ** 2;
        misses[to + 1]! += (light - after * front[c]! - (1 - after) * back[c]!) ** 2;
      }
    });
  }
  const missed = windows(misses, 2), used = edge.map((_, k) => {
    const at = k * columns, moved = seen[at + 10]! / seen[at + 11]!;
    return share(missed[k * 2 + 1]! / missed[k * 2]!, misfit) * share(seen[at + 9]! / seen[at + 8]!, smear) * share(-moved, inward) * share(moved, outward);
  });
  const trust = new Float64Array(cw * ch);
  for (const cells of [band, deeper]) for (const cell of cells) {
    let sum = 0, count = 0;
    around(cell, 2, c => { if (onEdge(c)) { sum += used[slot[c]!]!; count++; } });
    trust[cell] = sum / count;
  }

  // Noise in the fits is settled by depth too, now that they have been judged as they came.
  settle(255, open.filter(i => fine[i]! >= 128 && fine[i]! < 250));
  settle(0, open.filter(i => fine[i]! > 0 && fine[i]! < 64));
  // Blended between cell centres, so a stretch that is used runs into one that is not without a step.
  const out = plain.slice();
  for (const i of open) {
    const change = fine[i]! - plain[i]!;
    if (!change) continue;
    const px = i % width, sx = Math.max(0, Math.min(cw - 1, (px + 0.5) * cw / width - 0.5)), sy = Math.max(0, Math.min(ch - 1, ((i - px) / width + 0.5) * ch / height - 0.5));
    const x0 = Math.floor(sx), y0 = Math.floor(sy);
    let weighed = 0, total = 0;
    for (let y = y0; y <= Math.min(ch - 1, y0 + 1); y++) for (let x = x0; x <= Math.min(cw - 1, x0 + 1); x++) {
      if (!zone[y * cw + x]) continue;
      const weight = (1 - Math.abs(sx - x)) * (1 - Math.abs(sy - y));
      weighed += weight * trust[y * cw + x]!;
      total += weight;
    }
    out[i] = Math.round(plain[i]! + change * weighed / total);
  }
  // The outline says what hangs together. A bit put outside it is backdrop unless covered pixels tie it to the inside, and a
  // gap cut inside it is product unless uncovered pixels tie it to the outside. What can be seen needs a tie that can be seen.
  for (const [value, limit] of [[0, traceAlpha], [0, 1], [255, opaqueAlpha], [255, 250]] as const) {
    const astray = (i: number) => (value ? out[i]! < limit : out[i]! >= limit);
    const loose = grow(open.filter(i => (plain[i]! >= solidAlpha) === !!value && astray(i)), (_, other) => state[other] === OPEN && astray(other));
    for (const i of loose) if (out[i] !== plain[i]) out[i] = value;
  }
  // All but solid is solid: on a dark background a light product shows even a hundredth of it.
  for (const i of open) if (out[i]! >= 250 && out[i] !== plain[i]) out[i] = 255;
  // Method runs these checks on the matte it is handed and holds the photo when one fails: a product of just the smallest
  // size it takes, or parts that a hair-thin strap joins. The plain edge is worth more than that.
  const small = resampleAlpha(out, width, height, working.width, working.height);
  const { reason } = assessSubjectMatte(working, small, { pieces: countSubjectMattePieces(small, working.width, working.height) });
  return reason === null ? out : plain;
}

/** First photo pixel of each of `cells` equal parts of `size` pixels, and the end; the next part's where one has no pixel. */
const cellStarts = (cells: number, size: number) => Int32Array.from({ length: cells + 1 }, (_, c) => Math.ceil(c * size / cells - 0.5));

/**
 * Admits a provider cutout as the subject matte of `source`, or names why not. Checks run in this order:
 * 1. the reply is RGBA at the requested canvas; 2. alpha below 16 is cleared; 3. reply RGB under opaque alpha matches
 * the carrier at an integer shift of at most 1 px with no local warp (the shift moves the alpha, nothing else);
 * 4. the product is opaque; 5. the alpha is mapped back to the source grid; 6. the engine's own matte admission
 * (`consolidateSubjectMatte`, `assessSubjectMatte`) on the Method's working grid; 7. `admittedMatteConfidence`. An
 * admitted outline then takes its edge from the photo (`edgeFromPhoto`).
 * `sourcePixelDigest` is the caller's SHA-256 of the source's straight RGBA (`digestGeneralImagePixelBytes`).
 */
export function admitPaidOutline(input: {
  readonly source: PaidOutlineRaster;
  readonly carrier: PaidOutlineRaster;
  readonly reply: PaidOutlineRaster;
  readonly mapping: OutlineMapping;
  readonly sourcePixelDigest: string;
}): PaidOutlineResult {
  const { source, carrier, reply, mapping } = input;
  const limits = PAID_OUTLINE_ADMISSION;
  const { canvasWidth: cw, canvasHeight: ch, content } = mapping;
  const n = cw * ch;
  if (!/^[a-f0-9]{64}$/.test(input.sourcePixelDigest)
    || source.width !== mapping.sourceWidth || source.height !== mapping.sourceHeight
    || source.rgba.length !== source.width * source.height * 4
    || carrier.width !== cw || carrier.height !== ch || carrier.rgba.length !== n * 4
    || content.width < 1 || content.height < 1 || content.x < 0 || content.y < 0
    || content.x + content.width > cw || content.y + content.height > ch) {
    throw new Error('admitPaidOutline: source, carrier and mapping disagree.');
  }

  // 1. Shape.
  if (reply.width !== cw || reply.height !== ch || reply.rgba.length !== n * 4) {
    return refuse('reply-size', { width: reply.width, height: reply.height });
  }
  let anyTransparent = false;
  for (let i = 3; i < reply.rgba.length; i += 4) if (reply.rgba[i] !== 255) { anyTransparent = true; break; }
  if (!anyTransparent) return refuse('reply-not-rgba');

  // 2. Trace alpha. Only the content rectangle is the photo; the pad's alpha never counts.
  const alpha = new Uint8Array(n);
  let traceClamped = 0, solid = 0;
  for (let y = content.y; y < content.y + content.height; y++) for (let x = content.x; x < content.x + content.width; x++) {
    const i = y * cw + x, a = reply.rgba[i * 4 + 3]!;
    if (a > 0 && a < limits.traceAlpha) traceClamped++;
    else alpha[i] = a;
    if (a >= limits.solidAlpha) solid++;
  }
  const solidCoverage = solid / (content.width * content.height);
  if (!solid) return refuse('empty', { traceClamped });
  if (solidCoverage > SUBJECT_MATTE_ADMISSION.maximumCoverage) return refuse('frame-filling', { coverage: solidCoverage });

  // 3. Registration: the reply must be this photo, in place.
  const opaque = Uint8Array.from(alpha, a => (a >= limits.opaqueAlpha ? 1 : 0));
  const sample = erode(opaque, cw, ch, limits.registrationErosion);
  let reg = registerReply(carrier, reply, sample);
  // The model often returns the product with the photo's colour cast taken out (a candle on a blue vignette came back
  // neutral: per-channel offsets of +42, +17 and -57 with gains near 1, and 2-4 levels of error once that one tone
  // map is undone; pilot 2026-12-08). A single gain and offset per channel cannot turn another object into this one,
  // so the reply is compared again with that map undone, and every registration check below reads the corrected
  // result. Replies that already match are not touched.
  let tone: ToneMatch | null = null;
  if (reg.samples >= limits.minimumRegistrationSamples && reg.error > limits.maximumInteriorError) {
    tone = matchReplyTone(carrier, reply, sample);
    if (tone) reg = registerReply(carrier, tone.reply, sample);
  }
  const contour = registerContour(carrier, Uint8Array.from(alpha, a => (a >= limits.solidAlpha ? 1 : 0)), content);
  const shiftPx = Math.max(Math.abs(reg.dx), Math.abs(reg.dy));
  const contourMove = Math.max(Math.abs(contour.dx - reg.dx), Math.abs(contour.dy - reg.dy));
  const atRgbShift = contour.scoreAt(reg.dx, reg.dy);
  const regMeasures = {
    samples: reg.samples, dx: reg.dx, dy: reg.dy, interiorError: reg.error, zeroShiftError: reg.zeroError, warpTiles: reg.warpTiles,
    contourDx: contour.dx, contourDy: contour.dy, contourScore: contour.score, contourScoreAtShift: atRgbShift,
    ...(tone ? { toneGain: Math.max(...tone.gains), toneGainLow: Math.min(...tone.gains), toneOffset: Math.max(...tone.offsets.map(Math.abs)) } : {}),
  };
  const registered = reg.samples >= limits.minimumRegistrationSamples;
  if (registered) {
    if (shiftPx > limits.maximumShift || reg.warpTiles > 0) return refuse('registration-shift', regMeasures);
    // The outline sits on stronger photo edges elsewhere: the alpha moved without the RGB showing it (a plain product).
    if (contourMove > limits.maximumShift && contour.score >= atRgbShift * limits.contourShiftRatio) return refuse('registration-shift', regMeasures);
    if (reg.error > limits.maximumInteriorError) return refuse('photo-mismatch', regMeasures);
  }
  let aligned = alpha;
  if (registered && shiftPx) {
    // Reply pixel (x + dx, y + dy) is carrier pixel (x, y).
    aligned = new Uint8Array(n);
    for (let y = content.y; y < content.y + content.height; y++) {
      const ry = y + reg.dy;
      if (ry < content.y || ry >= content.y + content.height) continue;
      for (let x = content.x; x < content.x + content.width; x++) {
        const rx = x + reg.dx;
        if (rx >= content.x && rx < content.x + content.width) aligned[y * cw + x] = alpha[ry * cw + rx]!;
      }
    }
  }

  // 4. Opacity: a see-through product has no single matte (the probes' glass came back at 0.34-0.41 core alpha).
  const visible = Uint8Array.from(aligned, a => (a ? 1 : 0));
  let visibleCount = 0;
  for (let i = 0; i < n; i++) visibleCount += visible[i]!;
  const coreErosion = Math.max(limits.opacityErosion, Math.round(limits.opacityCoreFraction * Math.sqrt(visibleCount / Math.PI)));
  const interior = erode(visible, cw, ch, coreErosion);
  let interiorCount = 0, interiorOpaque = 0;
  for (let i = 0; i < n; i++) if (interior[i]) { interiorCount++; if (aligned[i]! >= limits.opaqueAlpha) interiorOpaque++; }
  const interiorOpaqueShare = interiorCount ? interiorOpaque / interiorCount : 0;
  if (interiorCount && 1 - interiorOpaqueShare > limits.maximumTranslucentShare) {
    return refuse('translucent-product', { interiorOpaqueShare, interiorPixels: interiorCount, ...regMeasures });
  }
  // Too few opaque pixels to register can only pass the opacity test with no interior at all; it proves nothing.
  if (!registered) return refuse('photo-mismatch', regMeasures);

  // 5. Back to the source grid, through the content rectangle only.
  const cropped = new Uint8Array(content.width * content.height);
  for (let y = 0; y < content.height; y++) {
    cropped.set(aligned.subarray((content.y + y) * cw + content.x, (content.y + y) * cw + content.x + content.width), y * content.width);
  }
  const working = localMethodWorkingSource({ width: source.width, height: source.height, rgba: source.rgba });
  const workingAlpha = resampleAlpha(cropped, content.width, content.height, working.width, working.height);

  // 6. The engine's own admission, unchanged.
  const consolidated = consolidateSubjectMatte(workingAlpha, working.width, working.height);
  const { measures, reason } = assessSubjectMatte(working, consolidated.mask, { pieces: consolidated.pieces });
  const extra = { shiftPx, interiorOpaqueShare, traceClamped, interiorError: reg.error };
  if (reason) {
    const mapped: PaidOutlineRefusal = reason === 'no-subject' ? 'empty'
      : reason === 'split-subject' || reason === 'implausible-subject-size' || reason === 'cropped-at-source-frame' ? reason
      // Without a model score, classical mask, pair or exclusion masks, edge disagreement is the only reason left.
      : 'edge-disagreement';
    return refuse(mapped, { ...numericMeasures(measures), ...extra, ...regMeasures });
  }

  // The admitted piece keeps the reply's own soft alpha wherever it is connected to it at content resolution (fine
  // strands the working grid cannot resolve); detached specks go.
  const piece = resampleAlpha(dilateOnce(consolidated.mask, working.width, working.height), working.width, working.height, content.width, content.height);
  const { labels, components } = labelComponents(Uint8Array.from(cropped, a => (a ? 1 : 0)), content.width, content.height, 8);
  const attached = new Uint8Array(components.length + 1);
  for (let i = 0; i < cropped.length; i++) if (piece[i]! >= limits.solidAlpha) attached[labels[i]!] = 1;
  for (let i = 0; i < cropped.length; i++) if (!attached[labels[i]!]) cropped[i] = 0;
  const plain = upsampleAlpha8Bilinear(cropped, content.width, content.height, source.width, source.height);
  const sourceAlpha = edgeFromPhoto(source, carrier, content, cropped, plain, working);

  // 7. Confidence on the shared scale.
  const all: PaidOutlineMeasures = { ...measures, ...extra };
  return {
    status: 'admitted', alpha: sourceAlpha, width: source.width, height: source.height,
    sourcePixelDigest: input.sourcePixelDigest, confidence: admittedMatteConfidence(measures), measures: all,
  };
}

function numericMeasures(measures: SubjectMatteMeasures): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(measures)) if (typeof value === 'number') out[key] = value;
  return out;
}
