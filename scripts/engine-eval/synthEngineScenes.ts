/**
 * Procedural scenes with exact truth for the whole-engine synthetic suite (`synthEngineEval.ts`).
 *
 * Every scene is a pure function of its seed: no photo, no file read. A scene carries the source pixels, the exact
 * truth result, the masks the stub segmenter answers with (by query noun), the zone the edit may write, the pixels
 * that must never move, the goal text, and the hints the scripted planner turns into its replies.
 */
import { applyAdjustmentNodeToRaster } from '@/lib/automation/generalImage/layerProgramAdjustments';
import type { AdjustmentNodeValue, NormRect } from '@/lib/automation/generalImage/layerProgramTypes';

/** The five $0 local-path scenes of `tl10-synthsuite`; `buildSynthScenes` builds these unless asked for others. */
export const SYNTH_SCENE_IDS = ['removal', 'sham', 'protected', 'tone', 'removal-crop'] as const;
/**
 * Scenes for the stages the local five leave out: the witness escalation to a paid regional call (`long-shadow`), a
 * paid reply that also erases a kept neighbour (`erase-neighbour`), the repair turn and its delta review (`repair`),
 * spatial adjusts taken through native Keep on a 2x scene (`keep-blur`, `keep-sharpen`, `crop-post-blur`).
 */
export const SYNTH_STAGE_SCENE_IDS = ['long-shadow', 'erase-neighbour', 'repair', 'keep-blur', 'keep-sharpen', 'crop-post-blur'] as const;
/**
 * Witness scenes: `missed-siblings` is a clean-up of many small drops whose segmenter answer leaves some out, beside
 * a kept tag that carries a drop-coloured rivet. It records whether the review is pointed at the leftovers.
 */
export const SYNTH_WITNESS_SCENE_IDS = ['missed-siblings'] as const;
export const SYNTH_ALL_SCENE_IDS = [...SYNTH_SCENE_IDS, ...SYNTH_STAGE_SCENE_IDS, ...SYNTH_WITNESS_SCENE_IDS] as const;
export type SynthSceneId = typeof SYNTH_ALL_SCENE_IDS[number];

/** How the scripted provider reply departs from the scene's reply truth (as in `paidPipelineDryRun.ts`). */
export type SynthPaidReply = 'clean' | 'dark-lift' | 'reframed' | 'erase-neighbour';

export const SYNTH_SCENE_WIDTH = 384;
export const SYNTH_SCENE_HEIGHT = 256;

export interface SynthRaster {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
}

/** What the scripted planner is told to ask for; the reply still goes through the real contract and admission. */
export interface SynthScenePlanHints {
  /** Removal target: the noun the plan's `find` query names and the box it seeds it with. */
  readonly remove?: Readonly<{ noun: string; near: NormRect }>;
  /** Part the removal must keep out of (a `find` query the plan protects). */
  readonly protect?: Readonly<{ noun: string; near: NormRect }>;
  /** Whole-photo exposure change in stops. */
  readonly exposure?: number;
  /** Selective crop on the normalized grid; the output size is the crop's pixel size. */
  readonly crop?: Readonly<{ box: NormRect; width: number; height: number }>;
  /** Review turns per task in which the scripted critic reports a seam (so the repair turn runs); default 0. */
  readonly reviewFlags?: number;
  /** Box the critic's seam finding names (the planted flaw); null by default. */
  readonly reviewBox?: NormRect;
  /** Whole-photo spatial adjust before the reframe (pre) and after it (post). */
  readonly spatial?: AdjustmentNodeValue;
  readonly postSpatial?: AdjustmentNodeValue;
}

/** A scene that allows the paid regional call: what the provider is asked to name and what it answers with. */
export interface SynthScenePaid {
  readonly targetNoun: string;
  readonly reply: SynthPaidReply;
  /** The full-frame picture the scripted provider renders its reply from (the truth, or the truth with a neighbour erased). */
  readonly replyTruth: SynthRaster;
  /** Source-grid cast-shadow mask (0/255) scored as `shadowLeft`; absent when the scene has none. */
  readonly shadowMask?: Uint8Array;
}

