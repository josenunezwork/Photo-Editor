import { createSelectionFromNormalizedMask, featherSelection, growSelection, shrinkSelection } from '@/model/Selection';
import { fuzzySelect, type PixelBuffer } from '@/tools/select/fuzzy';
import { encodeLinear, SRGB8_TO_LINEAR, srgb8ToLab } from './color';
import type { CutoutDetailMask } from './cutoutDetails';
import { cutoutBorderStatistics, removeEnclosedBackground } from './cutoutDetails';
import { dilate, erode, labelComponents } from './morphology';
import { maskSanity } from './maskSanity';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Sweep Field Sampling and Shadow Weight — StudioSweepField, sampleStudioSweepAt, and how strongly a pixel reads as shadow.
//   2. Studio Illumination                    — Paper samples, the fitted lighting field, and the verified gain.
//   3. Cutout Assessment                      — Outer-contour compactness and the single-product and product-set checks.
//   4. Sweep Field Estimation                 — The border gate, the remembered fit, and the smooth sweep fit.
//   5. Studio Sweep Cutout                    — studioSweepCutout: the sweep matte, its enclosed holes, and its checks.
//   6. Attached Shade Peel                    — Cast shadow joined to the product, by colour and then by outline.
//   7. Glass Contour                          — studioGlassContour: the widened outline for clear products.
//   8. Public Cutout Entry Points             — Warm-paper fallback, plainBackgroundCutout, and chooseMarketplaceCutout.
// Search for "── N." to jump. Readers that parse this file as text: none.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Sweep Field Sampling and Shadow Weight ───────────────────────────────────────────────────────────────────

export interface CutoutAssessment { valid: boolean; coverage: number; mainBodyShare: number }

export interface StudioSweepField {
  readonly width: number;
  readonly height: number;
  readonly borderRgb: readonly [number, number, number];
  readonly fieldRms: number;
  readonly noiseSigma: number;
  readonly sweepThreshold: number;
  readonly gw: number;
  readonly gh: number;
  readonly grid: Float64Array;
  readonly x0T: Int32Array;
  readonly x1T: Int32Array;
  readonly fxT: Float64Array;
  readonly y0T: Int32Array;
  readonly y1T: Int32Array;
  readonly fyT: Float64Array;
  /** 1 where exterior background matches the smooth sweep without product or shadow. */
  readonly cleanSweep: Uint8Array;
  /** 1 where exterior sweep carries a neutral floor/contact darkening near the subject. */
  readonly sweepShadow: Uint8Array;
}

export function sampleStudioSweepAt(field: StudioSweepField, x: number, y: number, out: Float64Array): void {
  const x0 = field.x0T[x]!, x1 = field.x1T[x]!, fx = field.fxT[x]!;
  const y0 = field.y0T[y]!, y1 = field.y1T[y]!, fy = field.fyT[y]!;
  const gw = field.gw, grid = field.grid;
  const i00 = (y0 * gw + x0) * 3, i01 = (y0 * gw + x1) * 3, i10 = (y1 * gw + x0) * 3, i11 = (y1 * gw + x1) * 3;
  for (let c = 0; c < 3; c += 1) {
    out[c] = (grid[i00 + c]! * (1 - fx) + grid[i01 + c]! * fx) * (1 - fy)
      + (grid[i10 + c]! * (1 - fx) + grid[i11 + c]! * fx) * fy;
  }
}

/** The sweep as per-channel 256-entry tone curves draw it. */
export function tonedStudioSweep(field: StudioSweepField, luts?: readonly [Uint8Array, Uint8Array, Uint8Array] | null): StudioSweepField {
  return luts ? { ...field, grid: field.grid.map((v, k) => luts[k % 3]![Math.max(0, Math.min(255, Math.round(v)))]!) } : field;
}

/**
 * How far the sweep is from `colour` (CIELAB) where it stands out most, or 0 when it is nowhere `least` away. Looked for everywhere,
 * or only at the photo's pixels `places` holds. It reads the model and not the photo, so grain or an object at those pixels is not
 * taken for backdrop.
 */
export function studioSweepContrast(field: StudioSweepField, colour: readonly [number, number, number], least: number,
  places?: { readonly width: number; readonly height: number; readonly holds: (i: number) => boolean }): number {
  const target = srgb8ToLab(colour[0], colour[1], colour[2]), at = new Float64Array(3);
  let most = 0;
  const read = (rgb: ArrayLike<number>, k: number) => {
    const lab = srgb8ToLab(rgb[k]!, rgb[k + 1]!, rgb[k + 2]!);
    most = Math.max(most, Math.hypot(lab.l - target.l, lab.a - target.a, lab.b - target.b));
  };
  if (!places) for (let k = 0; k < field.grid.length; k += 3) read(field.grid, k);
  else for (let i = 0, last = -1; i < places.width * places.height; i += 1) {
    if (!places.holds(i)) continue;
    const px = i % places.width, x = Math.floor((px + 0.5) * field.width / places.width);
    const y = Math.floor(((i - px) / places.width + 0.5) * field.height / places.height), cell = y * field.width + x;
    if (cell === last) continue;
    last = cell;
    sampleStudioSweepAt(field, x, y, at);
    read(at, 0);
  }
  return most >= least ? most : 0;
}

/** Channel-ratio spread up to which darkening reads as a neutral shadow on the sweep. */
const SWEEP_SHADOW_NEUTRAL_SPREAD = 0.055;
/** Spread, after the backdrop's own tint is allowed for, at which darkening stops reading as shadow. */
const SWEEP_SHADOW_MAX_SPREAD = 0.16;
/** A shadow may carry the backdrop's tint up to this power: a beige floor in shade reads deeper beige. */
const SWEEP_SHADOW_MAX_TINT_POWER = 3;
/** Shade never takes a channel below this share of the sweep (after the tint allowance on a tinted backdrop). */
const SWEEP_SHADOW_MIN_RATIO = 0.45;
/** Deeper contact shade fades out of the test down to this share, so its edge is never a hard step. */
const SWEEP_SHADOW_FLOOR_RATIO = 0.3;
/** Brightest over darkest backdrop channel from which the backdrop counts as tinted; white and grey sweeps stay neutral. */
const SWEEP_SHADOW_MIN_TINT = 1.05;

/**
 * How far an sRGB pixel reads as the sweep behind it in shade: `1` for neutral darkening, falling
 * smoothly to `0` as it takes a colour of its own. Shade on a tinted backdrop is lit partly by light
 * the backdrop bounces, so it may carry the backdrop's own hue more strongly (a deeper beige), and
 * that is still shadow. Brighter-than-sweep pixels are never shadow, and contact shade fades out of the test
 * between 45% and 30% of the sweep.
 */
export function sweepShadowWeight(r: number, g: number, b: number, backdrop: ArrayLike<number>): number {
  const b0 = Math.max(1, backdrop[0]!), b1 = Math.max(1, backdrop[1]!), b2 = Math.max(1, backdrop[2]!);
  const r0 = r / b0, r1 = g / b1, r2 = b / b2;
  const rMin = Math.min(r0, r1, r2), rMax = Math.max(r0, r1, r2);
  if (rMax > 1.02) return 0;
  if (rMin >= SWEEP_SHADOW_MIN_RATIO && rMax - rMin <= SWEEP_SHADOW_NEUTRAL_SPREAD) return 1;
  let best = rMax - rMin, depth = rMin;
  const top = Math.max(b0, b1, b2);
  if (top >= Math.min(b0, b1, b2) * SWEEP_SHADOW_MIN_TINT) {
    // Divide out the backdrop tint raised to the best power in (0, max]; what is left is the pixel's own colour.
    const t0 = Math.log(b0 / top), t1 = Math.log(b1 / top), t2 = Math.log(b2 / top);
    const l0 = Math.log(Math.max(1e-3, r0)), l1 = Math.log(Math.max(1e-3, r1)), l2 = Math.log(Math.max(1e-3, r2));
    for (let step = 1; step <= 12; step += 1) {
      const beta = SWEEP_SHADOW_MAX_TINT_POWER * step / 12;
      const v0 = Math.exp(l0 - beta * t0), v1 = Math.exp(l1 - beta * t1), v2 = Math.exp(l2 - beta * t2);
      const vMin = Math.min(v0, v1, v2), spread = Math.max(v0, v1, v2) - vMin;
      if (spread < best) { best = spread; depth = vMin; }
    }
  }
  return (1 - smoothUnit((best - SWEEP_SHADOW_NEUTRAL_SPREAD) / (SWEEP_SHADOW_MAX_SPREAD - SWEEP_SHADOW_NEUTRAL_SPREAD)))
    * smoothUnit((depth - SWEEP_SHADOW_FLOOR_RATIO) / (SWEEP_SHADOW_MIN_RATIO - SWEEP_SHADOW_FLOOR_RATIO));
}

function smoothUnit(value: number): number {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}

// ── 2. Studio Illumination ──────────────────────────────────────────────────────────────────────────────────────

type PaperRgb = readonly [number, number, number];

interface PaperSample {
  readonly x: number;
  readonly y: number;
  readonly rgb: PaperRgb;
}

const PAPER_TILES = 8;
const TILE_SAMPLES = 8;
const PAPER_GRID = PAPER_TILES * TILE_SAMPLES;
const LOG_LINEAR = Float64Array.from(SRGB8_TO_LINEAR, value => value > 0 ? Math.log2(value) : 0);

interface StudioIllumination {
  readonly centre: PaperRgb;
  readonly horizontal: PaperRgb;
  readonly vertical: PaperRgb;
  readonly validation: readonly (readonly (PaperSample | undefined)[])[];
}

function paperRgb(channel: (c: 0 | 1 | 2) => number): PaperRgb {
  return [channel(0), channel(1), channel(2)];
}

function spansPaper(tiles: readonly (readonly (PaperSample | undefined)[])[]): boolean {
  const quadrants = [0, 0, 0, 0];
  for (let i = 0; i < tiles.length; i++) {
    if (!tiles[i]!.length) continue;
    const q = Number(i % PAPER_TILES >= PAPER_TILES / 2) + 2 * Number(i >= PAPER_TILES ** 2 / 2);
    quadrants[q]!++;
  }
  return quadrants.every(count => count >= 2);
}

