import { srgbToLinear } from '@/lib/color/color';

const SRGB8_TO_LINEAR = Float64Array.from({ length: 256 }, (_, code) => srgbToLinear(code / 255));

/**
 * An object outline from a coarse model (the on-device object selector answers at most 1024 pixels on the long edge
 * from a 256-pixel decoder) carries a wide feather centred on its coarse contour, so the object's own outer band is
 * only partly in the mark and the backdrop's inner band partly in it. A recolour then leaves a rim of the old colour
 * along the object and a stain on the backdrop.
 *
 * Inside that feather band each pixel is judged against the colours measured on the two sides of the band nearby, kept
 * in groups (dark, mid and light neutrals and six hue sectors) so a white upper and a pale blue sole are two object
 * colours, not one grey-blue average that fits neither:
 *
 * 1. A pixel on the line between the object colour and the backdrop colour nearest its own is a mix of the two and
 *    gets that share: plainly object becomes object, plainly backdrop becomes backdrop.
 * 2. Otherwise a pixel far outside the spread of every nearby backdrop colour is object, even when the object's solid
 *    part never shows that colour (a sole thinner than the feather), and a pixel well inside the backdrop's spread is
 *    backdrop, but only when the object's colours differ from it (a white object on white keeps its feather).
 *
 * Anything else keeps the feather as it was, so the fit only follows an edge the photo itself shows. A coarse outline
 * can also miss by more than its band, so one feather radius past each end is judged too: outside the band the mark
 * only takes pixels nearer an object colour than the backdrop's, inside it only gives up the reverse. Pixels further
 * from the band never change.
 */

const CORE = 0.98;
const CLEAR = 0.02;
/** Squared linear-light separation below which two colours read as the same. */
const MIN_SEPARATION = 0.0025;
const FULL_SEPARATION = 0.01;
/** Squared distance from the line, as a share of the separation, at which a fit stops counting. */
const MAX_RESIDUAL_SHARE = 0.05;
/** Fits this far past either end are a third colour, not a mix of the two. */
const MAX_OVERSHOOT = 0.15;
const SNAP = 0.03;
/** Colour groups per side: three neutral levels, then six hue sectors. */
const GROUPS = 9;
const NEUTRAL_CHROMA = 24;
/** Per group: a weight, three linear channels and the sum of their squares. */
const STRIDE = 5;
const PLANES = 2 * GROUPS * STRIDE;
/** A group counts on a side when it holds this share of that side's nearby pixels. */
const LEAST_GROUP_SHARE = 0.04;
/** The least spread a backdrop colour is given, in linear light, so a flat backdrop's noise is not an edge. */
const SPREAD_FLOOR = 0.02;
/** Distances from the nearest backdrop colour, in its spreads: within NEAR it is backdrop, two spreads beyond FAR it is not. */
const NEAR = 1.5, FAR = 4;
/** The object colour must lie this many backdrop spreads away (fully trusted two spreads further) to place a pixel. */
const APART = 3;
/** A pixel leaves the object only when it is this much nearer the backdrop colour than the nearest object colour. */
const LEAVE_SHARE = 0.5;
/** Within this many of the nearest object colour's own spreads a pixel may be object, and never leaves; one more, it may. */
const UNLIKE_OBJECT = 2;
/** How far a shadow's hue (its linear channels over their sum) may drift from the lit backdrop's: shade is a touch cooler. */
const SHADE_HUE = 0.04;

export interface ObjectEdgePhoto {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array | Uint8ClampedArray;
}

function colourGroup(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), chroma = max - min;
  if (chroma < NEUTRAL_CHROMA) {
    const level = (max + min) / 2;
    return level < 85 ? 0 : level < 170 ? 1 : 2;
  }
  const sector = max === r ? (g - b) / chroma : max === g ? 2 + (b - r) / chroma : 4 + (r - g) / chroma;
  return 3 + (Math.floor((sector + 6.5) % 6) % 6);
}

/**
 * Returns `mask` (0..1, `width`×`height`) with its feather band fitted to `photo`, or `mask` itself when nothing could be
 * fitted. `radiusPx` is the feather radius the mask was made with: the two sides are measured within 4.5 radii.
 */
