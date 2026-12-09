import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';

/**
 * On-device $0 specular glare repair. Dichromatic model in linear light: a glared pixel is its diffuse surface
 * colour S under an achromatic veil, I = (1 − α)·S + α·white. Glare is found as a bright dome over the surface
 * that surrounds it, then each dome must look like a reflection (soft falloff, surface chroma persisting under
 * the veil, a clipped core when it is opaque) before anything is written; painted whites and white surfaces fail
 * those tests and stay byte-exact. The repair is an affine field per pixel (out = gain·I + offset): it undoes the
 * veil where α leaves something to recover and blends to the surrounding diffuse colour in the clipped core.
 */
export interface GlareAffineField {
  readonly width: number;
  readonly height: number;
  /** Linear-light gain per pixel; 1 where nothing was measured. */
  readonly gain: Float32Array;
  /** Linear-light offset per pixel and channel (RGB interleaved); 0 where nothing was measured. */
  readonly offset: Float32Array;
}

export interface GlareReport {
  readonly detected: boolean;
  /** Bright domes over their surroundings that were measured. */
  readonly candidates: number;
  /** Domes that passed every reflection test and were repaired. */
  readonly repaired: number;
  /** Why each refused dome was refused, for receipts. */
  readonly refused: Readonly<Record<'small' | 'white-surface' | 'crisp-edge' | 'flat-white' | 'not-dichromatic', number>>;
}

export interface GlareRepairResult {
  readonly data: Uint8Array;
  readonly report: GlareReport;
  /** Null when nothing was repaired; otherwise replays the repair on any grid that maps onto this one. */
  readonly field: GlareAffineField | null;
  readonly changedPixels: number;
}

interface RgbaLike { readonly width: number; readonly height: number; readonly data: ArrayLike<number> }

/** Dome height over its surroundings, as veil opacity, that makes a pixel a glare candidate. */
const CANDIDATE_ALPHA = 0.05;
/** Least rise of a dome's minimum channel over its floor (linear), before the grain-relative bar. */
const MIN_DOME_RISE = 0.02;
/** A dome's tail is followed outward while its minimum channel stays this far (linear) above the surface. */
const TAIL_LEVEL = 0.002;
const TAIL_PASSES = 8;
/** A pixel whose own α dips this far under its neighbourhood's is print under the veil, not veil. */
const PRINT_DIP = 0.015;
const MIN_PEAK_ALPHA = 0.12;
const MIN_AREA = 8;
/** Surfaces whose diffuse minimum channel is this bright (linear) are white already: nothing to separate. */
const WHITE_SURFACE = 0.5;
const MIN_FALLOFF_PIXELS = 6;
/** Median |∇α| on the dome's outer boundary: a reflection enters at a few hundredths per pixel. */
const MAX_RIM_GRADIENT = 0.06;
/** Opaque glare is clipped; an opaque-looking white plateau that is not clipped is a white surface. */
const PLATEAU_ALPHA = 0.8;
const CLIPPED_MIN_CHANNEL = 0.85;
const MIN_CLIPPED_SHARE = 0.6;
/** Median relative miss between the pixel's chroma and (1 − α)× the surface chroma under it. */
const MAX_DICHROMATIC_RESIDUAL = 0.35;
const MIN_SURFACE_CHROMA = 0.03;
/** α below twice this is attenuated quadratically toward 0, so noise is not lifted but the tail has no step. */
const ALPHA_FLOOR = 0.01;
/** Opacity range over which veil recovery hands over to the surrounding diffuse colour. */
const CORE_BLEND_START = 0.6;
const CORE_BLEND_END = 0.85;
const LEVELS = 4096;

const solved = new WeakMap<object, GlareRepairResult>();

/**
 * `repairSpecularGlare` once per crop buffer: the Source writes the preview and the compositor keeps the field for
 * native Keep from the same crop, so the second ask is a lookup. Crops are never mutated in place, so the buffer
 * identity is the pixels' identity.
 */
