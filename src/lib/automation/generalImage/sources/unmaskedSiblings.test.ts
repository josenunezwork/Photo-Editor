import { describe, expect, it } from 'vitest';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { detectUnmaskedSiblings, type UnmaskedSiblingsResult } from './unmaskedSiblings';

type Rgb = readonly [number, number, number];
type Surface = (x: number, y: number) => Rgb;

const W = 360;
const H = 270;
/** Protected product: a blue box with a 1 px antialiased rim just outside its mask (adversarial neighbour). */
const PRODUCT = { x0: 220, y0: 60, x1: 330, y1: 200 } as const;
const PRODUCT_RGB: Rgb = [60, 90, 150];
const CRUMB_RGB: Rgb = [92, 58, 34];

function hash(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 0x100000000;
}

function noise(x: number, y: number, seed: number, amp: number): number {
  return (hash(x, y, seed) + hash(x, y, seed + 17) - 1) * amp;
}

const plain: Surface = (x, y) => {
  const n = noise(x, y, 1, 4);
  return [226 + n, 222 + n, 214 + n];
};

const wood: Surface = (x, y) => {
  const warp = 6 * Math.sin(x / 41) + 3 * Math.sin(x / 13 + y / 57);
  const grain = 10 * Math.sin((y + warp) / 4.5) + 4 * Math.sin((y + warp * 0.5) / 1.7);
  const n = noise(x, y, 2, 4);
  return [176 + grain + n, 128 + grain * 0.8 + n, 84 + grain * 0.6 + n];
};

const fabric: Surface = (x, y) => {
  const weave = ((x >> 1) + (y >> 1)) & 1 ? 7 : -7;
  const slub = 3 * Math.sin(x / 9) * Math.sin(y / 11);
  const n = noise(x, y, 3, 5);
  return [150 + weave + slub + n, 160 + weave + slub + n, 175 + weave + slub + n];
};

/** Speckled stone: grey base with many small neutral flecks (dark and light), i.e. natural grain that is not crumbs. */
function flecks(seed: number, count: number, rMin: number, rMax: number): { x: number; y: number; r: number; v: number }[] {
  const out: { x: number; y: number; r: number; v: number }[] = [];
  for (let k = 0; k < count; k += 1) {
    out.push({
      x: hash(k, 1, seed) * W, y: hash(k, 2, seed) * H,
      r: rMin + hash(k, 3, seed) * (rMax - rMin), v: hash(k, 4, seed),
    });
  }
  return out;
}

function fleckField(list: readonly { x: number; y: number; r: number; v: number }[]): Float32Array {
  // Stores the fleck index + 1 covering each pixel (0 = none).
  const field = new Float32Array(W * H);
  list.forEach((f, k) => {
    for (let y = Math.max(0, Math.floor(f.y - f.r)); y <= Math.min(H - 1, Math.ceil(f.y + f.r)); y += 1) {
      for (let x = Math.max(0, Math.floor(f.x - f.r)); x <= Math.min(W - 1, Math.ceil(f.x + f.r)); x += 1) {
        if ((x - f.x) ** 2 + (y - f.y) ** 2 <= f.r * f.r) field[y * W + x] = k + 1;
      }
    }
  });
  return field;
}

const stoneFlecks = flecks(41, 700, 0.7, 1.9);
const stoneField = fleckField(stoneFlecks);
const stone: Surface = (x, y) => {
  const n = noise(x, y, 4, 8);
  const f = stoneField[y * W + x]!;
  let g = 168 + n;
  if (f) g = stoneFlecks[f - 1]!.v < 0.5 ? 70 + n : 236 + n;
  return [g, g, g - 2];
};

/** Stone whose natural flecks are crumb-coloured and crumb-sized: the clutter guard must refuse. */
const clutterFlecks = flecks(77, 160, 2.5, 4.5);
const clutterField = fleckField(clutterFlecks);
const clutterStone: Surface = (x, y) => {
  const n = noise(x, y, 5, 6);
  if (clutterField[y * W + x]) return [CRUMB_RGB[0] + n, CRUMB_RGB[1] + n, CRUMB_RGB[2] + n];
  return [200 + n, 196 + n, 188 + n];
};

interface Speck { readonly x: number; readonly y: number; readonly r: number; readonly strength: number; readonly held: boolean }

