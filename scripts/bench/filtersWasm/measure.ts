/**
 * Whole-image filters: JS (Float64 reference), JS with Float32 rows (resize only) and the WASM-SIMD module
 * (native/filters-wasm), on synthetic 12 MP and 24 MP images, median of 3 runs each, plus the WASM output's
 * distance from JS and the process RSS after the call (the WASM copy in/out is inside it).
 * Run: npx vite-node scripts/bench/filtersWasm/measure.ts [WxH,WxH] [median,retinex,resize,denoise,oilpaint,slic,match]
 *
 * `oilpaint` (Filters > Oil Paint, anisotropic Kuwahara at the dialog defaults) also ignores the size list: it
 * runs at the registry's 1200 working edge (1200x800), 1 MP and 4 MP on the partly transparent gradient frame,
 * JS and WASM interleaved, median of 3 each.
 *
 * `tv` (Filters > TV Denoise, Chambolle at the dialog defaults) and `aniso` (Edge-Preserving Smooth, Perona-Malik at
 * the dialog defaults) also ignore the size list: each runs at its registry working edge (TV 1024x683, anisotropic
 * 2048x1365) and at 2000x2000 (4 MP) on the opaque and the partly transparent gradient frame, JS and WASM
 * interleaved, median of 3.
 *
 * `sketch` (Filters > Ink Sketch, XDoG at the dialog defaults; no working-edge cap) runs at 1 MP, 4 MP and 12 MP, and
 * `surface` (Surface Blur, bilateral at the dialog defaults) at its 1600 working edge (1600x1067) and 4 MP, each on the
 * opaque and the partly transparent gradient frame, JS and WASM interleaved, median of 3.
 *
 * `slic` (Filters > Superpixel Mosaic, SLIC at the dialog defaults) runs at its 2048 working edge (2048x1365) and 4 MP,
 * and `match` (Filters > Match Color, uncapped) at 1 MP, 4 MP and 12 MP against the 1 MP opaque `synthetic` reference, each on
 * the opaque and the partly transparent gradient frame, JS and WASM interleaved, median of 3.
 *
 * `denoise` (Image > Denoise, Non-Local Means at the dialog defaults) ignores the size list: it runs at the
 * registry's 1024 working edge (1024x683) and at 2000x2000, on the partly transparent gradient frame.
 *
 * `retinex-ab` instead times two builds of filters.wasm against each other on the raw `retinex_rgba` export: the
 * module at BASE_WASM (e.g. main's, from `git show main:native/filters-wasm/filters.wasm`) and this checkout's,
 * a fresh instance per call (as the loader retires one after a large call), interleaved, median of 5, opaque and
 * partly transparent frames, plus the output distance between the two builds.
 *
 * `aniso-ab` (Edge-Preserving Smooth at the dialog defaults) times JS (`anisotropicDiffusion` with WASM off) against
 * the raw `anisotropic_rgba` export of the module at BASE_WASM and of this checkout's, a fresh instance per call, at
 * 1 MP and the 2048 working edge (2048x1365), opaque and partly transparent, three interleaved rounds, median of
 * each, plus each build's distance from JS. WASM times are the export call alone (copy in/out excluded).
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { resizeExportPixels } from '@/lib/export/resize';
import type { PixelBuffer } from '@/lib/export/exportFormats';
import { filtersWasmCallCount, loadFiltersWasm, setFiltersWasmEnabled } from '@/lib/pixelOps/filtersWasm';
import { anisotropicDiffusion } from '@/lib/pixelOps/anisotropic';
import { bilateral } from '@/lib/pixelOps/bilateral';
import { anisotropicKuwahara } from '@/lib/pixelOps/kuwahara';
import { medianFilter } from '@/lib/pixelOps/median';
import { nonLocalMeans } from '@/lib/pixelOps/nlm';
import { multiScaleRetinex } from '@/lib/pixelOps/retinex';
import type { RgbaImage } from '@/lib/pixelOps/rgbaImage';
import { totalVariationDenoise } from '@/lib/pixelOps/totalVariation';
import { xdog } from '@/lib/pixelOps/xdog';
import { slicMosaic } from '@/lib/pixelOps/slic';
import { matchColor } from '@/lib/matchColor';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../..');
const sizes = (process.argv[2] ?? '4000x3000,6000x4000').split(',').map((s) => s.split('x').map(Number) as [number, number]);
const ops = (process.argv[3] ?? 'median,retinex,resize').split(',');
const RESIZE_EDGE = 2000;

function synthetic(width: number, height: number): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  let s = 7;
  for (let p = 0, i = 0; p < width * height; p += 1, i += 4) {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    const x = p % width, y = (p / width) | 0;
    data[i] = ((x * 255) / width) ^ ((s >>> 28) & 15);
    data[i + 1] = (y * 255) / height;
    data[i + 2] = s >>> 24;
    data[i + 3] = 255;
  }
  return { width, height, data };
}

// The parity test's frame (gradient + noise + a hard edge); `synthetic` above has too narrow a stretch for
// retinex since the near-flat rule (both paths hand it back to JS with code 2).
function gradientFrame(width: number, height: number, partial: boolean): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  let s = 7;
  const next = () => (s = (Math.imul(s, 1103515245) + 12345) >>> 0) >>> 24;
  for (let p = 0, i = 0; p < width * height; p += 1, i += 4) {
    const x = p % width, y = (p / width) | 0;
    data[i] = ((x * 255) / (width - 1) + (next() & 31)) & 255;
    data[i + 1] = x > width / 2 ? 230 - (next() & 15) : 20 + (next() & 15);
    data[i + 2] = next();
    data[i + 3] = !partial ? 255 : (x + y * 3) % 7 === 0 ? 0 : next();
  }
  return { width, height, data };
}

/** Builds the Float32-row variant of resize.ts under .tmp/ (git-ignored) and imports it. */
async function float32Resize(): Promise<typeof resizeExportPixels> {
  const dir = join(repo, '.tmp', 'bench-filters-wasm');
  mkdirSync(dir, { recursive: true });
  const source = readFileSync(join(repo, 'src/lib/export/resize.ts'), 'utf8')
    .replace(/Float64Array/g, 'Float32Array')
    .replace('row.length * 8', 'row.length * 4')
    .replace(/const fast = resizeExportPixelsWasm[^\n]*\n[^\n]*\n/, '');
  const file = join(dir, 'resizeFloat32.ts');
  writeFileSync(file, source);
  const module = await import(/* @vite-ignore */ pathToFileURL(file).href) as { resizeExportPixels: typeof resizeExportPixels };
  return module.resizeExportPixels;
}