/** Fits a plane in log-linear light using clean paper, then checks other locations for texture and model error. */
export function fitStudioIllumination(source: PixelBuffer, clean: Uint8Array, sweep?: StudioSweepField): StudioIllumination | null {
  const tiles: (PaperSample | undefined)[][] = Array.from({ length: PAPER_TILES ** 2 }, () => []);
  const { width, height, data } = source;
  const paper = new Float64Array(3);
  const paperTolerance = Math.min(4, Math.max(3, (sweep?.noiseSigma ?? 0) * 1.5));
  for (let gy = 0; gy < PAPER_GRID; gy++) for (let gx = 0; gx < PAPER_GRID; gx++) {
    // Keep one sample per bin and avoid locking the fit to a repeating texture.
    const ox = ((gx * 7 + gy * 11) % 17 + 0.5) / 17;
    const oy = ((gx * 13 + gy * 3) % 19 + 0.5) / 19;
    const px = Math.floor((gx + ox) * width / PAPER_GRID), py = Math.floor((gy + oy) * height / PAPER_GRID);
    const i = py * width + px;
    const tile = Math.floor(gy / TILE_SAMPLES) * PAPER_TILES + Math.floor(gx / TILE_SAMPLES);
    const index = (gy % TILE_SAMPLES) * TILE_SAMPLES + gx % TILE_SAMPLES;
    if (!clean[i]) continue;
    const rgb = paperRgb(c => data[i * 4 + c]!);
    if (Math.min(...rgb) < 128 || Math.max(...rgb) >= 251 || data[i * 4 + 3] !== 255) return null;
    if (sweep) {
      // The write mask includes shadows, but their penumbra must not vote for the paper's illumination.
      sampleStudioSweepAt(sweep, px, py, paper);
      if (rgb.some((value, c) => Math.abs(value - paper[c]!) > paperTolerance)) continue;
    }
    tiles[tile]![index] = { x: (px + 0.5) * 2 / width - 1, y: (py + 0.5) * 2 / height - 1, rgb };
  }
  const fit: PaperSample[] = [];
  const training: PaperSample[][] = [], validation: (PaperSample | undefined)[][] = [];
  for (const [i, samples] of tiles.entries()) {
    const populated = samples.filter((sample): sample is PaperSample => sample !== undefined);
    const train = (i % PAPER_TILES + Math.floor(i / PAPER_TILES)) % 2 === 0;
    const usable = populated.length >= TILE_SAMPLES ** 2 * 0.75;
    training.push(train && usable ? populated : []);
    validation.push(!train && usable ? samples : []);
    if (train && usable) fit.push(...populated);
  }
  if (!spansPaper(training) || !spansPaper(validation)) return null;

  const xMean = fit.reduce((sum, sample) => sum + sample.x, 0) / fit.length;
  const yMean = fit.reduce((sum, sample) => sum + sample.y, 0) / fit.length;
  let xx = 0, xy = 0, yy = 0;
  const z = [0, 0, 0], xz = [0, 0, 0], yz = [0, 0, 0];
  for (const { x, y, rgb } of fit) {
    const dx = x - xMean, dy = y - yMean;
    xx += dx * dx;
    xy += dx * dy;
    yy += dy * dy;
    for (let c = 0; c < 3; c++) {
      const value = LOG_LINEAR[rgb[c]!]!;
      z[c]! += value;
      xz[c]! += dx * value;
      yz[c]! += dy * value;
    }
  }
  const determinant = xx * yy - xy * xy;
  if (determinant <= fit.length ** 2 * 0.015) return null;
  const horizontal = paperRgb(c => (xz[c]! * yy - yz[c]! * xy) / determinant);
  const vertical = paperRgb(c => (yz[c]! * xx - xz[c]! * xy) / determinant);
  const centre = paperRgb(c => z[c]! / fit.length - horizontal[c] * xMean - vertical[c] * yMean);

  for (const c of [0, 1, 2] as const) {
    const spread = Math.abs(horizontal[c]) + Math.abs(vertical[c]);
    if (centre[c] - spread < LOG_LINEAR[128]! || centre[c] + spread > LOG_LINEAR[250]!) return null;
  }
  for (const tile of validation) {
    let count = 0, squaredError = 0;
    for (const sample of tile) {
      if (!sample) continue;
      count++;
      for (const c of [0, 1, 2] as const) {
        const code = encodeLinear(2 ** (centre[c] + horizontal[c] * sample.x + vertical[c] * sample.y));
        squaredError += (code - sample.rgb[c]) ** 2;
      }
    }
    if (squaredError > count * 3 * 2.5 ** 2) return null;
  }
  return { centre, horizontal, vertical, validation };
}

/** Returns a gain field only when independent paired tiles beat the current correction. */
export function verifiedStudioIlluminationGain(
  source: StudioIllumination, reference: StudioIllumination, scalar: (channel: 0 | 1 | 2, code: number) => number,
): number[] | null {
  const centre = paperRgb(c => reference.centre[c] - source.centre[c]);
  const horizontal = paperRgb(c => reference.horizontal[c] - source.horizontal[c]);
  const vertical = paperRgb(c => reference.vertical[c] - source.vertical[c]);
  const variation = horizontal.map((value, c) => Math.abs(value) + Math.abs(vertical[c]!));
  if (variation.every(spread => spread < 0.035) || variation.some((spread, c) => spread + Math.abs(centre[c]!) > 0.8)) return null;

  let scalarSquared = 0, fieldSquared = 0, count = 0;
  const paired: PaperSample[][] = [];
  for (const [i, tile] of source.validation.entries()) {
    let tileScalar = 0, tileField = 0;
    const samples: PaperSample[] = [];
    for (const [index, from] of tile.entries()) {
      const to = reference.validation[i]![index];
      if (!from || !to) continue;
      samples.push(from);
      for (const c of [0, 1, 2] as const) {
        const gain = 2 ** (centre[c] + horizontal[c] * from.x + vertical[c] * from.y);
        const corrected = encodeLinear(SRGB8_TO_LINEAR[from.rgb[c]]! * gain);
        tileField += (corrected - to.rgb[c]) ** 2;
        tileScalar += (scalar(c, from.rgb[c]) - to.rgb[c]) ** 2;
      }
    }
    const n = samples.length * 3;
    const usable = n >= TILE_SAMPLES ** 2 * 3 * 0.65;
    paired.push(usable ? samples : []);
    if (!usable) continue;
    if (tileField > tileScalar + n * 1.5 ** 2) return null;
    scalarSquared += tileScalar / n;
    fieldSquared += tileField / n;
    count++;
  }
  if (!spansPaper(paired) || scalarSquared - fieldSquared < count * 2 ** 2 || fieldSquared > scalarSquared * 0.5) return null;
  return [...centre, ...horizontal, ...vertical];
}

// ── 3. Cutout Assessment ────────────────────────────────────────────────────────────────────────────────────────

function outerContourCompact(labels: Int32Array, keepIds: Uint8Array, width: number, height: number): boolean {
  const exterior = new Uint8Array(labels.length), queue = new Int32Array(labels.length);
  let head = 0, tail = 0;
  const isKept = (i: number): boolean => keepIds[labels[i]!] === 1;
  const enqueue = (i: number): void => { if (!isKept(i) && !exterior[i]) { exterior[i] = 1; queue[tail++] = i; } };
  for (let x = 0; x < width; x += 1) { enqueue(x); enqueue((height - 1) * width + x); }
  for (let y = 1; y < height - 1; y += 1) { enqueue(y * width); enqueue(y * width + width - 1); }
  while (head < tail) {
    const i = queue[head++]!, x = i % width, y = (i - x) / width;
    for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && nx < width && ny >= 0 && ny < height) enqueue(ny * width + nx);
    }
  }
  const enclosedArea = labels.length - tail;
  if (enclosedArea < 1) return false;
  let perimeter = 0;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = y * width + x;
    if (!isKept(i)) continue;
    if (x === 0 || exterior[i - 1]) perimeter += 1;
    if (x === width - 1 || exterior[i + 1]) perimeter += 1;
    if (y === 0 || exterior[i - width]) perimeter += 1;
    if (y === height - 1 || exterior[i + width]) perimeter += 1;
  }
  return perimeter / Math.sqrt(enclosedArea) <= 16;
}

export function assessCutout(alpha: Uint8Array, width: number, height: number): CutoutAssessment {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || alpha.length !== width * height) {
    return { valid: false, coverage: 0, mainBodyShare: 0 };
  }
  const binary = new Uint8Array(alpha.length);
  let count = 0;
  for (let i = 0; i < alpha.length; i += 1) {
    if (alpha[i]! >= 128) {
      binary[i] = 1;
      count += 1;
    }
  }
  const coverage = count / binary.length;
  if (coverage < 0.01 || coverage > 0.95) return { valid: false, coverage, mainBodyShare: 0 };
  const { components, labels } = labelComponents(binary, width, height);
  const mainBodyShare = components.reduce((largest, part) => Math.max(largest, part.pixels), 0) / count;
  const main = components.reduce((largest, part) => part.pixels > largest.pixels ? part : largest);
  const mainId = main.id;
  let perimeter = 0;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const i = row + x;
      if (labels[i] !== mainId) continue;
      if (x === 0 || labels[i - 1] !== mainId) perimeter += 1;
      if (x === width - 1 || labels[i + 1] !== mainId) perimeter += 1;
      if (y === 0 || labels[i - width] !== mainId) perimeter += 1;
      if (y === height - 1 || labels[i + width] !== mainId) perimeter += 1;
    }
  }
  if (mainBodyShare < 0.9) return { valid: false, coverage, mainBodyShare };
  if (perimeter / Math.sqrt(main.pixels) <= 12) return { valid: true, coverage, mainBodyShare };
  // Enclosed holes do not make the outer contour ragged. Eight-connected exterior keeps diagonal scatter exposed.
  const keepIds = new Uint8Array(components.length + 1);
  keepIds[mainId] = 1;
  const exterior = new Uint8Array(binary.length), queue = new Int32Array(binary.length);
  let head = 0, tail = 0;
  const enqueue = (i: number) => { if (labels[i] !== mainId && !exterior[i]) { exterior[i] = 1; queue[tail++] = i; } };
  for (let x = 0; x < width; x += 1) { enqueue(x); enqueue((height - 1) * width + x); }
  for (let y = 1; y < height - 1; y += 1) { enqueue(y * width); enqueue(y * width + width - 1); }
  while (head < tail) {
    const i = queue[head++]!, x = i % width, y = (i - x) / width;
    for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && nx < width && ny >= 0 && ny < height) enqueue(ny * width + nx);
    }
  }
  perimeter = 0;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = y * width + x;
    if (labels[i] !== mainId) continue;
    if (x === 0 || exterior[i - 1]) perimeter += 1;
    if (x === width - 1 || exterior[i + 1]) perimeter += 1;
    if (y === 0 || exterior[i - width]) perimeter += 1;
    if (y === height - 1 || exterior[i + width]) perimeter += 1;
  }
  void keepIds;
  return { valid: perimeter / Math.sqrt(binary.length - tail) <= 12, coverage, mainBodyShare };
}

/**
 * Admits multi-piece studio product sets (such as a pair of shoes or cosmetic bottles on a clean sweep)
 * when up to six compact components account for the foreground without touching the frame excessively.
 */
function assessStudioProductSet(alpha: Uint8Array, width: number, height: number): boolean {
  if (width < 160 || height < 160 || alpha.length !== width * height) return false;
  const sanity = maskSanity(alpha, { width, height });
  if (!sanity.sane || sanity.coverage < 0.01 || sanity.coverage > 0.85 || sanity.borderContact > 0.12) return false;
  const binary = Uint8Array.from(alpha, v => v >= 128 ? 1 : 0);
  const { components, labels } = labelComponents(binary, width, height, 8);
  if (components.length === 0) return false;
  const total = components.reduce((sum, part) => sum + part.pixels, 0);
  const sorted = [...components].sort((a, b) => b.pixels - a.pixels);
  const top = sorted.slice(0, 6).filter(part => part.pixels >= total * 0.02);
  if (top.length === 0) return false;
  const topShare = top.reduce((sum, part) => sum + part.pixels, 0) / total;
  if (topShare < 0.94) return false;
  const keepIds = new Uint8Array(components.length + 1);
  for (const part of top) keepIds[part.id] = 1;
  return outerContourCompact(labels, keepIds, width, height);
}

// ── 4. Sweep Field Estimation ───────────────────────────────────────────────────────────────────────────────────

/**
 * `mid-tone` admits a darker or tinted sweep border (only the studio-shadow offer passes it); every
 * smoothness and clean-border test after the border gate stays as strict as the default.
 */
export interface StudioSweepFieldOptions { readonly profile?: 'mid-tone' }

/**
 * Darkest border median (linear luminance, about sRGB 89) the mid-tone profile fits. A vignetted border sits
 * below the floor under the product; the caller checks that floor against the studio-shadow raster's own floor.
 */
const MID_TONE_SWEEP_MIN_LUMINANCE = 0.1;
/** Widest channel spread of a tinted sweep border (kraft #c8a882 spreads 70). */
const MID_TONE_SWEEP_MAX_CHROMA = 96;

