/**
 * Seeded plant variants for the draft-choice bank. For each registered development case, plan N further marks on the
 * same photo by varying only parameters its planter already takes (position on the same surface, size, opacity class,
 * colour, cast direction, text string). The plan is a pure function of the base case and the seed; `oracleBudget.py
 * --variants-plan` plants it with the existing planters, and every variant keeps its base photo's `sourceSha256`.
 */
import { createHash } from 'node:crypto';
import { dilate, erode } from '@/lib/marketplace/morphology';

const FORBIDDEN = /holdout|heldout|held[-_]out/i;

/** The fields of a prepared case row (v1 or physics-v2 `cases.json`) the generator reads. */
export interface VariantBaseCase {
  readonly id: string;
  readonly group: string;
  readonly sha256: string;
  readonly photo: string;
  readonly grounding: string;
  /** Pixel size of the image the mark is planted on (v1: the full photo; physics v2: the case image). */
  readonly nativeSize: readonly [number, number];
  readonly nativeBox: readonly [number, number, number, number];
  readonly seedBox: readonly [number, number, number, number];
  readonly shadowModel?: readonly number[] | null;
}

export type VariantFamily = 'v1' | 'v2-text' | 'v2-native' | 'v2-registered';

/** Planter parameters a variant may change. Absent keys keep the base case's value. */
export interface VariantParameters {
  /** v1 `plant()` index: picks opacity class, cast offset and direction, rotation and emboss string. */
  readonly index?: number;
  /** physics v2: RGB colour of the mark. */
  readonly colour?: readonly [number, number, number];
  /** physics v2 text: ink opacity class. */
  readonly opacity?: number;
  /** physics v2: index into `SHADOWS` (cast direction), or null for no cast. */
  readonly shadow?: number | null;
  /** physics v2: text size relative to the base plant. */
  readonly scale?: number;
}

export interface PlantVariant {
  readonly id: string;
  readonly baseId: string;
  readonly k: number;
  readonly seed: number;
  readonly family: VariantFamily;
  readonly sourceSha256: string;
  readonly photo: string;
  /** Pixel offset of the mark centre from the base plant's centre, on the image the mark is planted on. */
  readonly offset: readonly [number, number];
  readonly parameters: VariantParameters;
}

export interface VariantPlan {
  readonly version: 1;
  readonly seed: number;
  readonly count: number;
  readonly variants: readonly PlantVariant[];
}

/** Colours the physics-v2 planter already uses (TERRACOTTA, CRIMSON) and the registered case palette. */
const TEXT_COLOURS: readonly (readonly [number, number, number])[] = [[205, 70, 51], [223, 29, 44]];
const REGISTERED_COLOURS: readonly (readonly [number, number, number])[] = [
  [249, 208, 34], [134, 38, 165], [234, 103, 52], [41, 141, 75], [248, 224, 59], [55, 103, 165],
  [214, 30, 61], [236, 122, 27], [59, 42, 160], [211, 32, 62], [226, 28, 68], [25, 64, 223],
];
const TEXT_OPACITIES = [0.65, 0.62, 0.69] as const;
const SHADOW_MODELS = 3;
const SCALES = [0.85, 0.92, 1.08, 1.15] as const;
/** Room for a cast shadow and blur beyond the ink box. */
const MARGIN = 24;
/** Two placements closer than this (pixels) count as the same placement. */
export const MIN_SEPARATION = 12;
/** Groups whose planter snaps the seed to a low-spread panel: variants stay near that panel. */
const PANEL_GROUPS = new Set(['uniform', 'emboss-bevel']);

/** Refuses any path or identifier that names a held-out resource. */
export function assertDevelopmentPath(path: string): string {
  if (FORBIDDEN.test(path)) throw new Error(`Variants are planted on development photos only: ${path}`);
  return path;
}

export function variantFamily(item: VariantBaseCase): VariantFamily {
  if (!item.id.startsWith('v2-')) return 'v1';
  if (item.group === 'shadow' || item.group === 'diagonal') return 'v2-text';
  return item.group === 'native' ? 'v2-native' : 'v2-registered';
}

