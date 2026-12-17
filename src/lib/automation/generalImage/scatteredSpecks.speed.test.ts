import { describe, expect, it, vi } from 'vitest';
import { dilate } from '@/lib/marketplace/morphology';
import type { RgbaImage } from '@/lib/marketplace/types';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { labPlanes } from './sources/removalWitnessKernel';
import type * as Specks from './scatteredSpecks';

// tl4-speckfast: the detector runs its responses (main and second-sign grey top-hats, the chroma pass and its Lab work,
// both paired line-suppressed top-hats) on the box of the pixels they can admit plus each window's margin, and skips
// the neighbourhood zone's dilation when the main pass refused nothing. That must be exact arithmetic, not a retune:
// the full-frame detector as it stood before (cx/tl4-speckfast's base, main 8b14e4dd7) is kept at the bottom of this
// file as the reference, and
//   1. every existing scatteredSpecks*.test.ts case runs again here with each detector call checked against it
//      (status, count, confidence, trace, and byte-identical core and alpha);
//   2. 20 seeded synthetic tables (wood, fabric, speckled stone, plain) with surfaces of many shapes, full frame
//      included, give the same output;
//   3. at 1536x1024 with the surface on 40% of the frame it is clearly faster (median of 5 interleaved runs).

const checked = vi.hoisted(() => ({ calls: 0, found: 0 }));

vi.mock('./scatteredSpecks', async importOriginal => {
  const real = await importOriginal<typeof Specks>();
  const sameAs = (got: Specks.ScatteredSpeckResult, want: ReferenceResult, what: string) => {
    expect(got.status, what).toBe(want.status);
    if (got.status === 'none' && want.status === 'none') expect(got.why, what).toBe(want.why);
    if (got.status === 'found' && want.status === 'found') {
      expect([got.count, got.confidence], what).toEqual([want.count, want.confidence]);
      expect(Buffer.from(got.core).equals(Buffer.from(want.core)), `${what}: core`).toBe(true);
      expect(Buffer.from(got.alpha).equals(Buffer.from(want.alpha)), `${what}: alpha`).toBe(true);
      checked.found++;
    }
    checked.calls++;
  };
  const traced = <I extends { trace?: Specks.ScatteredSpeckTrace }>(
    input: I, run: (input: I) => Specks.ScatteredSpeckResult, reference: (input: I) => ReferenceResult, what: string,
  ) => {
    const before = input.trace ? { ...input.trace } : null;
    const got = run(input);
    const refTrace = { secondSign: 0, pairs: 0 };
    const want = reference({ ...input, trace: input.trace ? refTrace : undefined });
    sameAs(got, want, what);
    if (input.trace && before) {
      expect([input.trace.secondSign - before.secondSign, input.trace.pairs - before.pairs], `${what}: trace`)
        .toEqual([refTrace.secondSign, refTrace.pairs]);
    }
    return got;
  };
  return {
    ...real,
    detectScatteredSpecks: (input: Parameters<typeof real.detectScatteredSpecks>[0]) =>
      traced(input, real.detectScatteredSpecks, referenceDetect, 'detectScatteredSpecks'),
    findSmallDefects: (input: Parameters<typeof real.findSmallDefects>[0]) =>
      traced(input, real.findSmallDefects, referenceFind, 'findSmallDefects'),
  };
});

// The existing cases, each detector call checked against the reference by the mock above.
import './scatteredSpecks.test';
import './scatteredSpecks.pairs.test';
import './scatteredSpecks.surround.test';

const actual = await vi.importActual<typeof Specks>('./scatteredSpecks');

describe('tl4-speckfast: the existing cases', () => {
  it('checked every detector call of the existing cases against the full-frame reference', () => {
    // Runs after the imported files' cases (vitest runs a file's top-level suites in order).
    expect(checked.calls).toBeGreaterThan(40);
    expect(checked.found).toBeGreaterThan(15);
    console.info(`[tl4-speckfast] existing cases: ${checked.calls} detector calls checked, ${checked.found} found`);
  });
});

function lcg(seed: number) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}
// w-yieldtests: the long cases below are synchronous loops of tens of seconds under load, which starves the vitest
// worker's event loop past vitest's fixed 60 s RPC timeout ('Timeout calling "onTaskUpdate"') and fails a green run.
// Each loop yields here between iterations; the inputs, the checks and the timings are unchanged.
const yieldToEventLoop = () => new Promise<void>((resolve) => setImmediate(resolve));
const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
type Rgb = readonly [number, number, number];
const lumaOf = (c: Rgb) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

type Kind = 'wood' | 'fabric' | 'stone' | 'plain';

/** A synthetic table of `kind` around `base`, with planted crumbs of every kind the passes look for. */
function table(kind: Kind, seed: number, w: number, h: number, base: Rgb): Uint8Array {
  const rand = lcg(seed);
  const lum = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (kind === 'wood') {
      const phase = y * 0.27 + 3 * Math.sin(x * 0.015) + 1.5 * Math.sin(x * 0.041 + y * 0.01);
      lum[i] = 14 * Math.sin(phase) + 5 * Math.sin(phase * 3.1) + (rand() - 0.5) * 8;
    } else if (kind === 'fabric') {
      lum[i] = 5 * Math.sin(x * 1.3) * Math.sin(y * 1.3) + 3 * Math.sin(y * 0.11 + x * 0.02) + (rand() - 0.5) * 8;
    } else {
      lum[i] = (rand() - 0.5) * 10;
    }
  }
  if (kind === 'wood') {
    for (let k = 0; k < (w * h) / 3600; k++) {
      const y0 = rand() * h, x0 = rand() * w - 80, length = 120 + rand() * 200;
      for (let t = 0; t < length; t++) {
        const x = Math.round(x0 + t), y = Math.round(y0 + 3 * Math.sin((x0 + t) * 0.015));
        if (x >= 0 && y >= 0 && x < w && y < h) lum[y * w + x]! -= 26;
      }
    }
  }
  const k0 = lumaOf(base);
  const data = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const k = (k0 + lum[i]!) / k0;
    data[i * 4] = clamp(base[0] * k); data[i * 4 + 1] = clamp(base[1] * k); data[i * 4 + 2] = clamp(base[2] * k); data[i * 4 + 3] = 255;
  }
  const paint = (cx: number, cy: number, r: number, rgb: Rgb) => {
    for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
      if (x < 0 || y < 0 || x >= w || y >= h || (x - cx) ** 2 + (y - cy) ** 2 > r * r) continue;
      data.set(rgb, (y * w + x) * 4);
    }
  };
  if (kind === 'stone') {
    for (let k = 0; k < w * h * 0.004; k++) {
      const v = rand() < 0.5 ? 40 + rand() * 30 : 215 + rand() * 30;
      paint(rand() * w, rand() * h, 0.7 + rand() * 2.2, [clamp(v), clamp(v - 1), clamp(v - 3)]);
    }
  }
  // A glare patch with sheen streaks (the neighbourhood pass's zone) on half the tables.
  if (seed % 2) {
    const gx = w * (0.3 + rand() * 0.3), gy = h * (0.3 + rand() * 0.3), gr = Math.min(w, h) * 0.12;
    for (let y = Math.max(0, Math.floor(gy - gr)); y < Math.min(h, gy + gr); y++) {
      for (let x = Math.max(0, Math.floor(gx - gr)); x < Math.min(w, gx + gr); x++) {
        const d = Math.hypot(x - gx, y - gy) / gr;
        if (d > 1) continue;
        const lift = 70 * (1 - d) * (0.6 + 0.4 * Math.sin(x * 0.5 + y * 0.12));
        for (let c = 0; c < 3; c++) data[(y * w + x) * 4 + c] = clamp(data[(y * w + x) * 4 + c]! + lift);
      }
    }
  }
  const crumbs = 6 + Math.floor(rand() * 10);
  for (let k = 0; k < crumbs; k++) {
    const cx = 10 + rand() * (w - 20), cy = 10 + rand() * (h - 20), r = 1.5 + rand() * 3;
    const style = k % 4;
    if (style === 0) paint(cx, cy, r, [235, 230, 220]);
    else if (style === 1) paint(cx, cy, r, [45, 40, 35]);
    else if (style === 2) paint(cx, cy, r, [clamp(base[0] + 40), clamp(base[1] - 5), clamp(base[2] - 45)]);
    else {
      // A lit rim beside its own shadow.
      paint(cx - r / 2, cy, r / 2 + 0.5, [clamp(base[0] * 1.25), clamp(base[1] * 1.25), clamp(base[2] * 1.25)]);
      paint(cx + r / 2, cy, r / 2 + 0.5, [clamp(base[0] * 0.75), clamp(base[1] * 0.75), clamp(base[2] * 0.75)]);
    }
  }
  return data;
}