/** Linear relative luminance of an sRGB colour (0-255 channels). */
export function sweepLinearLuminance(rgb: ArrayLike<number>): number {
  const lin = (v: number) => { const c = Math.max(0, Math.min(255, v)) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * lin(rgb[0]!) + 0.7152 * lin(rgb[1]!) + 0.0722 * lin(rgb[2]!);
}

function midToneSweepBorder(rgb: readonly [number, number, number], chroma: number): boolean {
  return chroma <= MID_TONE_SWEEP_MAX_CHROMA && sweepLinearLuminance(rgb) >= MID_TONE_SWEEP_MIN_LUMINANCE;
}

/**
 * Fits a smooth harmonic illumination field to a pale studio sweep whose lighting falloff
 * exceeds constant-border thresholds while staying locally smooth along the frame perimeter.
 */
export function estimateStudioSweepField(source: PixelBuffer, options?: StudioSweepFieldOptions): StudioSweepField | null {
  const { width, height, data: rgba } = source;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 160 || height < 160 || rgba.length !== width * height * 4) {
    return null;
  }
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 255) return null;

  // The frame's outline clockwise from the top-left corner (width and height are at least 160 here).
  const ring = new Int32Array(2 * width + 2 * (height - 2));
  let at = 0;
  for (let x = 0; x < width; x += 1) ring[at++] = x;
  for (let y = 1; y < height - 1; y += 1) ring[at++] = y * width + width - 1;
  for (let x = width - 1; x >= 0; x -= 1) ring[at++] = (height - 1) * width + x;
  for (let y = height - 2; y >= 1; y -= 1) ring[at++] = y * width;
  const m = ring.length;
  const hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  for (let k = 0; k < m; k += 1) {
    const p = ring[k]! * 4;
    hist[0]![rgba[p]!] += 1; hist[1]![rgba[p + 1]!] += 1; hist[2]![rgba[p + 2]!] += 1;
  }
  const borderRgb = hist.map(ch => {
    let sum = 0;
    for (let v = 0; v < 256; v += 1) { sum += ch[v]!; if (sum >= m / 2) return v; }
    return 255;
  }) as [number, number, number];
  const borderChroma = Math.max(...borderRgb) - Math.min(...borderRgb);
  if (options?.profile === 'mid-tone' ? !midToneSweepBorder(borderRgb, borderChroma)
    : Math.min(...borderRgb) < 150 || borderChroma > 34) return null;

  // Every refusal above costs less than comparing the raster, so only the full fit is remembered.
  const remembered = recallStudioSweep(width, height, rgba, options);
  if (remembered !== undefined) return remembered;
  const field = fitStudioSweepField(width, height, rgba, ring, borderRgb, borderChroma);
  rememberStudioSweep(width, height, rgba, options, field);
  return field;
}

/**
 * Up to this many recent fits are kept per realm (a worker serves one photo at a time, and one photo's steps fit
 * the same working raster several times). An entry is at most one 768 px working raster (2.4 MB) plus its field.
 */
const STUDIO_SWEEP_MEMORY_SIZE = 4;

interface RememberedStudioSweep {
  readonly width: number;
  readonly height: number;
  readonly profile: StudioSweepFieldOptions['profile'];
  /** A private copy of the fitted raster: a caller may edit its own array in place between calls. */
  readonly bytes: Uint8Array;
  readonly field: StudioSweepField | null;
}

/** Most recently used first. Remembered fields are shared between callers, who only read them. */
const studioSweepMemory: RememberedStudioSweep[] = [];

/** Test-only: forget every remembered fit, so the next call computes afresh. */
export function resetStudioSweepMemoryForTests(): void {
  studioSweepMemory.length = 0;
}