/** 14 specks; 4 held back from the matte (29%): low-contrast, frame-edge, product-boundary and an ordinary one. */
const SPECKS: readonly Speck[] = [
  { x: 40, y: 40, r: 4, strength: 1, held: false },
  { x: 110, y: 30, r: 3, strength: 0.9, held: false },
  { x: 170, y: 70, r: 5, strength: 1, held: false },
  { x: 60, y: 120, r: 3.5, strength: 0.8, held: false },
  { x: 140, y: 150, r: 4.5, strength: 1, held: false },
  { x: 30, y: 220, r: 3, strength: 0.7, held: false },
  { x: 120, y: 230, r: 4, strength: 1, held: false },
  { x: 260, y: 235, r: 3.5, strength: 0.9, held: false },
  { x: 300, y: 30, r: 4, strength: 1, held: false },
  { x: 345, y: 120, r: 3, strength: 0.8, held: false },
  { x: 200, y: 180, r: 3.5, strength: 0.3, held: true }, // low contrast
  { x: 2, y: 150, r: 4, strength: 1, held: true }, // frame edge, half cut off
  { x: 213, y: 120, r: 3, strength: 0.9, held: true }, // 4 px from the product boundary
  { x: 90, y: 185, r: 4, strength: 1, held: true },
];

function inProduct(x: number, y: number): boolean {
  return x >= PRODUCT.x0 && x < PRODUCT.x1 && y >= PRODUCT.y0 && y < PRODUCT.y1;
}

function onProductRim(x: number, y: number): boolean {
  return !inProduct(x, y) && x >= PRODUCT.x0 - 1 && x < PRODUCT.x1 + 1 && y >= PRODUCT.y0 - 1 && y < PRODUCT.y1 + 1;
}

function render(surface: Surface, specks: readonly Speck[], product: Rgb = PRODUCT_RGB): Raster {
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      let [r, g, b] = surface(x, y) as [number, number, number];
      if (inProduct(x, y)) [r, g, b] = product as [number, number, number];
      else {
        if (onProductRim(x, y)) [r, g, b] = [(r + product[0]) / 2, (g + product[1]) / 2, (b + product[2]) / 2];
        for (const s of specks) {
          const d = Math.hypot(x - s.x, y - s.y);
          const cover = Math.max(0, Math.min(1, s.r + 0.5 - d)) * s.strength;
          if (cover <= 0) continue;
          r += (CRUMB_RGB[0] - r) * cover; g += (CRUMB_RGB[1] - g) * cover; b += (CRUMB_RGB[2] - b) * cover;
        }
      }
      const o = (y * W + x) * 4;
      data[o] = Math.max(0, Math.min(255, Math.round(r)));
      data[o + 1] = Math.max(0, Math.min(255, Math.round(g)));
      data[o + 2] = Math.max(0, Math.min(255, Math.round(b)));
      data[o + 3] = 255;
    }
  }
  return { width: W, height: H, data };
}

function mask(inside: (x: number, y: number) => boolean): Uint8Array {
  const m = new Uint8Array(W * H);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) if (inside(x, y)) m[y * W + x] = 255;
  return m;
}

interface Case { readonly before: Raster; readonly after: Raster; readonly removedMatte: Uint8Array; readonly protectedMask: Uint8Array; readonly held: readonly Speck[] }

/** BEFORE has every speck; the matte covers the non-held ones; AFTER is a perfect fill inside the matte. */
function plantedCase(surface: Surface, holdBack: boolean): Case {
  const held = holdBack ? SPECKS.filter(s => s.held) : [];
  const removed = SPECKS.filter(s => !s.held);
  return {
    before: render(surface, [...removed, ...held]),
    after: render(surface, held),
    removedMatte: mask((x, y) => removed.some(s => Math.hypot(x - s.x, y - s.y) <= s.r + 3)),
    protectedMask: mask(inProduct),
    held,
  };
}

function toPx(box: readonly [number, number, number, number]): [number, number, number, number] {
  return [box[0] * W / 10000, box[1] * H / 10000, box[2] * W / 10000, box[3] * H / 10000];
}

function hits(box: readonly [number, number, number, number], s: Speck): boolean {
  const [x0, y0, x1, y1] = toPx(box);
  return s.x + s.r >= x0 - 1 && s.x - s.r <= x1 + 1 && s.y + s.r >= y0 - 1 && s.y - s.r <= y1 + 1;
}