export function solveSpecularGlare(image: RgbaLike & { readonly data: Uint8Array }): GlareRepairResult {
  const hit = solved.get(image.data);
  if (hit && hit.data.length === image.data.length && (!hit.field || hit.field.width === image.width)) return hit;
  const result = repairSpecularGlare(image);
  solved.set(image.data, result);
  return result;
}

export function repairSpecularGlare(image: RgbaLike): GlareRepairResult {
  const { width, height } = image;
  const n = width * height;
  const src = image.data;
  const out = Uint8Array.from(src);
  const refused = { small: 0, 'white-surface': 0, 'crisp-edge': 0, 'flat-white': 0, 'not-dichromatic': 0 };
  const nothing = (candidates: number): GlareRepairResult => ({
    data: out, field: null, changedPixels: 0, report: { detected: false, candidates, repaired: 0, refused },
  });
  if (width < 8 || height < 8) return nothing(0);

  const linear = new Float32Array(n * 3);
  const opaque = new Uint8Array(n);
  const whiteness = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const r = SRGB8_TO_LINEAR[src[i * 4]!]!, g = SRGB8_TO_LINEAR[src[i * 4 + 1]!]!, b = SRGB8_TO_LINEAR[src[i * 4 + 2]!]!;
    linear[i * 3] = r; linear[i * 3 + 1] = g; linear[i * 3 + 2] = b;
    opaque[i] = src[i * 4 + 3]! >= 250 ? 1 : 0;
    // The specular term adds equally to every channel, so it lives in the minimum channel.
    whiteness[i] = opaque[i] ? Math.min(r, g, b) : 0;
  }
  // Thin dark print under a veil must not punch holes in the veil estimate.
  const level = median5(whiteness, width, height);

  // Domes: the bottleneck level from the photo border, so a bright region connected to equally bright
  // surroundings (a white backdrop, a white product on white) is never a dome.
  const floor = bottleneckFromBorder(level, opaque, width, height);
  // α divides by the headroom above the surface, so near white a grain-sized rise would read as a strong veil: a dome
  // must also rise above the grain in absolute terms, and a dome over a white floor has nothing to separate.
  const noise = noiseDeviation(whiteness, level, opaque);
  const minRise = Math.max(MIN_DOME_RISE, 4 * noise);
  const candidate = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const rise = level[i]! - floor[i]!;
    if (opaque[i] && floor[i]! <= WHITE_SURFACE && rise > minRise && rise / (1 - floor[i]!) > CANDIDATE_ALPHA) candidate[i] = 1;
  }
  if (!candidate.some(Boolean)) return nothing(0);

  // Diffuse surface under each dome, interpolated from the pixels around it. A reflection's faint tail runs past
  // the candidate threshold and would brighten the surface estimate (so α and the core colour come out wrong):
  // grow the exclusion over the measured tail until it stops growing.
  const excluded = dilate(candidate, width, height, 2);
  const weight = new Float32Array(n);
  const rawAlpha = new Float32Array(n);
  // Grain must not read as tail: follow it only above three noise deviations of the minimum channel.
  const tailLevel = Math.max(TAIL_LEVEL, 3 * noise);
  let surfaceLevel = level;
  for (let pass = 0; pass < TAIL_PASSES; pass++) {
    for (let i = 0; i < n; i++) weight[i] = opaque[i] && !excluded[i] ? 1 : 0;
    surfaceLevel = pushPull(level, 1, weight, width, height);
    const tail = new Uint8Array(n);
    for (let i = 0; i < n; i++) if (excluded[i] && opaque[i] && level[i]! - surfaceLevel[i]! > tailLevel) tail[i] = 1;
    const grown = dilate(tail, width, height, 3);
    let grew = false;
    for (let i = 0; i < n; i++) if (grown[i] && !excluded[i]) { excluded[i] = 1; grew = true; }
    if (!grew) break;
  }
  for (let i = 0; i < n; i++) {
    if (!excluded[i] || !opaque[i]) continue;
    rawAlpha[i] = Math.min(1, Math.max(0, (level[i]! - surfaceLevel[i]!) / Math.max(1e-3, 1 - surfaceLevel[i]!)));
  }
  const surface = pushPull(linear, 3, weight, width, height);
  const alpha = median5(rawAlpha, width, height);

  const labels = new Int32Array(n).fill(-1);
  const accepted = new Uint8Array(n);
  let components = 0, repaired = 0;
  const stack = new Int32Array(n);
  const members: number[] = [];
  for (let seed = 0; seed < n; seed++) {
    if (!candidate[seed] || labels[seed]! >= 0) continue;
    members.length = 0;
    let top = 0;
    stack[top++] = seed;
    labels[seed] = components;
    while (top) {
      const i = stack[--top]!;
      members.push(i);
      const x = i % width;
      for (const j of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
        if (j < 0 || j >= n || !candidate[j] || labels[j]! >= 0) continue;
        labels[j] = components;
        stack[top++] = j;
      }
    }
    components++;
    const verdict = judgeDome(members, labels, alpha, surfaceLevel, surface, linear, opaque, width, height);
    if (verdict !== 'glare') { refused[verdict]++; continue; }
    repaired++;
    for (const i of members) accepted[i] = 1;
  }
  if (!repaired) return nothing(components);

  // The dome's own falloff continues past the candidate threshold: the repair covers the measured tail connected to
  // an accepted dome. Stopping at the threshold would leave a visible step, since a 2% veil lifts a dark channel a lot.
  const zone = accepted.slice();
  let top = 0;
  for (let i = 0; i < n; i++) if (accepted[i]) stack[top++] = i;
  while (top) {
    const i = stack[--top]!;
    const x = i % width;
    for (const j of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
      if (j < 0 || j >= n || zone[j] || !excluded[j] || candidate[j]) continue;
      zone[j] = 1;
      stack[top++] = j;
    }
  }
  // The veil is smooth; print under it is not. Measure α per pixel, drop the pixels that dip under their
  // neighbourhood (dark print), interpolate the veil across them and smooth it, so print keeps its contrast and
  // surface texture is not flattened into the minimum channel.
  const own = new Float32Array(n);
  const known = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (!opaque[i]) continue;
    if (excluded[i]) {
      own[i] = Math.min(1, Math.max(0, (whiteness[i]! - surfaceLevel[i]!) / Math.max(1e-3, 1 - surfaceLevel[i]!)));
      if (own[i]! < alpha[i]! - PRINT_DIP) continue;
    }
    known[i] = 1;
  }
  const veil = boxBlur(pushPull(own, 1, known, width, height), width, height, 2);
  const gain = new Float32Array(n).fill(1);
  const offset = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    if (!zone[i] || !opaque[i]) continue;
    const measured = veil[i]!;
    const a = Math.min(0.95, measured >= 2 * ALPHA_FLOOR ? measured : measured * measured / (2 * ALPHA_FLOOR));
    if (a <= 0) continue;
    const t = Math.min(1, Math.max(0, (a - CORE_BLEND_START) / (CORE_BLEND_END - CORE_BLEND_START)));
    const core = t * t * (3 - 2 * t);
    const g = 1 / (1 - a);
    gain[i] = (1 - core) * g;
    for (let c = 0; c < 3; c++) offset[i * 3 + c] = -(1 - core) * a * g + core * surface[i * 3 + c]!;
  }
  const field: GlareAffineField = { width, height, gain, offset };
  const data = renderGlareAffine(image, field, x => x, y => y);
  let changedPixels = 0;
  for (let i = 0; i < n; i++) {
    if (data[i * 4] !== src[i * 4] || data[i * 4 + 1] !== src[i * 4 + 1] || data[i * 4 + 2] !== src[i * 4 + 2]) changedPixels++;
  }
  if (!changedPixels) return nothing(components);
  return { data, field, changedPixels, report: { detected: true, candidates: components, repaired, refused } };
}