/** A surface of one of several shapes; shape 0 is the whole frame. */
function surface(shape: number, seed: number, w: number, h: number): Uint8Array {
  const rand = lcg(seed * 7 + 3);
  const mask = new Uint8Array(w * h);
  const x0 = Math.floor(rand() * w * 0.3), y0 = Math.floor(rand() * h * 0.3);
  const x1 = w - 1 - Math.floor(rand() * w * 0.3), y1 = h - 1 - Math.floor(rand() * h * 0.3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let inside: boolean;
    if (shape === 0) inside = true;
    else if (shape === 1) inside = x >= x0 && x <= x1 && y >= y0 && y <= y1;
    else if (shape === 2) inside = ((x - (x0 + x1) / 2) / ((x1 - x0) / 2)) ** 2 + ((y - (y0 + y1) / 2) / ((y1 - y0) / 2)) ** 2 <= 1;
    // A receding table: a trapezoid touching the bottom edge, with a protected mug cut out of it.
    else inside = y >= y0 && x >= x0 * (1 - (y - y0) / h) && x <= x1 + (w - x1) * ((y - y0) / h)
      && Math.hypot(x - w / 2, y - (y0 + h) / 2) > Math.min(w, h) * 0.1;
    mask[y * w + x] = inside ? 1 : 0;
  }
  return mask;
}

/**
 * Crumbs of each kind a few pixels inside each side of the surface's box, where a response cut short by its crop
 * would differ from the full-frame one (a window too small to reach past a crumb would fit inside it).
 */
function plantEdgeCrumbs(data: Uint8Array, allowed: Uint8Array, w: number, h: number, base: Rgb): void {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let i = 0; i < w * h; i++) if (allowed[i]) {
    const x = i % w, y = (i - x) / w;
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  const colours: Rgb[] = [[235, 230, 220], [45, 40, 35], [clamp(base[0] + 40), clamp(base[1] - 5), clamp(base[2] - 45)]];
  const spots: [number, number][] = [];
  for (const t of [0.3, 0.5, 0.7]) {
    spots.push([x0 + 6, y0 + (y1 - y0) * t], [x1 - 6, y0 + (y1 - y0) * t], [x0 + (x1 - x0) * t, y0 + 6], [x0 + (x1 - x0) * t, y1 - 6]);
  }
  spots.forEach(([cx, cy], k) => {
    for (let y = Math.floor(cy - 2); y <= Math.ceil(cy + 2); y++) for (let x = Math.floor(cx - 2); x <= Math.ceil(cx + 2); x++) {
      if (x < 0 || y < 0 || x >= w || y >= h || (x - cx) ** 2 + (y - cy) ** 2 > 4) continue;
      data.set(colours[k % 3]!, (y * w + x) * 4);
    }
  });
}

describe('tl4-speckfast: 20 seeded synthetic tables', () => {
  const kinds: Kind[] = ['wood', 'fabric', 'stone', 'plain'];
  const bases: Rgb[] = [[150, 112, 80], [205, 200, 192], [120, 118, 116], [96, 72, 56], [182, 176, 168]];
  const cases = Array.from({ length: 20 }, (_, k) => ({
    seed: 101 + k, kind: kinds[k % 4]!, base: bases[k % 5]!, shape: k % 4, polarity: ([null, null, null, 'light', 'dark'] as const)[k % 5]!,
  }));
  it('gives byte-identical output to the full-frame reference on every table, surface shape and polarity', async () => {
    const w = 420, h = 300;
    const tally = { found: 0, cropped: 0, secondSign: 0, pairs: 0 };
    for (const c of cases) {
      await yieldToEventLoop();
      const allowed = surface(c.shape, c.seed, w, h);
      const data = table(c.kind, c.seed, w, h, c.base);
      plantEdgeCrumbs(data, allowed, w, h, c.base);
      const source = { width: w, height: h, data };
      const trace = { secondSign: 0, pairs: 0 }, refTrace = { secondSign: 0, pairs: 0 };
      const got = actual.detectScatteredSpecks({ source, allowed, polarity: c.polarity, plural: true, trace });
      const want = referenceDetect({ source, allowed, polarity: c.polarity, plural: true, trace: refTrace });
      const what = `${c.kind} seed ${c.seed} shape ${c.shape} polarity ${c.polarity}`;
      expect(got.status, what).toBe(want.status);
      expect(trace, what).toEqual(refTrace);
      if (got.status === 'found' && want.status === 'found') {
        expect([got.count, got.confidence], what).toEqual([want.count, want.confidence]);
        expect(Buffer.from(got.core).equals(Buffer.from(want.core)), `${what}: core`).toBe(true);
        expect(Buffer.from(got.alpha).equals(Buffer.from(want.alpha)), `${what}: alpha`).toBe(true);
        tally.found++;
      } else if (got.status === 'none' && want.status === 'none') expect(got.why, what).toBe(want.why);
      if (c.shape) tally.cropped++;
      tally.secondSign += trace.secondSign;
      tally.pairs += trace.pairs;
      // The same table through findSmallDefects, with a protected part and a `within` bound.
      const protect = new Uint8Array(w * h), within = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        if (Math.hypot(x - w * 0.7, y - h * 0.3) < 30) protect[y * w + x] = 1;
        if (x > w * 0.1 && y > h * 0.05) within[y * w + x] = 255;
      }
      const viaMasks = { source, surface: allowed, protect, within, polarity: c.polarity, plural: true } as const;
      const gotMasks = actual.findSmallDefects(viaMasks), wantMasks = referenceFind(viaMasks);
      expect(gotMasks.status, `${what} via masks`).toBe(wantMasks.status);
      if (gotMasks.status === 'found' && wantMasks.status === 'found') {
        expect(Buffer.from(gotMasks.core).equals(Buffer.from(wantMasks.core)), `${what} via masks: core`).toBe(true);
        expect(Buffer.from(gotMasks.alpha).equals(Buffer.from(wantMasks.alpha)), `${what} via masks: alpha`).toBe(true);
        tally.found++;
      }
    }
    console.info('[tl4-speckfast] identity over 20 tables', JSON.stringify(tally));
    // The tables reach the passes the change touches, not only early exits.
    expect(tally.found).toBeGreaterThanOrEqual(15);
    expect(tally.cropped).toBe(15);
    expect(tally.secondSign + tally.pairs).toBeGreaterThan(0);
  }, 120_000);
});

