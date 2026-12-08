/**
 * Procedural scenes with exact truth for the whole-engine synthetic suite (`synthEngineEval.ts`).
 *
 * Every scene is a pure function of its seed: no photo, no file read. A scene carries the source pixels, the exact
 * truth result, the masks the stub segmenter answers with (by query noun), the zone the edit may write, the pixels
 * that must never move, the goal text, and the hints the scripted planner turns into its replies.
 */
import type { NormRect } from '@/lib/automation/generalImage/layerProgramTypes';

export const SYNTH_SCENE_IDS = ['removal', 'sham', 'protected', 'tone', 'removal-crop'] as const;
export type SynthSceneId = typeof SYNTH_SCENE_IDS[number];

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
  }
}

export function buildSynthScenes(seed: number, ids: readonly SynthSceneId[] = SYNTH_SCENE_IDS): readonly SynthScene[] {
  return ids.map(id => buildSynthScene(id, seed));
}