type DomeVerdict = 'glare' | keyof GlareReport['refused'];

function judgeDome(members: readonly number[], labels: Int32Array, alpha: Float32Array, surfaceLevel: Float32Array,
  surface: Float32Array, linear: Float32Array, opaque: Uint8Array, width: number, height: number): DomeVerdict {
  let peak = 0, surfaceWhite = 0;
  for (const i of members) { peak = Math.max(peak, alpha[i]!); surfaceWhite += surfaceLevel[i]!; }
  if (members.length < MIN_AREA || peak < MIN_PEAK_ALPHA) return 'small';
  if (surfaceWhite / members.length > WHITE_SURFACE) return 'white-surface';
  const gradient = (i: number) => {
    const x = i % width, y = (i - x) / width;
    const gx = (alpha[y * width + Math.min(width - 1, x + 1)]! - alpha[y * width + Math.max(0, x - 1)]!) / 2;
    const gy = (alpha[Math.min(height - 1, y + 1) * width + x]! - alpha[Math.max(0, y - 1) * width + x]!) / 2;
    return Math.hypot(gx, gy);
  };
  // A reflection fades into the surface around it; a white card, label or product stops at an edge. Judge the
  // dome's outer boundary, where its α leaves the surface.
  const label = labels[members[0]!]!;
  const rim: number[] = [];
  for (const i of members) {
    const x = i % width;
    for (const j of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
      if (j < 0 || j >= labels.length || !opaque[j] || labels[j] === label) continue;
      rim.push(gradient(i));
      break;
    }
  }
  if (rim.length && median(rim) > MAX_RIM_GRADIENT) return 'crisp-edge';

  const residuals: number[] = [];
  let plateau = 0, clipped = 0;
  for (const i of members) {
    const a = alpha[i]!;
    if (a > PLATEAU_ALPHA) {
      plateau++;
      if (Math.min(linear[i * 3]!, linear[i * 3 + 1]!, linear[i * 3 + 2]!) >= CLIPPED_MIN_CHANNEL) clipped++;
      continue;
    }
    if (a < MIN_PEAK_ALPHA) continue;
    // Under a white veil the surface chroma survives scaled by (1 − α); a lighter print of another hue does not.
    const sMin = Math.min(surface[i * 3]!, surface[i * 3 + 1]!, surface[i * 3 + 2]!);
    const iMin = Math.min(linear[i * 3]!, linear[i * 3 + 1]!, linear[i * 3 + 2]!);
    let miss = 0, size = 0;
    for (let c = 0; c < 3; c++) {
      const s = surface[i * 3 + c]! - sMin;
      size += s * s;
      miss += (linear[i * 3 + c]! - iMin - (1 - a) * s) ** 2;
    }
    if (Math.sqrt(size) >= MIN_SURFACE_CHROMA) residuals.push(Math.sqrt(miss / size));
  }
  if (plateau >= 4 && clipped < plateau * MIN_CLIPPED_SHARE) return 'flat-white';
  if (residuals.length >= MIN_FALLOFF_PIXELS && median(residuals) > MAX_DICHROMATIC_RESIDUAL) return 'not-dichromatic';
  return 'glare';
}