function sameBytes(a: Uint8Array | Uint8ClampedArray, b: Uint8Array): boolean {
  const len = a.length;
  if (len !== b.length) return false;
  let i = 0;
  if (a.byteOffset % 4 === 0 && b.byteOffset % 4 === 0) {
    const words = len >> 2;
    const wa = new Uint32Array(a.buffer, a.byteOffset, words), wb = new Uint32Array(b.buffer, b.byteOffset, words);
    for (let w = 0; w < words; w += 1) if (wa[w] !== wb[w]) return false;
    i = words << 2;
  }
  for (; i < len; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

function recallStudioSweep(width: number, height: number, rgba: Uint8Array | Uint8ClampedArray,
  options: StudioSweepFieldOptions | undefined): StudioSweepField | null | undefined {
  const profile = options?.profile;
  for (let k = 0; k < studioSweepMemory.length; k += 1) {
    const entry = studioSweepMemory[k]!;
    if (entry.width !== width || entry.height !== height || entry.profile !== profile || !sameBytes(rgba, entry.bytes)) continue;
    // A field whose arrays were transferred away (detached) is no longer an answer.
    if (entry.field && entry.field.cleanSweep.length !== width * height) { studioSweepMemory.splice(k, 1); return undefined; }
    if (k > 0) { studioSweepMemory.splice(k, 1); studioSweepMemory.unshift(entry); }
    return entry.field;
  }
  return undefined;
}

function rememberStudioSweep(width: number, height: number, rgba: Uint8Array | Uint8ClampedArray,
  options: StudioSweepFieldOptions | undefined, field: StudioSweepField | null): void {
  studioSweepMemory.unshift({ width, height, profile: options?.profile, bytes: new Uint8Array(rgba), field });
  if (studioSweepMemory.length > STUDIO_SWEEP_MEMORY_SIZE) studioSweepMemory.length = STUDIO_SWEEP_MEMORY_SIZE;
}

type SweepGrid = Pick<StudioSweepField, 'width' | 'height' | 'gw' | 'grid' | 'x0T' | 'x1T' | 'fxT' | 'y0T' | 'y1T' | 'fyT'>;

/**
 * Sets `out[i] = 1` where every channel is within `threshold` of the sweep. The sample is
 * `sampleStudioSweepAt`'s expression with its operands in the same order, so it is bit-identical: the horizontal
 * blend of each grid row (`grid[i00] * gx + grid[i01] * fx`) is computed once per grid row instead of per pixel.
 */
function markNearSweep(field: SweepGrid, rgba: Uint8Array | Uint8ClampedArray, threshold: number, out: Uint8Array): void {
  const { width, height, gw, grid, x0T, x1T, fxT, y0T, y1T, fyT } = field;
  const top = new Float64Array(width * 3), bottom = new Float64Array(width * 3);
  const blendRow = (row: number, into: Float64Array): void => {
    for (let x = 0, q = 0; x < width; x += 1, q += 3) {
      const fx = fxT[x]!, gx = 1 - fx, i0 = (row + x0T[x]!) * 3, i1 = (row + x1T[x]!) * 3;
      into[q] = grid[i0]! * gx + grid[i1]! * fx;
      into[q + 1] = grid[i0 + 1]! * gx + grid[i1 + 1]! * fx;
      into[q + 2] = grid[i0 + 2]! * gx + grid[i1 + 2]! * fx;
    }
  };
  let topRow = -1, bottomRow = -1;
  for (let y = 0; y < height; y += 1) {
    const r0 = y0T[y]! * gw, r1 = y1T[y]! * gw, fy = fyT[y]!, gy = 1 - fy;
    if (r0 !== topRow) { blendRow(r0, top); topRow = r0; }
    if (r1 !== bottomRow) { blendRow(r1, bottom); bottomRow = r1; }
    for (let x = 0, q = 0, i = y * width, p = i * 4; x < width; x += 1, q += 3, i += 1, p += 4) {
      if (Math.abs(rgba[p]! - (top[q]! * gy + bottom[q]! * fy)) > threshold) continue;
      if (Math.abs(rgba[p + 1]! - (top[q + 1]! * gy + bottom[q + 1]! * fy)) > threshold) continue;
      if (Math.abs(rgba[p + 2]! - (top[q + 2]! * gy + bottom[q + 2]! * fy)) > threshold) continue;
      out[i] = 1;
    }
  }
}

/**
 * Floods `mask` (bytes 0 or 1) from the frame's border through its 1s (4-connected) and leaves 1 only where the flood
 * reached: the same set a breadth-first flood seeded from the border gives, whatever the visiting order. Returns its
 * size. Works a row run at a time: a reached run is a maximal run of 1s (so 0s or the frame edge bound it), marked 2,
 * and its start and end wait on `stack` (at least width * height + 2 * height long) until the rows above and below
 * it are scanned.
 */
function floodFromBorder(mask: Uint8Array, width: number, height: number, stack: Int32Array): number {
  const n = width * height;
  let top = 0, count = 0;
  const claim = (i: number): void => {
    const rowStart = i - i % width, rowEnd = rowStart + width;
    let l = i, r = i + 1;
    while (l > rowStart && mask[l - 1] === 1) l -= 1;
    while (r < rowEnd && mask[r] === 1) r += 1;
    mask.fill(2, l, r);
    count += r - l;
    stack[top++] = l; stack[top++] = r;
  };
  for (let x = 0; x < width; x += 1) {
    if (mask[x] === 1) claim(x);
    if (mask[(height - 1) * width + x] === 1) claim((height - 1) * width + x);
  }
  for (let y = 1; y < height - 1; y += 1) {
    if (mask[y * width] === 1) claim(y * width);
    if (mask[y * width + width - 1] === 1) claim(y * width + width - 1);
  }
  while (top > 0) {
    const r = stack[--top]!, l = stack[--top]!;
    if (l >= width) for (let j = l - width; j < r - width; j += 1) if (mask[j] === 1) claim(j);
    if (l < n - width) for (let j = l + width; j < r + width; j += 1) if (mask[j] === 1) claim(j);
  }
  mapMaskBytes(mask, 1);
  return count;
}

/**
 * Rewrites every byte of `mask` (each 0, 1 or 2) as `(byte >> shift) & 1`, four bytes per word where the view is
 * word-aligned: shift 1 keeps the 2s, shift 0 keeps the 1s.
 */
function mapMaskBytes(mask: Uint8Array, shift: 0 | 1): void {
  let i = 0;
  if (mask.byteOffset % 4 === 0) {
    const words = mask.length >> 2, w32 = new Uint32Array(mask.buffer, mask.byteOffset, words);
    for (let w = 0; w < words; w += 1) w32[w] = (w32[w]! >>> shift) & 0x01010101;
    i = words << 2;
  }
  for (; i < mask.length; i += 1) mask[i] = (mask[i]! >> shift) & 1;
}

/** The fit behind `estimateStudioSweepField`, once the raster is opaque and its border median passed the profile's gate. */
function fitStudioSweepField(width: number, height: number, rgba: Uint8Array | Uint8ClampedArray, ring: Int32Array,
  borderRgb: [number, number, number], borderChroma: number): StudioSweepField | null {
  const n = width * height, m = ring.length;
  const win = Math.max(4, Math.min(32, Math.round(m / 160)));
  const pref = [new Float64Array(2 * m + 1), new Float64Array(2 * m + 1), new Float64Array(2 * m + 1)];
  {
    // One pass over the ring twice round; integer byte sums stay exact in a double.
    const pr = pref[0]!, pg = pref[1]!, pb = pref[2]!;
    let sr = 0, sg = 0, sb = 0;
    for (let k = 0; k < 2 * m; k += 1) {
      const p = ring[k < m ? k : k - m]! * 4;
      sr += rgba[p]!; sg += rgba[p + 1]!; sb += rgba[p + 2]!;
      pr[k + 1] = sr; pg[k + 1] = sg; pb[k + 1] = sb;
    }
  }
  const borderClean = new Uint8Array(m);
  const cleanDevs: number[] = [];
  let cleanBorderCount = 0;
  for (let k = 0; k < m; k += 1) {
    const p = ring[k]! * 4, center = k + m, span = 2 * win + 1;
    let localDiff = 0, globalDiff = 0;
    const pixMax = Math.max(rgba[p]!, rgba[p + 1]!, rgba[p + 2]!), pixMin = Math.min(rgba[p]!, rgba[p + 1]!, rgba[p + 2]!);
    for (let c = 0; c < 3; c += 1) {
      const mean = (pref[c]![center + win + 1]! - pref[c]![center - win]!) / span;
      localDiff = Math.max(localDiff, Math.abs(rgba[p + c]! - mean));
      globalDiff = Math.max(globalDiff, Math.abs(rgba[p + c]! - borderRgb[c]!));
    }
    if (localDiff <= 8 && globalDiff <= 32 && Math.abs((pixMax - pixMin) - borderChroma) <= 12) {
      borderClean[k] = 1;
      cleanBorderCount += 1;
      cleanDevs.push(localDiff);
    }
  }
  if (cleanBorderCount / m < 0.72) return null;
  cleanDevs.sort((a, b) => a - b);
  const localP90 = cleanDevs[Math.floor(cleanDevs.length * 0.9)]!;
  if (localP90 > 6) return null;
  const sweepThreshold = Math.max(10, Math.min(22, Math.round(localP90 * 2 + 8)));

  const gw = Math.min(24, Math.max(4, Math.round(width / 16)));
  const gh = Math.min(24, Math.max(4, Math.round(height / 16)));
  const grid = new Float64Array(gw * gh * 3);
  const fixed = new Uint8Array(gw * gh);
  const cellSamples: number[][][] = Array.from({ length: gw * gh }, () => [[], [], []]);
  const cellTotal = new Uint32Array(gw * gh);
  for (let k = 0; k < m; k += 1) {
    const idx = ring[k]!, x = idx % width, y = (idx - x) / width;
    const cx = Math.min(gw - 1, Math.floor(x * gw / width)), cy = Math.min(gh - 1, Math.floor(y * gh / height));
    const cell = cy * gw + cx;
    cellTotal[cell] += 1;
    if (borderClean[k]) {
      const p = idx * 4;
      cellSamples[cell]![0]!.push(rgba[p]!);
      cellSamples[cell]![1]!.push(rgba[p + 1]!);
      cellSamples[cell]![2]!.push(rgba[p + 2]!);
    }
  }
  for (let cell = 0; cell < gw * gh; cell += 1) {
    const chs = cellSamples[cell]!;
    if (cellTotal[cell]! > 0 && chs[0]!.length >= cellTotal[cell]! * 0.5) {
      // Byte samples sort the same in a typed array (numeric order) as with a comparator, only faster.
      for (let c = 0; c < 3; c += 1) grid[cell * 3 + c] = Uint8Array.from(chs[c]!).sort()[chs[c]!.length >> 1]!;
      fixed[cell] = 1;
    } else {
      for (let c = 0; c < 3; c += 1) grid[cell * 3 + c] = borderRgb[c]!;
    }
  }

  const relax = (iters: number): void => {
    for (let it = 0; it < iters; it += 1) {
      for (let cy = 0; cy < gh; cy += 1) for (let cx = 0; cx < gw; cx += 1) {
        const cell = cy * gw + cx;
        if (fixed[cell]) continue;
        for (let c = 0; c < 3; c += 1) {
          let sum = 0, cnt = 0;
          if (cx > 0) { sum += grid[(cell - 1) * 3 + c]!; cnt += 1; }
          if (cx < gw - 1) { sum += grid[(cell + 1) * 3 + c]!; cnt += 1; }
          if (cy > 0) { sum += grid[(cell - gw) * 3 + c]!; cnt += 1; }
          if (cy < gh - 1) { sum += grid[(cell + gw) * 3 + c]!; cnt += 1; }
          if (cnt) grid[cell * 3 + c] = sum / cnt;
        }
      }
    }
  };
  const smoothGrid = (): void => {
    const tmp = grid.slice();
    for (let cy = 0; cy < gh; cy += 1) for (let cx = 0; cx < gw; cx += 1) {
      const cell = cy * gw + cx;
      const l = cy * gw + Math.max(0, cx - 1), r = cy * gw + Math.min(gw - 1, cx + 1);
      for (let c = 0; c < 3; c += 1) tmp[cell * 3 + c] = 0.25 * grid[l * 3 + c]! + 0.5 * grid[cell * 3 + c]! + 0.25 * grid[r * 3 + c]!;
    }
    for (let cy = 0; cy < gh; cy += 1) for (let cx = 0; cx < gw; cx += 1) {
      const cell = cy * gw + cx;
      const u = Math.max(0, cy - 1) * gw + cx, d = Math.min(gh - 1, cy + 1) * gw + cx;
      for (let c = 0; c < 3; c += 1) grid[cell * 3 + c] = 0.25 * tmp[u * 3 + c]! + 0.5 * tmp[cell * 3 + c]! + 0.25 * tmp[d * 3 + c]!;
    }
  };
  relax(80);
  smoothGrid();

  const x0T = new Int32Array(width), x1T = new Int32Array(width), fxT = new Float64Array(width);
  const y0T = new Int32Array(height), y1T = new Int32Array(height), fyT = new Float64Array(height);
  for (let x = 0; x < width; x += 1) {
    const gx = Math.max(0, Math.min(gw - 1, (x + 0.5) * gw / width - 0.5));
    x0T[x] = Math.floor(gx); x1T[x] = Math.min(gw - 1, x0T[x]! + 1); fxT[x] = gx - x0T[x]!;
  }
  for (let y = 0; y < height; y += 1) {
    const gy = Math.max(0, Math.min(gh - 1, (y + 0.5) * gh / height - 0.5));
    y0T[y] = Math.floor(gy); y1T[y] = Math.min(gh - 1, y0T[y]! + 1); fyT[y] = gy - y0T[y]!;
  }
  const fieldBase: Omit<StudioSweepField, 'fieldRms' | 'noiseSigma' | 'cleanSweep' | 'sweepShadow'> = {
    width, height, borderRgb, sweepThreshold, gw, gh, grid, x0T, x1T, fxT, y0T, y1T, fyT,
  };
  const bPix = new Float64Array(3);
  const extSweep = new Uint8Array(n), queue = new Int32Array(n + 2 * height);
  markNearSweep(fieldBase, rgba, sweepThreshold, extSweep);
  if (floodFromBorder(extSweep, width, height, queue) < n * 0.12) return null;

  fixed.fill(0);
  const cellStride = Math.max(1, Math.floor(Math.max(width / gw, height / gh) / 16));
  const minCellSamples = Math.max(4, Math.min(12, Math.floor((width / gw) * (height / gh) * 0.1)));
  // One band of cells at a time, row by row across the band, so the rows each sample reads stream through memory.
  // A cell's 60th-percentile byte per channel is read off its byte histogram: the value sorting its samples gives.
  const cellX0 = new Int32Array(gw + 1);
  for (let cx = 0; cx <= gw; cx += 1) cellX0[cx] = Math.floor(cx * width / gw);
  const hist = new Uint32Array(gw * 768), cellCount = new Uint32Array(gw);
  for (let cy = 0; cy < gh; cy += 1) {
    const y0 = Math.floor(cy * height / gh), y1 = Math.floor((cy + 1) * height / gh);
    hist.fill(0); cellCount.fill(0);
    for (let y = y0; y < y1; y += cellStride) for (let cx = 0; cx < gw; cx += 1) {
      const h = cx * 768;
      for (let x = cellX0[cx]!, x1 = cellX0[cx + 1]!; x < x1; x += cellStride) {
        const i = y * width + x;
        if (!extSweep[i]) continue;
        if (x >= 2 && !extSweep[i - 2]) continue;
        if (x < width - 2 && !extSweep[i + 2]) continue;
        if (y >= 2 && !extSweep[i - 2 * width]) continue;
        if (y < height - 2 && !extSweep[i + 2 * width]) continue;
        const p = i * 4;
        hist[h + rgba[p]!] += 1; hist[h + 256 + rgba[p + 1]!] += 1; hist[h + 512 + rgba[p + 2]!] += 1;
        cellCount[cx] += 1;
      }
    }
    for (let cx = 0; cx < gw; cx += 1) {
      const count = cellCount[cx]!;
      if (count < minCellSamples) continue;
      const q = Math.min(count - 1, Math.floor(count * 0.6)), cell = cy * gw + cx;
      for (let c = 0; c < 3; c += 1) {
        const h = cx * 768 + c * 256;
        let v = 0;
        for (let seen = hist[h]!; seen <= q; seen += hist[h + v]!) v += 1;
        grid[cell * 3 + c] = v;
      }
      fixed[cell] = 1;
    }
  }
  if (!fixed.some(v => v === 1)) return null;
  relax(80);
  smoothGrid();
  smoothGrid();

  let sqSum = 0, sCount = 0;
  const devs: number[] = [];
  const checkStride = Math.max(1, Math.floor(n / 32768));
  for (let i = 0; i < n; i += checkStride) {
    if (!extSweep[i]) continue;
    const x = i % width, y = (i - x) / width, p = i * 4;
    sampleStudioSweepAt(fieldBase as StudioSweepField, x, y, bPix);
    let maxD = 0;
    for (let c = 0; c < 3; c += 1) {
      const d = rgba[p + c]! - bPix[c]!;
      sqSum += d * d;
      maxD = Math.max(maxD, Math.abs(d));
    }
    devs.push(maxD);
    sCount += 1;
  }
  if (sCount < 16) return null;
  const fieldRms = Math.sqrt(sqSum / (sCount * 3));
  if (fieldRms > 4.5) return null;
  // The deviations are finite and never -0, so a typed array's numeric sort orders them as the comparator would.
  const noiseSigma = Float64Array.from(devs).sort()[Math.floor(devs.length * 0.85)]!;

  const cleanSweep = new Uint8Array(n);
  markNearSweep(fieldBase, rgba, sweepThreshold, cleanSweep);
  floodFromBorder(cleanSweep, width, height, queue);

  // The shadow is every pixel reached from the clean sweep through pixels that read as an even darkening of it.
  // That set does not depend on the visiting order, so only clean pixels with an unclean neighbour seed the flood,
  // and a pixel that fails the test is marked 2 so it is tested once (2 is cleared to 0 at the end).
  const sweepShadow = cleanSweep.slice();
  let head = 0, tail = 0;
  // A clean pixel seeds when a neighbour inside the frame is not clean: frame-edge pixels test only their inside
  // neighbours, interior pixels all four.
  const seedEdge = (x: number, y: number): void => {
    const i = y * width + x;
    if (cleanSweep[i] && ((x > 0 && !cleanSweep[i - 1]) || (x < width - 1 && !cleanSweep[i + 1])
      || (y > 0 && !cleanSweep[i - width]) || (y < height - 1 && !cleanSweep[i + width]))) queue[tail++] = i;
  };
  for (let y = 0; y < height; y += 1) {
    if (y === 0 || y === height - 1) { for (let x = 0; x < width; x += 1) seedEdge(x, y); continue; }
    seedEdge(0, y);
    for (let i = y * width + 1, end = y * width + width - 1; i < end; i += 1) {
      if (cleanSweep[i]! & ~(cleanSweep[i - 1]! & cleanSweep[i + 1]! & cleanSweep[i - width]! & cleanSweep[i + width]!)) queue[tail++] = i;
    }
    if (width > 1) seedEdge(width - 1, y);
  }
  // Grows the shadow into neighbour j (column jx) when it reads as an even darkening of the sweep.
  const growShadow = (j: number, jx: number): void => {
    if (sweepShadow[j]) return;
    const jy = (j - jx) / width, p = j * 4;
    sampleStudioSweepAt(fieldBase as StudioSweepField, jx, jy, bPix);
    let rMin = Infinity, rMax = -Infinity;
    for (let c = 0; c < 3; c += 1) {
      const ratio = rgba[p + c]! / Math.max(1, bPix[c]!);
      rMin = Math.min(rMin, ratio); rMax = Math.max(rMax, ratio);
    }
    if (rMax <= 1.02 && rMin >= 0.45 && rMax - rMin <= 0.055) {
      sweepShadow[j] = 1;
      queue[tail++] = j;
    } else {
      sweepShadow[j] = 2;
    }
  };
  while (head < tail) {
    const i = queue[head++]!, x = i % width;
    if (x > 0) growShadow(i - 1, x - 1);
    if (x < width - 1) growShadow(i + 1, x + 1);
    if (i >= width) growShadow(i - width, x);
    if (i < n - width) growShadow(i + width, x);
  }
  mapMaskBytes(sweepShadow, 0);

  return { ...fieldBase, fieldRms, noiseSigma, cleanSweep, sweepShadow };
}

// ── 5. Studio Sweep Cutout ──────────────────────────────────────────────────────────────────────────────────────

/** The four neighbour steps of the hole-edge test, in the order left, right, up, down. */
const HOLE_STEP_X = [-1, 1, 0, 0] as const;
const HOLE_STEP_Y = [0, 0, -1, 1] as const;

/** `Math.round(v * 255)` of each selection value, as a byte plane. */
function selectionBytes(data: ArrayLike<number>): Uint8Array {
  const out = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i += 1) out[i] = Math.round(data[i]! * 255);
  return out;
}

/**
 * Extracts a whole-product matte from a verified studio sweep while protecting refractive glass rims,
 * bottle necks and laces from exterior flood leaks that would reduce clear packaging to its label.
 */
export function studioSweepCutout(source: PixelBuffer, sweep = estimateStudioSweepField(source)): { alpha: Uint8Array; unfeathered: Uint8Array; sweep: StudioSweepField } | null {
  if (!sweep) return null;
  const { width, height, data: rgba } = source;
  const n = width * height;
  const span = Math.max(1, Math.min(4, Math.round(Math.min(width, height) / 320)));
  const bPix = new Float64Array(3);
  const fgSeed = new Uint8Array(n);
  const strictThreshold = Math.min(sweep.sweepThreshold, 11);

  {
    // The sweep sample is `sampleStudioSweepAt`'s expression inlined with its operands in the same order (bit-identical).
    const { gw, grid, x0T, x1T, fxT, y0T, y1T, fyT } = sweep;
    for (let y = 0; y < height; y += 1) {
      const yu = Math.max(0, y - span), yd = Math.min(height - 1, y + span);
      const r0 = y0T[y]! * gw, r1 = y1T[y]! * gw, fy = fyT[y]!, gy = 1 - fy;
      const row = y * width, upRow = yu * width, downRow = yd * width;
      for (let x = 0; x < width; x += 1) {
        const x0 = x0T[x]!, x1 = x1T[x]!, fx = fxT[x]!, gx = 1 - fx;
        const i00 = (r0 + x0) * 3, i01 = (r0 + x1) * 3, i10 = (r1 + x0) * 3, i11 = (r1 + x1) * 3;
        const i = row + x, p = i * 4;
        const xl = x < span ? 0 : x - span, xr = x + span > width - 1 ? width - 1 : x + span;
        const pl = (row + xl) * 4, pr = (row + xr) * 4, pu = (upRow + x) * 4, pd = (downRow + x) * 4;
        let diff = 0, minDrop = Infinity, maxDrop = -Infinity, rMin = Infinity, rMax = -Infinity, grad2 = 0;
        for (let c = 0; c < 3; c += 1) {
          const b = (grid[i00 + c]! * gx + grid[i01 + c]! * fx) * gy + (grid[i10 + c]! * gx + grid[i11 + c]! * fx) * fy;
          const v = rgba[p + c]!, drop = b - v;
          const ad = drop < 0 ? -drop : drop;
          if (ad > diff) diff = ad;
          if (drop < minDrop) minDrop = drop;
          if (drop > maxDrop) maxDrop = drop;
          const ratio = v / (b > 1 ? b : 1);
          if (ratio < rMin) rMin = ratio;
          if (ratio > rMax) rMax = ratio;
          // Byte differences are integers, so the squared gradient is exact and hypot(gx, gy) >= 6 iff it is >= 36.
          const ex = rgba[pr + c]! - rgba[pl + c]!, ey = rgba[pd + c]! - rgba[pu + c]!;
          const g2 = ex * ex + ey * ey;
          if (g2 > grad2) grad2 = g2;
        }
        // Sharp refractive glass rims have a step gradient even when their neutral darkening overlaps floor-shadow levels.
        const rimEdge = grad2 >= 36 && diff >= 4;
        const softFloorShadow = !rimEdge && grad2 < 36 && minDrop >= -2 && maxDrop <= 32 && (rMax - rMin) <= 0.055;
        if (rimEdge || (diff > strictThreshold && !softFloorShadow)) fgSeed[i] = 1;
      }
    }
  }

  // Drop tiny DCT/sensor specks in floor shadows before morphological closing can bridge them to the product.
  const seedParts = labelComponents(fgSeed, width, height, 8);
  const maxSeedPart = seedParts.components.reduce((best, part) => Math.max(best, part.pixels), 0);
  if (maxSeedPart >= 64) {
    const keepSeed = new Uint8Array(seedParts.components.length + 1);
    for (const part of seedParts.components) {
      const longSide = Math.max(part.box.width, part.box.height);
      if (part.pixels >= 24 || longSide >= 16) keepSeed[part.id] = 1;
    }
    for (let i = 0; i < n; i += 1) {
      if (!keepSeed[seedParts.labels[i]!]) fgSeed[i] = 0;
    }
  }

  // Seal narrow specular gaps along curved clear-glass shoulders without bridging across the frame border.
  const closeRadius = Math.max(2, Math.min(8, Math.round(Math.min(width, height) * 0.005)));
  const closed = erode(dilate(fgSeed, width, height, closeRadius), width, height, closeRadius);
  for (let x = 0; x < width; x += 1) {
    if (!fgSeed[x]) closed[x] = 0;
    const bot = (height - 1) * width + x;
    if (!fgSeed[bot]) closed[bot] = 0;
  }
  for (let y = 1; y < height - 1; y += 1) {
    const left = y * width, right = left + width - 1;
    if (!fgSeed[left]) closed[left] = 0;
    if (!fgSeed[right]) closed[right] = 0;
  }

  // Retain only significant product components before bridging or closing glass-shoulder bays.
  const initialParts = labelComponents(closed, width, height, 8);
  const largest = initialParts.components.reduce((best, part) => Math.max(best, part.pixels), 0);
  const keepInitial = new Uint8Array(initialParts.components.length + 1);
  for (const part of initialParts.components) {
    const longSide = Math.max(part.box.width, part.box.height), shortSide = Math.max(1, Math.min(part.box.width, part.box.height));
    const slender = longSide / shortSide >= 5 && longSide >= Math.min(width, height) * 0.04;
    if (part.pixels >= Math.max(24, largest * 0.01) || slender) keepInitial[part.id] = 1;
  }
  for (let i = 0; i < n; i += 1) {
    if (!keepInitial[initialParts.labels[i]!]) closed[i] = 0;
  }

  // Bridge vertically aligned parts of a single tall transparent container (cap/neck above label/base)
  // when clear glass walls between them match the backdrop illumination within sensor tolerance.
  const significant = initialParts.components
    .filter(part => part.pixels >= Math.max(24, largest * 0.015) && !part.touchesFrame)
    .sort((a, b) => a.box.y - b.box.y);
  if (significant.length >= 2 && significant.length <= 6) {
    for (let a = 0; a < significant.length - 1; a += 1) {
      const upper = significant[a]!.box, lower = significant[a + 1]!.box;
      const gapY = lower.y - (upper.y + upper.height);
      const upperCx = upper.x + upper.width / 2, lowerCx = lower.x + lower.width / 2;
      if (gapY >= -4 && gapY <= height * 0.22 && Math.abs(upperCx - lowerCx) <= Math.max(upper.width, lower.width) * 0.3) {
        const y0 = Math.max(0, upper.y + Math.floor(upper.height * 0.7));
        const y1 = Math.min(height - 1, lower.y + Math.min(lower.height - 1, Math.max(4, Math.round(height * 0.12))));
        for (let y = y0; y <= y1; y += 1) {
          const t = (y - y0) / Math.max(1, y1 - y0);
          const leftEdge = Math.round(upper.x * (1 - t) + lower.x * t);
          const rightEdge = Math.round((upper.x + upper.width - 1) * (1 - t) + (lower.x + lower.width - 1) * t);
          for (let x = leftEdge; x <= rightEdge; x += 1) {
            if (x >= 1 && x < width - 1) closed[y * width + x] = 1;
          }
        }
      }
    }
  }

  // When a single container already connects its cap/neck to its lower walls, close open shoulder bays
  // on rows strictly below the top cap span where vertically supported glass rims are present.
  let globalTopY = height, topMinX = width, topMaxX = -1;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      if (closed[y * width + x]) {
        if (y < globalTopY) globalTopY = y;
        if (y <= globalTopY + Math.max(8, Math.round(height * 0.08))) {
          if (x < topMinX) topMinX = x;
          if (x > topMaxX) topMaxX = x;
        }
      }
    }
  }
  if (topMaxX >= topMinX) {
    const topCenter = (topMinX + topMaxX) / 2;
    const bayFill = new Uint8Array(n);
    for (let y = globalTopY + 1; y < height - 1; y += 1) {
      let rowLeft = -1, rowRight = -1;
      for (let x = 1; x < width - 1; x += 1) {
        if (closed[y * width + x] && (closed[(y - 1) * width + x] || closed[(y + 1) * width + x])) {
          if (rowLeft < 0) rowLeft = x;
          rowRight = x;
        }
      }
      if (rowLeft >= 0 && rowRight > rowLeft && rowLeft <= topCenter && rowRight >= topCenter) {
        let sharpGap = false;
        sampleStudioSweepAt(sweep, Math.round(topCenter), y, bPix);
        for (let x = rowLeft; x <= rowRight; x += 1) {
          if (closed[y * width + x]) continue;
          const p = (y * width + x) * 4;
          if (Math.max(Math.abs(rgba[p]! - bPix[0]!), Math.abs(rgba[p + 1]! - bPix[1]!), Math.abs(rgba[p + 2]! - bPix[2]!)) > sweep.sweepThreshold + 8) {
            sharpGap = true;
            break;
          }
        }
        if (!sharpGap) {
          const lp = (y * width + rowLeft) * 4, rp = (y * width + rowRight) * 4;
          const leftContrast = Math.max(Math.abs(rgba[lp]! - bPix[0]!), Math.abs(rgba[lp + 1]! - bPix[1]!), Math.abs(rgba[lp + 2]! - bPix[2]!));
          const rightContrast = Math.max(Math.abs(rgba[rp]! - bPix[0]!), Math.abs(rgba[rp + 1]! - bPix[1]!), Math.abs(rgba[rp + 2]! - bPix[2]!));
          if (leftContrast <= 42 && rightContrast <= 42) {
            for (let x = rowLeft; x <= rowRight; x += 1) bayFill[y * width + x] = 1;
          }
        }
      }
    }
    // Require multi-row vertical continuity on filled shoulder bays so single-row streaks never survive.
    for (let y = globalTopY + 2; y < height - 2; y += 1) {
      for (let x = 1; x < width - 1; x += 1) {
        const i = y * width + x;
        if (bayFill[i] && bayFill[i - width] && bayFill[i + width]) closed[i] = 1;
      }
    }
  }

  const exterior = new Uint8Array(n), queue = new Int32Array(n);
  let head = 0, tail = 0;
  const seed = (i: number): void => { if (!closed[i] && !exterior[i]) { exterior[i] = 1; queue[tail++] = i; } };
  for (let x = 0; x < width; x += 1) { seed(x); seed((height - 1) * width + x); }
  for (let y = 1; y < height - 1; y += 1) { seed(y * width); seed(y * width + width - 1); }
  while (head < tail) {
    const i = queue[head++]!, x = i % width;
    if (x > 0) seed(i - 1); if (x < width - 1) seed(i + 1);
    if (i >= width) seed(i - width); if (i < n - width) seed(i + width);
  }

  const solid = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) solid[i] = exterior[i] ? 0 : 1;
  // Punch out only sharp-edged enclosed background openings (handle loops), never gradual clear glass.
  const holeCand = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) if (solid[i] && sweep.cleanSweep[i] === 0) {
    const x = i % width, y = (i - x) / width, p = i * 4;
    sampleStudioSweepAt(sweep, x, y, bPix);
    if (Math.max(Math.abs(rgba[p]! - bPix[0]!), Math.abs(rgba[p + 1]! - bPix[1]!), Math.abs(rgba[p + 2]! - bPix[2]!)) <= Math.max(4, sweep.noiseSigma * 1.8)) {
      holeCand[i] = 1;
    }
  }
  const holeLabels = labelComponents(holeCand, width, height, 4);
  for (const hole of holeLabels.components) {
    if (hole.touchesFrame || hole.pixels < 24 || hole.pixels > n * 0.15) continue;
    const boxArea = hole.box.width * hole.box.height;
    if (hole.pixels / boxArea > 0.85) continue;
    let perim = 0, sharp = 0;
    for (let y = hole.box.y; y < hole.box.y + hole.box.height; y += 1) {
      for (let x = hole.box.x; x < hole.box.x + hole.box.width; x += 1) {
        const i = y * width + x;
        if (holeLabels.labels[i] !== hole.id) continue;
        sampleStudioSweepAt(sweep, x, y, bPix);
        for (let d = 0; d < 4; d += 1) {
          const dx = HOLE_STEP_X[d]!, dy = HOLE_STEP_Y[d]!;
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || nx >= width || ny < 0 || ny >= height || holeLabels.labels[ny * width + nx] === hole.id) continue;
          perim += 1;
          for (let step = 1; step <= 4; step += 1) {
            const sx = x + dx * step, sy = y + dy * step;
            if (sx < 0 || sx >= width || sy < 0 || sy >= height) break;
            const q = (sy * width + sx) * 4;
            if (Math.max(Math.abs(rgba[q]! - bPix[0]!), Math.abs(rgba[q + 1]! - bPix[1]!), Math.abs(rgba[q + 2]! - bPix[2]!)) >= 28) {
              sharp += 1;
              break;
            }
          }
        }
      }
    }
    if (perim > 0 && sharp / perim >= 0.9) {
      for (let y = hole.box.y; y < hole.box.y + hole.box.height; y += 1) {
        for (let x = hole.box.x; x < hole.box.x + hole.box.width; x += 1) {
          if (holeLabels.labels[y * width + x] === hole.id) solid[y * width + x] = 0;
        }
      }
    }
  }

  const parts = labelComponents(solid, width, height, 8);
  const maxPart = parts.components.reduce((best, part) => Math.max(best, part.pixels), 0);
  const keep = new Uint8Array(parts.components.length + 1);
  for (const part of parts.components) {
    const longSide = Math.max(part.box.width, part.box.height), shortSide = Math.max(1, Math.min(part.box.width, part.box.height));
    const slender = longSide / shortSide >= 5 && longSide >= Math.min(width, height) * 0.04;
    if (part.pixels >= Math.max(8, maxPart * 0.004) || slender) keep[part.id] = 1;
  }
  const normalized = new Float32Array(n);
  for (let i = 0; i < n; i += 1) normalized[i] = keep[parts.labels[i]!] ? 1 : 0;
  peelAttachedShade(normalized, rgba, width, height, sweep);
  const selection = shrinkSelection(growSelection(createSelectionFromNormalizedMask(width, height, normalized), 1), 1);
  const unfeathered = selectionBytes(selection.data);
  const alpha = selectionBytes(featherSelection(selection, 1).data);
  if (!assessCutout(alpha, width, height).valid && !assessStudioProductSet(alpha, width, height)) return null;
  if (!maskSanity(alpha, { width, height }).sane) return null;
  return { alpha, unfeathered, sweep };
}

