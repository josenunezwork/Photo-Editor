import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import type { Raster, Rgb, RgbCrop } from './layerProgramTypes';
import type { RecolorFinish } from './targetColorResolver';

export interface PhysicalRecolorOptions {
  readonly target: Rgb;
  readonly finish: RecolorFinish;
  readonly strength: number;
  readonly protectHardware: boolean;
}

const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const linearLuma = (data: Uint8Array, p: number) =>
  luma(SRGB8_TO_LINEAR[data[p]!]!, SRGB8_TO_LINEAR[data[p + 1]!]!, SRGB8_TO_LINEAR[data[p + 2]!]!);
const LUT_STEPS = 16384;
let encodeLut = null as Uint8Array | null;
let cbrtLut = null as Float32Array | null;
/** Lazy 16,385-entry tables: linear light in [0, 1] to an sRGB byte, and to its cube root.
 * Kept local so marketplace/color.ts is untouched; the per-pixel pow/cbrt they replace is the reference. */
function lookupTables() {
  if (!encodeLut || !cbrtLut) {
    encodeLut = new Uint8Array(LUT_STEPS + 1);
    cbrtLut = new Float32Array(LUT_STEPS + 1);
    for (let k = 0; k <= LUT_STEPS; k++) {
      encodeLut[k] = encodeLinear(k / LUT_STEPS);
      cbrtLut[k] = Math.cbrt(k / LUT_STEPS);
    }
  }
  return { encode: encodeLut, cbrt: cbrtLut };
}
/** Table lengths once built (0 before the first recolour); lets a test prove the tables are the path taken. */
export const recolorLutSizes = () => ({ encode: encodeLut?.length ?? 0, cbrt: cbrtLut?.length ?? 0 });
const toStep = (v: number) => (v > 0 ? (v >= 1 ? LUT_STEPS : Math.round(v * LUT_STEPS)) : 0);
const NOISE_RADIUS = 2;
const NOISE_ROWS = NOISE_RADIUS * 2 + 1;

function diffuseAnchor(crop: Raster, alpha: Uint8Array, keep: Uint8Array | null) {
  const step = Math.max(1, Math.floor(Math.sqrt(alpha.length / 4500)));
  const samples: number[] = [];
  for (let y = 0; y < crop.height; y += step) {
    for (let x = 0; x < crop.width; x += step) {
      const i = y * crop.width + x;
      if (alpha[i]! >= 192 && !keep?.[i] && crop.data[i * 4 + 3]) samples.push(i * 4);
    }
  }
  if (!samples.length) {
    const i = alpha.findIndex((value, index) => value > 0 && !keep?.[index] && crop.data[index * 4 + 3] !== 0);
    if (i < 0) return null;
    samples.push(i * 4);
  }
  samples.sort((a, b) => linearLuma(crop.data, a) - linearLuma(crop.data, b));
  const middle = samples.length >> 1;
  const start = Math.floor(samples.length * 0.35);
  const end = Math.max(start + 1, Math.ceil(samples.length * 0.65));
  const channel = (c: number) => {
    const values = samples.slice(start, end).map(p => crop.data[p + c]!).sort((a, b) => a - b);
    return SRGB8_TO_LINEAR[values[values.length >> 1]!]!;
  };
  return { luma: linearLuma(crop.data, samples[middle]!), rgb: [channel(0), channel(1), channel(2)] as const };
}