async function median3(run: () => { data: ArrayLike<number> }, wasm: boolean) {
  const times: number[] = [];
  let out = null as { data: ArrayLike<number> } | null;
  let rss = 0;
  for (let i = 0; i < 3; i += 1) {
    setFiltersWasmEnabled(wasm);
    if (wasm) await loadFiltersWasm();
    const calls = filtersWasmCallCount();
    const start = performance.now();
    out = run();
    times.push(performance.now() - start);
    rss = Math.max(rss, process.memoryUsage().rss);
    if (wasm && filtersWasmCallCount() !== calls + 1) throw new Error('WASM path was not reached');
  }
  setFiltersWasmEnabled(true);
  times.sort((a, b) => a - b);
  return { ms: times[1]!, out: out!, rssMb: Math.round(rss / 2 ** 20) };
}

function distance(a: ArrayLike<number>, b: ArrayLike<number>): string {
  let max = 0, sum = 0;
  for (let i = 0; i < a.length; i += 1) {
    if (i % 4 === 3) continue;
    const d = Math.abs(a[i]! - b[i]!);
    max = Math.max(max, d); sum += d;
  }
  return `max ${max} mean ${(sum / (a.length * 0.75)).toFixed(4)}`;
}

if (!(await loadFiltersWasm())) throw new Error('filters.wasm did not load');
const resize32 = ops.includes('resize') ? await float32Resize() : null;
console.log('op | size | JS f64 ms | JS f32 ms | WASM ms | speed-up | WASM vs JS | RSS after WASM MB');
for (const [w, h] of sizes) {
  const img = synthetic(w, h);
  const row = (op: string, js: number, f32: number | null, wasm: Awaited<ReturnType<typeof median3>>, d: string) =>
    console.log(`${op} | ${w}x${h} | ${js.toFixed(0)} | ${f32 === null ? '-' : f32.toFixed(0)} | ${wasm.ms.toFixed(0)} | ${(js / wasm.ms).toFixed(2)}x | ${d} | ${wasm.rssMb}`);
  if (ops.includes('median')) {
    const js = await median3(() => medianFilter(img), false);
    const wasm = await median3(() => medianFilter(img), true);
    row('median r1', js.ms, null, wasm, distance(js.out.data, wasm.out.data));
  }
  if (ops.includes('retinex')) {
    const frame = gradientFrame(w, h, false);
    const js = await median3(() => multiScaleRetinex(frame), false);
    const wasm = await median3(() => multiScaleRetinex(frame), true);
    row('retinex', js.ms, null, wasm, distance(js.out.data, wasm.out.data));
  }
  if (resize32) {
    const source: PixelBuffer = { width: w, height: h, data: new Uint8Array(img.data.buffer) };
    const th = Math.round((h * RESIZE_EDGE) / w);
    const js = await median3(() => resizeExportPixels(source, RESIZE_EDGE, th), false);
    const f32 = await median3(() => resize32(source, RESIZE_EDGE, th), false);
    const wasm = await median3(() => resizeExportPixels(source, RESIZE_EDGE, th), true);
    row(`resize ->${RESIZE_EDGE}`, js.ms, f32.ms, wasm, distance(js.out.data, wasm.out.data));
  }
}

