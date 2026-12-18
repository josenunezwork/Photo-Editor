// Hand-run (in no gate): npx vite-node scripts/bench/sceneGroups/measure.ts [label]
// Scores photoSceneClass across 240 synthetic scenes (60 per backdrop class) at native photo-prep size.
// Uses only scenes generated in code (scripts/laneCheck/photoScenes.mjs); writes numbers only to
// .tmp/bench/sceneGroups/<label>.json without replacing an existing file.
import { existsSync, linkSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { PhotoSceneBackdrop } from '@/lib/automation/project/context/contextTypes';
import { photoSceneClass } from '@/lib/automation/project/context/photoSceneClass';
import { drawScene, LIN, REFUSED, SCENE_NAMES, toSrgb } from '../../laneCheck/photoScenes.mjs';

const CLASSES: readonly PhotoSceneBackdrop[] = ['plain-light', 'plain-dark', 'plain-colour', 'textured'];
const PER_CLASS = 60;
const PASS_BAR_PER_CLASS = 57;
const SCENE_SCALE = 2; // 1024x1024 native frame; prepareProjectMethodItem passes source.rgba at full native size.

interface SceneTruth {
  readonly w: number;
  readonly h: number;
  readonly cover: Float32Array;
  readonly fg: Float32Array;
  readonly light: Float32Array;
}

type Rgb = readonly [number, number, number];
type BackdropFn = (x: number, y: number, w: number, h: number) => Rgb;

interface CaseSpec {
  readonly id: string;
  readonly trueClass: PhotoSceneBackdrop;
  readonly substyle: string;
  readonly sceneName: string;
  readonly backdrop: BackdropFn;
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

function plainBackdrop(base: Rgb, falloff: number): BackdropFn {
  return (_x, y, _w, h) => {
    const k = 1 - falloff * (y / h);
    return [clamp8(base[0] * k), clamp8(base[1] * k), clamp8(base[2] * k)];
  };
}

/** Wood plank/stripe texture with varied angle, plank period, and grain contrast. */
function woodStripesBackdrop(variant: number): BackdropFn {
  // Mix horizontal tabletops, vertical boards, and angled grain realistically.
  const angles = [0, Math.PI / 2, Math.PI / 6, Math.PI / 3, 0, Math.PI / 2];
  const angle = angles[variant % angles.length]!;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const period = 24 + (variant % 5) * 10;
  const contrast = 32 + (variant % 4) * 10;
  const baseR = 148 + (variant % 3) * 16;
  const baseG = 104 + (variant % 3) * 12;
  const baseB = 68 + (variant % 3) * 8;
  const seed = 101 + variant * 17;
  return (x, y) => {
    const u = x * cos + y * sin;
    const v = -x * sin + y * cos;
    const stripe = Math.sin((u / period) * Math.PI * 2) * 0.55
      + Math.sin((u / (period * 0.37)) * Math.PI * 2 + variant) * 0.25;
    const grain = (valueNoise(u * 2, v * 0.2, 8, seed) - 0.5) * 0.7;
    const delta = (stripe + grain) * contrast;
    return [clamp8(baseR + delta), clamp8(baseG + delta * 0.78), clamp8(baseB + delta * 0.55)];
  };
}

/** Coarse multi-scale noise texture (fabric, stone, concrete, terrazzo). */
function coarseNoiseBackdrop(variant: number): BackdropFn {
  const cell = 6 + (variant % 5) * 3;
  const amp = 55 + (variant % 4) * 14;
  const palette: readonly Rgb[] = [
    [136, 128, 118],
    [110, 116, 122],
    [164, 146, 126],
    [94, 102, 92],
  ];
  const base = palette[variant % palette.length]!;
  const seedA = 503 + variant * 31;
  const seedB = 907 + variant * 29;
  return (x, y) => {
    const coarse = valueNoise(x, y, cell, seedA) - 0.5;
    const fine = hash2(x >> 1, y >> 1, seedB) - 0.5;
    const delta = coarse * amp + fine * (amp * 0.45);
    return [clamp8(base[0] + delta), clamp8(base[1] + delta * 0.95), clamp8(base[2] + delta * 0.9)];
  };
}

/** Wall-and-floor split with a smooth gradient on each surface and a slightly tilted or level horizon. */
function wallFloorSplitBackdrop(variant: number): BackdropFn {
  const horizonFrac = 0.60 + (variant % 5) * 0.04; // 60%..76% down the frame
  const tilt = ((variant % 5) - 2) * 0.025;
  const wallTop: Rgb = [212 + (variant % 3) * 10, 214 + (variant % 3) * 8, 218 + (variant % 3) * 6];
  const wallBot: Rgb = [170 + (variant % 3) * 8, 174 + (variant % 3) * 8, 180 + (variant % 3) * 6];
  const floorTop: Rgb = [132 + (variant % 4) * 8, 106 + (variant % 4) * 6, 82 + (variant % 4) * 5];
  const floorBot: Rgb = [94 + (variant % 4) * 6, 74 + (variant % 4) * 5, 56 + (variant % 4) * 4];
  const sideGrad = ((variant % 3) - 1) * 18;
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

function buildCases(): CaseSpec[] {
  const cases: CaseSpec[] = [];
  const sceneAt = (i: number) => SCENE_NAMES[i % SCENE_NAMES.length]!;

  // 1. plain-light: 20 near-white, 20 cream, 20 light grey.
  for (let i = 0; i < 20; i += 1) {
    const v = 244 + (i % 6) * 2;
    cases.push({ id: `plain-light/near-white/${i}`, trueClass: 'plain-light', substyle: 'near-white',
      sceneName: sceneAt(i), backdrop: plainBackdrop([v, v, v], 0.03 + (i % 4) * 0.01) });
  }
  for (let i = 0; i < 20; i += 1) {
    const d = (i % 5) * 3;
    cases.push({ id: `plain-light/cream/${i}`, trueClass: 'plain-light', substyle: 'cream',
      sceneName: sceneAt(i + 5), backdrop: plainBackdrop([236 - d, 228 - d, 214 - d], 0.04 + (i % 3) * 0.015) });
  }
  for (let i = 0; i < 20; i += 1) {
    const v = 180 + (i % 6) * 6;
    cases.push({ id: `plain-light/light-grey/${i}`, trueClass: 'plain-light', substyle: 'light-grey',
      sceneName: sceneAt(i + 10), backdrop: plainBackdrop([v, v + 1, v + 3], 0.04 + (i % 4) * 0.01) });
  }

  // 2. plain-dark: 30 charcoal, 30 near-black.
  for (let i = 0; i < 30; i += 1) {
    const v = 42 + (i % 6) * 6;
    cases.push({ id: `plain-dark/charcoal/${i}`, trueClass: 'plain-dark', substyle: 'charcoal',
      sceneName: sceneAt(i), backdrop: plainBackdrop([v, v + 1, v + 3], 0.05 + (i % 4) * 0.015) });
  }
  for (let i = 0; i < 30; i += 1) {
    const v = 10 + (i % 6) * 3;
    cases.push({ id: `plain-dark/near-black/${i}`, trueClass: 'plain-dark', substyle: 'near-black',
      sceneName: sceneAt(i + 7), backdrop: plainBackdrop([v, v, v + 2], 0.04 + (i % 3) * 0.01) });
  }

  // 3. plain-colour: 20 each of three saturated colours (terracotta red, cobalt blue, studio green).
  for (let i = 0; i < 20; i += 1) {
    const shift = (i % 5) * 6;
    cases.push({ id: `plain-colour/red/${i}`, trueClass: 'plain-colour', substyle: 'saturated-red',
      sceneName: sceneAt(i), backdrop: plainBackdrop([206 - shift, 68 + (shift >> 1), 60 + (shift >> 1)], 0.04 + (i % 3) * 0.015) });
  }
  for (let i = 0; i < 20; i += 1) {
    const shift = (i % 5) * 6;
    cases.push({ id: `plain-colour/blue/${i}`, trueClass: 'plain-colour', substyle: 'saturated-blue',
      sceneName: sceneAt(i + 5), backdrop: plainBackdrop([52 + (shift >> 1), 108 + (shift >> 1), 202 - shift], 0.04 + (i % 3) * 0.015) });
  }
  for (let i = 0; i < 20; i += 1) {
    const shift = (i % 5) * 6;
    cases.push({ id: `plain-colour/green/${i}`, trueClass: 'plain-colour', substyle: 'saturated-green',
      sceneName: sceneAt(i + 10), backdrop: plainBackdrop([50 + (shift >> 1), 156 - shift, 84 + (shift >> 1)], 0.04 + (i % 3) * 0.015) });
  }

  // 4. textured: 20 wood stripes, 20 coarse noise, 20 wall-and-floor split with gradient.
  for (let i = 0; i < 20; i += 1) {
    cases.push({ id: `textured/wood-stripes/${i}`, trueClass: 'textured', substyle: 'wood-stripes',
      sceneName: sceneAt(i), backdrop: woodStripesBackdrop(i) });
  }
  for (let i = 0; i < 20; i += 1) {
    cases.push({ id: `textured/coarse-noise/${i}`, trueClass: 'textured', substyle: 'coarse-noise',
      sceneName: sceneAt(i + 5), backdrop: coarseNoiseBackdrop(i) });
  }
  for (let i = 0; i < 20; i += 1) {
    cases.push({ id: `textured/wall-floor-split/${i}`, trueClass: 'textured', substyle: 'wall-floor-split',
      sceneName: sceneAt(i + 10), backdrop: wallFloorSplitBackdrop(i) });
  }

  return cases;
}

/** Composites one scene's true linear foreground and cover over an arbitrary backdrop with slight camera grain. */
function renderOverBackdrop(truth: SceneTruth, backdrop: BackdropFn, seed: number): Uint8Array {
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

function parseLabel(argv: readonly string[]): string {
  const flag = argv.indexOf('--label');
  const label = flag >= 0 ? argv[flag + 1] ?? 'run' : argv[0] ?? 'run';
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(label) || label.includes('..') || REFUSED.test(label)) {
    console.error(`measure.ts: invalid label "${label}" (use letters, digits, dot, dash, underscore; no held-out names)`);
    process.exit(2);
  }
  return label;
}

function writeReceiptAtomic(outFile: string, payload: unknown): void {
  const resolved = resolve(outFile);
  if (REFUSED.test(outFile) || REFUSED.test(resolved)) {
    throw new Error(`measure.ts: refusing held-out output path "${outFile}"`);
  }
  if (existsSync(outFile)) {
    console.error(`measure.ts: ${outFile} already exists; use a new label or remove it first`);
    process.exit(2);
  }
  mkdirSync(join(outFile, '..'), { recursive: true });
  const tmpFile = `${outFile}.${process.pid}.tmp`;
  writeFileSync(tmpFile, `${JSON.stringify(payload, null, 2)}\n`, { flag: 'wx' });
  try { linkSync(tmpFile, outFile); } finally { unlinkSync(tmpFile); }
}

function main(): void {
  const label = parseLabel(process.argv.slice(2));
  const outFile = `.tmp/bench/sceneGroups/${label}.json`;
  if (existsSync(outFile)) {
    console.error(`measure.ts: ${outFile} already exists; use a new label or remove it first`);
    process.exit(2);
  }

  // Render each of the 15 base scenes once to get its true foreground, cover and shadow light.
  const sceneCache = new Map<string, SceneTruth>();
  for (const name of SCENE_NAMES) {
    const drawn = drawScene(name, 'white', SCENE_SCALE);
    sceneCache.set(name, { w: drawn.w, h: drawn.h, ...drawn.truth });
  }

  const cases = buildCases();
  const matrix: Record<PhotoSceneBackdrop, Record<PhotoSceneBackdrop | 'null', number>> = {
    'plain-light': { 'plain-light': 0, 'plain-dark': 0, 'plain-colour': 0, textured: 0, null: 0 },
    'plain-dark': { 'plain-light': 0, 'plain-dark': 0, 'plain-colour': 0, textured: 0, null: 0 },
    'plain-colour': { 'plain-light': 0, 'plain-dark': 0, 'plain-colour': 0, textured: 0, null: 0 },
    textured: { 'plain-light': 0, 'plain-dark': 0, 'plain-colour': 0, textured: 0, null: 0 },
  };
  const bySubstyle: Record<string, { total: number; right: number; answered: Record<string, number> }> = {};

  cases.forEach((spec, idx) => {
    const truth = sceneCache.get(spec.sceneName)!;
    const rgba = renderOverBackdrop(truth, spec.backdrop, 7001 + idx * 97);
    const result = photoSceneClass(rgba, truth.w, truth.h);
    const answered = result?.backdrop ?? 'null';
    matrix[spec.trueClass][answered] += 1;
    const subKey = `${spec.trueClass}/${spec.substyle}`;
    const sub = bySubstyle[subKey] ??= { total: 0, right: 0, answered: {} };
    sub.total += 1;
    if (answered === spec.trueClass) sub.right += 1;
    sub.answered[answered] = (sub.answered[answered] ?? 0) + 1;
  });

  const perClass = Object.fromEntries(CLASSES.map((cls) => {
    const right = matrix[cls][cls];
    return [cls, { total: PER_CLASS, right, rate: Number((right / PER_CLASS).toFixed(4)), pass: right >= PASS_BAR_PER_CLASS }];
  }));
  const allPass = CLASSES.every((cls) => matrix[cls][cls] >= PASS_BAR_PER_CLASS);
  const totalRight = CLASSES.reduce((sum, cls) => sum + matrix[cls][cls], 0);

  const receipt = {
    label,
    experiment: 'E5-sceneGroups',
    frameSize: { width: 512 * SCENE_SCALE, height: 512 * SCENE_SCALE, note: 'prepareProjectMethodItem calls photoSceneClass on native source.rgba' },
    bar: { perClassRight: PASS_BAR_PER_CLASS, perClassTotal: PER_CLASS, minRate: 0.95 },
    total: cases.length,
    totalRight,
    pass: allPass,
    perClass,
    confusionMatrix: matrix,
    bySubstyle,
  };

  writeReceiptAtomic(outFile, receipt);

  console.log(`E5 sceneGroups [${label}] total ${totalRight}/${cases.length} (${allPass ? 'PASS' : 'FAIL'}; bar >=${PASS_BAR_PER_CLASS}/${PER_CLASS} per class)`);
  console.log('true \\ answered | plain-light | plain-dark | plain-colour | textured | null');
  for (const cls of CLASSES) {
    const row = matrix[cls];
    console.log(`${cls.padEnd(15)} | ${String(row['plain-light']).padStart(11)} | ${String(row['plain-dark']).padStart(10)} | ${String(row['plain-colour']).padStart(12)} | ${String(row.textured).padStart(8)} | ${String(row.null).padStart(4)}`);
  }
  for (const [subKey, stats] of Object.entries(bySubstyle)) {
    console.log(`  ${subKey.padEnd(32)} ${stats.right}/${stats.total} ${JSON.stringify(stats.answered)}`);
  }
  console.log(`wrote ${outFile}`);
}

main();