describe('tl4-speckfast: each cropped response equals the full-frame one inside its box', () => {
  it('matches the reference squareTopHat, directionalTopHat and chromaTopHat at every pixel of the box', async () => {
    const { maskBox, squareTopHatWithin, directionalTopHatWithin, chromaTopHat } = actual.scatteredSpeckResponsesForTest;
    const w = 300, h = 200;
    let pixels = 0, boxes = 0;
    for (let k = 0; k < 12; k++) {
      await yieldToEventLoop();
      const rand = lcg(900 + k);
      const data = table((['wood', 'fabric', 'stone', 'plain'] as const)[k % 4], 900 + k, w, h, [[150, 112, 80], [205, 200, 192], [96, 72, 56]][k % 3] as unknown as Rgb);
      // Speckle the whole frame with strong colour and brightness spots, so every window edge has something to see.
      for (let t = 0; t < 400; t++) data.set([rand() * 255, rand() * 255, rand() * 255].map(clamp), Math.floor(rand() * w * h) * 4);
      const source = { width: w, height: h, data };
      const luma = new Uint8Array(w * h);
      for (let i = 0; i < w * h; i++) luma[i] = Math.round(0.2126 * data[i * 4]! + 0.7152 * data[i * 4 + 1]! + 0.0722 * data[i * 4 + 2]!);
      // A small blob anywhere (often near a frame edge), or a full-frame surface.
      const allowed = new Uint8Array(w * h);
      const cx = rand() * w, cy = rand() * h, rx = 8 + rand() * 90, ry = 8 + rand() * 60;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        if (k === 11 || ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1) allowed[y * w + x] = 1;
      }
      const box = maskBox(allowed, w, h)!;
      boxes++;
      for (const r of [3, 6, 11]) for (const light of [true, false]) {
        await yieldToEventLoop();
        const pairs: [Uint8Array, Uint8Array, string][] = [
          [squareTopHatWithin(luma, w, h, r, light, box), squareTopHat(luma, w, h, r, light), 'square'],
          [directionalTopHatWithin(luma, w, h, r, light, box), directionalTopHat(luma, w, h, r, light), 'directional'],
        ];
        if (light) pairs.push([chromaTopHat(source, allowed, r, box), referenceChromaTopHat(source, allowed, r), 'chroma']);
        for (const [got, want, what] of pairs) {
          for (let y = box.y0; y <= box.y1; y++) for (let x = box.x0; x <= box.x1; x++) {
            const i = y * w + x;
            if (got[i] !== want[i]) throw new Error(`${what} r ${r} light ${light} case ${k}: (${x}, ${y}) ${got[i]} != ${want[i]}`);
            pixels++;
          }
        }
      }
    }
    console.info(`[tl4-speckfast] cropped responses: ${pixels} box pixels over ${boxes} boxes equal the full-frame ones`);
    expect(pixels).toBeGreaterThan(100_000);
  }, 120_000);
});

describe('tl4-speckfast: speed at 1536x1024', () => {
  it('runs clearly faster than the full-frame reference with the surface on 40% of the frame', async () => {
    const w = 1536, h = 1024;
    // A centred 0.632 x 0.632 box: 40% of the frame.
    const allowed = new Uint8Array(w * h);
    const bw = Math.round(w * 0.632), bh = Math.round(h * 0.632), ox = Math.round((w - bw) / 2), oy = Math.round((h - bh) / 2);
    for (let y = oy; y < oy + bh; y++) allowed.fill(1, y * w + ox, y * w + ox + bw);
    const rows: Record<string, { before: number; after: number; ratio: number; fastestRatio: number }> = {};
    for (const [name, kind, base] of [['mid wood', 'wood', [150, 112, 80]], ['pale table', 'plain', [205, 200, 192]]] as const) {
      const source = { width: w, height: h, data: table(kind, name === 'mid wood' ? 4 : 6, w, h, base) };
      const before: number[] = [], after: number[] = [];
      let got = null as Specks.ScatteredSpeckResult | null, want = null as ReferenceResult | null;
      for (let run = 0; run < 5; run++) {
        // Interleaved in alternating order, so machine load and the other arm's garbage fall on both arms alike.
        const arms = [
          () => { const t = performance.now(); want = referenceDetect({ source, allowed, polarity: null, plural: true }); before.push(performance.now() - t); },
          () => { const t = performance.now(); got = actual.detectScatteredSpecks({ source, allowed, polarity: null, plural: true }); after.push(performance.now() - t); },
        ];
        // Yield between timed arms (never inside one), so the measurements are unchanged.
        for (const arm of run % 2 ? arms.reverse() : arms) { await yieldToEventLoop(); arm(); }
      }
      expect(got!.status).toBe(want!.status);
      if (got!.status === 'found' && want!.status === 'found') expect(Buffer.from(got!.core).equals(Buffer.from(want!.core))).toBe(true);
      const med = (v: number[]) => v.slice().sort((a, b) => a - b)[2]!;
      rows[name] = {
        before: Math.round(med(before)), after: Math.round(med(after)), ratio: Number((med(after) / med(before)).toFixed(2)),
        fastestRatio: Number((Math.min(...after) / Math.min(...before)).toFixed(2)),
      };
    }
    console.info('[tl4-speckfast] median of 5 runs, ms', JSON.stringify(rows));
    // Medians are reported; the bar is on the fastest run of each arm, which shared-machine load cannot make faster
    // (identical code measured median ratios from 0.74 to 1.59 on a loaded machine). The crop alone predicts ~0.6.
    for (const row of Object.values(rows)) expect(row.fastestRatio).toBeLessThan(0.75);
  }, 300_000);
});

// ---------------------------------------------------------------------------------------------------------------
// The reference: scatteredSpecks.ts as it stood on main at 8b14e4dd7 (full-frame responses), from
// `ScatteredSpeckResult` down, renamed. Do not edit; it is the old code path the new one must match byte for byte.
// ---------------------------------------------------------------------------------------------------------------

