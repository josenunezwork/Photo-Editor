import { describe, expect, it } from 'vitest';
import { detectScatteredSpecks, fillSpeckSizedSurfaceHoles, findSmallDefects, type ScatteredSpeckTrace } from './scatteredSpecks';

// Synthetic surfaces only. Crumbs whose brightness matches the table but whose colour does not, crumbs cut by the
// photo's own edge, a protected object carrying a highlight at its edge, and clean wood grain and woven fabric that
// must not answer at all (the w13/w14/w15-mug misses, 2026-12-07).
const W = 360, H = 240;

function lcg(seed: number) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** A light grey laminate with sensor noise in brightness and a little in colour. */
function laminate(seed: number): Uint8Array {
  const rand = lcg(seed);
  const data = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    const l = (rand() - 0.5) * 10, c = (rand() - 0.5) * 4;
    data.set([clamp(165 + l + c), clamp(163 + l), clamp(160 + l - c), 255], i * 4);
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

function paint(data: Uint8Array, pixels: readonly number[], rgb: readonly number[]) {
  for (const i of pixels) data.set([rgb[0]!, rgb[1]!, rgb[2]!, 255], i * 4);
}

const covered = (mask: Uint8Array, pixels: readonly number[]) => pixels.filter(i => mask[i]! >= 128).length >= pixels.length / 2;
const all = () => new Uint8Array(W * H).fill(1);
const run = (data: Uint8Array, allowed = all(), polarity: 'light' | 'dark' | null = null) =>
  detectScatteredSpecks({ source: { width: W, height: H, data }, allowed, polarity, plural: true });

// Light brown crumbs as bright as the grey table: Rec.709 luma within 2 levels, about 20 Lab units of chroma apart.
const BROWN = [190, 158, 120] as const;

function chromaCrumbs(seed = 3) {
  const data = laminate(seed);
  const rand = lcg(seed + 100);
  const crumbs: number[][] = [];
  while (crumbs.length < 12) {
    const cx = 20 + Math.floor(rand() * (W - 40)), cy = 20 + Math.floor(rand() * (H - 40));
    if (crumbs.some(c => { const j = c[0]!; return Math.abs((j % W) - cx) < 24 && Math.abs(Math.floor(j / W) - cy) < 24; })) continue;
    const pixels = disc(cx, cy, 1.6 + rand() * 1.6);
    paint(data, pixels, BROWN);
    crumbs.push(pixels);
  }
  return { data, crumbs };
}

describe('crumbs that differ from the table in colour, not brightness', () => {
  it('builds a fixture whose crumbs match the table in brightness', () => {
    expect(Math.abs(luma(...BROWN) - luma(165, 163, 160))).toBeLessThan(2);
  });

  it('finds every isoluminant crumb through the chroma surround', () => {
    const { data, crumbs } = chromaCrumbs();
    const result = run(data);
    expect(result.status).toBe('found');
    const alpha = result.status === 'found' ? result.alpha : new Uint8Array(W * H);
    expect(crumbs.filter(c => covered(alpha, c)).length).toBeGreaterThanOrEqual(11);
    let selected = 0;
    for (const v of alpha) if (v >= 128) selected++;
    expect(selected / alpha.length, 'only the crumbs').toBeLessThan(0.01);
  });

  it('finds nothing on the same table without crumbs', () => {
    expect(run(laminate(3)).status).toBe('none');
  });
});

describe('crumbs cut by the photo edge versus a highlight cut by a protected part', () => {
  function edgeFixture() {
    const data = laminate(5);
    const light = [74, 62, 54];
    const edge = [disc(0, 60, 3), disc(140, 0, 3), disc(W - 1, 150, 2.6), disc(220, H - 1, 3), disc(0, 0, 3.2)];
    const inner = [disc(80, 120, 2.5), disc(280, 70, 2.5), disc(200, 190, 2.2)];
    for (const c of [...edge, ...inner]) paint(data, c, light);
    // A protected object (a mug) and a bright highlight half on it, half on the table next to it.
    const mug = new Uint8Array(W * H);
    for (const i of disc(150, 110, 30)) { mug[i] = 1; paint(data, [i], [108, 128, 78]); }
    const highlight = disc(180, 110, 3);
    paint(data, highlight, light);
    const allowed = Uint8Array.from(mug, v => (v ? 0 : 1));
    return { data, edge, inner, mug, highlight, allowed };
  }

  it('admits crumbs touching the frame edge', () => {
    const f = edgeFixture();
    const result = run(f.data, f.allowed);
    expect(result.status).toBe('found');
    const alpha = result.status === 'found' ? result.alpha : new Uint8Array(W * H);
    expect(f.inner.filter(c => covered(alpha, c)), 'inner crumbs').toHaveLength(3);
    expect(f.edge.filter(c => covered(alpha, c)), 'edge crumbs').toHaveLength(5);
  });

  it('still refuses a blob cut by a protected part and writes nothing on it', () => {
    const f = edgeFixture();
    const result = run(f.data, f.allowed);
    const alpha = result.status === 'found' ? result.alpha : new Uint8Array(W * H);
    expect(f.highlight.filter(i => alpha[i]! > 0)).toHaveLength(0);
    let onMug = 0;
    for (let i = 0; i < alpha.length; i++) if (f.mug[i] && alpha[i]) onMug++;
    expect(onMug).toBe(0);
  });

  it('treats a speck-sized gap in the surface at the frame edge as surface', () => {
    const surface = all();
    const gap = disc(0, 60, 3);
    for (const i of gap) surface[i] = 0;
    const big = new Uint8Array(W * H);
    for (let y = 0; y < 60; y++) for (let x = W - 60; x < W; x++) { big[y * W + x] = 1; surface[y * W + x] = 0; }
    const filled = fillSpeckSizedSurfaceHoles(surface, W, H);
    expect(gap.every(i => filled[i] === 1)).toBe(true);
    expect([...big.keys()].filter(i => big[i] && filled[i])).toHaveLength(0);
  });
});

/** Flat-sawn wood: warped grain bands in brightness and colour, long dark grain lines, short pores along the grain. */
function woodGrain(seed: number): Uint8Array {
  const rand = lcg(seed);
  const n = W * H;
  const lum = new Float32Array(n), sat = new Float32Array(n);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const phase = y * 0.27 + 3 * Math.sin(x * 0.015) + 1.5 * Math.sin(x * 0.041 + y * 0.01);
    const band = Math.sin(phase);
    lum[y * W + x] = 22 * band + 8 * Math.sin(phase * 3.1) + (rand() - 0.5) * 10;
    sat[y * W + x] = 0.25 * band + (rand() - 0.5) * 0.1;
  }
  for (let k = 0; k < 24; k++) {
    const y0 = rand() * H, x0 = rand() * W - 80, length = 120 + rand() * 200;
    for (let t = 0; t < length; t++) {
      const x = Math.round(x0 + t), y = Math.round(y0 + 3 * Math.sin((x0 + t) * 0.015));
      if (x >= 0 && y >= 0 && x < W && y < H) { lum[y * W + x]! -= 36; sat[y * W + x]! += 0.3; }
    }
  }
  for (let k = 0; k < 260; k++) {
    const y0 = Math.floor(rand() * H), x0 = Math.floor(rand() * W), length = 5 + Math.floor(rand() * 8);
    for (let t = 0; t < length; t++) {
      const x = x0 + t, y = Math.round(y0 + 3 * Math.sin(x * 0.015));
      if (x < W && y >= 0 && y < H) lum[y * W + x]! -= 30;
    }
  }
  const data = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    const l = lum[i]!, s = 1 + sat[i]!;
    data.set([clamp(150 + l), clamp(100 + l * 0.8 - 12 * (s - 1)), clamp(62 + l * 0.5 - 30 * (s - 1)), 255], i * 4);
  }
  return data;
}