function score(result: UnmaskedSiblingsResult, held: readonly Speck[]): { found: number; falseClusters: number; missed: string } {
  const found = held.filter(s => result.clusters.some(c => hits(c.box, s))).length;
  const falseClusters = result.clusters.filter(c => !held.some(s => hits(c.box, s))).length;
  const missed = held.filter(s => !result.clusters.some(c => hits(c.box, s))).map(s => `(${s.x},${s.y})`).join(' ');
  return { found, falseClusters, missed };
}

function run(c: Case): UnmaskedSiblingsResult {
  return detectUnmaskedSiblings({
    before: c.before, after: c.after, removedMatte: c.removedMatte, protectedMask: c.protectedMask,
  });
}

const SURFACES: readonly (readonly [string, Surface])[] = [['plain', plain], ['wood', wood], ['fabric', fabric], ['speckled-stone', stone]];

describe('detectUnmaskedSiblings', () => {
  it.each(SURFACES)('finds held-back crumbs on %s and nothing else', (name, surface) => {
    const c = plantedCase(surface, true);
    const result = run(c);
    const { found, falseClusters, missed } = score(result, c.held);
    console.log(`[unmaskedSiblings] ${name}: status=${result.status} recall=${found}/${c.held.length} falseClusters=${falseClusters} `
      + `missed=${result.missedSiblingCount} gap=${result.coverageGapFraction.toFixed(2)} densityRatio=${result.densityRatio?.toFixed(2)} notFound=[${missed}]`);
    expect(result.status).toBe('measured');
    // Main measures none of these (recall 0); the gate is strictly better than that, not a predicted bar.
    expect(found).toBeGreaterThan(0);
    expect(falseClusters).toBe(0);
    expect(result.clusters.length).toBeLessThanOrEqual(6);
    expect(result.coverageGapFraction).toBeGreaterThan(0);
    for (const cl of result.clusters) {
      const [x0, y0, x1, y1] = toPx(cl.box);
      // Never a box on the protected product.
      expect(x1 <= PRODUCT.x0 || x0 >= PRODUCT.x1 || y1 <= PRODUCT.y0 || y0 >= PRODUCT.y1).toBe(true);
      expect(cl.areaPx).toBeGreaterThan(0);
      expect(cl.contrastDe).toBeGreaterThan(0);
    }
  });

  it.each(SURFACES)('reports no clusters on a clean %s after a complete clean-up', (name, surface) => {
    const result = run(plantedCase(surface, false));
    console.log(`[unmaskedSiblings] clean ${name}: status=${result.status} clusters=${result.clusters.length} densityRatio=${result.densityRatio?.toFixed(2)}`);
    expect(result.clusters).toEqual([]);
    expect(result.missedSiblingCount).toBe(0);
    expect(result.coverageGapFraction).toBe(0);
  });

  it('marks the frame-edge and product-boundary siblings as near an edge', () => {
    const c = plantedCase(plain, true);
    const result = run(c);
    const edge = c.held.filter(s => s.x < 10 || (s.x > PRODUCT.x0 - 10 && s.x < PRODUCT.x0));
    for (const s of edge) {
      const cl = result.clusters.find(k => hits(k.box, s));
      expect(cl?.nearEdge).toBe(true);
    }
  });

  it('never boxes a crumb-coloured protected product or its antialiased rim', () => {
    const removed = SPECKS.filter(s => !s.held);
    for (const surface of [plain, wood]) {
      const result = detectUnmaskedSiblings({
        before: render(surface, removed, CRUMB_RGB), after: render(surface, [], CRUMB_RGB),
        removedMatte: mask((x, y) => removed.some(s => Math.hypot(x - s.x, y - s.y) <= s.r + 3)),
        protectedMask: mask(inProduct),
      });
      expect(result.status).toBe('measured');
      expect(result.clusters).toEqual([]);
    }
  });

  it('refuses when the untouched surface is cluttered with crumb-like grain', () => {
    const c = plantedCase(clutterStone, true);
    const result = run(c);
    console.log(`[unmaskedSiblings] clutter: status=${result.status} reason=${result.reason} densityRatio=${result.densityRatio?.toFixed(2)}`);
    expect(result.status).toBe('refused');
    expect(result.reason).toBe('clutter');
    expect(result.clusters).toEqual([]);
  });

  it('refuses without at least two removed instances, and on a size mismatch', () => {
    const c = plantedCase(plain, true);
    const none = detectUnmaskedSiblings({ before: c.before, after: c.after, removedMatte: new Uint8Array(W * H) });
    expect([none.status, none.reason]).toEqual(['refused', 'no-removed-instances']);
    const one = detectUnmaskedSiblings({
      before: c.before, after: c.after, removedMatte: mask((x, y) => Math.hypot(x - 40, y - 40) <= 7),
    });
    expect([one.status, one.reason]).toEqual(['refused', 'single-instance']);
    const bad = detectUnmaskedSiblings({ before: c.before, after: c.after, removedMatte: new Uint8Array(10) });
    expect([bad.status, bad.reason]).toEqual(['refused', 'size-mismatch']);
  });

  it('learns a darker, crumb-coloured signature from the removed instances', () => {
    const result = run(plantedCase(plain, true));
    expect(result.signature?.polarity).toBe('darker');
    expect(result.signature?.instances).toBe(10);
    expect(result.signature!.dL).toBeLessThan(-20);
    expect(result.signature!.db).toBeGreaterThan(0);
  });

  it('caps the findings at six boxes', () => {
    const many: Speck[] = [...SPECKS.filter(s => !s.held)];
    const held: Speck[] = [];
    for (let k = 0; k < 9; k += 1) held.push({ x: 20 + k * 20, y: 255, r: 3, strength: 1, held: true });
    const removed = many;
    const result = detectUnmaskedSiblings({
      before: render(plain, [...removed, ...held]), after: render(plain, held),
      removedMatte: mask((x, y) => removed.some(s => Math.hypot(x - s.x, y - s.y) <= s.r + 3)),
      protectedMask: mask(inProduct),
    });
    expect(result.status).toBe('measured');
    expect(result.missedSiblingCount).toBe(9);
    expect(result.clusters.length).toBe(6);
  });
});