export function fitObjectEdgeToPhoto(mask: Float32Array, photo: ObjectEdgePhoto, radiusPx: number): Float32Array {
  const { width, height, data } = photo;
  if (width < 2 || height < 2 || mask.length !== width * height || data.length < width * height * 4 || !(radiusPx >= 1)) return mask;
  let left = width, right = -1, top = height, bottom = -1;
  const band = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const m = mask[row + x]!;
      if (m <= CLEAR || m >= CORE) continue;
      band[row + x] = 1;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  if (right < 0) return mask;
  // A coarse outline can sit a little past either end of its own band: one radius beyond the band is looked at too.
  // There the mark only grows into what looks like the object, or gives up what looks like the backdrop.
  const ring = Math.max(1, Math.round(radiusPx));
  left = Math.max(0, left - ring); right = Math.min(width - 1, right + ring);
  top = Math.max(0, top - ring); bottom = Math.min(height - 1, bottom + ring);
  const near = ringAroundBand(band, width, left, right, top, bottom, ring);

  // The two sides' colours are summed per group on a coarse grid around the band (every other pixel each way is
  // plenty for a mean and a spread), then boxed over cells, leaving out the rings. The band is about four radii wide and
  // a ring one more, so the far end must still see five radii away.
  const cell = Math.max(2, Math.round(radiusPx));
  const reach = Math.max(2, Math.ceil((5.5 * radiusPx) / cell));
  const pad = reach * cell;
  const x0 = Math.max(0, left - pad), x1 = Math.min(width - 1, right + pad);
  const y0 = Math.max(0, top - pad), y1 = Math.min(height - 1, bottom + pad);
  const gw = Math.ceil((x1 - x0 + 1) / cell), gh = Math.ceil((y1 - y0 + 1) / cell);
  const sums = new Float32Array(gw * gh * PLANES);
  for (let y = y0; y <= y1; y += 2) {
    const gy = Math.floor((y - y0) / cell);
    for (let x = x0; x <= x1; x += 2) {
      const i = y * width + x;
      const m = mask[i]!;
      const side = m >= CORE ? 0 : m <= CLEAR ? 1 : -1;
      if (side < 0 || near[i]) continue;
      const p = i * 4;
      if (data[p + 3] !== 255) continue;
      const r = data[p]!, g = data[p + 1]!, b = data[p + 2]!;
      const lr = SRGB8_TO_LINEAR[r]!, lg = SRGB8_TO_LINEAR[g]!, lb = SRGB8_TO_LINEAR[b]!;
      const at = (gy * gw + Math.floor((x - x0) / cell)) * PLANES + (side * GROUPS + colourGroup(r, g, b)) * STRIDE;
      sums[at] += 1;
      sums[at + 1] += lr;
      sums[at + 2] += lg;
      sums[at + 3] += lb;
      sums[at + 4] += lr * lr + lg * lg + lb * lb;
    }
  }
  const blurred = boxCells(boxCells(sums, gw, gh, reach, true), gw, gh, reach, false);

  const delta = new Float32Array(width * height);
  let changed = false;
  // Each pixel reads its own cell's boxed colours: they are means over about eleven radii, so a neighbouring cell's
  // differ too little to show.
  let sample = blurred.subarray(0, 0), sampleCell = -1, inside = 0, outside = 0;
  for (let y = top; y <= bottom; y++) {
    const cellRow = Math.min(gh - 1, Math.floor((y - y0) / cell)) * gw;
    for (let x = left; x <= right; x++) {
      const i = y * width + x;
      if (!band[i] && !near[i]) continue;
      const m = mask[i]!;
      const p = i * 4;
      if (data[p + 3] !== 255) continue;
      const at = cellRow + Math.min(gw - 1, Math.floor((x - x0) / cell));
      if (at !== sampleCell) {
        sampleCell = at;
        sample = blurred.subarray(at * PLANES, (at + 1) * PLANES);
        inside = 0; outside = 0;
        for (let k = 0; k < PLANES; k += STRIDE) { if (k < GROUPS * STRIDE) inside += sample[k]!; else outside += sample[k]!; }
      }
      if (outside < 1) continue;
      const pr = SRGB8_TO_LINEAR[data[p]!]!, pg = SRGB8_TO_LINEAR[data[p + 1]!]!, pb = SRGB8_TO_LINEAR[data[p + 2]!]!;
      const o = nearestGroup(sample, GROUPS, outside, pr, pg, pb);
      if (o < 0) continue;
      const bw = sample[o]!, br = sample[o + 1]! / bw, bg = sample[o + 2]! / bw, bb = sample[o + 3]! / bw;
      const f = inside < 1 ? -1 : nearestGroup(sample, 0, inside, pr, pg, pb);
      // The backdrop colour's own spread: within it a pixel cannot be told from the backdrop.
      const spread = Math.max(SPREAD_FLOOR, Math.sqrt(Math.max(0, sample[o + 4]! / bw - (br * br + bg * bg + bb * bb))));
      let separation = 0, lineConfidence = 0, lineFit = m;
      if (f >= 0) {
        const fw = sample[f]!;
        const dr = sample[f + 1]! / fw - br, dg = sample[f + 2]! / fw - bg, db = sample[f + 3]! / fw - bb;
        separation = dr * dr + dg * dg + db * db;
        const cr = pr - br, cg = pg - bg, cb = pb - bb;
        const along = separation >= MIN_SEPARATION ? (cr * dr + cg * dg + cb * db) / separation : NaN;
        if (along >= -MAX_OVERSHOOT && along <= 1 + MAX_OVERSHOOT) {
          const projected = Math.min(1, Math.max(0, along));
          const er = cr - projected * dr, eg = cg - projected * dg, eb = cb - projected * db;
          const residual = (er * er + eg * eg + eb * eb) / (separation * MAX_RESIDUAL_SHARE);
          lineConfidence = Math.min(1, (separation - MIN_SEPARATION) / (FULL_SEPARATION - MIN_SEPARATION))
            * Math.max(0, Math.min(1, 2 * (1 - residual)));
          lineFit = projected < SNAP ? 0 : projected > 1 - SNAP ? 1 : projected;
        }
      }
      // Two colours closer than a few of the backdrop's spreads overlap: no pixel between them can be placed.
      const apart = Math.min(1, Math.max(0, (Math.sqrt(separation) / spread - APART) / 2));
      lineConfidence *= apart;
      // How far the pixel lies from the backdrop colour, in that colour's own spread.
      const z = Math.hypot(pr - br, pg - bg, pb - bb) / spread;
      const notBackdrop = Math.min(1, Math.max(0, (z - FAR) / 2));
      // Backdrop-coloured is backdrop only beside an object of other colours.
      const isBackdrop = Math.min(1, Math.max(0, (NEAR - z) / 0.5)) * apart;
      // A share from the line decides only what the backdrop's spread does not: plainly not backdrop is wholly object
      // (a pale blue sole beside a white upper fits partway along the white-to-floor line, yet is all sole).
      let value = m + lineConfidence * (lineFit - m);
      if (notBackdrop > 0) value = Math.max(value, m + notBackdrop * (1 - m));
      if (isBackdrop > 0) value = Math.min(value, m * (1 - isBackdrop));
      // Only a pixel nearer an object colour than the backdrop's joins, and only one plainly nearer the backdrop than
      // any object colour leaves: a white sole beside a white floor is neither, and keeps its feather.
      const fw = f >= 0 ? sample[f]! : 0;
      const toObject = f >= 0 ? Math.hypot(pr - sample[f + 1]! / fw, pg - sample[f + 2]! / fw, pb - sample[f + 3]! / fw) : Infinity;
      const toBackdrop = Math.hypot(pr - br, pg - bg, pb - bb);
      // The shadow an object casts is the backdrop in less light: far from the lit backdrop, yet never object.
      const rises = toObject < toBackdrop && !shadeOf(pr, pg, pb, br, bg, bb);
      const falls = toBackdrop < LEAVE_SHARE * toObject;
      if (value > m && !rises) value = m;
      if (value < m && !falls) value = m;
      if (value < m && f >= 0) {
        // Only a colour the object cannot hold leaves: a lace's highlight is the wall's white, yet well within the knit's
        // spread of bright and shaded stitches, and a mark that loses it shows the old colour there.
        const fr = sample[f + 1]! / fw, fg = sample[f + 2]! / fw, fb = sample[f + 3]! / fw;
        const objectSpread = Math.max(SPREAD_FLOOR, Math.sqrt(Math.max(0, sample[f + 4]! / fw - (fr * fr + fg * fg + fb * fb))));
        value = m + Math.min(1, Math.max(0, toObject / objectSpread - UNLIKE_OBJECT)) * (value - m);
      }
      if (near[i]) value = m <= CLEAR ? Math.max(m, value) : Math.min(m, value);
      const moved = value - m;
      if (moved === 0) continue;
      delta[i] = moved;
      changed = true;
    }
  }
  if (!changed) return mask;

  // A lone pixel that happens to match the other side (a light fleck in a carpet) moves only a ninth of the way.
  const out = mask.slice();
  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      const i = y * width + x;
      const inRing = near[i] === 1;
      if (!band[i] && !inRing) continue;
      const m = mask[i]!;
      let sum = 0;
      for (let yy = Math.max(0, y - 1); yy <= Math.min(height - 1, y + 1); yy++) {
        for (let xx = Math.max(0, x - 1); xx <= Math.min(width - 1, x + 1); xx++) sum += delta[yy * width + xx]!;
      }
      const value = Math.max(0, Math.min(1, m + sum / 9));
      out[i] = !inRing ? value : m <= CLEAR ? Math.max(m, value) : Math.min(m, value);
    }
  }
  return out;
}