type ReferenceResult =
  | Readonly<{ status: 'found'; core: Uint8Array; alpha: Uint8Array; count: number; confidence: number }>
  | Readonly<{ status: 'none'; why: 'nothing' | 'texture' }>;

/** The largest speck the detector admits, for this frame: about 5% of the long edge across. */
function speckLimits(width: number, height: number): Readonly<{ maxDiameter: number; maxArea: number }> {
  const maxDiameter = Math.max(5, Math.round(Math.max(width, height) * 0.05));
  return { maxDiameter, maxArea: Math.ceil(Math.PI * (maxDiameter / 2) ** 2 * 1.15) };
}

/**
 * A text detector's surface mask leaves larger crumbs out as objects of their own. A hole in the surface no bigger
 * than a speck, enclosed by it (or by it and the photo's edge, for a crumb the frame cuts), is surface for the speck
 * search (0/1 in, 0/1 out); protected parts are cut later.
 */
function fillSpeckSizedSurfaceHoles(surface: Uint8Array, width: number, height: number): Uint8Array {
  const outside = new Uint8Array(surface.length);
  for (let i = 0; i < surface.length; i++) outside[i] = surface[i] ? 0 : 1;
  const { labels, components } = labelComponents(outside, width, height, 4);
  const { maxArea } = speckLimits(width, height);
  const small = new Set(components.filter(c => c.pixels <= maxArea).map(c => c.id));
  const filled = surface.slice();
  if (small.size) for (let i = 0; i < filled.length; i++) if (small.has(labels[i]!)) filled[i] = 1;
  return filled;
}

/** Sliding min (or max) over a window of 2r+1 along rows or columns (van Herk / Gil-Werman, O(1) per pixel). */
function filter1d(src: Uint8Array, width: number, height: number, r: number, horizontal: boolean, max: boolean): Uint8Array {
  const out = new Uint8Array(src.length);
  const length = horizontal ? width : height;
  const lines = horizontal ? height : width;
  const step = horizontal ? 1 : width;
  const span = 2 * r + 1;
  const g = new Uint8Array(length + span), h = new Uint8Array(length + span);
  const pick = max ? (a: number, b: number) => (a > b ? a : b) : (a: number, b: number) => (a < b ? a : b);
  const pad = max ? 0 : 255;
  for (let line = 0; line < lines; line++) {
    const base = horizontal ? line * width : line;
    const at = (k: number) => {
      const p = k - r;
      return p < 0 || p >= length ? pad : src[base + p * step]!;
    };
    const total = length + 2 * r;
    for (let k = 0; k < total; k++) g[k] = k % span === 0 ? at(k) : pick(g[k - 1]!, at(k));
    for (let k = total - 1; k >= 0; k--) h[k] = k % span === span - 1 || k === total - 1 ? at(k) : pick(h[k + 1]!, at(k));
    for (let p = 0; p < length; p++) out[base + p * step] = pick(h[p]!, g[p + span - 1]!);
  }
  return out;
}

function squareFilter(src: Uint8Array, width: number, height: number, r: number, max: boolean): Uint8Array {
  return filter1d(filter1d(src, width, height, r, true, max), width, height, r, false, max);
}

function median(values: number[]): number {
  if (!values.length) return 0;
  values.sort((a, b) => a - b);
  return values[values.length >> 1]!;
}

/**
 * Sliding min (or max) along straight lines of direction (dx, dy), covering about `r` pixels either side. Every
 * pixel lies on exactly one line: lines start where the previous step would leave the frame.
 */
function lineFilter(
  src: Uint8Array, width: number, height: number, r: number, dx: number, dy: number, max: boolean,
): Uint8Array {
  if (dy === 0) return filter1d(src, width, height, r, true, max);
  if (dx === 0) return filter1d(src, width, height, r, false, max);
  const out = new Uint8Array(src.length);
  const k = Math.max(1, Math.round(r / Math.hypot(dx, dy)));
  const span = 2 * k + 1;
  const longest = Math.max(width, height) + 2 * k + span;
  const index = new Int32Array(longest), g = new Uint8Array(longest), h = new Uint8Array(longest);
  const pad = max ? 0 : 255;
  for (let y0 = 0; y0 < height; y0++) for (let x0 = 0; x0 < width; x0++) {
    const px = x0 - dx, py = y0 - dy;
    if (px >= 0 && px < width && py >= 0 && py < height) continue;
    let length = 0;
    for (let x = x0, y = y0; x >= 0 && x < width && y >= 0 && y < height; x += dx, y += dy) index[length++] = y * width + x;
    const total = length + 2 * k;
    const at = (q: number) => {
      const p = q - k;
      return p < 0 || p >= length ? pad : src[index[p]!]!;
    };
    for (let q = 0; q < total; q++) {
      const v = at(q);
      g[q] = q % span === 0 ? v : max ? Math.max(g[q - 1]!, v) : Math.min(g[q - 1]!, v);
    }
    for (let q = total - 1; q >= 0; q--) {
      const v = at(q);
      h[q] = q % span === span - 1 || q === total - 1 ? v : max ? Math.max(h[q + 1]!, v) : Math.min(h[q + 1]!, v);
    }
    for (let p = 0; p < length; p++) {
      const a = h[p]!, b = g[p + span - 1]!;
      out[index[p]!] = max ? Math.max(a, b) : Math.min(a, b);
    }
  }
  return out;
}

const LINE_DIRECTIONS: readonly (readonly [number, number])[] = [
  [1, 0], [2, 1], [1, 1], [1, 2], [0, 1], [-1, 2], [-1, 1], [-2, 1],
];

/**
 * Line-suppressed top-hat: the least contrast a blob keeps under a linear closing (dark) or opening (light) in each
 * of eight directions. A speck is filled in from every direction; a grain line or sheen streak longer than the window
 * survives the pass along its own length, so its response is near zero.
 */
function directionalTopHat(luma: Uint8Array, width: number, height: number, r: number, light: boolean): Uint8Array {
  const least = new Uint8Array(luma.length).fill(255);
  for (const [dx, dy] of LINE_DIRECTIONS) {
    const background = light
      ? lineFilter(lineFilter(luma, width, height, r, dx, dy, false), width, height, r, dx, dy, true)
      : lineFilter(lineFilter(luma, width, height, r, dx, dy, true), width, height, r, dx, dy, false);
    for (let i = 0; i < least.length; i++) {
      const value = light ? luma[i]! - background[i]! : background[i]! - luma[i]!;
      if (value < least[i]!) least[i] = value;
    }
  }
  return least;
}

/** The neighbourhood pass's levels, as a share of the main pass's. */
const NEIGHBOURHOOD_EASE = 0.85;

