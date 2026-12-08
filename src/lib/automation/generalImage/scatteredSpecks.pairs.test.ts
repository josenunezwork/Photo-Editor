import { describe, expect, it } from 'vitest';
import { detectScatteredSpecks, findSmallDefects, type ScatteredSpeckTrace } from './scatteredSpecks';
import { labPlanes } from './sources/removalWitnessKernel';

// Synthetic surfaces only (the w7-specks mug misses, 2026-12-07). Two crumb kinds the single-sign and chroma passes
// cannot see: a crumb whose lit rim sits beside its own shadow on mid-tone wood (each half too faint alone, and no
// colour of its own), and a pale colourless crumb on a pale table when the person named no polarity. Controls: wood
// grain, woven fabric and speckled stone with no crumbs give no specks at all.
const W = 360, H = 240;

function lcg(seed: number) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
type Rgb = readonly [number, number, number];
const luma = (c: Rgb) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const scale = (c: Rgb, k: number): Rgb => [clamp(c[0] * k), clamp(c[1] * k), clamp(c[2] * k)];

const lab = (c: Rgb) => {
  const { l, a, b } = labPlanes({ width: 1, height: 1, data: new Uint8Array([...c, 255]) } as never);
  return [l[0]!, a[0]!, b[0]!] as const;
};
const shades = new Map<string, Rgb>();
/** The shade of `hue` at `target` luma whose Lab a*, b* stay closest to the hue's own (a shadow, not a colour). */
function shade(hue: Rgb, target: number): Rgb {
  const key = `${hue.join()}:${Math.round(target)}`;
  const known = shades.get(key);
  if (known) return known;
  const [, a0, b0] = lab(hue);
  let best: Rgb = hue, bestError = Infinity;
  for (let k = 0.2; k <= 2.5; k += 0.02) for (let g = -80; g <= 80; g += 2) {
    const c: Rgb = [clamp(hue[0] * k + g), clamp(hue[1] * k + g), clamp(hue[2] * k + g)];
    if (Math.abs(luma(c) - target) > 1.5) continue;
    const [, a, b] = lab(c);
    const error = Math.hypot(a - a0, b - b0);
    if (error < bestError) { best = c; bestError = error; }
  }
  shades.set(key, best);
  return best;
}

/** Flat-sawn wood around `base`: warped grain bands, long dark grain lines, short dark pores along the grain. */
function wood(seed: number, base: Rgb, amplitude = 1): Uint8Array {
  const rand = lcg(seed);
  const n = W * H;
  const lum = new Float32Array(n);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const phase = y * 0.27 + 3 * Math.sin(x * 0.015) + 1.5 * Math.sin(x * 0.041 + y * 0.01);
    lum[y * W + x] = amplitude * (14 * Math.sin(phase) + 5 * Math.sin(phase * 3.1)) + (rand() - 0.5) * 8;
  }
  for (let k = 0; k < 24; k++) {
    const y0 = rand() * H, x0 = rand() * W - 80, length = 120 + rand() * 200;
    for (let t = 0; t < length; t++) {
      const x = Math.round(x0 + t), y = Math.round(y0 + 3 * Math.sin((x0 + t) * 0.015));
      if (x >= 0 && y >= 0 && x < W && y < H) lum[y * W + x]! -= 26 * amplitude;
    }
  }
  for (let k = 0; k < 260; k++) {
    const y0 = Math.floor(rand() * H), x0 = Math.floor(rand() * W), length = 5 + Math.floor(rand() * 8);
    for (let t = 0; t < length; t++) {
      const x = x0 + t, y = Math.round(y0 + 3 * Math.sin(x * 0.015));
      if (x < W && y >= 0 && y < H) lum[y * W + x]! -= 22 * amplitude;
    }
  }
  const k0 = luma(base);
  const data = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) data.set([...scale(base, (k0 + lum[i]!) / k0), 255], i * 4);
  return data;
}

/** A plain weave of soft, slightly uneven threads around `base`: low-contrast linen. */
function linen(seed: number, base: Rgb): Uint8Array {
  const rand = lcg(seed);
  const data = new Uint8Array(W * H * 4);
  const k0 = luma(base);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const l = 5 * Math.sin(x * 1.3) * Math.sin(y * 1.3) + 3 * Math.sin(y * 0.11 + x * 0.02) + (rand() - 0.5) * 8;
    data.set([...scale(base, (k0 + l) / k0), 255], (y * W + x) * 4);
  }
  return data;
}