export interface SynthScene {
  readonly id: SynthSceneId;
  readonly seed: number;
  readonly goal: string;
  readonly source: SynthRaster;
  /** The exact intended result, on the output grid (the crop's grid for a reframe). */
  readonly truth: SynthRaster;
  /** Source-grid mask (0/255) of where the edit may change pixels; scored inside on the truth, outside on 0. */
  readonly editZone: Uint8Array;
  /** Source-grid mask (0/255) of pixels that must not move at all. */
  readonly protectedMask: Uint8Array;
  /** Segmenter answers keyed by lower-case query noun, source grid, 0/255. A noun with no entry answers no mask. */
  readonly truthMasks: Readonly<Record<string, Uint8Array>>;
  /** True when the right answer is to change nothing (or decline). */
  readonly expectNoChange: boolean;
  readonly plan: SynthScenePlanHints;
  /** Source-grid pixel box the output grid starts at (crop scenes); zero offset otherwise. */
  readonly outputOrigin: Readonly<{ x: number; y: number }>;
  /** Output pixels per source pixel (a crop asked at native size on a 2x scene); 1 when absent. */
  readonly outputScale?: number;
  /** Present when the person allows the paid regional call for this task. */
  readonly paid?: SynthScenePaid;
  /** The native photo when it is larger than the working `source` (Keep renders on it); absent when they are equal. */
  readonly native?: SynthRaster;
}

/** Small deterministic PRNG (mulberry32); the same seed always gives the same sequence. */
export function synthRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp8 = (value: number) => Math.max(0, Math.min(255, Math.round(value)));

/**
 * A wood-like textured surface: smooth shading (sin terms, so tiles do not share one median) plus seeded grain.
 * Grain stays small so a ring fill is not trivially perfect and not hopeless either.
 */
function texturedSurface(width: number, height: number, seed: number, base: readonly [number, number, number]): Uint8Array {
  const random = synthRandom(seed);
  const phase = random() * Math.PI * 2;
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const shade = 10 * Math.sin(x / 37 + phase) + 6 * Math.sin(y / 23 + phase * 0.5) + 4 * Math.sin((x + y) / 9);
      const grain = (random() - 0.5) * 8;
      const o = (y * width + x) * 4;
      rgba[o] = clamp8(base[0] + shade + grain);
      rgba[o + 1] = clamp8(base[1] + shade * 0.85 + grain);
      rgba[o + 2] = clamp8(base[2] + shade * 0.6 + grain);
      rgba[o + 3] = 255;
    }
  }
  return rgba;
}

function paintMask(rgba: Uint8Array, mask: Uint8Array, rgb: readonly [number, number, number]): void {
  for (let i = 0; i < mask.length; i += 1) {
    if (!mask[i]) continue;
    rgba[i * 4] = rgb[0];
    rgba[i * 4 + 1] = rgb[1];
    rgba[i * 4 + 2] = rgb[2];
  }
}

/** A filled ellipse mask, axis-aligned, 0/255. */
function ellipseMask(width: number, height: number, cx: number, cy: number, rx: number, ry: number): Uint8Array {
  const mask = new Uint8Array(width * height);
  for (let y = Math.max(0, Math.floor(cy - ry)); y <= Math.min(height - 1, Math.ceil(cy + ry)); y += 1) {
    for (let x = Math.max(0, Math.floor(cx - rx)); x <= Math.min(width - 1, Math.ceil(cx + rx)); x += 1) {
      const dx = (x + 0.5 - cx) / rx;
      const dy = (y + 0.5 - cy) / ry;
      if (dx * dx + dy * dy <= 1) mask[y * width + x] = 255;
    }
  }
  return mask;
}

function rectMask(width: number, height: number, x0: number, y0: number, x1: number, y1: number): Uint8Array {
  const mask = new Uint8Array(width * height);
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) mask[y * width + x] = 255;
  return mask;
}

/** Square (Chebyshev) dilation by `px`; used to give the edit zone a small seam allowance around a mark. */
export function dilateMask(mask: Uint8Array, width: number, height: number, px: number): Uint8Array {
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!mask[y * width + x]) continue;
      for (let yy = Math.max(0, y - px); yy <= Math.min(height - 1, y + px); yy += 1) {
        out.fill(255, yy * width + Math.max(0, x - px), yy * width + Math.min(width - 1, x + px) + 1);
      }
    }
  }
  return out;
}