if (ops.includes('denoise')) {
  console.log(`denoise | load ${(await import('node:os')).loadavg().map((v) => v.toFixed(1)).join(' ')}`);
  for (const [w, h] of [[1024, 683], [2000, 2000]] as const) {
    const frame = gradientFrame(w, h, true);
    const options = { patchRadius: 2, searchRadius: 5, h: 32 };
    const js = await median3(() => nonLocalMeans(frame, options), false);
    const wasm = await median3(() => nonLocalMeans(frame, options), true);
    console.log(`denoise r2 R5 h32 | ${w}x${h} | ${js.ms.toFixed(0)} | - | ${wasm.ms.toFixed(0)} | ${(js.ms / wasm.ms).toFixed(2)}x | ${distance(js.out.data, wasm.out.data)} | ${wasm.rssMb}`);
  }
}

if (ops.includes('oilpaint')) {
  console.log(`oilpaint | load ${(await import('node:os')).loadavg().map((v) => v.toFixed(1)).join(' ')}`);
  console.log('op | size | JS ms | WASM ms | speed-up | WASM vs JS');
  for (const [w, h] of [[1200, 800], [1000, 1000], [2000, 2000]] as const) {
    const frame = gradientFrame(w, h, true);
    const times = { js: [] as number[], wasm: [] as number[] };
    let jsOut = null as RgbaImage | null, wasmOut = null as RgbaImage | null;
    for (let round = 0; round < 3; round += 1) {
      for (const wasm of [false, true]) {
        setFiltersWasmEnabled(wasm);
        const calls = filtersWasmCallCount();
        const start = performance.now();
        const out = anisotropicKuwahara(frame);
        (wasm ? times.wasm : times.js).push(performance.now() - start);
        if (wasm && filtersWasmCallCount() !== calls + 1) throw new Error('WASM path was not reached');
        if (wasm) wasmOut = out; else jsOut = out;
      }
    }
    setFiltersWasmEnabled(true);
    const med = (v: number[]) => [...v].sort((a, b) => a - b)[1]!;
    const [js, wasm] = [med(times.js), med(times.wasm)];
    console.log(`oil paint r6 t2 a2 | ${w}x${h} | ${js.toFixed(0)} | ${wasm.toFixed(0)} | ${(js / wasm).toFixed(2)}x | ${distance(jsOut!.data, wasmOut!.data)}`);
  }
}

/** JS then WASM, three interleaved rounds, median of each; throws when the WASM path was not reached. */
function interleaved(run: () => RgbaImage) {
  const times = { js: [] as number[], wasm: [] as number[] };
  let jsOut = null as RgbaImage | null, wasmOut = null as RgbaImage | null;
  for (let round = 0; round < 3; round += 1) {
    for (const wasm of [false, true]) {
      setFiltersWasmEnabled(wasm);
      const calls = filtersWasmCallCount();
      const start = performance.now();
      const out = run();
      (wasm ? times.wasm : times.js).push(performance.now() - start);
      if (wasm && filtersWasmCallCount() !== calls + 1) throw new Error('WASM path was not reached');
      if (wasm) wasmOut = out; else jsOut = out;
    }
  }
  setFiltersWasmEnabled(true);
  const med = (v: number[]) => [...v].sort((a, b) => a - b)[1]!;
  return { js: med(times.js), wasm: med(times.wasm), d: distance(jsOut!.data, wasmOut!.data) };
}