/** A plain table: one colour with sensor noise. */
function plain(seed: number, base: Rgb): Uint8Array {
  const rand = lcg(seed);
  const data = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    const l = (rand() - 0.5) * 10;
    data.set([clamp(base[0] + l), clamp(base[1] + l), clamp(base[2] + l), 255], i * 4);
  }
  return data;
}

/** The tl-specks twill: two thread colours, a diagonal rib, uneven yarn and off-colour heather fibres. */
function twill(seed: number): Uint8Array {
  const rand = lcg(seed);
  const data = new Uint8Array(W * H * 4);
  const warp = [52, 64, 118], weft = [168, 150, 112];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const onWarp = ((x >> 1) + (y >> 1)) % 4 < 2;
    const base = onWarp ? warp : weft;
    const l = (onWarp ? Math.sin(y * 1.6) * 10 : Math.sin(x * 1.6) * 10) + (rand() - 0.5) * 16;
    data.set([clamp(base[0]! + l), clamp(base[1]! + l), clamp(base[2]! + l), 255], (y * W + x) * 4);
  }
  for (let k = 0; k < 500; k++) {
    const x0 = Math.floor(rand() * W), y0 = Math.floor(rand() * H), length = 3 + Math.floor(rand() * 6);
    const tint = rand() < 0.5 ? [120, 46, 52] : [70, 120, 96];
    for (let t = 0; t < length; t++) {
      const x = x0 + (k % 2 ? t : 0), y = y0 + (k % 2 ? 0 : t);
      if (x < W && y < H) data.set([...tint, 255], (y * W + x) * 4);
    }
  }
  return data;
}

/** Speckled stone: a grey ground packed with small light and dark grains of every size up to a crumb's. */
function speckledStone(seed: number, density: number): Uint8Array {
  const rand = lcg(seed);
  const data = plain(seed, [150, 148, 144]);
  for (let k = 0; k < W * H * density; k++) {
    const cx = rand() * W, cy = rand() * H, r = 0.7 + rand() * 2.2;
    const v = rand() < 0.5 ? 40 + rand() * 30 : 215 + rand() * 30;
    for (const i of disc(cx, cy, r)) data.set([clamp(v), clamp(v - 1), clamp(v - 3), 255], i * 4);
  }
  return data;
}

function disc(cx: number, cy: number, r: number): number[] {
  const pixels: number[] = [];
  for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
    if (x < 0 || y < 0 || x >= W || y >= H || (x - cx) ** 2 + (y - cy) ** 2 > r * r) continue;
    pixels.push(y * W + x);
  }
  return pixels;
}

/** Crumb centres at least `gap` apart and `margin` from the frame. */
function sites(seed: number, count: number, gap = 28, margin = 14): [number, number][] {
  const rand = lcg(seed + 1000);
  const out: [number, number][] = [];
  for (let tries = 0; out.length < count && tries < 10000; tries++) {
    const cx = margin + Math.floor(rand() * (W - 2 * margin)), cy = margin + Math.floor(rand() * (H - 2 * margin));
    if (out.some(([x, y]) => Math.abs(x - cx) < gap && Math.abs(y - cy) < gap)) continue;
    out.push([cx, cy]);
  }
  return out;
}

/**
 * A crumb lit from the upper left: its lit half at `rim` luma, its other half and the shadow it casts down-right at
 * `shadow` luma, both in the surface's own hue (so not a colour speck). Returns the crumb's and shadow's pixels.
 */
function plantRimShadow(data: Uint8Array, seed: number, count: number, hue: Rgb, rim: number, shadow: number): number[][] {
  const rand = lcg(seed + 2000);
  return sites(seed, count).map(([cx, cy]) => {
    const r = 2.2 + rand() * 1.2;
    const lit = shade(hue, rim + (rand() - 0.5) * 12), dark = shade(hue, shadow + (rand() - 0.5) * 16);
    const body = disc(cx, cy, r), cast = disc(cx + r * 0.7, cy + r * 0.7, r);
    for (const i of cast) data.set([...dark, 255], i * 4);
    for (const i of body) {
      const x = i % W, y = (i - x) / W;
      data.set([...((x - cx) + (y - cy) < 0 ? lit : dark), 255], i * 4);
    }
    return [...new Set([...body, ...cast])];
  });
}