/** The line-suppressed top-hat over one box of the frame (plus a margin for the windows); zero elsewhere. */
function directionalTopHatWithin(
  luma: Uint8Array, width: number, height: number, r: number, light: boolean,
  box: Readonly<{ bx0: number; by0: number; bx1: number; by1: number }>,
): Uint8Array {
  const margin = 2 * r + 2;
  const x0 = Math.max(0, box.bx0 - margin), y0 = Math.max(0, box.by0 - margin);
  const x1 = Math.min(width - 1, box.bx1 + margin), y1 = Math.min(height - 1, box.by1 + margin);
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  if (w === width && h === height) return directionalTopHat(luma, width, height, r, light);
  const crop = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) crop.set(luma.subarray((y + y0) * width + x0, (y + y0) * width + x0 + w), y * w);
  const part = directionalTopHat(crop, w, h, r, light);
  const least = new Uint8Array(luma.length);
  for (let y = 0; y < h; y++) least.set(part.subarray(y * w, (y + 1) * w), (y + y0) * width + x0);
  return least;
}

interface SpeckPass {
  readonly core: Uint8Array;
  readonly count: number;
  readonly coreArea: number;
  readonly contrastSum: number;
  /** Candidate blobs refused as too big or too long: specks merged with a sheen streak or grain land here. */
  readonly merged: Uint8Array;
}

/** The candidate (low) and admission (high) levels of a top-hat response, from its own spread over the surface. */
function surfaceLevels(hat: Uint8Array, allowed: Uint8Array): Readonly<{ low: number; high: number; mid: number }> {
  const samples: number[] = [];
  for (let i = 0; i < hat.length; i += 3) if (allowed[i]) samples.push(hat[i]!);
  const mid = median(samples.slice());
  const mad = median(samples.map(value => Math.abs(value - mid)));
  const sigma = Math.max(1, 1.4826 * mad);
  return { high: Math.max(20, mid + 4 * sigma), low: Math.max(10, mid + 2.5 * sigma), mid };
}

/**
 * Admits the small, roughly round, clearly contrasting blobs of one top-hat response inside `allowed`. `skip` marks
 * pixels an earlier pass already took. A `neighbourhood` read (of a line-suppressed response) admits blobs as flat as
 * foreshortened crumbs on a receding table, and judges each against the suppressed response of its ring, so a sheen
 * streak beside a crumb does not count as a busy ring. A `completes` read may finish a crumb an earlier pass took only
 * part of (the lit rim, not its shadow): a blob is then refused only when most of it is already taken, and taken
 * pixels do not count as its ring.
 */
function admitSpecks(input: {
  readonly hat: Uint8Array; readonly luma: Uint8Array; readonly allowed: Uint8Array; readonly light: boolean;
  readonly width: number; readonly height: number; readonly levels: Readonly<{ low: number; high: number }>;
  readonly skip?: Uint8Array; readonly neighbourhood?: boolean; readonly chroma?: boolean; readonly completes?: boolean;
}): SpeckPass {
  const { hat, luma, allowed, light, width, height, skip, neighbourhood, chroma, completes } = input;
  const { low, high } = input.levels;
  const maxElongation = neighbourhood ? 4 : 3;
  // The main pass compares luma with its ring; the neighbourhood and chroma passes compare their own response.
  const onResponse = neighbourhood || chroma;
  const value = onResponse ? hat : luma;
  const n = width * height;
  const candidate = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (allowed[i] && hat[i]! >= low) candidate[i] = 1;
  const { labels, components } = labelComponents(candidate, width, height, 8);
  const { maxArea, maxDiameter } = speckLimits(width, height);
  const core = new Uint8Array(n), merged = new Uint8Array(n);
  const mark = (target: Uint8Array, id: number, x0: number, y0: number, x1: number, y1: number) => {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const i = y * width + x;
      if (labels[i] === id) target[i] = 255;
    }
  };
  let count = 0, coreArea = 0, contrastSum = 0;
  for (const component of components) {
    const a = component.pixels;
    const { x: x0, y: y0 } = component.box;
    const x1 = x0 + component.box.width - 1, y1 = y0 + component.box.height - 1;
    const id = component.id;
    if (a < 2) continue;
    if (a > maxArea || component.box.width > maxDiameter * 1.4 || component.box.height > maxDiameter * 1.4) {
      mark(merged, id, x0, y0, x1, y1);
      continue;
    }
    let peak = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sum = 0, touches = false, takenPixels = 0;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const i = y * width + x;
      if (labels[i] !== id) continue;
      peak = Math.max(peak, hat[i]!);
      sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y; sum += value[i]!;
      if (skip?.[i]) takenPixels++;
      // A blob cut by a protected part or the surface edge may be the edge of something else. The photo's own edge
      // is not such a cut: a crumb there is judged on the sides the frame keeps.
      if ((x > 0 && !allowed[i - 1]) || (x < width - 1 && !allowed[i + 1])
        || (y > 0 && !allowed[i - width]) || (y < height - 1 && !allowed[i + width])) touches = true;
    }
    const taken = completes ? takenPixels * 2 >= a : takenPixels > 0;
    if (peak < high || touches || taken) continue;
    // Shape: a grain streak is long and thin, a crumb is roughly round.
    const mx = sx / a, my = sy / a;
    const cxx = sxx / a - mx * mx + 1 / 12, cyy = syy / a - my * my + 1 / 12, cxy = sxy / a - mx * my;
    const tr = cxx + cyy, det = cxx * cyy - cxy * cxy, disc = Math.sqrt(Math.max(0, tr * tr / 4 - det));
    const elongation = Math.sqrt((tr / 2 + disc) / Math.max(1e-6, tr / 2 - disc));
    if (elongation > maxElongation) {
      mark(merged, id, x0, y0, x1, y1);
      continue;
    }
    // Ring: the allowed surface right around the blob must be calm next to the blob's own contrast.
    const ring: number[] = [];
    const pad = 3;
    for (let y = Math.max(0, y0 - pad); y <= Math.min(height - 1, y1 + pad); y++) {
      for (let x = Math.max(0, x0 - pad); x <= Math.min(width - 1, x1 + pad); x++) {
        const i = y * width + x;
        if (labels[i] !== id && allowed[i] && !candidate[i] && !(completes && skip?.[i])) ring.push(value[i]!);
      }
    }
    if (ring.length < 8) continue;
    const ringMean = ring.reduce((acc, v) => acc + v, 0) / ring.length;
    const ringStd = Math.sqrt(ring.reduce((acc, v) => acc + (v - ringMean) ** 2, 0) / ring.length);
    const contrast = light || onResponse ? sum / a - ringMean : ringMean - sum / a;
    if (contrast < Math.max(high * 0.6, 3 * ringStd)) continue;
    mark(core, id, x0, y0, x1, y1);
    count++;
    coreArea += a;
    contrastSum += contrast / Math.max(1, ringStd);
  }
  return { core, count, coreArea, contrastSum, merged };
}

/** Response levels per Lab unit of chroma distance. */
const CHROMA_SCALE = 2;

/**
 * The surface's own colour, block by block: the median a* and b* of the allowed pixels in blocks of `block` pixels
 * (larger than any speck, so specks never move it), read back bilinearly between block centres.
 */
