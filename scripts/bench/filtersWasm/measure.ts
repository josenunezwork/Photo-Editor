/**
 * Whole-image filters: JS (Float64 reference), JS with Float32 rows (resize only) and the WASM-SIMD module
 * (native/filters-wasm), on synthetic 12 MP and 24 MP images, median of 3 runs each, plus the WASM output's
 * distance from JS and the process RSS after the call (the WASM copy in/out is inside it).
 * Run: npx vite-node scripts/bench/filtersWasm/measure.ts [WxH,WxH] [median,retinex,resize]
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { resizeExportPixels } from '@/lib/export/resize';
import type { PixelBuffer } from '@/lib/export/encode';
import { filtersWasmCallCount, loadFiltersWasm, setFiltersWasmEnabled } from '@/lib/pixelOps/filtersWasm';
import { medianFilter } from '@/lib/pixelOps/median';
import { multiScaleRetinex } from '@/lib/pixelOps/retinex';
import type { RgbaImage } from '@/lib/pixelOps/rgbaImage';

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
    const js = await median3(() => multiScaleRetinex(img), false);
    const wasm = await median3(() => multiScaleRetinex(img), true);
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
rmSync(join(repo, '.tmp', 'bench-filters-wasm'), { recursive: true, force: true });