export function variantId(baseId: string, k: number, seed: number): string {
  return `${baseId}-v${k}-s${seed}`;
}

/** mulberry32 seeded from the case id and the run seed, so one case's variants never depend on another case. */
function generator(baseId: string, seed: number) {
  return seededGenerator(`plant-variant-v1\n${seed}\n${baseId}`);
}

/** mulberry32 seeded from a label's sha256: the same label always gives the same sequence. */
export function seededGenerator(label: string) {
  let state = createHash('sha256').update(label).digest().readUInt32BE(0);
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, pick: <T>(values: readonly T[]) => values[Math.floor(next() * values.length)]! };
}

/** The base plant's mark centre and half-size on the image the mark is planted on. */
function baseGeometry(item: VariantBaseCase) {
  const [x0, y0, x1, y1] = item.seedBox;
  // v1 boxes are on the cropped tile; its offset in the photo is nativeBox. Physics v2 plants on the case image.
  const [ox, oy] = item.id.startsWith('v2-') ? [0, 0] : [item.nativeBox[0], item.nativeBox[1]];
  return { cx: ox + (x0 + x1) / 2, cy: oy + (y0 + y1) / 2, hx: (x1 - x0) / 2, hy: (y1 - y0) / 2 };
}

/** Room kept around a variant's mark box: the cast margin, or less when the registered plant itself sits closer to an edge. */
export function placementMargin(item: VariantBaseCase): number {
  const { cx, cy, hx, hy } = baseGeometry(item);
  const [width, height] = item.nativeSize;
  return Math.max(0, Math.min(MARGIN, cx - hx, cy - hy, width - cx - hx, height - cy - hy));
}

function parametersFor(item: VariantBaseCase, family: VariantFamily, random: ReturnType<typeof generator>,
  fits: (scale: number) => boolean): VariantParameters {
  // A size the photo has room for (a mark near the edge only shrinks).
  const sizes = SCALES.filter(fits);
  const size = () => random.pick(sizes.length ? sizes : [SCALES[0]]);
  if (family === 'v1') {
    const baseIndex = Number(item.id.slice(item.id.lastIndexOf('-') + 1)) - 1;
    // A v1 native case's index parity decides its grounding route and opacity; keep the route the case was registered with.
    const index = Math.floor(random.next() * 30) * 2;
    return { index: item.group === 'native' ? index + (baseIndex % 2) : index + Math.floor(random.next() * 2) };
  }
  if (family === 'v2-text') {
    return {
      colour: random.pick(TEXT_COLOURS), opacity: random.pick(TEXT_OPACITIES), scale: size(),
      shadow: item.group === 'shadow' ? Math.floor(random.next() * SHADOW_MODELS) : null,
    };
  }
  if (family === 'v2-native') {
    // The cast decides the grounding route of a native case (find with a cast, mark-stroke without).
    return {
      colour: random.pick(TEXT_COLOURS), scale: size(),
      shadow: item.shadowModel ? Math.floor(random.next() * SHADOW_MODELS) : null,
    };
  }
  return { colour: random.pick(REGISTERED_COLOURS) };
}

/**
 * Plans `count` variants of one base case. Every variant's mark box, grown by its cast margin, stays inside the image;
 * no two placements of one case (the base included) are closer than MIN_SEPARATION pixels.
 */