function surroundChroma(
  a: Float32Array, b: Float32Array, allowed: Uint8Array, width: number, height: number, block: number,
): Readonly<{ a: Float32Array; b: Float32Array }> {
  const cols = Math.max(1, Math.ceil(width / block)), rows = Math.max(1, Math.ceil(height / block));
  const ga = new Float32Array(cols * rows), gb = new Float32Array(cols * rows), known = new Uint8Array(cols * rows);
  const allA: number[] = [], allB: number[] = [];
  for (let gy = 0; gy < rows; gy++) for (let gx = 0; gx < cols; gx++) {
    const va: number[] = [], vb: number[] = [];
    for (let y = gy * block; y < Math.min(height, (gy + 1) * block); y += 2) {
      for (let x = gx * block; x < Math.min(width, (gx + 1) * block); x += 2) {
        const i = y * width + x;
        if (allowed[i]) { va.push(a[i]!); vb.push(b[i]!); }
      }
    }
    if (va.length < 16) continue;
    ga[gy * cols + gx] = median(va);
    gb[gy * cols + gx] = median(vb);
    known[gy * cols + gx] = 1;
    allA.push(ga[gy * cols + gx]!); allB.push(gb[gy * cols + gx]!);
  }
  const fallbackA = median(allA), fallbackB = median(allB);
  for (let g = 0; g < known.length; g++) if (!known[g]) { ga[g] = fallbackA; gb[g] = fallbackB; }
  const outA = new Float32Array(width * height), outB = new Float32Array(width * height);
  const x0s = new Int32Array(width), x1s = new Int32Array(width), txs = new Float32Array(width);
  for (let x = 0; x < width; x++) {
    const fx = Math.max(0, Math.min(cols - 1, (x + 0.5) / block - 0.5));
    x0s[x] = Math.floor(fx); x1s[x] = Math.min(cols - 1, x0s[x]! + 1); txs[x] = fx - x0s[x]!;
  }
  for (let y = 0; y < height; y++) {
    const fy = Math.max(0, Math.min(rows - 1, (y + 0.5) / block - 0.5));
    const r0 = Math.floor(fy) * cols, r1 = Math.min(rows - 1, Math.floor(fy) + 1) * cols, ty = fy - Math.floor(fy);
    for (let x = 0; x < width; x++) {
      const x0 = x0s[x]!, x1 = x1s[x]!, tx = txs[x]!, o = y * width + x;
      const topA = ga[r0 + x0]! + (ga[r0 + x1]! - ga[r0 + x0]!) * tx, botA = ga[r1 + x0]! + (ga[r1 + x1]! - ga[r1 + x0]!) * tx;
      const topB = gb[r0 + x0]! + (gb[r0 + x1]! - gb[r0 + x0]!) * tx, botB = gb[r1 + x0]! + (gb[r1 + x1]! - gb[r1 + x0]!) * tx;
      outA[o] = topA + (botA - topA) * ty;
      outB[o] = topB + (botB - topB) * ty;
    }
  }
  return { a: outA, b: outB };
}

/**
 * Chroma top-hat: each pixel's Lab (a*, b*) distance from its surface's own colour, less what a square larger than
 * any speck fits under that distance, in CHROMA_SCALE levels per Lab unit. A crumb as bright as its table but browner
 * answers here; a broad colour drift does not, and neither does the gap between two crumbs.
 */
function referenceChromaTopHat(source: RgbaImage, allowed: Uint8Array, r: number): Uint8Array {
  const { width, height } = source;
  const { a, b } = labPlanes(source);
  const surround = surroundChroma(a, b, allowed, width, height, Math.max(16, 4 * r));
  const n = width * height;
  const distance = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const da = a[i]! - surround.a[i]!, db = b[i]! - surround.b[i]!;
    distance[i] = Math.min(255, Math.round(Math.sqrt(da * da + db * db) * CHROMA_SCALE));
  }
  const opened = squareFilter(squareFilter(distance, width, height, r, false), width, height, r, true);
  const hat = new Uint8Array(n);
  for (let i = 0; i < n; i++) hat[i] = distance[i]! - opened[i]!;
  return hat;
}

/** The chroma pass's floor: 12 Lab units admit, 6 make a candidate (JPEG chroma noise stays well under). */
const CHROMA_FLOOR = { low: 6 * CHROMA_SCALE, high: 12 * CHROMA_SCALE } as const;

/** The median grey top-hat, either sign, above which a surface counts as speckled stone for the late passes. */
const SPECKLED_MID = 48;

/** A surface whose own texture answers everywhere is not crumbs. */
function isTexture(pass: SpeckPass, allowedArea: number): boolean {
  return pass.count > 1500 || pass.coreArea > allowedArea * 0.04;
}

/** Grey top-hat: what a square larger than any speck cannot fit under (light) or over (dark). */
function squareTopHat(luma: Uint8Array, width: number, height: number, r: number, light: boolean): Uint8Array {
  const background = light
    ? squareFilter(squareFilter(luma, width, height, r, false), width, height, r, true)
    : squareFilter(squareFilter(luma, width, height, r, true), width, height, r, false);
  const hat = new Uint8Array(luma.length);
  for (let i = 0; i < hat.length; i++) hat[i] = light ? luma[i]! - background[i]! : background[i]! - luma[i]!;
  return hat;
}

/** The paired pass's levels, as a share of each sign's own main-pass levels. */
const PAIR_EASE = 0.3;
/** The two halves' spread (light mean less dark mean), in standard deviations of their ring. */
const PAIR_SPREAD_SIGMA = 3;
/** The least contrast each half keeps against its ring, as the main pass's own floor (`surfaceLevels`). */
const PAIR_FLOOR = 20;

/**
 * Admits a lit rim beside its own shadow: one small compact blob made of a light part and a dark part that touch.
 * Each half alone is too faint for its sign's main pass, so the halves are found on line-suppressed responses (grain
 * lines and bands do not answer them) at PAIR_EASE of each sign's main levels. The pair must be speck-sized and roughly
 * round as a whole; each half's mean must clear its ring by PAIR_FLOOR and by PAIR_EASE of its sign's admission level;
 * and the two halves together must span PAIR_SPREAD_SIGMA of the ring's own spread. A blob with only one sign is left
 * to the single-sign passes. `skip` marks pixels earlier passes took: a pair may complete a crumb whose one half they
 * took, never one they took part of on both sides.
 */