function softenedLightness(
  crop: Raster, alpha: Uint8Array, keep: Uint8Array | null, rows: Float64Array, i: number, x: number, y: number, center: number,
) {
  let sum = 2 * center, weight = 2;
  for (let yy = Math.max(0, y - NOISE_RADIUS); yy <= Math.min(crop.height - 1, y + NOISE_RADIUS); yy++) {
    const scan = (yy % NOISE_ROWS) * crop.width;
    for (let xx = Math.max(0, x - NOISE_RADIUS); xx <= Math.min(crop.width - 1, x + NOISE_RADIUS); xx++) {
      const j = yy * crop.width + xx;
      if (j === i || alpha[j]! < 192 || keep?.[j] || !crop.data[j * 4 + 3]) continue;
      const light = rows[scan + xx]!;
      const difference = Math.abs(light - center);
      if (difference >= 0.048) continue;
      const w = (1 - difference / 0.048) / (1 + Math.abs(x - xx) + Math.abs(y - yy));
      sum += light * w;
      weight += w;
    }
  }
  const smooth = sum / weight;
  // Keep a bounded share of the residual at the source amplitude.
  return smooth + (center - smooth) * 0.32;
}

function neutralReflection(crop: Raster, alpha: Uint8Array, keep: Uint8Array | null, x: number, y: number, center: number) {
  const { width, height, data } = crop;
  const radius = Math.max(3, Math.min(12, Math.floor(Math.min(width, height) / 45)));
  let excess = 0;
  for (let axis = 0; axis < 2; axis++) {
    const stride = axis === 0 ? 1 : width;
    if (axis === 0 ? x < radius || x + radius >= width : y < radius || y + radius >= height) continue;
    const i = y * width + x;
    const a = i - radius * stride, b = i + radius * stride;
    if (alpha[a]! < 192 || alpha[b]! < 192 || keep?.[a] || keep?.[b]) continue;
    const left = linearLuma(data, a * 4), right = linearLuma(data, b * 4);
    const rise = center - Math.max(left, right);
    const near = Math.min(linearLuma(data, (i - stride) * 4), linearLuma(data, (i + stride) * 4));
    // A local crest must rise smoothly on both sides. A flat lit plane or a
    // hard bright boundary is ambiguous and stays in the diffuse estimate.
    if (rise > 0.022 && center - near < rise * 0.55) excess = Math.max(excess, rise);
  }
  return excess;
}

/** Moves paint reflectance along the target RGB ray. Uniform scaling keeps OKLab hue
 * because the linear transform and three cube roots scale every OKLab axis together. */