/** A twill of two thread colours with a diagonal rib, uneven yarn and a heather of off-colour fibres. */
function wovenFabric(seed: number): Uint8Array {
  const rand = lcg(seed);
  const data = new Uint8Array(W * H * 4);
  const warp = [52, 64, 118], weft = [168, 150, 112];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const onWarp = ((x >> 1) + (y >> 1)) % 4 < 2;
    const base = onWarp ? warp : weft;
    const thread = onWarp ? Math.sin(y * 1.6) * 10 : Math.sin(x * 1.6) * 10;
    const l = thread + (rand() - 0.5) * 16;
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

describe('textured surfaces without crumbs', () => {
  it.each([1, 2, 3])('finds no specks on clean wood grain (seed %i)', seed => {
    const result = run(woodGrain(seed));
    expect(result.status === 'found' ? result.count : 0).toBe(0);
  });

  it.each([1, 2, 3])('finds no specks on clean woven fabric (seed %i)', seed => {
    const result = run(wovenFabric(seed));
    expect(result.status === 'found' ? result.count : 0).toBe(0);
  });
});

describe('small defects without a noun', () => {
  it('finds crumbs on a named surface outside protected parts, from masks alone', () => {
    const { data, crumbs } = chromaCrumbs(9);
    // A table the segmenter cut each crumb out of, and a protected object holding a crumb-coloured mark at its rim.
    const surface = all();
    for (const c of crumbs) for (const i of c) surface[i] = 0;
    const protect = new Uint8Array(W * H);
    const plate = disc(300, 200, 24).filter(i => !crumbs.some(c => c.includes(i)));
    for (const i of plate) { protect[i] = 1; paint(data, [i], [230, 230, 232]); }
    const rim = disc(300, 177, 2.5);
    paint(data, rim, BROWN);
    const result = findSmallDefects({ source: { width: W, height: H, data }, surface, protect });
    expect(result.status).toBe('found');
    const alpha = result.status === 'found' ? result.alpha : new Uint8Array(W * H);
    const nearPlate = crumbs.filter(c => c.some(i => Math.hypot((i % W) - 300, Math.floor(i / W) - 200) < 40));
    const elsewhere = crumbs.filter(c => !nearPlate.includes(c));
    expect(elsewhere.filter(c => covered(alpha, c)).length).toBeGreaterThanOrEqual(elsewhere.length - 1);
    expect(plate.filter(i => alpha[i]! > 0)).toHaveLength(0);
    expect(rim.filter(i => alpha[i]! > 0)).toHaveLength(0);
  });

  it('keeps every write inside `within`', () => {
    const { data } = chromaCrumbs(9);
    const within = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W / 2; x++) within[y * W + x] = 255;
    const result = findSmallDefects({ source: { width: W, height: H, data }, within });
    const alpha = result.status === 'found' ? result.alpha : new Uint8Array(W * H);
    for (let i = 0; i < alpha.length; i++) if (!within[i]) expect(alpha[i]).toBe(0);
  });
});