// ── 6. Attached Shade Peel ──────────────────────────────────────────────────────────────────────────────────────

/** Largest per-channel sRGB step between neighbours that still continues a shadow ramp (a product edge steps further). */
const SHADE_PEEL_MAX_STEP = 12;
/** Share of the product's inner pixels that must read as a colour of their own before shade can be told apart by colour. */
const SHADE_PEEL_MIN_DISTINCT = 0.6;
/** Share of the largest piece below which a piece left after peeling is a crumb of shade. */
const SHADE_PEEL_CRUMB = 0.01;
/** Darkest border channel from which a sweep counts as white or off-white and its outline is not peeled. */
const SHADE_PEEL_MAX_BACKDROP = 235;

/** Share of a product's inner pixels brighter than the sweep from which it counts as pale (its shaded side reads as shade). */
const PALE_PRODUCT_MIN_BRIGHT = 0.25;
/** Longest frame side the pale-product peel runs at; its radii are set for the cutout's working raster. */
const PALE_PEEL_MAX_SIDE = 1024;
/** Smoothed sRGB change across four pixels from which a place is an outline rather than a shadow ramp. */
const PALE_PEEL_EDGE = 12;
/** Share of the new outline that must lie on such an edge; a cut through smooth product does not. */
const PALE_PEEL_MIN_EDGE_SHARE = 0.9;
/** Share of the mask a smooth patch must fill to count as a swallowed shadow. */
const PALE_PEEL_MIN_PATCH = 0.003;
/** A floor shadow starts below this share of the product's height; a flat panel can sit anywhere on it. */
const PALE_PEEL_FLOOR_TOP = 0.6;
/** Largest share of a patch's outer border that may lie on an edge: a shadow fades out, a product panel stops. */
const PALE_PEEL_MAX_HARD_BORDER = 0.35;
/** Share of the product's height, from its foot up, where a contact shadow is followed down to the darkest line. */
const PALE_PEEL_FOOT = 0.06;
const PALE_PEEL_FOOT_STEPS = 40;
/** The foot may rise by this share of the product's height across at most this share of its width. */
const PALE_PEEL_MAX_LIFT = 0.06;
const PALE_PEEL_MAX_LIFTED_WIDTH = 1 / 3;
/** Shade weight below which a pixel stays with the product: the kept shadow fades it out, which would leave a light gap. */
const PALE_PEEL_KEPT_SHADE = 0.9;