/**
 * 1 for each pixel of the box (left..right, top..bottom) outside the feather band but within `ring` pixels of it
 * (a square reach), else 0.
 */
function ringAroundBand(band: Uint8Array, width: number, left: number, right: number, top: number, bottom: number, ring: number): Uint8Array {
  const across = new Uint8Array(band.length);
  for (let y = top; y <= bottom; y++) {
    const row = y * width;
    let count = 0;
    for (let x = left; x <= Math.min(right, left + ring - 1); x++) count += band[row + x]!;
    for (let x = left; x <= right; x++) {
      if (x + ring <= right) count += band[row + x + ring]!;
      if (x - ring - 1 >= left) count -= band[row + x - ring - 1]!;
      if (count > 0) across[row + x] = 1;
    }
  }
  const near = new Uint8Array(band.length);
  for (let x = left; x <= right; x++) {
    let count = 0;
    for (let y = top; y <= Math.min(bottom, top + ring - 1); y++) count += across[y * width + x]!;
    for (let y = top; y <= bottom; y++) {
      if (y + ring <= bottom) count += across[(y + ring) * width + x]!;
      if (y - ring - 1 >= top) count -= across[(y - ring - 1) * width + x]!;
      const i = y * width + x;
      if (count > 0 && !band[i]) near[i] = 1;
    }
  }
  return near;
}