for (const [op, label, cap, run] of [
  ['tv', 'tv denoise l14 i40', [1024, 683], (f: RgbaImage) => totalVariationDenoise(f)],
  ['aniso', 'anisotropic i15 k20 l0.2', [2048, 1365], (f: RgbaImage) => anisotropicDiffusion(f)],
] as const) {
  if (!ops.includes(op)) continue;
  console.log(`${op} | load ${(await import('node:os')).loadavg().map((v) => v.toFixed(1)).join(' ')}`);
  console.log('op | size | alpha | JS ms | WASM ms | speed-up | WASM vs JS');
  for (const [w, h] of [cap, [2000, 2000]] as const) {
    for (const partial of [false, true]) {
      const frame = gradientFrame(w, h, partial);
      const r = interleaved(() => run(frame));
      console.log(`${label} | ${w}x${h} | ${partial ? 'partial' : 'opaque'} | ${r.js.toFixed(0)} | ${r.wasm.toFixed(0)} | ${(r.js / r.wasm).toFixed(2)}x | ${r.d}`);
    }
  }
}

const MATCH_REFERENCE = synthetic(1000, 1000);

for (const [op, label, frames, run] of [
  ['sketch', 'ink sketch s1.2 k1.6 p18', [[1000, 1000], [2000, 2000], [4000, 3000]], (f: RgbaImage) => xdog(f)],
  ['surface', 'surface blur r4 s30', [[1600, 1067], [2000, 2000]], (f: RgbaImage) => bilateral(f, { radius: 4, rangeSigma: 30 })],
  ['slic', 'superpixel mosaic r28 m12 i10', [[2048, 1365], [2000, 2000]], (f: RgbaImage) => slicMosaic(f)],
  ['match', 'match color vs 1 MP ref', [[1000, 1000], [2000, 2000], [4000, 3000]], (f: RgbaImage) => matchColor(f, MATCH_REFERENCE)],
] as const) {
  if (!ops.includes(op)) continue;
  console.log(`${op} | load ${(await import('node:os')).loadavg().map((v) => v.toFixed(1)).join(' ')}`);
  console.log('op | size | alpha | JS ms | WASM ms | speed-up | WASM vs JS');
  for (const [w, h] of frames) {
    for (const partial of [false, true]) {
      const frame = gradientFrame(w, h, partial);
      const r = interleaved(() => run(frame));
      console.log(`${label} | ${w}x${h} | ${partial ? 'partial' : 'opaque'} | ${r.js.toFixed(0)} | ${r.wasm.toFixed(0)} | ${(r.js / r.wasm).toFixed(2)}x | ${r.d}`);
    }
  }
}