function admitPairs(input: {
  readonly lightHat: Uint8Array; readonly darkHat: Uint8Array; readonly luma: Uint8Array; readonly allowed: Uint8Array;
  readonly width: number; readonly height: number; readonly skip: Uint8Array;
  readonly lightLevels: Readonly<{ low: number; high: number }>; readonly darkLevels: Readonly<{ low: number; high: number }>;
}): SpeckPass {
  const { lightHat, darkHat, luma, allowed, width, height, skip, lightLevels, darkLevels } = input;
  const n = width * height;
  // On a calm surface the eased levels sink into sensor noise; half the contrast floor keeps noise out of the halves.
  const lightLow = Math.max(PAIR_FLOOR / 2, lightLevels.low * PAIR_EASE), darkLow = Math.max(PAIR_FLOOR / 2, darkLevels.low * PAIR_EASE);
  const lightHigh = lightLevels.high * PAIR_EASE, darkHigh = darkLevels.high * PAIR_EASE;
  // 1 light, 2 dark; a pixel answering both takes the sign it clears by the larger share.
  const side = new Uint8Array(n), candidate = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (!allowed[i]) continue;
    const l = lightHat[i]! / lightLow, d = darkHat[i]! / darkLow;
    if (l < 1 && d < 1) continue;
    side[i] = l >= d ? 1 : 2;
    candidate[i] = 1;
  }
  const { labels, components } = labelComponents(candidate, width, height, 8);
  const { maxArea, maxDiameter } = speckLimits(width, height);
  const core = new Uint8Array(n), merged = new Uint8Array(n);
  let count = 0, coreArea = 0, contrastSum = 0;
  for (const component of components) {
    const a = component.pixels;
    if (a < 4 || a > maxArea || component.box.width > maxDiameter * 1.4 || component.box.height > maxDiameter * 1.4) continue;
    const { x: x0, y: y0 } = component.box;
    const x1 = x0 + component.box.width - 1, y1 = y0 + component.box.height - 1;
    const id = component.id;
    let lightArea = 0, darkArea = 0, lightSum = 0, darkSum = 0;
    let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, touches = false, lightTaken = 0, darkTaken = 0;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const i = y * width + x;
      if (labels[i] !== id) continue;
      if (side[i] === 1) { lightArea++; lightSum += luma[i]!; } else { darkArea++; darkSum += luma[i]!; }
      sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
      if (skip[i]) { if (side[i] === 1) lightTaken++; else darkTaken++; }
      // As in every pass: a cut by a protected part or the surface edge refuses the pair; the photo's edge does not.
      if ((x > 0 && !allowed[i - 1]) || (x < width - 1 && !allowed[i + 1])
        || (y > 0 && !allowed[i - width]) || (y < height - 1 && !allowed[i + width])) touches = true;
    }
    // An earlier pass may have taken one half (the lit rim); the pair then completes the crumb.
    if (touches || (lightTaken && darkTaken) || lightArea < 2 || darkArea < 2) continue;
    const mx = sx / a, my = sy / a;
    const cxx = sxx / a - mx * mx + 1 / 12, cyy = syy / a - my * my + 1 / 12, cxy = sxy / a - mx * my;
    const tr = cxx + cyy, det = cxx * cyy - cxy * cxy, disc = Math.sqrt(Math.max(0, tr * tr / 4 - det));
    if (Math.sqrt((tr / 2 + disc) / Math.max(1e-6, tr / 2 - disc)) > 3) continue;
    const ring: number[] = [];
    const pad = 3;
    for (let y = Math.max(0, y0 - pad); y <= Math.min(height - 1, y1 + pad); y++) {
      for (let x = Math.max(0, x0 - pad); x <= Math.min(width - 1, x1 + pad); x++) {
        const i = y * width + x;
        if (labels[i] !== id && allowed[i] && !candidate[i] && !skip[i]) ring.push(luma[i]!);
      }
    }
    if (ring.length < 8) continue;
    const ringMean = ring.reduce((acc, v) => acc + v, 0) / ring.length;
    const ringStd = Math.max(1, Math.sqrt(ring.reduce((acc, v) => acc + (v - ringMean) ** 2, 0) / ring.length));
    const lightContrast = lightSum / lightArea - ringMean, darkContrast = ringMean - darkSum / darkArea;
    if (Math.min(lightContrast - Math.max(PAIR_FLOOR, lightHigh), darkContrast - Math.max(PAIR_FLOOR, darkHigh)) < 0) continue;
    if (lightContrast + darkContrast < PAIR_SPREAD_SIGMA * ringStd) continue;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const i = y * width + x;
      if (labels[i] === id) core[i] = 255;
    }
    count++;
    coreArea += a;
    contrastSum += (lightContrast + darkContrast) / ringStd;
  }
  return { core, count, coreArea, contrastSum, merged };
}

/** How often each pass added specks, for tests that prove a pass stayed out of a case. */
interface ReferenceTrace { secondSign: number; pairs: number }

/**
 * Finds small compact blobs inside `allowed` (the surface minus protected parts). A blob is admitted when it is
 * small for the frame, roughly round (grain streaks are long), clearly brighter (or darker) than its own ring, and
 * does not touch anything outside `allowed`. Too many blobs, or blobs covering a large share of the surface, mean the
 * surface texture itself answered, and nothing is returned.
 *
 * The main pass looks for the polarity the person named, or the one the surface's overall brightness suggests. On a
 * glare patch its candidates run together with the bright sheen streaks into blobs too big to be specks, and crumbs
 * there read darker or lighter than the patch from one crumb to the next. So, only inside those merged regions, a
 * neighbourhood pass looks again for both signs (or the named one) with a line-suppressed top-hat: streaks of sheen
 * and lines of grain do not answer it, specks do. It only adds blobs the main pass did not take.
 *
 * When the person named no polarity, a chroma pass then looks for blobs whose Lab colour stands out from their
 * surround (a light-brown crumb as bright as a grey table). It too only adds blobs earlier passes did not take, with
 * levels from its own spread over the surface, and is dropped whole when the surface's colour texture answers.
 *
 * Still with no polarity named, two late passes may complete or add specks; neither runs on a speckled surface
 * (granite, terrazzo: SPECKLED_MID). When the surface's brightness picked dark for the main pass, a second main pass
 * looks for light blobs with their own levels (a pale colourless crumb on a pale table), dropped whole when it looks
 * like texture. (The dark second sign is not run: on wood it admits the darkest pores.) Then a paired pass admits a lit
 * rim beside its own shadow whose halves are each too faint for their sign alone.
 */