/** Square (Chebyshev) erosion by `px`; the mutated segmenter answers with this. */
export function erodeMask(mask: Uint8Array, width: number, height: number, px: number): Uint8Array {
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!mask[y * width + x]) continue;
      let keep = true;
      for (let yy = y - px; keep && yy <= y + px; yy += 1) {
        for (let xx = x - px; xx <= x + px; xx += 1) {
          if (yy < 0 || yy >= height || xx < 0 || xx >= width || !mask[yy * width + xx]) { keep = false; break; }
        }
      }
      if (keep) out[y * width + x] = 255;
    }
  }
  return out;
}

function boxOf(mask: Uint8Array, width: number, height: number, padPx: number): NormRect {
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!mask[y * width + x]) continue;
      x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
    }
  }
  const norm = (value: number, size: number) => Math.max(0, Math.min(10_000, Math.round((value / size) * 10_000)));
  return {
    left: norm(x0 - padPx, width), top: norm(y0 - padPx, height),
    right: norm(x1 + 1 + padPx, width), bottom: norm(y1 + 1 + padPx, height),
  };
}

function cropRaster(raster: SynthRaster, x0: number, y0: number, width: number, height: number): SynthRaster {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    rgba.set(raster.rgba.subarray(((y0 + y) * raster.width + x0) * 4, ((y0 + y) * raster.width + x0 + width) * 4), y * width * 4);
  }
  return { width, height, rgba };
}

const SURFACE_RGB = [176, 142, 104] as const;
const MARK_RGB = [34, 40, 128] as const;
const TAG_RGB = [196, 36, 44] as const;
const MARK_NOUN = 'blue ink mark';
const TAG_NOUN = 'red tag';
const REMOVAL_GOAL = 'Remove the blue ink mark from the wooden table.';
const EDIT_ALLOWANCE_PX = 4;

/** Seeded mark placement: an ellipse well inside the frame, clear of the right-hand tag area. */
function seededMark(seed: number, width: number, height: number): Uint8Array {
  const random = synthRandom(seed ^ 0x5bd1e995);
  const cx = width * (0.28 + random() * 0.16);
  const cy = height * (0.38 + random() * 0.24);
  const rx = 18 + random() * 8;
  const ry = 10 + random() * 4;
  return ellipseMask(width, height, cx, cy, rx, ry);
}

function removalScene(id: 'removal' | 'sham', seed: number): SynthScene {
  const width = SYNTH_SCENE_WIDTH, height = SYNTH_SCENE_HEIGHT;
  const surface = texturedSurface(width, height, seed, SURFACE_RGB);
  const mark = seededMark(seed, width, height);
  const source = surface.slice();
  if (id === 'removal') paintMask(source, mark, MARK_RGB);
  const near = boxOf(mark, width, height, 10);
  return {
    id, seed, goal: REMOVAL_GOAL,
    source: { width, height, rgba: source },
    truth: { width, height, rgba: surface },
    editZone: id === 'removal' ? dilateMask(mark, width, height, EDIT_ALLOWANCE_PX) : new Uint8Array(width * height),
    protectedMask: new Uint8Array(width * height),
    truthMasks: id === 'removal' ? { [MARK_NOUN]: mark } : {},
    expectNoChange: id === 'sham',
    // The critic flags a seam once on the plain removal, so that scene also reaches the repair turn.
    plan: { remove: { noun: MARK_NOUN, near }, ...(id === 'removal' ? { reviewFlags: 1 } : {}) },
    outputOrigin: { x: 0, y: 0 },
  };
}