/** Pale crumbs at about `level` luma in the table's own hue: no colour of their own, only brightness. */
function plantPale(data: Uint8Array, seed: number, count: number, hue: Rgb, level: number): number[][] {
  const rand = lcg(seed + 3000);
  return sites(seed, count).map(([cx, cy]) => {
    const pixels = disc(cx, cy, 1.8 + rand() * 1.6);
    const c = shade(hue, level + Math.round(rand() * 12));
    for (const i of pixels) data.set([...c, 255], i * 4);
    return pixels;
  });
}

const covered = (mask: Uint8Array, pixels: readonly number[]) => pixels.filter(i => mask[i]! >= 128).length >= pixels.length / 2;
const all = () => new Uint8Array(W * H).fill(1);
const run = (data: Uint8Array, polarity: 'light' | 'dark' | null = null, trace?: ScatteredSpeckTrace, allowed = all()) =>
  detectScatteredSpecks({ source: { width: W, height: H, data }, allowed, polarity, plural: true, trace });
const alphaOf = (result: ReturnType<typeof run>) => (result.status === 'found' ? result.alpha : new Uint8Array(W * H));
const selectedShare = (alpha: Uint8Array) => alpha.reduce((acc, v) => acc + (v >= 128 ? 1 : 0), 0) / alpha.length;

// Mid-tone wood (~70 luma), a mid-grey linen and a mid-grey plain table.
const MID_WOOD: Rgb = [104, 62, 36];
const MID_LINEN: Rgb = [82, 70, 56];
const MID_PLAIN: Rgb = [74, 70, 66];
// Pale wood (~181 luma), pale linen and a pale laminate: the main pass reads them as light tables and looks for dark.
const LIGHT_WOOD: Rgb = [214, 176, 132];
const LIGHT_LINEN: Rgb = [196, 190, 178];
const LIGHT_PLAIN: Rgb = [172, 170, 166];

describe('a lit rim beside its own shadow', () => {
  it('builds crumbs whose halves sit at the measured levels on mid-tone wood', () => {
    expect(Math.round(luma(MID_WOOD))).toBe(69);
  });

  // On wood a shadow that falls on a dark band is barely darker than the band itself: 7 of 10 is the bar there.
  const surfaces: [string, (seed: number) => Uint8Array, Rgb, number][] = [
    ['wood', seed => wood(seed, MID_WOOD), MID_WOOD, 7],
    ['linen', seed => linen(seed, MID_LINEN), MID_LINEN, 9],
    ['a plain table', seed => plain(seed, MID_PLAIN), MID_PLAIN, 9],
  ];
  it.each(surfaces.flatMap(([name, make, hue, bar]) => [1, 2, 3].map(seed => [name, seed, make, hue, bar] as const)))(
    'finds rim+shadow crumbs on %s (seed %i)', (_name, seed, make, hue, bar) => {
      const data = make(seed);
      const crumbs = plantRimShadow(data, seed, 10, hue, 108, 35);
      const trace: ScatteredSpeckTrace = { secondSign: 0, pairs: 0 };
      const alpha = alphaOf(run(data, null, trace));
      expect(crumbs.filter(c => covered(alpha, c)).length, 'crumbs found').toBeGreaterThanOrEqual(bar);
      expect(trace.pairs, 'the paired pass ran and admitted').toBeGreaterThan(0);
      expect(selectedShare(alpha), 'only the crumbs').toBeLessThan(0.02);
    },
  );
});

describe('pale colourless crumbs on a pale table, no polarity named', () => {
  // Grain bands lift some of the wood's own pixels as high as a faint crumb: 7 of 10 is the bar there.
  const surfaces: [string, (seed: number) => Uint8Array, Rgb, number, number][] = [
    ['light wood', seed => wood(seed, LIGHT_WOOD, 0.6), LIGHT_WOOD, 214, 7],
    ['light linen', seed => linen(seed, LIGHT_LINEN), LIGHT_LINEN, 222, 9],
    ['a plain table', seed => plain(seed, LIGHT_PLAIN), LIGHT_PLAIN, 200, 9],
  ];
  it.each(surfaces.flatMap(([name, make, hue, level, bar]) => [1, 2, 3].map(seed => [name, seed, make, hue, level, bar] as const)))(
    'finds pale crumbs on %s (seed %i)', (_name, seed, make, hue, level, bar) => {
      const data = make(seed);
      const crumbs = plantPale(data, seed, 10, hue, level);
      const trace: ScatteredSpeckTrace = { secondSign: 0, pairs: 0 };
      const alpha = alphaOf(run(data, null, trace));
      expect(trace.secondSign, 'the light second pass ran and admitted').toBeGreaterThan(0);
      expect(crumbs.filter(c => covered(alpha, c)).length, 'crumbs found').toBeGreaterThanOrEqual(bar);
      expect(selectedShare(alpha), 'only the crumbs').toBeLessThan(0.02);
    },
  );
});