function referenceDetect(input: {
  readonly source: RgbaImage;
  readonly allowed: Uint8Array;
  readonly polarity: 'light' | 'dark' | null;
  readonly plural: boolean;
  /** Counts the specks each late pass added (tests only). */
  readonly trace?: ReferenceTrace;
}): ReferenceResult {
  const { source, allowed } = input;
  const { width, height, data } = source;
  const n = width * height;
  const luma = new Uint8Array(n);
  const surfaceLuma: number[] = [];
  let allowedArea = 0;
  for (let i = 0; i < n; i++) {
    luma[i] = Math.round(0.2126 * data[i * 4]! + 0.7152 * data[i * 4 + 1]! + 0.0722 * data[i * 4 + 2]!);
    if (allowed[i]) { allowedArea++; if ((i & 7) === 0) surfaceLuma.push(luma[i]!); }
  }
  if (allowedArea < 64) return { status: 'none', why: 'nothing' };
  const light = input.polarity ? input.polarity === 'light' : median(surfaceLuma) < 150;
  const longEdge = Math.max(width, height);
  const { maxDiameter } = speckLimits(width, height);
  const r = Math.ceil(maxDiameter / 2) + 1;
  const hat = squareTopHat(luma, width, height, r, light);
  const mainLevels = surfaceLevels(hat, allowed);
  const main = admitSpecks({ hat, luma, allowed, light, width, height, levels: mainLevels });
  if (isTexture(main, allowedArea)) return { status: 'none', why: main.count < (input.plural ? 2 : 1) ? 'nothing' : 'texture' };
  let core = main.core, count = main.count, contrastSum = main.contrastSum;
  const lineRadius = Math.max(3, Math.ceil(maxDiameter / 4));
  const zone = squareFilter(main.merged, width, height, lineRadius, true);
  const within = new Uint8Array(n);
  let zoneArea = 0, bx0 = width, by0 = height, bx1 = -1, by1 = -1;
  for (let i = 0; i < n; i++) {
    if (!allowed[i] || !zone[i]) continue;
    within[i] = 1; zoneArea++;
    const x = i % width, y = (i - x) / width;
    if (x < bx0) bx0 = x;
    if (x > bx1) bx1 = x;
    if (y < by0) by0 = y;
    if (y > by1) by1 = y;
  }
  if (zoneArea >= 64) {
    // Both signs share the main pass's levels, eased a little because a line-suppressed response is never above the
    // square one. (A square closing's levels are useless here: on a glare patch it answers everywhere.)
    const levels = { low: mainLevels.low * NEIGHBOURHOOD_EASE, high: mainLevels.high * NEIGHBOURHOOD_EASE };
    for (const sign of input.polarity ? [light] : [light, !light]) {
      const least = directionalTopHatWithin(luma, width, height, lineRadius, sign, { bx0, by0, bx1, by1 });
      const pass = admitSpecks({
        hat: least, luma, allowed: within, light: sign, width, height, levels, skip: core, neighbourhood: true,
      });
      if (!pass.count || isTexture(pass, zoneArea)) continue;
      if (core === main.core) core = main.core.slice();
      for (let i = 0; i < n; i++) if (pass.core[i]) core[i] = 255;
      count += pass.count;
      contrastSum += pass.contrastSum;
    }
  }
  if (!input.polarity) {
    const hue = referenceChromaTopHat(source, allowed, r);
    const spread = surfaceLevels(hue, allowed);
    const levels = { low: Math.max(CHROMA_FLOOR.low, spread.low), high: Math.max(CHROMA_FLOOR.high, spread.high) };
    const pass = admitSpecks({ hat: hue, luma, allowed, light, width, height, levels, skip: core, chroma: true });
    if (pass.count && !isTexture(pass, allowedArea)) {
      if (core === main.core) core = main.core.slice();
      for (let i = 0; i < n; i++) if (pass.core[i]) core[i] = 255;
      count += pass.count;
      contrastSum += pass.contrastSum;
    }
    const otherHat = squareTopHat(luma, width, height, r, !light);
    const otherLevels = surfaceLevels(otherHat, allowed);
    // A surface whose typical pixel already stands far from its own local floor is speckled through and through
    // (granite, terrazzo): both late passes stay out of it.
    let texture = Math.max(mainLevels.mid, otherLevels.mid) >= SPECKLED_MID;
    // Pale crumbs on a pale table: the light sign, when the surface's brightness picked dark for the main pass.
    if (!texture && !light) {
      const other = admitSpecks({ hat: otherHat, luma, allowed, light: !light, width, height, levels: otherLevels, skip: core, completes: true });
      texture = isTexture(other, allowedArea);
      if (other.count && !texture) {
        if (core === main.core) core = main.core.slice();
        for (let i = 0; i < n; i++) if (other.core[i]) core[i] = 255;
        count += other.count;
        contrastSum += other.contrastSum;
        if (input.trace) input.trace.secondSign += other.count;
      }
    }
    if (!texture) {
      // Inside the neighbourhood zone (a glare patch) the neighbourhood pass already read both signs; pairs stay out.
      let outside = allowed;
      if (zoneArea) {
        outside = allowed.slice();
        for (let i = 0; i < n; i++) if (within[i]) outside[i] = 0;
      }
      const pairs = admitPairs({
        lightHat: directionalTopHat(luma, width, height, lineRadius, true),
        darkHat: directionalTopHat(luma, width, height, lineRadius, false),
        luma, allowed: outside, width, height, skip: core,
        lightLevels: light ? mainLevels : otherLevels, darkLevels: light ? otherLevels : mainLevels,
      });
      if (pairs.count && !isTexture(pairs, allowedArea)) {
        if (core === main.core) core = main.core.slice();
        for (let i = 0; i < n; i++) if (pairs.core[i]) core[i] = 255;
        count += pairs.count;
        contrastSum += pairs.contrastSum;
        if (input.trace) input.trace.pairs += pairs.count;
      }
    }
  }
  if (count < (input.plural ? 2 : 1)) return { status: 'none', why: 'nothing' };
  const halo = Math.max(1, Math.round(longEdge * 0.003));
  const alpha = squareFilter(core, width, height, halo, true);
  for (let i = 0; i < n; i++) if (!allowed[i]) alpha[i] = 0;
  const confidence = Math.min(0.95, Math.max(0.55, 0.5 + contrastSum / count / 40));
  return Object.freeze({ status: 'found', core, alpha, count, confidence });
}

/**
 * Small scattered defects from masks alone, with no noun to route on: the engine's way to ask for crumbs, dust or a
 * missed speck however they were named. `surface` (0/non-0, whole frame when absent) is where to look; speck-sized
 * gaps in it count as surface. `protect` (0/non-0) and a margin around it are never searched or written; `within`
 * (alpha, written where >= 128) bounds the search and every write.
 */
function referenceFind(input: {
  readonly source: RgbaImage;
  readonly surface?: Uint8Array | null;
  readonly protect?: Uint8Array | null;
  readonly within?: Uint8Array | null;
  readonly polarity?: 'light' | 'dark' | null;
  readonly plural?: boolean;
  readonly trace?: ReferenceTrace;
}): ReferenceResult {
  const { source } = input;
  const { width, height } = source;
  const n = width * height;
  const allowed = input.surface
    ? fillSpeckSizedSurfaceHoles(Uint8Array.from(input.surface, v => (v ? 1 : 0)), width, height)
    : new Uint8Array(n).fill(1);
  if (input.protect) {
    // Highlights along a protected edge look exactly like specks; keep a margin around every protected part.
    const sites = Uint8Array.from(input.protect, v => (v ? 1 : 0));
    const margin = dilate(sites, width, height, Math.max(2, Math.round(Math.max(width, height) * 0.008)));
    for (let i = 0; i < n; i++) if (margin[i]) allowed[i] = 0;
  }
  if (input.within) for (let i = 0; i < n; i++) if (input.within[i]! < 128) allowed[i] = 0;
  return referenceDetect({ source, allowed, polarity: input.polarity ?? null, plural: input.plural ?? true, trace: input.trace });
}