/**
 * The cast shadow a pale product's mask swallowed, or null. Colour cannot tell such a product's shaded side from
 * shade on the floor, but the floor shadow runs smoothly out into the sweep while the product has an outline. Smooth
 * shade reached from outside marks the shadow, the rest of the mask marks the product, and the strongest edge between
 * them becomes the outline. The answer is null unless there is one solid product, every patch lies low beside it and
 * fades into the sweep, and nearly all of the new outline lies on a real edge.
 */
function paleProductShadow(body: Uint8Array, rgba: Uint8ClampedArray | Uint8Array, width: number, height: number,
  shadeWeight: (i: number) => number, sweepRatio: (i: number) => number): Uint8Array | null {
  const n = width * height, smooth = new Float32Array(n * 3);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) for (let c = 0; c < 3; c += 1) {
    let sum = 0;
    for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
      const sx = Math.max(0, Math.min(width - 1, x + dx)), sy = Math.max(0, Math.min(height - 1, y + dy));
      sum += rgba[(sy * width + sx) * 4 + c]!;
    }
    smooth[(y * width + x) * 3 + c] = sum / 9;
  }
  const changeAcross = (x: number, y: number, span: number): number => {
    const l = (y * width + Math.max(0, x - span)) * 3, r = (y * width + Math.min(width - 1, x + span)) * 3;
    const u = (Math.max(0, y - span) * width + x) * 3, d = (Math.min(height - 1, y + span) * width + x) * 3;
    let best = 0;
    for (let c = 0; c < 3; c += 1) best = Math.max(best, Math.hypot(smooth[r + c]! - smooth[l + c]!, smooth[d + c]! - smooth[u + c]!));
    return best;
  };
  const neighbours = (i: number, visit: (j: number) => void): void => {
    const x = i % width;
    if (x > 0) visit(i - 1);
    if (x < width - 1) visit(i + 1);
    if (i >= width) visit(i - width);
    if (i < n - width) visit(i + width);
  };
  const edge = new Uint8Array(n);
  let bodyCount = 0;
  for (let i = 0; i < n; i += 1) {
    bodyCount += body[i]!;
    if (changeAcross(i % width, Math.floor(i / width), 2) >= PALE_PEEL_EDGE) edge[i] = 1;
  }
  // One pixel either side of an edge is closed too, so the flood cannot slip through a pinhole in an outline.
  const nearEdge = new Uint8Array(n);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (edge[y * width + x]) {
    for (let sy = Math.max(0, y - 1); sy <= Math.min(height - 1, y + 1); sy += 1) {
      for (let sx = Math.max(0, x - 1); sx <= Math.min(width - 1, x + 1); sx += 1) nearEdge[sy * width + sx] = 1;
    }
  }

  const flooded = new Uint8Array(n), queue = new Int32Array(n);
  let head = 0, tail = 0;
  const enter = (j: number): void => {
    if (body[j] && !flooded[j] && !nearEdge[j] && shadeWeight(j) >= 0.5) { flooded[j] = 1; queue[tail++] = j; }
  };
  for (let i = 0; i < n; i += 1) if (!body[i]) neighbours(i, enter);
  while (head < tail) neighbours(queue[head++]!, enter);
  const patches = labelComponents(dilate(erode(flooded, width, height, 2), width, height, 2), width, height, 4);
  const isShadowPatch = new Uint8Array(patches.components.length + 1);
  for (const part of patches.components) if (part.pixels >= bodyCount * PALE_PEEL_MIN_PATCH) isShadowPatch[part.id] = 1;
  if (!isShadowPatch.includes(1)) return null;
  const cores = labelComponents(erode(Uint8Array.from(body, (v, i) => v && !flooded[i] ? 1 : 0), width, height, 5), width, height, 4);
  const core = cores.components.reduce<(typeof cores.components)[number] | null>((a, b) => !a || b.pixels > a.pixels ? b : a, null);
  if (!core || cores.components.some(part => part !== core && part.pixels >= core.pixels * SHADE_PEEL_CRUMB)) return null;
  const border = new Int32Array(isShadowPatch.length), hardBorder = new Int32Array(isShadowPatch.length);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = y * width + x;
    let outer = false;
    if (body[i]) neighbours(i, j => { if (!body[j]) outer = true; });
    if (!outer) continue;
    // The opening trims a patch's thin outer rim, so the border belongs to the patch within three pixels of it.
    let id = 0;
    for (let sy = Math.max(0, y - 3); sy <= Math.min(height - 1, y + 3) && !id; sy += 1) {
      for (let sx = Math.max(0, x - 3); sx <= Math.min(width - 1, x + 3) && !id; sx += 1) id = patches.labels[sy * width + sx]!;
    }
    border[id]! += 1;
    hardBorder[id]! += nearEdge[i]!;
  }
  for (const part of patches.components) {
    if (isShadowPatch[part.id] && (part.box.y < core.box.y + core.box.height * PALE_PEEL_FLOOR_TOP
      || hardBorder[part.id]! > border[part.id]! * PALE_PEEL_MAX_HARD_BORDER)) return null;
  }

  // Grow both sides over the undecided mask, flattest places first, so they meet on the strongest edge between them.
  const PRODUCT = 1, SHADOW = 2, side = new Uint8Array(n), levels: number[][] = Array.from({ length: 256 }, () => []);
  const level = (i: number): number => Math.min(255, Math.round(changeAcross(i % width, Math.floor(i / width), 1) * 2));
  const patchSeed = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    if (isShadowPatch[patches.labels[i]!]) { side[i] = SHADOW; patchSeed[i] = 1; }
    else if (!body[i]) side[i] = SHADOW;
    else if (cores.labels[i] === core.id) side[i] = PRODUCT;
  }
  for (let i = 0; i < n; i += 1) {
    let open = false;
    if (side[i]) neighbours(i, j => { if (!side[j]) open = true; });
    if (open) levels[level(i)]!.push(i);
  }
  for (let at = 0; at < 256; at += 1) {
    const bucket = levels[at]!;
    for (let k = 0; k < bucket.length; k += 1) {
      const i = bucket[k]!;
      neighbours(i, j => { if (!side[j]) { side[j] = side[i]!; levels[Math.max(at, level(j))]!.push(j); } });
    }
  }

  // Judge the outline where it faces a shadow patch; elsewhere the mask already ended at the product.
  const nearPatch = dilate(patchSeed, width, height, 14);
  let outline = 0, onEdge = 0;
  for (let i = 0; i < n; i += 1) {
    if (!body[i] || side[i] !== PRODUCT) continue;
    let faces = false;
    neighbours(i, j => { if (body[j] && side[j] === SHADOW && nearPatch[j]) faces = true; });
    if (faces) { outline += 1; onEdge += nearEdge[i]!; }
  }
  if (!outline || onEdge < outline * PALE_PEEL_MIN_EDGE_SHARE) return null;

  // Under the foot the shadow steepens into its contact line, so that strip is followed downhill to the darkest place.
  const foot = Math.floor(core.box.y + core.box.height - core.box.height * PALE_PEEL_FOOT);
  const light = (i: number): number => smooth[i * 3]! + smooth[i * 3 + 1]! + smooth[i * 3 + 2]!;
  const close = dilate(patchSeed, width, height, PALE_PEEL_FOOT_STEPS);
  let front: number[] = [];
  for (let i = foot * width; i < n; i += 1) if (body[i] && side[i] === SHADOW && close[i]) front.push(i);
  for (let step = 0; step < PALE_PEEL_FOOT_STEPS && front.length; step += 1) {
    const next: number[] = [];
    for (const i of front) neighbours(i, j => {
      if (j < foot * width || !body[j] || side[j] === SHADOW || light(j) > light(i) + 3 || sweepRatio(j) > 0.95
        || shadeWeight(j) < PALE_PEEL_KEPT_SHADE) return;
      side[j] = SHADOW;
      next.push(j);
    });
    front = next;
  }
  // Handles, knobs and posts are too thin to hold a product marker, so away from a patch SHADOW only means
  // "undecided". There only shade the flood reached goes (an edge stops it at a thin part), and at the foot its contact line.
  const nearFlood = dilate(flooded, width, height, 5);
  const goes = (i: number): boolean => nearPatch[i] === 1 || flooded[i] === 1 || (i >= foot * width && nearFlood[i] === 1);
  const shadow = Uint8Array.from(side, (v, i) => v === SHADOW && body[i] && goes(i) && shadeWeight(i) >= PALE_PEEL_KEPT_SHADE ? 1 : 0);

  // A grey base merges with the shadow around it and the seam above it passes for the outline; losing it lifts the
  // product's foot across its width, which a shadow lying beside the product does not. Only the main piece counts: a
  // line of pixels left under a lost base is dropped later as a crumb.
  const left = labelComponents(Uint8Array.from(body, (v, i) => v && !shadow[i] ? 1 : 0), width, height, 8);
  const main = left.components.reduce<(typeof left.components)[number] | null>((a, b) => !a || b.pixels > a.pixels ? b : a, null);
  if (!main) return null;
  const lift = core.box.height * PALE_PEEL_MAX_LIFT;
  let lifted = 0;
  for (let x = core.box.x; x < core.box.x + core.box.width; x += 1) {
    let before = height - 1;
    while (before >= 0 && !body[before * width + x]) before -= 1;
    let after = before;
    while (after >= 0 && left.labels[after * width + x] !== main.id) after -= 1;
    if (before - after > lift) lifted += 1;
  }
  return lifted > core.box.width * PALE_PEEL_MAX_LIFTED_WIDTH ? null : shadow;
}