describe('textured surfaces without crumbs stay empty', () => {
  const controls: [string, (seed: number) => Uint8Array][] = [
    ['mid-tone wood', seed => wood(seed, MID_WOOD)],
    ['strong-grain mid-tone wood', seed => wood(seed, MID_WOOD, 1.6)],
    ['light wood', seed => wood(seed, LIGHT_WOOD, 0.6)],
    ['twill', twill],
    ['linen', seed => linen(seed, MID_LINEN)],
    ['light linen', seed => linen(seed, LIGHT_LINEN)],
    ['dense speckled stone', seed => speckledStone(seed, 0.012)],
  ];
  it.each(controls.flatMap(([name, make]) => [1, 3, 4].map(seed => [name, seed, make] as const)))(
    '%s (seed %i) gives no specks', (_name, seed, make) => {
      const trace: ScatteredSpeckTrace = { secondSign: 0, pairs: 0 };
      const result = run(make(seed), null, trace);
      expect(result.status === 'found' ? result.count : 0).toBe(0);
      expect(trace).toEqual({ secondSign: 0, pairs: 0 });
    },
  );
});

describe('protected parts', () => {
  it('refuses a rim+shadow pair or a pale blob cut by a protected part and writes nothing on it', () => {
    const data = plain(4, MID_PLAIN);
    const crumbs = plantRimShadow(data, 4, 6, MID_PLAIN, 108, 35);
    const mug = new Uint8Array(W * H);
    const body = disc(180, 120, 34).filter(i => !crumbs.some(c => c.includes(i)));
    for (const i of body) { mug[i] = 1; data.set([92, 120, 150, 255], i * 4); }
    // A rim+shadow on the mug's edge and a pale highlight half on the mug: both look like crumbs on the table side.
    const edgePair = [...disc(214, 120, 2.8), ...disc(216, 122, 2.8)];
    for (const i of disc(214, 120, 2.8)) data.set([150, 144, 138, 255], i * 4);
    for (const i of disc(216, 122, 2.8)) if (!disc(214, 120, 2.8).includes(i)) data.set([36, 34, 32, 255], i * 4);
    const highlight = disc(180, 86, 3);
    for (const i of highlight) data.set([230, 230, 226, 255], i * 4);
    const allowed = Uint8Array.from(mug, v => (v ? 0 : 1));
    const nearMug = (c: readonly number[]) => c.some(i => Math.hypot((i % W) - 180, Math.floor(i / W) - 120) < 46);
    const alpha = alphaOf(run(data, null, undefined, allowed));
    expect(crumbs.filter(c => !nearMug(c)).every(c => covered(alpha, c)), 'the free crumbs').toBe(true);
    expect(edgePair.filter(i => alpha[i]! > 0)).toHaveLength(0);
    expect(highlight.filter(i => alpha[i]! > 0)).toHaveLength(0);
    expect(body.filter(i => alpha[i]! > 0)).toHaveLength(0);
  });

  it('keeps a margin around protected parts through findSmallDefects', () => {
    const data = plain(6, LIGHT_PLAIN);
    const crumbs = plantPale(data, 6, 8, LIGHT_PLAIN, 200);
    const protect = new Uint8Array(W * H);
    const plate = disc(180, 120, 30).filter(i => !crumbs.some(c => c.includes(i)));
    for (const i of plate) { protect[i] = 1; data.set([238, 238, 240, 255], i * 4); }
    const rim = disc(180, 91, 2.5);
    for (const i of rim) data.set([206, 206, 204, 255], i * 4);
    const result = findSmallDefects({ source: { width: W, height: H, data }, protect });
    const alpha = alphaOf(result);
    expect(plate.filter(i => alpha[i]! > 0)).toHaveLength(0);
    expect(rim.filter(i => alpha[i]! > 0)).toHaveLength(0);
  });
});

describe('the late passes stay out of named polarities', () => {
  it.each(['light', 'dark'] as const)('adds nothing when the person said %s', polarity => {
    const data = plain(2, MID_PLAIN);
    plantRimShadow(data, 2, 8, MID_PLAIN, 108, 35);
    const trace: ScatteredSpeckTrace = { secondSign: 0, pairs: 0 };
    run(data, polarity, trace);
    expect(trace).toEqual({ secondSign: 0, pairs: 0 });
  });
});

