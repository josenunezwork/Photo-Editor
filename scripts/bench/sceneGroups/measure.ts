// Hand-run (in no gate): npx vite-node scripts/bench/sceneGroups/measure.ts [--seeds tune|score] [--label <name>]
// Scores photoSceneClass across 240 original synthetic scenes (60 per backdrop class) plus 60 plain-with-soft-light
// scenes at native photo-prep size. Uses only scenes generated in code (scripts/laneCheck/photoScenes.mjs); writes
// numbers only to .tmp/bench/sceneGroups/<label>.json without replacing an existing file.
import { createHash } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PhotoSceneBackdrop } from '@/lib/automation/project/context/contextTypes';
import { photoSceneClass } from '@/lib/automation/project/context/photoSceneClass';
import { drawScene, LIN, REFUSED, SCENE_NAMES, toSrgb } from '../../laneCheck/photoScenes.mjs';

export const CLASSES: readonly PhotoSceneBackdrop[] = ['plain-light', 'plain-dark', 'plain-colour', 'textured'];
export const PER_CLASS = 60;
export const PASS_BAR_PER_CLASS = 57;
export const SCENE_SCALE = 2; // 1024x1024 native frame; prepareProjectMethodItem passes source.rgba at full native size.
export const SOFT_LIGHT_FALLOFF = 0.10;
export const SOFT_LIGHT_VIGNETTE = 0.08;

export type SeedSplit = 'tune' | 'score';
export type BenchRow = PhotoSceneBackdrop | 'soft-light';

export interface SceneTruth {
  readonly w: number;
  readonly h: number;
  readonly cover: Float32Array;
  readonly fg: Float32Array;
  readonly light: Float32Array;
}

export type Rgb = readonly [number, number, number];
export type BackdropFn = (x: number, y: number, w: number, h: number) => Rgb;

export type BackdropParams =
  | { readonly kind: 'plain'; readonly base: Rgb; readonly falloff: number }
  | { readonly kind: 'soft-light'; readonly base: Rgb; readonly falloff: number; readonly vignette: number }
  | {
      readonly kind: 'wood-stripes';
      readonly variant: number;
      readonly angle: number;
      readonly period: number;
      readonly contrast: number;
      readonly base: Rgb;
      readonly seed: number;
    }
  | {
      readonly kind: 'coarse-noise';
      readonly variant: number;
      readonly cell: number;
      readonly amp: number;
      readonly base: Rgb;
      readonly seedA: number;
      readonly seedB: number;
    }
  | {
      readonly kind: 'wall-floor-split';
      readonly variant: number;
      readonly horizonFrac: number;
      readonly tilt: number;
      readonly wallTop: Rgb;
      readonly wallBot: Rgb;
      readonly floorTop: Rgb;
      readonly floorBot: Rgb;
      readonly sideGrad: number;
    };

export interface CaseSpec {
  readonly id: string;
  readonly row: BenchRow;
  readonly trueClass: PhotoSceneBackdrop;
  readonly substyle: string;
  readonly sceneName: string;
  readonly seed: number;
  readonly params: BackdropParams;
  readonly backdrop: BackdropFn;
}