/**
 * Removes floor shade the product mask swallowed. Steep contact shadows pass the seed's gradient
 * test for glass rims and a tinted floor's shade fails its neutral test, so the mask ends inside the
 * shadow on a hard, noisy outline that renders as a torn backdrop-coloured band. Only a product whose
 * colour differs from shade is peeled, from the outside in, through pixels that read as the sweep in
 * shade and continue a smooth ramp, on a sweep darker than off-white. A pale product is separated from its shadow by
 * its outline instead (`paleProductShadow`); a grey or clear product keeps its mask.
 */
function peelAttachedShade(body: Float32Array, rgba: Uint8ClampedArray | Uint8Array, width: number, height: number, sweep: StudioSweepField): void {
  // On a white or off-white sweep the outline is left exactly as it was (a peeled off-white bottle read as not separated).
  if (Math.min(...sweep.borderRgb) >= SHADE_PEEL_MAX_BACKDROP) return;
  const n = width * height, bPix = new Float64Array(3);
  // `shadeAt(i) >= 0.5` is a pure function of the pixel; each pixel is weighed once (0 unknown, 1 shade, 2 not shade).
  const shadeKnown = new Uint8Array(n);
  const shadeWeight = (i: number): number => {
    const x = i % width, p = i * 4;
    sampleStudioSweepAt(sweep, x, (i - x) / width, bPix);
    return sweepShadowWeight(rgba[p]!, rgba[p + 1]!, rgba[p + 2]!, bPix);
  };
  const isShade = (i: number): boolean => {
    let known = shadeKnown[i]!;
    if (!known) {
      known = shadeWeight(i) < 0.5 ? 2 : 1;
      shadeKnown[i] = known;
    }
    return known === 1;
  };
  const before = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) before[i] = body[i]! > 0 ? 1 : 0;
  const inner = erode(before, width, height, 2);
  let innerCount = 0;
  for (let i = 0; i < n; i += 1) innerCount += inner[i]!;
  if (!innerCount) return;
  // Weigh inner pixels only until the share of distinct colour is decided either way.
  const needDistinct = innerCount * SHADE_PEEL_MIN_DISTINCT;
  let distinct = 0, left = innerCount;
  for (let i = 0; i < n && distinct < needDistinct && distinct + left >= needDistinct; i += 1) {
    if (!inner[i]) continue;
    left -= 1;
    if (!isShade(i)) distinct += 1;
  }
  let bodyCount = 0;
  for (let i = 0; i < n; i += 1) bodyCount += before[i]!;
  // Takes a peel out of the mask, or leaves the mask alone and answers false when the peel cannot be trusted.
  const take = (peeled: Uint8Array, count: number): boolean => {
    // A peel that would take most of the mask has met a product the colour test cannot see; keep the mask.
    if (!count || count > bodyCount * 0.5) return false;
    const after = before.slice();
    for (let i = 0; i < n; i += 1) if (peeled[i]) after[i] = 0;
    // Deep contact shade the colour test cannot call shade can be left as crumbs once the rest is peeled; they go
    // with it. Shade that joined two real parts of the product is not peeled apart.
    const pieces = (mask: Uint8Array) => {
      const parts = labelComponents(mask, width, height, 8);
      const largest = parts.components.reduce((best, part) => Math.max(best, part.pixels), 0);
      return { parts, significant: parts.components.filter(part => part.pixels >= Math.max(24, largest * SHADE_PEEL_CRUMB)) };
    };
    const kept = pieces(after);
    if (kept.significant.length > pieces(before).significant.length) return false;
    const keep = new Uint8Array(kept.parts.components.length + 1);
    for (const part of kept.significant) keep[part.id] = 1;
    for (let i = 0; i < n; i += 1) if (!keep[kept.parts.labels[i]!]) body[i] = 0;
    return true;
  };
  if (distinct >= needDistinct) {
    const peeled = new Uint8Array(n), queue = new Int32Array(n);
    let head = 0, tail = 0;
    const smoothStep = (i: number, j: number): boolean => {
      const p = i * 4, q = j * 4;
      return Math.max(Math.abs(rgba[p]! - rgba[q]!), Math.abs(rgba[p + 1]! - rgba[q + 1]!), Math.abs(rgba[p + 2]! - rgba[q + 2]!)) <= SHADE_PEEL_MAX_STEP;
    };
    const visit = (j: number, from: number): void => {
      if (body[j] && !peeled[j] && smoothStep(from, j) && isShade(j)) {
        peeled[j] = 1;
        queue[tail++] = j;
      }
    };
    // Neighbours in the order left, right, up, down, visited without a closure per pixel.
    const visitNeighbours = (i: number): void => {
      const x = i % width;
      if (x > 0) visit(i - 1, i);
      if (x < width - 1) visit(i + 1, i);
      if (i >= width) visit(i - width, i);
      if (i < n - width) visit(i + width, i);
    };
    for (let i = 0; i < n; i += 1) if (!body[i]) visitNeighbours(i);
    while (head < tail) visitNeighbours(queue[head++]!);
    // A refused peel ran on into the product's own shaded side, which the outline can still tell apart.
    if (!tail || take(peeled, tail)) return;
  }
  if (Math.max(width, height) > PALE_PEEL_MAX_SIDE) return;
  const sweepRatio = (i: number): number => {
    const x = i % width, p = i * 4;
    sampleStudioSweepAt(sweep, x, (i - x) / width, bPix);
    return Math.max(rgba[p]! / Math.max(1, bPix[0]!), rgba[p + 1]! / Math.max(1, bPix[1]!), rgba[p + 2]! / Math.max(1, bPix[2]!));
  };
  let bright = 0;
  for (let i = 0; i < n; i += 1) if (inner[i] && sweepRatio(i) > 1.02) bright += 1;
  if (bright < innerCount * PALE_PRODUCT_MIN_BRIGHT) return;
  const shadow = paleProductShadow(before, rgba, width, height, shadeWeight, sweepRatio);
  if (shadow) take(shadow, shadow.reduce((sum, v) => sum + v, 0));
}

// ── 7. Glass Contour ────────────────────────────────────────────────────────────────────────────────────────────

function medianSpan(profile: Int32Array, row: number, radius: number): number {
  const samples = profile.slice(Math.max(0, row - radius), Math.min(profile.length, row + radius + 1));
  samples.sort();
  return samples[samples.length >> 1]!;
}

/**
 * Recovers the glass wall where the sweep flood leaks into a bottle. The narrower neck and
 * aligned, transmitting body provide a second witness before exterior bays can be filled.
 */