if (ops.includes('retinex-ab')) {
  const basePath = process.env.BASE_WASM;
  if (!basePath) throw new Error('retinex-ab needs BASE_WASM=<path to the baseline filters.wasm>');
  const builds = [
    { name: 'base', module: new WebAssembly.Module(readFileSync(basePath)), ms: [] as number[], out: null as Uint8Array | null },
    { name: 'this', module: new WebAssembly.Module(readFileSync(join(repo, 'native/filters-wasm/filters.wasm'))), ms: [] as number[], out: null as Uint8Array | null },
  ];
  type RawExports = { memory: WebAssembly.Memory; alloc(n: number): number; retinex_rgba(...args: number[]): number };
  const once = (module: WebAssembly.Module, img: RgbaImage) => {
    const ex = new WebAssembly.Instance(module, {}).exports as unknown as RawExports;
    const len = img.data.length;
    const src = ex.alloc(len), dst = ex.alloc(len), sigmas = ex.alloc(24);
    new Uint8Array(ex.memory.buffer, src, len).set(img.data);
    new Uint8Array(ex.memory.buffer, dst, len).set(img.data);
    new Float64Array(ex.memory.buffer, sigmas, 3).set([15, 80, 250]);
    const start = performance.now();
    const code = ex.retinex_rgba(src, dst, img.width, img.height, sigmas, 3, 125, 46, 1);
    const ms = performance.now() - start;
    if (code !== 0) throw new Error(`retinex_rgba returned ${code}`);
    return { ms, out: new Uint8Array(ex.memory.buffer, dst, len).slice(), memoryMb: Math.round(ex.memory.buffer.byteLength / 2 ** 20) };
  };
  console.log(`retinex-ab | load ${(await import('node:os')).loadavg().map((v) => v.toFixed(1)).join(' ')}`);
  console.log('size | alpha | base ms | this ms | speed-up | this vs base | wasm memory base/this MB');
  for (const [w, h] of sizes) {
    for (const alpha of ['opaque', 'partial'] as const) {
      const img = gradientFrame(w, h, alpha === 'partial');
      const memory: number[] = [];
      for (const b of builds) b.ms = [];
      for (let round = 0; round < 5; round += 1) {
        for (const b of builds) {
          const r = once(b.module, img);
          b.ms.push(r.ms);
          b.out = r.out;
          if (round === 0) memory.push(r.memoryMb);
        }
      }
      const med = (v: number[]) => [...v].sort((a, b) => a - b)[2]!;
      const [base, mine] = [med(builds[0]!.ms), med(builds[1]!.ms)];
      console.log(`${w}x${h} | ${alpha} | ${base.toFixed(0)} | ${mine.toFixed(0)} | ${(base / mine).toFixed(2)}x | ${distance(builds[0]!.out!, builds[1]!.out!)} | ${memory.join('/')}`);
    }
  }
}
if (ops.includes('aniso-ab')) {
  const basePath = process.env.BASE_WASM;
  if (!basePath) throw new Error('aniso-ab needs BASE_WASM=<path to the baseline filters.wasm>');
  const modules = [readFileSync(basePath), readFileSync(join(repo, 'native/filters-wasm/filters.wasm'))].map((b) => new WebAssembly.Module(b));
  // anisotropic.ts's conductance table at the default kappa 20.
  const lut = new Float32Array(255 * 255 + 1);
  for (let d2 = 0; d2 < lut.length; d2 += 1) lut[d2] = Math.exp(-d2 * (1 / (20 * 20)));
  type RawExports = { memory: WebAssembly.Memory; alloc(n: number): number; anisotropic_rgba(...args: number[]): number };
  const once = (module: WebAssembly.Module, img: RgbaImage) => {
    const ex = new WebAssembly.Instance(module, {}).exports as unknown as RawExports;
    const len = img.data.length;
    const src = ex.alloc(len), dst = ex.alloc(len), tab = ex.alloc(lut.byteLength);
    new Uint8Array(ex.memory.buffer, src, len).set(img.data);
    new Float32Array(ex.memory.buffer, tab, lut.length).set(lut);
    const start = performance.now();
    const code = ex.anisotropic_rgba(src, dst, img.width, img.height, 15, tab, 0.2);
    const ms = performance.now() - start;
    if (code !== 0) throw new Error(`anisotropic_rgba returned ${code}`);
    return { ms, out: new Uint8Array(ex.memory.buffer, dst, len).slice() };
  };
  console.log(`aniso-ab | load ${(await import('node:os')).loadavg().map((v) => v.toFixed(1)).join(' ')}`);
  console.log('size | alpha | JS ms | base ms | this ms | JS/base | JS/this | base/this | base vs JS | this vs JS');
  for (const [w, h] of [[1000, 1000], [2048, 1365]] as const) {
    for (const partial of [false, true]) {
      const img = gradientFrame(w, h, partial);
      const ms = [[], [], []] as number[][];
      const outs = [null, null, null] as (ArrayLike<number> | null)[];
      for (let round = 0; round < 3; round += 1) {
        setFiltersWasmEnabled(false);
        const start = performance.now();
        outs[0] = anisotropicDiffusion(img).data;
        ms[0]!.push(performance.now() - start);
        setFiltersWasmEnabled(true);
        for (const k of [0, 1]) {
          const r = once(modules[k]!, img);
          ms[k + 1]!.push(r.ms);
          outs[k + 1] = r.out;
        }
      }
      const [js, base, mine] = ms.map((v) => [...v].sort((a, b) => a - b)[1]!) as [number, number, number];
      console.log(`${w}x${h} | ${partial ? 'partial' : 'opaque'} | ${js.toFixed(0)} | ${base.toFixed(0)} | ${mine.toFixed(0)} | ${(js / base).toFixed(2)}x | ${(js / mine).toFixed(2)}x | ${(base / mine).toFixed(2)}x | ${distance(outs[0]!, outs[1]!)} | ${distance(outs[0]!, outs[2]!)}`);
    }
  }
}
rmSync(join(repo, '.tmp', 'bench-filters-wasm'), { recursive: true, force: true });