/** Whether a colour is the backdrop's own in less light: darker, with about the same hue. */
function shadeOf(r: number, g: number, b: number, br: number, bg: number, bb: number): boolean {
  const sum = r + g + b, backdrop = br + bg + bb;
  if (!(sum < backdrop) || sum <= 0) return false;
  return Math.abs(r / sum - br / backdrop) <= SHADE_HUE && Math.abs(g / sum - bg / backdrop) <= SHADE_HUE
    && Math.abs(b / sum - bb / backdrop) <= SHADE_HUE;
}

/** The plane offset of the side's colour group nearest (r, g, b) among those holding enough of the side, or -1. */
function nearestGroup(sample: Float32Array, first: number, total: number, r: number, g: number, b: number): number {
  let best = -1, bestDistance = Infinity;
  for (let group = first; group < first + GROUPS; group++) {
    const at = group * STRIDE, weight = sample[at]!;
    if (weight < 1 || weight < total * LEAST_GROUP_SHARE) continue;
    const distance = (sample[at + 1]! / weight - r) ** 2 + (sample[at + 2]! / weight - g) ** 2 + (sample[at + 3]! / weight - b) ** 2;
    if (distance < bestDistance) { bestDistance = distance; best = at; }
  }
  return best;
}

/** A box of `reach` cells along rows (`alongRows`) or columns, over every plane. */
function boxCells(source: Float32Array, gw: number, gh: number, reach: number, alongRows: boolean): Float32Array {
  const out = new Float32Array(source.length);
  const lines = alongRows ? gh : gw, length = alongRows ? gw : gh, step = alongRows ? 1 : gw;
  const running = new Float64Array(PLANES);
  for (let line = 0; line < lines; line++) {
    const origin = alongRows ? line * gw : line;
    running.fill(0);
    for (let k = 0; k < Math.min(length, reach); k++) {
      const at = (origin + k * step) * PLANES;
      for (let c = 0; c < PLANES; c++) running[c] += source[at + c]!;
    }
    for (let k = 0; k < length; k++) {
      const enter = k + reach, leave = k - reach - 1;
      if (enter < length) { const at = (origin + enter * step) * PLANES; for (let c = 0; c < PLANES; c++) running[c] += source[at + c]!; }
      if (leave >= 0) { const at = (origin + leave * step) * PLANES; for (let c = 0; c < PLANES; c++) running[c] -= source[at + c]!; }
      const at = (origin + k * step) * PLANES;
      for (let c = 0; c < PLANES; c++) out[at + c] = running[c]!;
    }
  }
  return out;
}