/** FNV-1a over the result's JSON, so a pinned digest proves byte-identical output. */
function digest(result: UnmaskedSiblingsResult): string {
  const text = JSON.stringify(result);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return `${h.toString(16).padStart(8, '0')}:${text.length}`;
}

function fixtureResults(): Record<string, UnmaskedSiblingsResult> {
  const out: Record<string, UnmaskedSiblingsResult> = {};
  for (const [name, surface] of SURFACES) {
    out[`held-${name}`] = run(plantedCase(surface, true));
    out[`clean-${name}`] = run(plantedCase(surface, false));
  }
  out.clutter = run(plantedCase(clutterStone, true));
  const removed = SPECKS.filter(s => !s.held);
  for (const [name, surface] of [['plain', plain], ['wood', wood]] as const) {
    out[`crumb-product-${name}`] = detectUnmaskedSiblings({
      before: render(surface, removed, CRUMB_RGB), after: render(surface, [], CRUMB_RGB),
      removedMatte: mask((x, y) => removed.some(s => Math.hypot(x - s.x, y - s.y) <= s.r + 3)),
      protectedMask: mask(inProduct),
    });
  }
  const held: Speck[] = [];
  for (let k = 0; k < 9; k += 1) held.push({ x: 20 + k * 20, y: 255, r: 3, strength: 1, held: true });
  out.cap = detectUnmaskedSiblings({
    before: render(plain, [...removed, ...held]), after: render(plain, held),
    removedMatte: mask((x, y) => removed.some(s => Math.hypot(x - s.x, y - s.y) <= s.r + 3)),
    protectedMask: mask(inProduct),
  });
  return out;
}

/** Digests of main's output (before the search box and the null guards) on every fixture above. */
const MAIN_DIGESTS: Record<string, string> = {
  'held-plain': 'e540253f:681', 'clean-plain': '7df0bde8:295', 'held-wood': '0b862fbd:595', 'clean-wood': 'd06b2392:297',
  'held-fabric': '665a704c:680', 'clean-fabric': 'fe9ad39e:294', 'held-speckled-stone': 'a0b5ca8b:682',
  'clean-speckled-stone': '0203f8fa:295', clutter: 'd06db4d6:317', 'crumb-product-plain': '7df0bde8:295',
  'crumb-product-wood': 'd06b2392:297', cap: '590a8fc7:861',
};

describe('detectUnmaskedSiblings without a search box', () => {
  it('is byte-identical to main on every existing fixture', () => {
    const results = fixtureResults();
    const digests = Object.fromEntries(Object.entries(results).map(([k, r]) => [k, digest(r)]));
    console.log(`[unmaskedSiblings] digests ${JSON.stringify(digests)}`);
    expect(digests).toEqual(MAIN_DIGESTS);
  });
});