describe('the late passes (second sign, rim+shadow pairs) stay out of every fixture above', () => {
  const traced = (data: Uint8Array, allowed = all()) => {
    const trace: ScatteredSpeckTrace = { secondSign: 0, pairs: 0 };
    detectScatteredSpecks({ source: { width: W, height: H, data }, allowed, polarity: null, plural: true, trace });
    return trace;
  };
  const none = { secondSign: 0, pairs: 0 };

  it('isoluminant crumbs, the clean laminate and the frame-edge fixture', () => {
    expect(traced(chromaCrumbs().data)).toEqual(none);
    expect(traced(chromaCrumbs(9).data)).toEqual(none);
    expect(traced(laminate(3))).toEqual(none);
    const { data, mug } = (() => {
      const d = laminate(5);
      const m = new Uint8Array(W * H);
      for (const i of disc(150, 110, 30)) { m[i] = 1; paint(d, [i], [108, 128, 78]); }
      for (const c of [disc(0, 60, 3), disc(80, 120, 2.5), disc(180, 110, 3)]) paint(d, c, [74, 62, 54]);
      return { data: d, mug: m };
    })();
    expect(traced(data, Uint8Array.from(mug, v => (v ? 0 : 1)))).toEqual(none);
  });

  it.each([1, 2, 3])('wood grain and woven fabric (seed %i)', seed => {
    expect(traced(woodGrain(seed))).toEqual(none);
    expect(traced(wovenFabric(seed))).toEqual(none);
  });

  it('findSmallDefects on the plate fixture', () => {
    const { data, crumbs } = chromaCrumbs(9);
    const surface = all();
    for (const c of crumbs) for (const i of c) surface[i] = 0;
    const protect = new Uint8Array(W * H);
    for (const i of disc(300, 200, 24)) { protect[i] = 1; paint(data, [i], [230, 230, 232]); }
    const trace: ScatteredSpeckTrace = { secondSign: 0, pairs: 0 };
    findSmallDefects({ source: { width: W, height: H, data }, surface, protect, trace });
    expect(trace).toEqual(none);
  });
});