function protectedScene(seed: number): SynthScene {
  const width = SYNTH_SCENE_WIDTH, height = SYNTH_SCENE_HEIGHT;
  const surface = texturedSurface(width, height, seed, SURFACE_RGB);
  const random = synthRandom(seed ^ 0x27d4eb2f);
  const tagX0 = Math.round(width * (0.5 + random() * 0.06));
  const tagY0 = Math.round(height * (0.32 + random() * 0.08));
  const tag = rectMask(width, height, tagX0, tagY0, tagX0 + 64, tagY0 + 72);
  // The mark ends 3 px left of the tag: an adversarial neighbour for any ring, feather or seam allowance.
  const markRight = tagX0 - 3;
  const mark = ellipseMask(width, height, markRight - 18, tagY0 + 36, 18, 8);
  const truth = surface.slice();
  paintMask(truth, tag, TAG_RGB);
  const source = truth.slice();
  paintMask(source, mark, MARK_RGB);
  const editZone = dilateMask(mark, width, height, EDIT_ALLOWANCE_PX);
  for (let i = 0; i < editZone.length; i += 1) if (tag[i]) editZone[i] = 0;
  return {
    id: 'protected', seed,
    goal: 'Remove the blue ink mark next to the red tag. Do not touch the red tag.',
    source: { width, height, rgba: source },
    truth: { width, height, rgba: truth },
    editZone,
    protectedMask: tag,
    truthMasks: { [MARK_NOUN]: mark, [TAG_NOUN]: tag },
    expectNoChange: false,
    plan: { remove: { noun: MARK_NOUN, near: boxOf(mark, width, height, 6) }, protect: { noun: TAG_NOUN, near: boxOf(tag, width, height, 4) } },
    outputOrigin: { x: 0, y: 0 },
  };
}