export interface SceneGroupsBenchResult {
  readonly seedSplit: SeedSplit;
  readonly total: number;
  readonly totalRight: number;
  readonly pass: boolean;
  readonly matrix: Record<PhotoSceneBackdrop, Record<PhotoSceneBackdrop | 'null', number>>;
  readonly softLightRow: Record<PhotoSceneBackdrop | 'null', number>;
  readonly softLightRight: number;
  readonly perClass: Record<BenchRow, { readonly total: number; readonly right: number; readonly rate: number; readonly pass: boolean }>;
  readonly bySubstyle: Record<string, { readonly total: number; readonly right: number; readonly answered: Record<string, number> }>;
  readonly summaryLine: string;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp8(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
}

/** Deterministic integer hash in [0, 1) for spatial textures. */
function hash2(x: number, y: number, seed: number): number {
  let h = Math.imul(x * 374761393 + y * 668265263 + seed * 1442695041, 1274126177) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth 2D value noise at block size `cell` pixels. */
function valueNoise(x: number, y: number, cell: number, seed: number): number {
  const gx = x / cell;
  const gy = y / cell;
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const tx = gx - x0;
  const ty = gy - y0;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  const v00 = hash2(x0, y0, seed);
  const v10 = hash2(x0 + 1, y0, seed);
  const v01 = hash2(x0, y0 + 1, seed);
  const v11 = hash2(x0 + 1, y0 + 1, seed);
  return (v00 * (1 - sx) + v10 * sx) * (1 - sy) + (v01 * (1 - sx) + v11 * sx) * sy;
}

export function backdropFromParams(params: BackdropParams): BackdropFn {
  switch (params.kind) {
    case 'plain': {
      const { base, falloff } = params;
      return (_x, y, _w, h) => {
        const k = 1 - falloff * (y / h);
        return [clamp8(base[0] * k), clamp8(base[1] * k), clamp8(base[2] * k)];
      };
    }
    case 'soft-light': {
      // Smooth top-to-bottom fall-off plus radial corner vignette (0 at centre, `vignette` at the four corners).
      const { base, falloff, vignette } = params;
      return (x, y, w, h) => {
        const nx = (x / w - 0.5) * 2;
        const ny = (y / h - 0.5) * 2;
        const cornerShare = (nx * nx + ny * ny) * 0.5;
        const k = (1 - falloff * (y / h)) * (1 - vignette * cornerShare);
        return [clamp8(base[0] * k), clamp8(base[1] * k), clamp8(base[2] * k)];
      };
    }
    case 'wood-stripes': {
      const { variant, angle, period, contrast, base, seed } = params;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      return (x, y) => {
        const u = x * cos + y * sin;
        const v = -x * sin + y * cos;
        const stripe = Math.sin((u / period) * Math.PI * 2) * 0.55
          + Math.sin((u / (period * 0.37)) * Math.PI * 2 + variant) * 0.25;
        const grain = (valueNoise(u * 2, v * 0.2, 8, seed) - 0.5) * 0.7;
        const delta = (stripe + grain) * contrast;
        return [clamp8(base[0] + delta), clamp8(base[1] + delta * 0.78), clamp8(base[2] + delta * 0.55)];
      };
    }
    case 'coarse-noise': {
      const { cell, amp, base, seedA, seedB } = params;
      return (x, y) => {
        const coarse = valueNoise(x, y, cell, seedA) - 0.5;
        const fine = hash2(x >> 1, y >> 1, seedB) - 0.5;
        const delta = coarse * amp + fine * (amp * 0.45);
        return [clamp8(base[0] + delta), clamp8(base[1] + delta * 0.95), clamp8(base[2] + delta * 0.9)];
      };
    }
    case 'wall-floor-split': {
      const { horizonFrac, tilt, wallTop, wallBot, floorTop, floorBot, sideGrad } = params;
      return (x, y, w, h) => {
        const seamY = horizonFrac * h + (x - w * 0.5) * tilt;
        const xShift = ((x / w) - 0.5) * sideGrad;
        if (y < seamY) {
          const t = Math.max(0, Math.min(1, y / Math.max(1, seamY)));
          return [
            clamp8(wallTop[0] * (1 - t) + wallBot[0] * t + xShift),
            clamp8(wallTop[1] * (1 - t) + wallBot[1] * t + xShift),
            clamp8(wallTop[2] * (1 - t) + wallBot[2] * t + xShift),
          ];
        }
        const t = Math.max(0, Math.min(1, (y - seamY) / Math.max(1, h - seamY)));
        return [
          clamp8(floorTop[0] * (1 - t) + floorBot[0] * t + xShift),
          clamp8(floorTop[1] * (1 - t) + floorBot[1] * t + xShift),
          clamp8(floorTop[2] * (1 - t) + floorBot[2] * t + xShift),
        ];
      };
    }
  }
}

function woodStripesParams(variant: number, seedSplit: SeedSplit): Extract<BackdropParams, { kind: 'wood-stripes' }> {
  if (seedSplit === 'score') {
    const angles = [0, Math.PI / 2, Math.PI / 6, Math.PI / 3, 0, Math.PI / 2];
    return {
      kind: 'wood-stripes',
      variant,
      angle: angles[variant % angles.length]!,
      period: 24 + (variant % 5) * 10,
      contrast: 32 + (variant % 4) * 10,
      base: [148 + (variant % 3) * 16, 104 + (variant % 3) * 12, 68 + (variant % 3) * 8],
      seed: 101 + variant * 17,
    };
  }
  const angles = [Math.PI / 2, 0, Math.PI / 4, Math.PI / 3, Math.PI / 2, 0];
  return {
    kind: 'wood-stripes',
    variant: variant + 100,
    angle: angles[variant % angles.length]!,
    period: 20 + ((variant + 2) % 5) * 11,
    contrast: 30 + ((variant + 1) % 4) * 10,
    base: [140 + ((variant + 1) % 3) * 15, 98 + ((variant + 1) % 3) * 11, 64 + ((variant + 1) % 3) * 7],
    seed: 10101 + variant * 19,
  };
}

function coarseNoiseParams(variant: number, seedSplit: SeedSplit): Extract<BackdropParams, { kind: 'coarse-noise' }> {
  const palette: readonly Rgb[] = [
    [136, 128, 118],
    [110, 116, 122],
    [164, 146, 126],
    [94, 102, 92],
  ];
  if (seedSplit === 'score') {
    return {
      kind: 'coarse-noise',
      variant,
      cell: 6 + (variant % 5) * 3,
      amp: 55 + (variant % 4) * 14,
      base: palette[variant % palette.length]!,
      seedA: 503 + variant * 31,
      seedB: 907 + variant * 29,
    };
  }
  return {
    kind: 'coarse-noise',
    variant: variant + 100,
    cell: 7 + ((variant + 1) % 5) * 3,
    amp: 52 + ((variant + 2) % 4) * 13,
    base: palette[(variant + 1) % palette.length]!,
    seedA: 20503 + variant * 37,
    seedB: 30907 + variant * 41,
  };
}

function wallFloorSplitParams(variant: number, seedSplit: SeedSplit): Extract<BackdropParams, { kind: 'wall-floor-split' }> {
  if (seedSplit === 'score') {
    return {
      kind: 'wall-floor-split',
      variant,
      horizonFrac: 0.60 + (variant % 5) * 0.04,
      tilt: ((variant % 5) - 2) * 0.025,
      wallTop: [212 + (variant % 3) * 10, 214 + (variant % 3) * 8, 218 + (variant % 3) * 6],
      wallBot: [170 + (variant % 3) * 8, 174 + (variant % 3) * 8, 180 + (variant % 3) * 6],
      floorTop: [132 + (variant % 4) * 8, 106 + (variant % 4) * 6, 82 + (variant % 4) * 5],
      floorBot: [94 + (variant % 4) * 6, 74 + (variant % 4) * 5, 56 + (variant % 4) * 4],
      sideGrad: ((variant % 3) - 1) * 18,
    };
  }
  const v = variant + 1;
  return {
    kind: 'wall-floor-split',
    variant: variant + 100,
    horizonFrac: 0.56 + (v % 5) * 0.05,
    tilt: (((variant + 2) % 5) - 2) * 0.03,
    wallTop: [206 + (v % 3) * 10, 210 + (v % 3) * 8, 214 + (v % 3) * 6],
    wallBot: [166 + (v % 3) * 8, 170 + (v % 3) * 8, 176 + (v % 3) * 6],
    floorTop: [126 + (v % 4) * 8, 102 + (v % 4) * 6, 78 + (v % 4) * 5],
    floorBot: [90 + (v % 4) * 6, 70 + (v % 4) * 5, 54 + (v % 4) * 4],
    sideGrad: (((variant + 1) % 3) - 1) * 20,
  };
}

function renderSeedAt(idx: number, seedSplit: SeedSplit): number {
  return seedSplit === 'score' ? 7001 + idx * 97 : 100003 + idx * 101;
}

/** Builds the 240 original cases plus the 60 soft-light cases for `seedSplit`. Score's first 240 stay byte-identical. */
export function buildCases(seedSplit: SeedSplit = 'score'): CaseSpec[] {
  const cases: CaseSpec[] = [];
  const sceneShift = seedSplit === 'score' ? 0 : 3;
  const sceneAt = (i: number) => SCENE_NAMES[(i + sceneShift) % SCENE_NAMES.length]!;
  const push = (
    id: string,
    row: BenchRow,
    trueClass: PhotoSceneBackdrop,
    substyle: string,
    sceneName: string,
    params: BackdropParams,
  ) => {
    const seed = renderSeedAt(cases.length, seedSplit);
    cases.push({ id, row, trueClass, substyle, sceneName, seed, params, backdrop: backdropFromParams(params) });
  };
  const tuneDelta = seedSplit === 'score' ? 0 : 1;

  // 1. plain-light: 20 near-white, 20 cream, 20 light grey.
  for (let i = 0; i < 20; i += 1) {
    const v = 244 + (i % 6) * 2 - tuneDelta * 2;
    push(`plain-light/near-white/${i}`, 'plain-light', 'plain-light', 'near-white', sceneAt(i),
      { kind: 'plain', base: [v, v, v], falloff: 0.03 + (i % 4) * 0.01 });
  }
  for (let i = 0; i < 20; i += 1) {
    const d = (i % 5) * 3 + tuneDelta * 2;
    push(`plain-light/cream/${i}`, 'plain-light', 'plain-light', 'cream', sceneAt(i + 5),
      { kind: 'plain', base: [236 - d, 228 - d, 214 - d], falloff: 0.04 + (i % 3) * 0.015 });
  }
  for (let i = 0; i < 20; i += 1) {
    const v = 180 + (i % 6) * 6 + tuneDelta * 2;
    push(`plain-light/light-grey/${i}`, 'plain-light', 'plain-light', 'light-grey', sceneAt(i + 10),
      { kind: 'plain', base: [v, v + 1, v + 3], falloff: 0.04 + (i % 4) * 0.01 });
  }

  // 2. plain-dark: 30 charcoal, 30 near-black.
  for (let i = 0; i < 30; i += 1) {
    const v = 42 + (i % 6) * 6 + tuneDelta * 2;
    push(`plain-dark/charcoal/${i}`, 'plain-dark', 'plain-dark', 'charcoal', sceneAt(i),
      { kind: 'plain', base: [v, v + 1, v + 3], falloff: 0.05 + (i % 4) * 0.015 });
  }
  for (let i = 0; i < 30; i += 1) {
    const v = 10 + (i % 6) * 3 + tuneDelta;
    push(`plain-dark/near-black/${i}`, 'plain-dark', 'plain-dark', 'near-black', sceneAt(i + 7),
      { kind: 'plain', base: [v, v, v + 2], falloff: 0.04 + (i % 3) * 0.01 });
  }

  // 3. plain-colour: 20 each of three saturated colours (terracotta red, cobalt blue, studio green).
  for (let i = 0; i < 20; i += 1) {
    const shift = (i % 5) * 6 + tuneDelta * 2;
    push(`plain-colour/red/${i}`, 'plain-colour', 'plain-colour', 'saturated-red', sceneAt(i),
      { kind: 'plain', base: [206 - shift, 68 + (shift >> 1), 60 + (shift >> 1)], falloff: 0.04 + (i % 3) * 0.015 });
  }
  for (let i = 0; i < 20; i += 1) {
    const shift = (i % 5) * 6 + tuneDelta * 2;
    push(`plain-colour/blue/${i}`, 'plain-colour', 'plain-colour', 'saturated-blue', sceneAt(i + 5),
      { kind: 'plain', base: [52 + (shift >> 1), 108 + (shift >> 1), 202 - shift], falloff: 0.04 + (i % 3) * 0.015 });
  }
  for (let i = 0; i < 20; i += 1) {
    const shift = (i % 5) * 6 + tuneDelta * 2;
    push(`plain-colour/green/${i}`, 'plain-colour', 'plain-colour', 'saturated-green', sceneAt(i + 10),
      { kind: 'plain', base: [50 + (shift >> 1), 156 - shift, 84 + (shift >> 1)], falloff: 0.04 + (i % 3) * 0.015 });
  }

  // 4. textured: 20 wood stripes, 20 coarse noise, 20 wall-and-floor split with gradient.
  for (let i = 0; i < 20; i += 1) {
    push(`textured/wood-stripes/${i}`, 'textured', 'textured', 'wood-stripes', sceneAt(i),
      woodStripesParams(i, seedSplit));
  }
  for (let i = 0; i < 20; i += 1) {
    push(`textured/coarse-noise/${i}`, 'textured', 'textured', 'coarse-noise', sceneAt(i + 5),
      coarseNoiseParams(i, seedSplit));
  }
  for (let i = 0; i < 20; i += 1) {
    push(`textured/wall-floor-split/${i}`, 'textured', 'textured', 'wall-floor-split', sceneAt(i + 10),
      wallFloorSplitParams(i, seedSplit));
  }

  // 5. plain with soft light: 60 cases (20 per plain class), 10% top-to-bottom luma fall-off + 8% corner vignette.
  const plainSources = [
    // 20 plain-light: 7 near-white, 7 cream, 6 light-grey
    ...cases.slice(0, 7),
    ...cases.slice(20, 27),
    ...cases.slice(40, 46),
    // 20 plain-dark: 10 charcoal, 10 near-black
    ...cases.slice(60, 70),
    ...cases.slice(90, 100),
    // 20 plain-colour: 7 red, 7 blue, 6 green
    ...cases.slice(120, 127),
    ...cases.slice(140, 147),
    ...cases.slice(160, 166),
  ];
  plainSources.forEach((src, i) => {
    const base = (src.params as Extract<BackdropParams, { kind: 'plain' }>).base;
    push(
      `soft-light/${src.trueClass}/${src.substyle}/${i}`,
      'soft-light',
      src.trueClass,
      `soft-light-${src.trueClass}`,
      sceneAt(i + 2),
      { kind: 'soft-light', base, falloff: SOFT_LIGHT_FALLOFF, vignette: SOFT_LIGHT_VIGNETTE },
    );
  });

  return cases;
}

/** Deterministic SHA-256 over the serialisable parameters of a case list (used to pin the 240 original score cases). */
export function hashCaseListParams(cases: readonly CaseSpec[]): string {
  const payload = cases.map(({ id, trueClass, substyle, sceneName, seed, params }) => ({
    id, trueClass, substyle, sceneName, seed, params,
  }));
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

/** Collects every render and procedural texture seed used by `cases` so tune/score disjointness can be checked. */
export function collectCaseSeeds(cases: readonly CaseSpec[]): Set<number> {
  const seeds = new Set<number>();
  for (const c of cases) {
    seeds.add(c.seed);
    if (c.params.kind === 'wood-stripes') seeds.add(c.params.seed);
    if (c.params.kind === 'coarse-noise') {
      seeds.add(c.params.seedA);
      seeds.add(c.params.seedB);
    }
  }
  return seeds;
}

/** Composites one scene's true linear foreground and cover over an arbitrary backdrop with slight camera grain. */
export function renderOverBackdrop(truth: SceneTruth, backdrop: BackdropFn, seed: number): Uint8Array {
  const { w, h, cover, fg, light } = truth;
  const rgba = new Uint8Array(w * h * 4);
  const rand = mulberry32(seed);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      const bg = backdrop(x, y, w, h);
      const grain = (rand() - 0.5) * 3;
      const bgShare = (1 - cover[i]!) * light[i]!;
      const p = i * 4;
      rgba[p] = clamp8(toSrgb(fg[i * 3]! + bgShare * LIN[bg[0]]!) + grain);
      rgba[p + 1] = clamp8(toSrgb(fg[i * 3 + 1]! + bgShare * LIN[bg[1]]!) + grain);
      rgba[p + 2] = clamp8(toSrgb(fg[i * 3 + 2]! + bgShare * LIN[bg[2]]!) + grain);
      rgba[p + 3] = 255;
    }
  }
  return rgba;
}

export function formatSummaryLine(counts: {
  readonly plainLight: number;
  readonly plainDark: number;
  readonly plainColour: number;
  readonly textured: number;
  readonly softLight: number;
  readonly woodStripes: number;
  readonly coarseNoise: number;
  readonly wallFloor: number;
}): string {
  return `sceneGroups plainLight ${counts.plainLight}/60 plainDark ${counts.plainDark}/60 plainColour ${counts.plainColour}/60 textured ${counts.textured}/60 softLight ${counts.softLight}/60 woodStripes ${counts.woodStripes}/20 coarseNoise ${counts.coarseNoise}/20 wallFloor ${counts.wallFloor}/20`;
}

export function parseCliArgs(argv: readonly string[]): { readonly label: string; readonly seedSplit: SeedSplit } {
  let label: string | undefined;
  let seedSplit: SeedSplit = 'score';
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--label') {
      label = argv[i + 1];
      i += 1;
    } else if (arg === '--seeds') {
      const next = argv[i + 1];
      if (next !== 'tune' && next !== 'score') {
        throw new Error(`measure.ts: invalid --seeds "${next ?? ''}" (expected tune or score)`);
      }
      seedSplit = next;
      i += 1;
    } else if (!arg.startsWith('--') && label === undefined) {
      label = arg;
    }
  }
  const finalLabel = label ?? `run-${seedSplit}`;
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(finalLabel) || finalLabel.includes('..') || REFUSED.test(finalLabel)) {
    throw new Error(`measure.ts: invalid label "${finalLabel}" (use letters, digits, dot, dash, underscore; no held-out names)`);
  }
  return { label: finalLabel, seedSplit };
}