/**
 * Applies a glare field to `image`, sampling the field bilinearly at (`mapX(x)`, `mapY(y)`) on its own grid. With
 * identity maps this is the working-grid result; with a native-to-working map it replays the repair on native pixels,
 * so print visible through the veil keeps its native sharpness. Alpha is never changed.
 */
export function renderGlareAffine(image: RgbaLike, field: GlareAffineField,
  mapX: (x: number) => number, mapY: (y: number) => number): Uint8Array {
  const { width, height, gain, offset } = field;
  const data = Uint8Array.from(image.data);
  const x0s = new Int32Array(image.width), x1s = new Int32Array(image.width), fxs = new Float64Array(image.width);
  for (let x = 0; x < image.width; x++) {
    const sx = Math.max(0, Math.min(width - 1, mapX(x)));
    x0s[x] = Math.floor(sx);
    x1s[x] = Math.min(width - 1, x0s[x]! + 1);
    fxs[x] = sx - x0s[x]!;
  }
  for (let y = 0; y < image.height; y++) {
    const sy = Math.max(0, Math.min(height - 1, mapY(y)));
    const y0 = Math.floor(sy), y1 = Math.min(height - 1, y0 + 1), fy = sy - y0;
    for (let x = 0; x < image.width; x++) {
      const fx = fxs[x]!;
      const a = y0 * width + x0s[x]!, b = y0 * width + x1s[x]!, d = y1 * width + x0s[x]!, e = y1 * width + x1s[x]!;
      const k = bilinear(gain[a]!, gain[b]!, gain[d]!, gain[e]!, fx, fy);
      const p = (y * image.width + x) * 4;
      for (let c = 0; c < 3; c++) {
        const o = bilinear(offset[a * 3 + c]!, offset[b * 3 + c]!, offset[d * 3 + c]!, offset[e * 3 + c]!, fx, fy);
        if (k === 1 && o === 0) continue;
        data[p + c] = encodeLinear(k * SRGB8_TO_LINEAR[data[p + c]!]! + o);
      }
    }
  }
  return data;
}