export function planCaseVariants(item: VariantBaseCase, count: number, seed: number): PlantVariant[] {
  assertDevelopmentPath(item.photo);
  assertDevelopmentPath(item.id);
  if (!/^[0-9a-f]{64}$/.test(item.sha256)) throw new Error(`${item.id} has no source photo sha256.`);
  const family = variantFamily(item);
  const random = generator(item.id, seed);
  const [width, height] = item.nativeSize;
  const { cx, cy, hx, hy } = baseGeometry(item);
  const margin = placementMargin(item);
  const fits = (scale: number) => hx * scale + margin < Math.min(cx, width - cx) && hy * scale + margin < Math.min(cy, height - cy);
  const radius = Math.max(MIN_SEPARATION * 2, (PANEL_GROUPS.has(item.group) ? 0.05 : 0.08) * Math.min(width, height));
  const placed: [number, number][] = [[0, 0]];
  const variants: PlantVariant[] = [];
  for (let k = 1; k <= count; k++) {
    const parameters = parametersFor(item, family, random, fits);
    const scale = parameters.scale ?? 1;
    let offset = null as [number, number] | null;
    for (let attempt = 0; attempt < 400 && !offset; attempt++) {
      const angle = random.next() * 2 * Math.PI, distance = Math.sqrt(random.next()) * radius;
      const dx = Math.round(Math.cos(angle) * distance), dy = Math.round(Math.sin(angle) * distance);
      const x = cx + dx, y = cy + dy, ex = hx * scale + margin, ey = hy * scale + margin;
      if (x - ex < 0 || y - ey < 0 || x + ex > width || y + ey > height) continue;
      if (placed.some(([px, py]) => Math.hypot(px - dx, py - dy) < MIN_SEPARATION)) continue;
      offset = [dx, dy];
    }
    if (!offset) throw new Error(`${item.id}: no room for variant ${k} inside the photo.`);
    placed.push(offset);
    variants.push({
      id: variantId(item.id, k, seed), baseId: item.id, k, seed, family, sourceSha256: item.sha256, photo: item.photo,
      offset, parameters,
    });
  }
  return variants;
}

export function planVariants(cases: readonly VariantBaseCase[], count: number, seed: number): VariantPlan {
  if (!Number.isInteger(count) || count < 1 || count > 50) throw new Error('--variants takes a whole number from 1 to 50.');
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error('--seed takes a whole number from 0.');
  if (new Set(cases.map(item => item.id)).size !== cases.length) throw new Error('Base case ids must be unique.');
  return { version: 1, seed, count, variants: cases.flatMap(item => planCaseVariants(item, count, seed)) };
}

/** The simulated SAM mask undersegments the ink by this many working pixels, as a real SAM mask tends to. */
export const SIMULATED_SAM_EROSION = 2;
/** A matte grounded on the simulated SAM mask that covers less than this share of the ink is not reliable. */
export const MIN_SIMULATED_INK_SHARE = 0.5;

/**
 * The simulated SAM mask for a planted case (0/255 on the working grid), from the binary ink (non-zero = ink).
 * The ink is eroded by SIMULATED_SAM_EROSION only where it is at least 2 * erosion + 1 pixels wide: a stroke thinner
 * than that keeps its own pixels instead of eroding to nothing (67 of 316 variant cases collapsed that way).
 */
export function simulatedSamMask(ink: Uint8Array, width: number, height: number,
  radius = SIMULATED_SAM_EROSION): Uint8Array {
  const eroded = erode(ink, width, height, radius);
  // The opening (erosion, then dilation by the same disk) is the ink wide enough to survive the erosion. Ink outside it
  // is a stroke thinner than 2 * radius + 1: it stays whole. Ink inside it keeps the erosion.
  const opened = dilate(eroded, width, height, radius);
  const out = new Uint8Array(ink.length);
  for (let i = 0; i < ink.length; i++) out[i] = eroded[i] || (ink[i] && !opened[i]) ? 255 : 0;
  return out;
}

/** Share of the ink pixels (non-zero, working grid) that a matte (alpha >= 128 inside its ROI) covers. */
export function matteInkShare(matte: { readonly roi: { x: number; y: number; width: number; height: number };
  readonly alpha: Uint8Array }, ink: Uint8Array, width: number): number {
  let total = 0, covered = 0;
  const { x, y, width: w, height: h } = matte.roi;
  for (let i = 0; i < ink.length; i++) {
    if (!ink[i]) continue;
    total++;
    const px = i % width - x, py = Math.floor(i / width) - y;
    if (px >= 0 && py >= 0 && px < w && py < h && matte.alpha[py * w + px]! >= 128) covered++;
  }
  return total ? covered / total : 0;
}