export function recolorDiffuseSurface(
  crop: RgbCrop, alpha: Uint8Array, options: PhysicalRecolorOptions, protectedMask: Uint8Array | null = null,
): RgbCrop {
  const { width, height, data } = crop;
  const keep = protectedMask;
  const anchor = diffuseAnchor(crop, alpha, keep);
  if (!anchor) return crop;

  const tr = SRGB8_TO_LINEAR[options.target[0]]!, tg = SRGB8_TO_LINEAR[options.target[1]]!, tb = SRGB8_TO_LINEAR[options.target[2]]!;
  const targetMax = Math.max(tr, tg, tb);
  const targetY = luma(tr, tg, tb);
  const targetTop = Math.cbrt(targetMax);
  const anchorLight = Math.cbrt(anchor.luma);
  const shadeTransfer = Math.max(0.26, Math.min(1, Math.cbrt(targetY) / Math.max(anchorLight, 0.04)));
  const liftsNoise = targetY > Math.max(0.004, anchor.luma) * 4;
  const [ar, ag, ab] = anchor.rgb;
  const aMean = (ar + ag + ab) / 3;
  const cr = ar - aMean, cg = ag - aMean, cb = ab - aMean;
  const chromaEnergy = cr * cr + cg * cg + cb * cb;
  const canSplit = chromaEnergy > 0.00014 && chromaEnergy > (aMean * 0.12) ** 2;
  const finish = options.finish === 'matte' ? 0.22 : options.finish === 'satin' ? 0.62 : 1;
  const rayR = targetMax ? tr / targetMax : 1;
  const rayG = targetMax ? tg / targetMax : 1;
  const rayB = targetMax ? tb / targetMax : 1;
  const targetRayY = Math.cbrt(luma(rayR, rayG, rayB));
  const strength = Math.max(0, Math.min(1, options.strength));
  const output = data.slice();
  const { encode: ENC, cbrt: CBRT } = lookupTables();
  const headroom = 1 - targetTop;
  const shoulder = targetTop + headroom * 0.32;
  const rolloff = 1 - shoulder;
  const invRolloff = rolloff > 0 ? 1 / rolloff : 0;
  const invChromaEnergy = canSplit ? 1 / chromaEnergy : 0;
  const scaleFactor = shadeTransfer / targetRayY;
  const specFloor = Math.max(0.008, anchor.luma * 0.06);
  const strengthPerByte = strength / 255;
  const noiseRows = liftsNoise ? new Float64Array(width * NOISE_ROWS) : null;
  const loadLightness = (row: number) => {
    const offset = (row % NOISE_ROWS) * width;
    for (let x = 0; x < width; x++) {
      noiseRows![offset + x] = Math.cbrt(linearLuma(data, (row * width + x) * 4));
    }
  };
  if (noiseRows) for (let row = 0; row < Math.min(NOISE_RADIUS, height); row++) loadLightness(row);

  for (let y = 0; y < height; y++) {
    if (noiseRows && y + NOISE_RADIUS < height) loadLightness(y + NOISE_RADIUS);
    for (let x = 0; x < width; x++) {
      const i = y * width + x, p = i * 4;
      const weight = alpha[i]! * strengthPerByte;
      if (!weight || (keep !== null && keep[i]) || !data[p + 3]) continue;
      const r = SRGB8_TO_LINEAR[data[p]!]!, g = SRGB8_TO_LINEAR[data[p + 1]!]!, b = SRGB8_TO_LINEAR[data[p + 2]!]!;
      const sourceY = luma(r, g, b);
      // Fit a coloured diffuse ray plus neutral reflected light. Require agreement
      // in all three channels before interpreting a bright surplus as a reflection.
      let specular = 0;
      if (canSplit && sourceY > anchor.luma) {
        const scale = Math.max(0, (cr * r + cg * g + cb * b) * invChromaEnergy);
        const excess = (r + g + b) / 3 - scale * aMean;
        const error = Math.max(Math.abs(r - scale * ar - excess), Math.abs(g - scale * ag - excess), Math.abs(b - scale * ab - excess));
        if (error <= 0.012 + sourceY * 0.035 && scale >= 0.45) {
          specular = Math.min(r, g, b, Math.max(0, excess - specFloor));
        }
      } else if (!canSplit && sourceY > anchor.luma + 0.085 && Math.max(r, g, b) - Math.min(r, g, b) < 0.055) {
        specular = neutralReflection(crop, alpha, keep, x, y, sourceY);
      }
      const lit = sourceY - specular;
      let shade = lit > 0 ? CBRT[lit >= 1 ? LUT_STEPS : Math.round(lit * LUT_STEPS)]! : 0;
      if (noiseRows && specular === 0) shade = softenedLightness(crop, alpha, keep, noiseRows, i, x, y, shade);
      const delta = shade - anchorLight;
      // Coherent JPEG blocks can be wider than the spatial filter. Compress small
      // shadow excursions under a high lift while leaving larger lighting changes.
      const gain = liftsNoise ? 0.28 + 0.72 * -Math.expm1(-Math.abs(delta) / 0.07) : 1;
      const desired = targetTop + gain * scaleFactor * delta;
      const top = Math.max(0, desired <= shoulder ? desired : rolloff > 0
        ? shoulder + rolloff * -Math.expm1((shoulder - desired) * invRolloff) : 1);
      const diffuse = top ** 3;
      const white = specular * finish;
      const paint = diffuse * (1 - white);
      output[p] = ENC[toStep(r + weight * (rayR * paint + white - r))]!;
      output[p + 1] = ENC[toStep(g + weight * (rayG * paint + white - g))]!;
      output[p + 2] = ENC[toStep(b + weight * (rayB * paint + white - b))]!;
    }
  }
  return { ...crop, data: output };
}