function bilinear(a: number, b: number, d: number, e: number, fx: number, fy: number) {
  const top = a + (b - a) * fx;
  const bottom = d + (e - d) * fx;
  return top + (bottom - top) * fy;
}

/** Robust grain deviation of the minimum channel: 1.4826 × median |raw − median-filtered| over a pixel sample. */
function noiseDeviation(raw: Float32Array, filtered: Float32Array, opaque: Uint8Array) {
  const sample: number[] = [];
  for (let i = 0; i < raw.length; i += 7) if (opaque[i]) sample.push(Math.abs(raw[i]! - filtered[i]!));
  return sample.length ? 1.4826 * median(sample) : 0;
}

function boxBlur(values: Float32Array, width: number, height: number, radius: number): Float32Array {
  const rows = new Float32Array(values.length);
  const out = new Float32Array(values.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let sum = 0, count = 0;
    for (let t = Math.max(0, x - radius); t <= Math.min(width - 1, x + radius); t++) { sum += values[y * width + t]!; count++; }
    rows[y * width + x] = sum / count;
  }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let sum = 0, count = 0;
    for (let t = Math.max(0, y - radius); t <= Math.min(height - 1, y + radius); t++) { sum += rows[t * width + x]!; count++; }
    out[y * width + x] = sum / count;
  }
  return out;
}

function median(values: number[]) {
  values.sort((a, b) => a - b);
  return values[values.length >> 1]!;
}

/** Separable 5-tap median (rows then columns): removes strokes up to two pixels wide, keeps step edges. */
function median5(values: Float32Array, width: number, height: number): Float32Array {
  const rows = new Float32Array(values.length);
  const out = new Float32Array(values.length);
  const window = new Float32Array(5);
  const pass = (from: Float32Array, to: Float32Array, length: number, lines: number, at: (line: number, k: number) => number) => {
    for (let line = 0; line < lines; line++) {
      for (let k = 0; k < length; k++) {
        for (let t = -2; t <= 2; t++) window[t + 2] = from[at(line, Math.min(length - 1, Math.max(0, k + t)))]!;
        window.sort();
        to[at(line, k)] = window[2]!;
      }
    }
  };
  pass(values, rows, width, height, (y, x) => y * width + x);
  pass(rows, out, height, width, (x, y) => y * width + x);
  return out;
}

/**
 * For every pixel, the highest level reachable from the photo border without dipping below it (bucket-queue
 * widest path). A bright region enclosed by darker surface sits above this floor; anything connected to the border
 * at its own brightness does not.
 */
function bottleneckFromBorder(level: Float32Array, opaque: Uint8Array, width: number, height: number): Float32Array {
  const n = width * height;
  const quant = new Uint16Array(n);
  for (let i = 0; i < n; i++) quant[i] = Math.min(LEVELS - 1, Math.max(0, Math.round(level[i]! * (LEVELS - 1))));
  const head = new Int32Array(LEVELS).fill(-1);
  const next = new Int32Array(n);
  const floor = new Int32Array(n).fill(-1);
  const push = (i: number, value: number) => { floor[i] = value; next[i] = head[value]!; head[value] = i; };
  for (let i = 0; i < n; i++) {
    const x = i % width, y = (i - x) / width;
    // Transparent pixels are outside the photo: they seed like the border.
    if (x === 0 || y === 0 || x === width - 1 || y === height - 1 || !opaque[i]) push(i, quant[i]!);
  }
  let current = LEVELS - 1;
  for (;;) {
    while (current >= 0 && head[current] === -1) current--;
    if (current < 0) break;
    const i = head[current]!;
    head[current] = next[i]!;
    const x = i % width;
    for (const j of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
      if (j < 0 || j >= n || floor[j]! >= 0) continue;
      push(j, Math.min(current, quant[j]!));
    }
  }
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = floor[i]! / (LEVELS - 1);
  return out;
}