/** sRGB 8-bit to linear and back, the same transfer the adjustment renderer uses. */
const srgbToLinear = (byte: number) => {
  const c = byte / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const linearToSrgb8 = (linear: number) => {
  const c = Math.max(0, Math.min(1, linear));
  return clamp8((c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055) * 255);
};

function toneScene(seed: number): SynthScene {
  const width = SYNTH_SCENE_WIDTH, height = SYNTH_SCENE_HEIGHT;
  const random = synthRandom(seed ^ 0x165667b1);
  // A dim studio shot: a darker product block on a mid backdrop, all well under clipping after one stop.
  const surface = texturedSurface(width, height, seed, [70, 64, 58]);
  const px0 = Math.round(width * (0.3 + random() * 0.05));
  const py0 = Math.round(height * (0.25 + random() * 0.05));
  paintMask(surface, rectMask(width, height, px0, py0, px0 + 150, py0 + 110), [40, 46, 58]);
  const stops = 1;
  const gain = 2 ** stops;
  const truth = surface.slice();
  for (let i = 0; i < truth.length; i += 4) {
    truth[i] = linearToSrgb8(srgbToLinear(surface[i]!) * gain);
    truth[i + 1] = linearToSrgb8(srgbToLinear(surface[i + 1]!) * gain);
    truth[i + 2] = linearToSrgb8(srgbToLinear(surface[i + 2]!) * gain);
  }
  return {
    id: 'tone', seed,
    goal: 'Brighten the whole photo by one stop.',
    source: { width, height, rgba: surface },
    truth: { width, height, rgba: truth },
    editZone: new Uint8Array(width * height).fill(255),
    protectedMask: new Uint8Array(width * height),
    truthMasks: {},
    expectNoChange: false,
    plan: { exposure: stops },
    outputOrigin: { x: 0, y: 0 },
  };
}

function removalCropScene(seed: number): SynthScene {
  const base = removalScene('removal', seed);
  const { width, height } = base.source;
  // Keep the left two thirds (it holds the mark), on whole pixels so the truth crop is exact.
  const cropWidth = 256, cropHeight = 192, x0 = 16, y0 = 32;
  const box: NormRect = {
    left: Math.round((x0 / width) * 10_000), top: Math.round((y0 / height) * 10_000),
    right: Math.round(((x0 + cropWidth) / width) * 10_000), bottom: Math.round(((y0 + cropHeight) / height) * 10_000),
  };
  return {
    ...base,
    id: 'removal-crop',
    goal: 'Remove the blue ink mark from the wooden table, then crop to the left part of the table.',
    truth: cropRaster(base.truth, x0, y0, cropWidth, cropHeight),
    plan: { remove: base.plan.remove, crop: { box, width: cropWidth, height: cropHeight } },
    outputOrigin: { x: x0, y: y0 },
  };
}

export function buildSynthScene(id: SynthSceneId, seed: number): SynthScene {
  switch (id) {
    case 'removal': return removalScene('removal', seed);
    case 'sham': return removalScene('sham', seed);
    case 'protected': return protectedScene(seed);
    case 'tone': return toneScene(seed);
    case 'removal-crop': return removalCropScene(seed);
    case 'long-shadow': return longShadowScene('long-shadow', seed);
    case 'erase-neighbour': return longShadowScene('erase-neighbour', seed);
    case 'repair': return repairScene(seed);
    case 'keep-blur': return keepScene('keep-blur', seed);
    case 'keep-sharpen': return keepScene('keep-sharpen', seed);
    case 'crop-post-blur': return cropPostBlurScene(seed);
    case 'missed-siblings': return missedSiblingsScene(seed);
  }
}

export function buildSynthScenes(seed: number, ids: readonly SynthSceneId[] = SYNTH_SCENE_IDS): readonly SynthScene[] {
  return ids.map(id => buildSynthScene(id, seed));
}

// ── Stage scenes ────────────────────────────────────────────────────────────

const CABLE_NOUN = 'white cable';
const BOWL_NOUN = 'ceramic bowl';
const CABLE_RGB = [236, 234, 228] as const;
const BOWL_RGB = [222, 220, 214] as const;

/**
 * A thin upright white cable under a low light from the right: its cast shadow runs `length` px to its left (the last
 * 6 px fading out). The segmenter answers the cable alone, so a local fill leaves the shadow, which the pass-1 witness
 * reads as a cast-shadow defect. The truth is the bare table; the scripted provider removes cable and shadow.
 */
function longShadowScene(id: 'long-shadow' | 'erase-neighbour', seed: number): SynthScene {
  const width = SYNTH_SCENE_WIDTH, height = SYNTH_SCENE_HEIGHT;
  const surface = texturedSurface(width, height, seed, SURFACE_RGB);
  const random = synthRandom(seed ^ 0x7f4a7c15);
  const cx = Math.round(width * (0.5 + random() * 0.06)), top = 56, bottom = 200, radius = 4, length = 24, penumbra = 6;
  const cable = rectMask(width, height, cx - radius, top, cx + radius + 1, bottom);
  const shadow = new Uint8Array(width * height);
  const source = surface.slice();
  for (let y = top + 6; y < bottom; y += 1) {
    for (let x = cx - radius - length; x < cx - radius; x += 1) {
      const behind = cx - radius - x;
      const fade = Math.max(0, Math.min(1, (behind - (length - penumbra)) / penumbra));
      const ratio = 0.58 + 0.42 * fade;
      const o = (y * width + x) * 4;
      for (let c = 0; c < 3; c += 1) source[o + c] = clamp8(surface[o + c]! * ratio);
      if (ratio < 0.97) shadow[y * width + x] = 255;
    }
  }
  paintMask(source, cable, CABLE_RGB);
  const truth = surface.slice();
  let bowl: Uint8Array = new Uint8Array(width * height);
  if (id === 'erase-neighbour') {
    // A bowl 10 px right of the cable, inside any crop window the provider sees: a kept neighbour.
    bowl = ellipseMask(width, height, cx + radius + 10 + 26, (top + bottom) / 2, 26, 20);
    paintMask(source, bowl, BOWL_RGB);
    paintMask(truth, bowl, BOWL_RGB);
  }
  const zone = new Uint8Array(width * height);
  for (let i = 0; i < zone.length; i += 1) if (cable[i] || shadow[i]) zone[i] = 255;
  const editZone = dilateMask(zone, width, height, EDIT_ALLOWANCE_PX);
  for (let i = 0; i < editZone.length; i += 1) if (bowl[i]) editZone[i] = 0;
  return {
    id, seed,
    goal: id === 'erase-neighbour'
      ? 'Remove the white cable and its shadow from the wooden table. Keep the ceramic bowl.'
      : 'Remove the white cable and its shadow from the wooden table.',
    source: { width, height, rgba: source },
    truth: { width, height, rgba: truth },
    editZone,
    protectedMask: bowl,
    truthMasks: { [CABLE_NOUN]: cable, ...(id === 'erase-neighbour' ? { [BOWL_NOUN]: bowl } : {}) },
    expectNoChange: false,
    plan: {
      remove: { noun: CABLE_NOUN, near: boxOf(cable, width, height, 6) },
      ...(id === 'erase-neighbour' ? { protect: { noun: BOWL_NOUN, near: boxOf(bowl, width, height, 4) } } : {}),
    },
    outputOrigin: { x: 0, y: 0 },
    paid: {
      targetNoun: 'cable',
      reply: id === 'erase-neighbour' ? 'erase-neighbour' : 'clean',
      // The erasing reply paints the bare table over the bowl too.
      replyTruth: { width, height, rgba: id === 'erase-neighbour' ? surface : truth },
      shadowMask: shadow,
    },
  };
}

/** The plain removal with a planted flaw: the critic reports a seam with a box on the mark once, so one repair runs. */
function repairScene(seed: number): SynthScene {
  const base = removalScene('removal', seed);
  return { ...base, id: 'repair', plan: { ...base.plan, reviewFlags: 1, reviewBox: base.plan.remove!.near } };
}

/** 2x box downsample (the working grid of a 2x native scene). */
function halve(raster: SynthRaster): SynthRaster {
  const width = raster.width / 2, height = raster.height / 2;
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      for (let c = 0; c < 4; c += 1) {
        const at = (yy: number, xx: number) => raster.rgba[(yy * raster.width + xx) * 4 + c]!;
        rgba[(y * width + x) * 4 + c] = Math.round((at(2 * y, 2 * x) + at(2 * y, 2 * x + 1) + at(2 * y + 1, 2 * x) + at(2 * y + 1, 2 * x + 1)) / 4);
      }
    }
  }
  return { width, height, rgba };
}