export function studioGlassContour(source: PixelBuffer, studio: NonNullable<ReturnType<typeof studioSweepCutout>>):
{ alpha: Uint8Array; widenedBase: boolean } | null {
  const { width, height, data } = source;
  const { unfeathered, sweep } = studio;
  if (sweep.noiseSigma > 2.5) return null;
  const { components, labels } = labelComponents(Uint8Array.from(unfeathered, a => a >= 128 ? 1 : 0), width, height, 8);
  const largest = components.reduce<(typeof components)[number] | null>((a, b) => !a || b.pixels > a.pixels ? b : a, null);
  if (!largest || largest.touchesFrame || components.some(part => part !== largest && part.pixels > largest.pixels * 0.01)) return null;
  const box = largest.box;
  if (box.height < height * 0.3 || box.height < box.width * 1.65) return null;
  const left = new Int32Array(box.height), right = new Int32Array(box.height);
  for (let row = 0; row < box.height; row++) {
    const offset = (box.y + row) * width;
    let l = box.x, r = box.x + box.width - 1;
    while (l <= r && labels[offset + l] !== largest.id) l++;
    while (r >= l && labels[offset + r] !== largest.id) r--;
    left[row] = l; right[row] = r;
  }
  const sampleRow = (fraction: number) => Math.round((box.height - 1) * fraction);
  const window = Math.max(4, Math.round(box.height * 0.025));
  const neck = sampleRow(0.18), body = sampleRow(0.56);
  const neckL = medianSpan(left, neck, window), neckR = medianSpan(right, neck, window);
  const bodyL = medianSpan(left, body, window), bodyR = medianSpan(right, body, window);
  const bodyWidth = bodyR - bodyL + 1;
  if (neckR - neckL > bodyWidth * 0.74 || Math.abs(neckL + neckR - bodyL - bodyR) > bodyWidth * 0.13) return null;

  const backdrop = new Float64Array(3);
  let clear = 0, samples = 0;
  for (let row = sampleRow(0.4); row < sampleRow(0.92); row += 2) {
    const y = box.y + row;
    for (let x = bodyL + 8; x < bodyR - 8; x += 2) {
      sampleStudioSweepAt(sweep, x, y, backdrop);
      const p = (y * width + x) * 4;
      const r = data[p]! - backdrop[0]!, g = data[p + 1]! - backdrop[1]!, b = data[p + 2]! - backdrop[2]!;
      if (Math.max(Math.abs(r), Math.abs(g), Math.abs(b)) <= 16 && Math.max(r, g, b) - Math.min(r, g, b) <= 8) clear++;
      samples++;
    }
  }
  if (!samples || clear / samples < 0.24) return null;

  const normalized = new Float32Array(unfeathered.length);
  const sideStart = sampleRow(0.48), sideEnd = sampleRow(0.94);
  const sideLeft0 = medianSpan(left, sideStart, window), sideLeft1 = medianSpan(left, sideEnd, window);
  const sideRight0 = medianSpan(right, sideStart, window), sideRight1 = medianSpan(right, sideEnd, window);
  let supportedLeft = 0, supportedRight = 0;
  for (let row = sideStart; row <= sideEnd; row++) {
    const t = (row - sideStart) / (sideEnd - sideStart);
    const l = sideLeft0 + (sideLeft1 - sideLeft0) * t, r = sideRight0 + (sideRight1 - sideRight0) * t;
    if (Math.abs(left[row]! - l) <= 4) supportedLeft++;
    if (Math.abs(right[row]! - r) <= 4) supportedRight++;
  }
  const supportRequired = (sideEnd - sideStart + 1) * 0.5;
  let expandedBaseRows = 0;
  for (let row = 0; row < box.height; row++) {
    const y = box.y + row;
    const radius = Math.min(window, row, box.height - 1 - row);
    let l = medianSpan(left, row, radius), r = medianSpan(right, row, radius);
    if (row > sampleRow(0.83) && r - l + 1 > bodyWidth * 1.12) expandedBaseRows++;
    // Continue a straight wall through local weak spots without straightening the shoulders or foot.
    if (row >= sideStart && row <= sideEnd) {
      const t = (row - sideStart) / (sideEnd - sideStart);
      const weight = Math.min(1, (row - sideStart) / window, (sideEnd - row) / window);
      if (supportedLeft >= supportRequired) l = Math.round(l * (1 - weight) + weight * (sideLeft0 + (sideLeft1 - sideLeft0) * t));
      if (supportedRight >= supportRequired) r = Math.round(r * (1 - weight) + weight * (sideRight0 + (sideRight1 - sideRight0) * t));
    }
    normalized.fill(1, y * width + l, y * width + r + 1);
  }
  const alpha = Uint8Array.from(featherSelection(createSelectionFromNormalizedMask(width, height, normalized), 1).data,
    value => Math.round(value * 255));
  return { alpha, widenedBase: expandedBaseRows >= Math.max(3, box.height * 0.025) };
}

// ── 8. Public Cutout Entry Points ───────────────────────────────────────────────────────────────────────────────

function computePlainBackgroundCutoutPair(source: PixelBuffer):
{ alpha: Uint8Array; unfeathered: Uint8Array; sweep?: StudioSweepField } | null {
  const { width, height, data } = source;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 3 || height < 3 || data.length !== width * height * 4) return null;
  const edge: number[] = [];
  for (let x = 0; x < width; x += 1) edge.push(x, (height - 1) * width + x);
  for (let y = 1; y < height - 1; y += 1) edge.push(y * width, y * width + width - 1);
  const statistics = cutoutBorderStatistics(source);
  if (!statistics) {
    return studioSweepCutoutOrWarmPaper(source);
  }
  const { sigma } = statistics;
  const threshold = Math.min(48, Math.max(12, 6 * sigma));
  const background = new Float32Array(width * height);
  for (const i of edge) {
    if (background[i]) continue;
    const selected = fuzzySelect(source, i % width, Math.floor(i / width), { threshold, criterion: 'composite', antialias: false, diagonal: false });
    const sel = selected.data;
    for (let j = 0; j < background.length; j += 1) {
      if (sel[j]! > background[j]!) background[j] = sel[j]!;
    }
  }
  const inverted = new Float32Array(background.length);
  for (let i = 0; i < background.length; i += 1) inverted[i] = 1 - background[i]!;
  const changed = removeEnclosedBackground(source, inverted, statistics);
  const detailed = cutoutPairFromMask(inverted, width, height);
  if (detailed) return detailed;
  if (changed) {
    // Ambiguous islands must not turn a previously usable product cutout into a refusal.
    for (let i = 0; i < background.length; i += 1) inverted[i] = 1 - background[i]!;
    const fallback = cutoutPairFromMask(inverted, width, height);
    if (fallback) return fallback;
  }
  return studioSweepCutoutOrWarmPaper(source);
}

/**
 * The studio-sweep arm of the plain-backdrop cutout. A pale sweep (the default field fits) takes exactly the
 * default path. Only when the default field refuses the border does warm paper (beige, kraft) get the mid-tone
 * field; neutral grey and coloured backdrops never do (grey keeps the studio-shadow-only mid-tone route). The
 * sweep cut fills every region the exterior flood cannot reach, so a closed handle would keep paper inside it:
 * a warm-paper matte enclosing paper-coloured pixels is held instead. The matte carries no `sweep`: callers
 * treat `sweep` as the default-option field of the raster.
 */
function studioSweepCutoutOrWarmPaper(source: PixelBuffer): { alpha: Uint8Array; unfeathered: Uint8Array; sweep?: StudioSweepField } | null {
  const field = estimateStudioSweepField(source);
  if (field) return studioSweepCutout(source, field);
  const paper = estimateStudioSweepField(source, { profile: 'mid-tone' });
  if (!paper || !warmPaper(paper.borderRgb)) return null;
  const cut = studioSweepCutout(source, paper);
  if (!cut || enclosesPaper(source, cut.unfeathered, paper)) return null;
  return { alpha: cut.alpha, unfeathered: cut.unfeathered };
}

/** Visibly warm paper: red >= green >= blue with at least 16 levels between red and blue. */
function warmPaper(rgb: ArrayLike<number>): boolean {
  const r = rgb[0]!, g = rgb[1]!, b = rgb[2]!;
  return r >= g && g >= b && r - b >= 16;
}

/** Counts of the last `enclosesPaper` calls that held a matte (replay/test evidence). */
export const warmPaperHoleHolds = { reached: 0, held: 0 };

/**
 * True when the matte, 3 px in from its edge, holds a connected region that reads as the paper itself (within
 * the sweep threshold of the fitted field, or an even darkening of it, as in a hole in shadow) of at least 0.02%
 * of the frame: a closed handle, or a product the same colour as the paper, whose cut cannot be trusted.
 */
function enclosesPaper(source: PixelBuffer, matte: Uint8Array, field: StudioSweepField): boolean {
  warmPaperHoleHolds.reached += 1;
  const { width, height, data: rgba } = source;
  const n = width * height, paperLike = new Uint8Array(n), bPix = new Float64Array(3);
  // Look 3 px inside the matte: a one- or two-pixel sliver of paper along the cut edge is not a hole.
  const core = erode(Uint8Array.from(matte, a => a >= 128 ? 1 : 0), width, height, 3);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = y * width + x;
    if (!core[i]) continue;
    sampleStudioSweepAt(field, x, y, bPix);
    let diff = 0, minDrop = Infinity, maxDrop = -Infinity, rMin = Infinity, rMax = -Infinity;
    for (let c = 0; c < 3; c += 1) {
      const v = rgba[i * 4 + c]!, drop = bPix[c]! - v, ratio = v / Math.max(1, bPix[c]!);
      diff = Math.max(diff, Math.abs(drop));
      minDrop = Math.min(minDrop, drop); maxDrop = Math.max(maxDrop, drop);
      rMin = Math.min(rMin, ratio); rMax = Math.max(rMax, ratio);
    }
    if (diff <= field.sweepThreshold || (minDrop >= -2 && maxDrop <= 48 && rMax - rMin <= 0.055)) paperLike[i] = 1;
  }
  const minimum = Math.max(32, Math.round(n * 0.0002));
  if (labelComponents(paperLike, width, height, 4).components.some(part => part.pixels >= minimum)) {
    warmPaperHoleHolds.held += 1;
    return true;
  }
  return false;
}

function cutoutPairFromMask(inverted: Float32Array, width: number, height: number): { alpha: Uint8Array; unfeathered: Uint8Array } | null {
  const subject = createSelectionFromNormalizedMask(width, height, inverted);
  const closed = shrinkSelection(growSelection(subject, 1), 1);
  const closedData = closed.data;
  const unfeathered = new Uint8Array(closedData.length);
  for (let i = 0; i < closedData.length; i += 1) unfeathered[i] = Math.round(closedData[i]! * 255);
  const feathered = featherSelection(closed, 1).data;
  const alpha = new Uint8Array(feathered.length);
  for (let i = 0; i < feathered.length; i += 1) alpha[i] = Math.round(feathered[i]! * 255);
  return assessCutout(alpha, width, height).valid || assessStudioProductSet(alpha, width, height) ? { alpha, unfeathered } : null;
}

export function plainBackgroundCutout(source: PixelBuffer): Uint8Array | null {
  return computePlainBackgroundCutoutPair(source)?.alpha ?? null;
}

export function chooseMarketplaceCutout(
  source: PixelBuffer,
  portraitAlpha: Uint8Array | null,
  options?: Readonly<{ hasFace?: boolean }>,
): { alpha: Uint8Array; method: 'portrait' | 'plain-background'; seedAlpha?: Uint8Array; details?: CutoutDetailMask; sweep?: StudioSweepField } | null {
  const portraitValid = portraitAlpha !== null && assessCutout(portraitAlpha, source.width, source.height).valid;
  if (portraitValid && portraitAlpha) {
    // When a studio-sweep product carries a printed face or mascot on its label, the portrait model
    // can select only that graphic while the plain-background cutout encloses the whole container.
    // A detected human face confirms an actual portrait so partial room walls never override the person.
    if (!options?.hasFace && source.width >= 160 && source.height >= 160) {
      const plain = computePlainBackgroundCutoutPair(source);
      if (plain) {
        let portraitCount = 0, plainCount = 0, overlap = 0;
        for (let i = 0; i < portraitAlpha.length; i += 1) {
          const p = portraitAlpha[i]! >= 128, q = plain.alpha[i]! >= 128;
          if (p) portraitCount += 1;
          if (q) plainCount += 1;
          if (p && q) overlap += 1;
        }
        if (portraitCount > 0 && plainCount > portraitCount * 1.35 && overlap / portraitCount >= 0.85) {
          return { alpha: plain.alpha, method: 'plain-background', seedAlpha: plain.unfeathered };
        }
      }
    }
    return { alpha: portraitAlpha, method: 'portrait' };
  }
  const plain = computePlainBackgroundCutoutPair(source);
  return plain ? { alpha: plain.alpha, method: 'plain-background', seedAlpha: plain.unfeathered, sweep: plain.sweep } : null;
}