function writeReceiptAtomic(outFile: string, payload: unknown): void {
  const resolved = resolve(outFile);
  if (REFUSED.test(outFile) || REFUSED.test(resolved)) {
    throw new Error(`measure.ts: refusing held-out output path "${outFile}"`);
  }
  if (existsSync(outFile)) {
    throw new Error(`measure.ts: ${outFile} already exists; use a new label or remove it first`);
  }
  mkdirSync(join(outFile, '..'), { recursive: true });
  const tmpFile = `${outFile}.${process.pid}.tmp`;
  writeFileSync(tmpFile, `${JSON.stringify(payload, null, 2)}\n`, { flag: 'wx' });
  try { linkSync(tmpFile, outFile); } finally { unlinkSync(tmpFile); }
}

export function buildSceneCache(scale = SCENE_SCALE): Map<string, SceneTruth> {
  const sceneCache = new Map<string, SceneTruth>();
  for (const name of SCENE_NAMES) {
    const drawn = drawScene(name, 'white', scale);
    sceneCache.set(name, { w: drawn.w, h: drawn.h, ...drawn.truth });
  }
  return sceneCache;
}

export function runSceneGroupsBench(options: {
  readonly seedSplit: SeedSplit;
  readonly sceneCache?: Map<string, SceneTruth>;
  readonly scale?: number;
}): SceneGroupsBenchResult {
  const sceneCache = options.sceneCache ?? buildSceneCache(options.scale ?? SCENE_SCALE);
  const cases = buildCases(options.seedSplit);
  const emptyCounts = (): Record<PhotoSceneBackdrop | 'null', number> => ({
    'plain-light': 0, 'plain-dark': 0, 'plain-colour': 0, textured: 0, null: 0,
  });
  const matrix: Record<PhotoSceneBackdrop, Record<PhotoSceneBackdrop | 'null', number>> = {
    'plain-light': emptyCounts(),
    'plain-dark': emptyCounts(),
    'plain-colour': emptyCounts(),
    textured: emptyCounts(),
  };
  const softLightRow = emptyCounts();
  let softLightRight = 0;
  const bySubstyle: Record<string, { total: number; right: number; answered: Record<string, number> }> = {};

  for (const spec of cases) {
    const truth = sceneCache.get(spec.sceneName)!;
    const rgba = renderOverBackdrop(truth, spec.backdrop, spec.seed);
    const result = photoSceneClass(rgba, truth.w, truth.h);
    const answered = result?.backdrop ?? 'null';
    if (spec.row === 'soft-light') {
      softLightRow[answered] += 1;
      if (answered === spec.trueClass) softLightRight += 1;
    } else {
      matrix[spec.row][answered] += 1;
    }
    const subKey = spec.row === 'soft-light' ? `soft-light/${spec.trueClass}` : `${spec.trueClass}/${spec.substyle}`;
    const sub = bySubstyle[subKey] ??= { total: 0, right: 0, answered: {} };
    sub.total += 1;
    if (answered === spec.trueClass) sub.right += 1;
    sub.answered[answered] = (sub.answered[answered] ?? 0) + 1;
  }

  const perClass = {
    'plain-light': {
      total: PER_CLASS,
      right: matrix['plain-light']['plain-light'],
      rate: Number((matrix['plain-light']['plain-light'] / PER_CLASS).toFixed(4)),
      pass: matrix['plain-light']['plain-light'] >= PASS_BAR_PER_CLASS,
    },
    'plain-dark': {
      total: PER_CLASS,
      right: matrix['plain-dark']['plain-dark'],
      rate: Number((matrix['plain-dark']['plain-dark'] / PER_CLASS).toFixed(4)),
      pass: matrix['plain-dark']['plain-dark'] >= PASS_BAR_PER_CLASS,
    },
    'plain-colour': {
      total: PER_CLASS,
      right: matrix['plain-colour']['plain-colour'],
      rate: Number((matrix['plain-colour']['plain-colour'] / PER_CLASS).toFixed(4)),
      pass: matrix['plain-colour']['plain-colour'] >= PASS_BAR_PER_CLASS,
    },
    textured: {
      total: PER_CLASS,
      right: matrix.textured.textured,
      rate: Number((matrix.textured.textured / PER_CLASS).toFixed(4)),
      pass: matrix.textured.textured >= PASS_BAR_PER_CLASS,
    },
    'soft-light': {
      total: PER_CLASS,
      right: softLightRight,
      rate: Number((softLightRight / PER_CLASS).toFixed(4)),
      pass: softLightRight >= PASS_BAR_PER_CLASS,
    },
  } satisfies Record<BenchRow, { readonly total: number; readonly right: number; readonly rate: number; readonly pass: boolean }>;

  const allPass = Object.values(perClass).every(entry => entry.pass);
  const totalRight = CLASSES.reduce((sum, cls) => sum + matrix[cls][cls], 0) + softLightRight;
  const summaryLine = formatSummaryLine({
    plainLight: matrix['plain-light']['plain-light'],
    plainDark: matrix['plain-dark']['plain-dark'],
    plainColour: matrix['plain-colour']['plain-colour'],
    textured: matrix.textured.textured,
    softLight: softLightRight,
    woodStripes: bySubstyle['textured/wood-stripes']?.right ?? 0,
    coarseNoise: bySubstyle['textured/coarse-noise']?.right ?? 0,
    wallFloor: bySubstyle['textured/wall-floor-split']?.right ?? 0,
  });

  return {
    seedSplit: options.seedSplit,
    total: cases.length,
    totalRight,
    pass: allPass,
    matrix,
    softLightRow,
    softLightRight,
    perClass,
    bySubstyle,
    summaryLine,
  };
}