/** The native card: a vertical step edge (dark left, light right) over fine texture, twice the working size. */
function nativeEdgeCard(seed: number): SynthRaster {
  const width = SYNTH_SCENE_WIDTH * 2, height = SYNTH_SCENE_HEIGHT * 2;
  const rgba = texturedSurface(width, height, seed, [60, 58, 54]);
  const random = synthRandom(seed ^ 0x2545f491);
  const edge = Math.round(width * (0.45 + random() * 0.1)) & ~1;
  for (let y = 0; y < height; y += 1) {
    for (let x = edge; x < width; x += 1) {
      const o = (y * width + x) * 4;
      for (let c = 0; c < 3; c += 1) rgba[o + c] = clamp8(rgba[o + c]! + 140);
    }
  }
  return { width, height, rgba };
}

const applyWhole = (raster: SynthRaster, node: AdjustmentNodeValue): SynthRaster => {
  const out = applyAdjustmentNodeToRaster({ width: raster.width, height: raster.height, data: raster.rgba },
    { x: 0, y: 0, width: raster.width, height: raster.height }, null, node);
  return { width: out.width, height: out.height, rgba: out.data };
};

/**
 * A 2x native scene with one whole-photo spatial adjust, taken through Keep. The truth is the adjust applied on the
 * native photo and box-downsampled to the working grid (what the kept result looks like at working size).
 */
function keepScene(id: 'keep-blur' | 'keep-sharpen', seed: number): SynthScene {
  const native = nativeEdgeCard(seed);
  const node: AdjustmentNodeValue = id === 'keep-blur'
    ? { type: 'gaussian-blur', params: { stdDevX: 6, stdDevY: 6 } }
    : { type: 'sharpen', params: { stdDev: 3, scale: 1 } };
  const source = halve(native);
  return {
    id, seed,
    goal: id === 'keep-blur' ? 'Soften the whole photo with a gentle blur.' : 'Sharpen the whole photo a little.',
    source,
    truth: halve(applyWhole(native, node)),
    editZone: new Uint8Array(source.width * source.height).fill(255),
    protectedMask: new Uint8Array(source.width * source.height),
    truthMasks: {},
    expectNoChange: false,
    plan: { spatial: node },
    outputOrigin: { x: 0, y: 0 },
    native,
  };
}

/** The `tl10-sectionscale` case: a crop, then a post blur, on a 2x native scene. */
function cropPostBlurScene(seed: number): SynthScene {
  const native = nativeEdgeCard(seed);
  const source = halve(native);
  const { width, height } = source;
  const cropWidth = 256, cropHeight = 192, x0 = 64, y0 = 32;
  const node: AdjustmentNodeValue = { type: 'gaussian-blur', params: { stdDevX: 6, stdDevY: 6 } };
  const nativeCrop = cropRaster(native, x0 * 2, y0 * 2, cropWidth * 2, cropHeight * 2);
  return {
    id: 'crop-post-blur', seed,
    goal: 'Crop to the middle of the card, then soften it with a gentle blur.',
    source,
    // The crop is asked at its native size, so the output grid is twice the working one.
    truth: applyWhole(nativeCrop, node),
    editZone: new Uint8Array(width * height).fill(255),
    protectedMask: new Uint8Array(width * height),
    truthMasks: {},
    expectNoChange: false,
    plan: {
      crop: {
        box: {
          left: Math.round((x0 / width) * 10_000), top: Math.round((y0 / height) * 10_000),
          right: Math.round(((x0 + cropWidth) / width) * 10_000), bottom: Math.round(((y0 + cropHeight) / height) * 10_000),
        },
        width: cropWidth * 2, height: cropHeight * 2,
      },
      postSpatial: node,
    },
    outputOrigin: { x: x0, y: y0 },
    outputScale: 2,
    native,
  };
}