function dilate(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  const rows = new Uint8Array(mask.length);
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (!mask[y * width + x]) continue;
    for (let t = Math.max(0, x - radius); t <= Math.min(width - 1, x + radius); t++) rows[y * width + t] = 1;
  }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (!rows[y * width + x]) continue;
    for (let t = Math.max(0, y - radius); t <= Math.min(height - 1, y + radius); t++) out[t * width + x] = 1;
  }
  return out;
}

/**
 * Push-pull hole filling: pixels with weight 1 keep their value, pixels with weight 0 take a smooth interpolation of
 * the known pixels around them, coarse to fine.
 */
function pushPull(values: Float32Array, channels: number, weights: Float32Array, width: number, height: number): Float32Array {
  const levels: { width: number; height: number; sum: Float32Array; weight: Float32Array }[] = [];
  let sum = new Float32Array(values.length);
  for (let i = 0; i < weights.length; i++) for (let c = 0; c < channels; c++) sum[i * channels + c] = values[i * channels + c]! * weights[i]!;
  levels.push({ width, height, sum, weight: weights });
  while (levels[levels.length - 1]!.width > 1 || levels[levels.length - 1]!.height > 1) {
    const fine = levels[levels.length - 1]!;
    const w = Math.ceil(fine.width / 2), h = Math.ceil(fine.height / 2);
    const coarseSum = new Float32Array(w * h * channels);
    const coarseWeight = new Float32Array(w * h);
    for (let y = 0; y < fine.height; y++) for (let x = 0; x < fine.width; x++) {
      const f = y * fine.width + x, k = (y >> 1) * w + (x >> 1);
      coarseWeight[k] += fine.weight[f]!;
      for (let c = 0; c < channels; c++) coarseSum[k * channels + c] += fine.sum[f * channels + c]!;
    }
    sum = coarseSum;
    levels.push({ width: w, height: h, sum: coarseSum, weight: coarseWeight });
  }
  const top = levels[levels.length - 1]!;
  let estimate = new Float32Array(channels);
  for (let c = 0; c < channels; c++) estimate[c] = top.weight[0]! > 0 ? top.sum[c]! / top.weight[0]! : 0;
  for (let l = levels.length - 2; l >= 0; l--) {
    const fine = levels[l]!, coarse = levels[l + 1]!;
    const next = new Float32Array(fine.width * fine.height * channels);
    for (let y = 0; y < fine.height; y++) {
      const sy = Math.max(0, Math.min(coarse.height - 1, (y + 0.5) / 2 - 0.5));
      const y0 = Math.floor(sy), y1 = Math.min(coarse.height - 1, y0 + 1), fy = sy - y0;
      for (let x = 0; x < fine.width; x++) {
        const sx = Math.max(0, Math.min(coarse.width - 1, (x + 0.5) / 2 - 0.5));
        const x0 = Math.floor(sx), x1 = Math.min(coarse.width - 1, x0 + 1), fx = sx - x0;
        const f = y * fine.width + x;
        const w = Math.min(1, fine.weight[f]!);
        for (let c = 0; c < channels; c++) {
          const up = bilinear(estimate[(y0 * coarse.width + x0) * channels + c]!, estimate[(y0 * coarse.width + x1) * channels + c]!,
            estimate[(y1 * coarse.width + x0) * channels + c]!, estimate[(y1 * coarse.width + x1) * channels + c]!, fx, fy);
          const own = fine.weight[f]! > 0 ? fine.sum[f * channels + c]! / fine.weight[f]! : 0;
          next[f * channels + c] = w * own + (1 - w) * up;
        }
      }
    }
    estimate = next;
  }
  return estimate;
}