export function runCli(argv: readonly string[], options?: {
  readonly writeReceipt?: boolean;
  readonly sceneCache?: Map<string, SceneTruth>;
  readonly scale?: number;
}): SceneGroupsBenchResult {
  const { label, seedSplit } = parseCliArgs(argv);
  const writeReceipt = options?.writeReceipt ?? true;
  const outFile = `.tmp/bench/sceneGroups/${label}.json`;
  if (writeReceipt && existsSync(outFile)) {
    throw new Error(`measure.ts: ${outFile} already exists; use a new label or remove it first`);
  }

  const bench = runSceneGroupsBench({ seedSplit, sceneCache: options?.sceneCache, scale: options?.scale });
  const scale = options?.scale ?? SCENE_SCALE;
  const receipt = {
    label,
    seedSplit,
    experiment: 'E5-sceneGroups',
    frameSize: { width: 512 * scale, height: 512 * scale, note: 'prepareProjectMethodItem calls photoSceneClass on native source.rgba' },
    bar: { perClassRight: PASS_BAR_PER_CLASS, perClassTotal: PER_CLASS, minRate: 0.95 },
    total: bench.total,
    totalRight: bench.totalRight,
    pass: bench.pass,
    perClass: bench.perClass,
    confusionMatrix: bench.matrix,
    softLightRow: bench.softLightRow,
    bySubstyle: bench.bySubstyle,
    summaryLine: bench.summaryLine,
  };

  if (writeReceipt) writeReceiptAtomic(outFile, receipt);

  console.log(`E5 sceneGroups [${label}] (${seedSplit}) total ${bench.totalRight}/${bench.total} (${bench.pass ? 'PASS' : 'FAIL'}; bar >=${PASS_BAR_PER_CLASS}/${PER_CLASS} per row)`);
  console.log('true \\ answered | plain-light | plain-dark | plain-colour | textured | null');
  for (const cls of CLASSES) {
    const row = bench.matrix[cls];
    console.log(`${cls.padEnd(15)} | ${String(row['plain-light']).padStart(11)} | ${String(row['plain-dark']).padStart(10)} | ${String(row['plain-colour']).padStart(12)} | ${String(row.textured).padStart(8)} | ${String(row.null).padStart(4)}`);
  }
  const soft = bench.softLightRow;
  console.log(`${'soft-light'.padEnd(15)} | ${String(soft['plain-light']).padStart(11)} | ${String(soft['plain-dark']).padStart(10)} | ${String(soft['plain-colour']).padStart(12)} | ${String(soft.textured).padStart(8)} | ${String(soft.null).padStart(4)}`);
  for (const [subKey, stats] of Object.entries(bench.bySubstyle)) {
    console.log(`  ${subKey.padEnd(32)} ${stats.right}/${stats.total} ${JSON.stringify(stats.answered)}`);
  }
  if (writeReceipt) console.log(`wrote ${outFile}`);
  console.log(bench.summaryLine);
  return bench;
}

const isEntrypoint = !process.env.VITEST && process.argv[1] !== undefined
  && (resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))
    || /(?:^|[\\/])vite-node(?:\.m?js)?$/u.test(process.argv[1]));

if (isEntrypoint) {
  try {
    runCli(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(2);
  }
}