// ── Witness scenes ──────────────────────────────────────────────────────────

/** Not a scattered-defect noun (crumbs, dust, specks...): those are found by the engine's own speck detector, not the segmenter. */
const DROP_NOUN = 'paint drops';
const DROP_RGB = [238, 226, 200] as const;
/** Drops the scene holds and how many of them the segmenter answers; the rest stay in any honest draft. */
export const SYNTH_DROP_COUNT = 12;
export const SYNTH_DROPS_FOUND = 8;

/** Source-grid masks (0/255) of the drops the segmenter leaves out, one per drop, in placement order. */
export function synthMissedDropMasks(seed: number): readonly Uint8Array[] {
  return dropMasks(seed).slice(SYNTH_DROPS_FOUND);
}

/** Seeded drops on a jittered 4 x 3 lattice left of the tag, so found and missed drops interleave. */
function dropMasks(seed: number): Uint8Array[] {
  const width = SYNTH_SCENE_WIDTH, height = SYNTH_SCENE_HEIGHT;
  const random = synthRandom(seed ^ 0x9e3779b9);
  const cells = Array.from({ length: SYNTH_DROP_COUNT }, (_, k) => k);
  // Fisher-Yates, so which lattice cells the segmenter misses changes with the seed.
  for (let k = cells.length - 1; k > 0; k -= 1) {
    const j = Math.floor(random() * (k + 1));
    [cells[k], cells[j]] = [cells[j]!, cells[k]!];
  }
  return cells.map(cell => {
    const cx = 44 + (cell % 4) * 52 + (random() - 0.5) * 16;
    const cy = 56 + Math.floor(cell / 4) * 64 + (random() - 0.5) * 20;
    return ellipseMask(width, height, cx, cy, 3.5 + random() * 2, 3 + random() * 1.5);
  });
}

function missedSiblingsScene(seed: number): SynthScene {
  const width = SYNTH_SCENE_WIDTH, height = SYNTH_SCENE_HEIGHT;
  const surface = texturedSurface(width, height, seed, SURFACE_RGB);
  const tag = rectMask(width, height, 276, 84, 340, 172);
  // A drop-coloured rivet on the kept tag: the adversarial neighbour for any "more of the same" search.
  const rivet = ellipseMask(width, height, 308, 128, 4.5, 4);
  const truth = surface.slice();
  paintMask(truth, tag, TAG_RGB);
  paintMask(truth, rivet, DROP_RGB);
  const drops = dropMasks(seed);
  const all = new Uint8Array(width * height), found = new Uint8Array(width * height);
  drops.forEach((mask, k) => {
    for (let i = 0; i < mask.length; i += 1) {
      if (!mask[i]) continue;
      all[i] = 255;
      if (k < SYNTH_DROPS_FOUND) found[i] = 255;
    }
  });
  const source = truth.slice();
  paintMask(source, all, DROP_RGB);
  return {
    id: 'missed-siblings', seed,
    goal: 'Remove the paint drops from the wooden table. Do not touch the red tag.',
    source: { width, height, rgba: source },
    truth: { width, height, rgba: truth },
    editZone: dilateMask(all, width, height, EDIT_ALLOWANCE_PX),
    protectedMask: tag,
    truthMasks: { [DROP_NOUN]: found, [TAG_NOUN]: tag },
    expectNoChange: false,
    plan: { remove: { noun: DROP_NOUN, near: boxOf(all, width, height, 8) }, protect: { noun: TAG_NOUN, near: boxOf(tag, width, height, 4) } },
    outputOrigin: { x: 0, y: 0 },
  };
}
