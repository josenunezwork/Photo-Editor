/**
 * The mozjpeg WASM decoder's heap and process memory across a run of mixed 12 MP / 64 MP JPEGs (synthetic, encoded
 * here). Arms: "keep" keeps one instance for the process and copies every frame (before desk-wasmheap); "copy" drops
 * the instance after a decode above JPEG_WASM_RESET_PIXELS and copies every frame (before desk-decodeview); "view"
 * drops it and returns every frame over the glue's buffer without a second copy (today's default; large frames only
 * before desk-decodeinto). Each arm and run length runs in its own child process, so peak RSS is that
 * run's own. Reports the WASM heap and RSS after the run (after a forced GC), peak RSS, and per-decode ms for 12 MP and
 * 64 MP files; the whole matrix repeats --runs times and the medians are printed.
 * Run: npx vite-node scripts/bench/jpegWasmHeap/measure.ts [--runs 3] [--arms keep,copy,view] [--cache <dir>] [--out <file.json>]
 * Inputs are synthetic only; a path containing "holdout" or "heldout" is refused.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { loadavg, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

import encodeJpeg, { init as initEncoder } from '@jsquash/jpeg/encode.js';

import {
  JPEG_WASM_PACKAGE,
  JPEG_WASM_RESET_PIXELS,
  decodeJpegRgbaFast,
  jpegWasmFrames,
  jpegWasmHeapBytes,
  jpegWasmInstances,
  setJpegWasmLargeFrameView,
  setJpegWasmResetPixels,
} from '../../marketplaceBatch/jpegWasmDecode';

const require = createRequire(import.meta.url);
const VITE_NODE = join(dirname(require.resolve('vite-node/package.json')), 'vite-node.mjs');
const SIZES = { '12': [4000, 3000], '24': [6000, 4000], '36': [7200, 5000], '64': [8000, 8000] } as const;
type Size = keyof typeof SIZES;
const LENGTHS = [1, 5, 20] as const;
const ARMS = ['keep', 'copy', 'view'] as const;
type Arm = (typeof ARMS)[number];
const MB = 1024 * 1024;

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function refuseHeldOut(path: string): string {
  if (/holdout|heldout/i.test(path)) throw new Error(`refusing a held-out path: ${path}`);
  return path;
}

/**
 * The decode orders: "mixed" is a 64 MP file first and every fourth file after it, 12 MP otherwise; "12", "24" and "36"
 * repeat one size (36 MP is above the reset threshold, so it re-instantiates on every file: the worst case for speed).
 */
type Mix = 'mixed' | '12' | '24' | '36';
function sequence(length: number, mix: Mix): Size[] {
  return Array.from({ length }, (_, i) => (mix === 'mixed' ? (i % 4 === 0 ? '64' : '12') : mix));
}

/** Gradients, hard edges and a little noise, so the file is photo-sized rather than a flat block. */
async function syntheticJpeg(size: Size, cache: string): Promise<Uint8Array> {
  const path = join(cache, `synthetic-${size}mp.jpg`);
  if (existsSync(path)) return new Uint8Array(readFileSync(path));
  const [width, height] = SIZES[size];
  const data = new Uint8ClampedArray(width * height * 4);
  let s = 11;
  for (let y = 0, i = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1, i += 4) {
      s = (Math.imul(s, 1103515245) + 12345) >>> 0;
      const n = (s >>> 27) - 16, edge = (x >> 6) % 2 === (y >> 6) % 2;
      data[i] = ((x * 255) / width) + n; data[i + 1] = (edge ? 200 : 60) + n; data[i + 2] = ((y * 255) / height) - n; data[i + 3] = 255;
    }
  }
  const image = { width, height, data, colorSpace: 'srgb' } as unknown as ImageData;
  const bytes = new Uint8Array(await encodeJpeg(image, { quality: 85, progressive: false, auto_subsample: false, chroma_subsample: 2 }));
  writeFileSync(path, bytes);
  return bytes;
}

interface ChildResult {
  arm: Arm; mix: string; length: number;
  heapMB: number; rssBeforeMB: number; rssAfterGcMB: number; peakRssMB: number;
  ms: Partial<Record<Size, number[]>>;
  instances: { created: number; dropped: number };
  frames: { copied: number; views: number };
}

async function child(arm: Arm, mix: Mix, length: number, cache: string): Promise<void> {
  setFlagsFromString('--expose-gc');
  const gc = runInNewContext('gc') as () => void;
  setJpegWasmResetPixels(arm === 'keep' ? Infinity : JPEG_WASM_RESET_PIXELS);
  setJpegWasmLargeFrameView(arm === 'view');
  process.env.GIMPSHOP_JPEG_DECODER = 'wasm';
  const order = sequence(length, mix);
  const files: Partial<Record<Size, Uint8Array>> = {};
  for (const size of new Set(order)) files[size] = await syntheticJpeg(size, cache);
  gc();
  const rssBeforeMB = process.memoryUsage().rss / MB;
  const ms: Partial<Record<Size, number[]>> = {};
  for (const size of order) {
    const start = performance.now();
    const out = decodeJpegRgbaFast(files[size]!);
    const elapsed = performance.now() - start;
    if (out.backend !== 'wasm') throw new Error('the WASM decoder did not run');
    (ms[size] ??= []).push(elapsed);
    // The CLI and Method pipelines await I/O between photos; no forced GC here, so peak RSS is what V8 does by itself.
    await new Promise((done) => setImmediate(done));
  }
  gc();
  await new Promise((done) => setTimeout(done, 50));
  gc();
  const result: ChildResult = {
    arm, mix, length,
    heapMB: jpegWasmHeapBytes() / MB,
    rssBeforeMB,
    rssAfterGcMB: process.memoryUsage().rss / MB,
    peakRssMB: process.resourceUsage().maxRSS / 1024,
    ms,
    instances: { ...jpegWasmInstances },
    frames: { ...jpegWasmFrames },
  };
  process.stdout.write('\nRESULT ' + JSON.stringify(result) + '\n');
}

const median = (values: number[]) => {
  if (values.length === 0) return NaN;
  const s = [...values].sort((a, b) => a - b);
  return s.length % 2 ? s[s.length >> 1]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2;
};
const mean = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : NaN);

const fmt = (value: number, width: number) => (Number.isNaN(value) ? '-' : value.toFixed(0)).padStart(width);
const MAX_LOAD = 20;

async function parent(): Promise<void> {
  const runs = Number(arg('--runs') ?? 3);
  const arms = (arg('--arms')?.split(',') ?? [...ARMS]) as Arm[];
  if (arms.length === 0 || arms.some((a) => !ARMS.includes(a))) throw new Error(`--arms takes a comma list of ${ARMS.join(', ')}`);
  const cache = refuseHeldOut(resolve(arg('--cache') ?? join(tmpdir(), 'gimpshop-jpeg-wasm-heap')));
  const out = arg('--out');
  if (out) refuseHeldOut(out);
  mkdirSync(cache, { recursive: true });
  await initEncoder(new WebAssembly.Module(readFileSync(require.resolve(JPEG_WASM_PACKAGE + '/codec/enc/mozjpeg_enc.wasm'))));
  for (const size of Object.keys(SIZES) as Size[]) await syntheticJpeg(size, cache);
  const cases: { mix: Mix; length: number }[] = [
    ...LENGTHS.map((length) => ({ mix: 'mixed' as const, length })),
    { mix: '12', length: 20 }, { mix: '24', length: 10 }, { mix: '36', length: 10 },
  ];
  const all: (ChildResult & { run: number; load: number })[] = [];
  for (let run = 0; run < runs; run += 1) {
    for (const c of cases) {
      // Arms alternate order run to run, so drift in machine load does not favour one.
      for (const arm of run % 2 ? [...arms].reverse() : arms) {
        let load = loadavg()[0]!;
        while (load >= MAX_LOAD) {
          console.log(`load ${load.toFixed(1)} >= ${MAX_LOAD}; waiting`);
          await new Promise((done) => setTimeout(done, 15_000));
          load = loadavg()[0]!;
        }
        // The child is this script again under vite-node (which rewrites argv to [node, script]); its case travels in the
        // environment. One process per case, so peak RSS is that case's own.
        const env = { ...process.env, JPEG_WASM_HEAP_CHILD: JSON.stringify({ arm, mix: c.mix, length: c.length, cache }) };
        const proc = spawnSync(process.argv[0]!, [...process.execArgv, VITE_NODE, fileURLToPath(import.meta.url)], { encoding: 'utf8', maxBuffer: 64 * MB, env });
        const line = proc.stdout.split('\n').find((l) => l.startsWith('RESULT '));
        if (proc.status !== 0 || !line) throw new Error(`child ${arm} ${c.mix} ${c.length} failed: ${proc.stderr.slice(-2000)}`);
        const result = JSON.parse(line.slice(7)) as ChildResult;
        all.push({ ...result, run, load });
        const times = Object.entries(result.ms).map(([size, list]) => `${size}MP ${mean(list).toFixed(0)} ms`).join(', ');
        console.log(`run ${run + 1} load ${load.toFixed(1)} ${arm.padEnd(5)} ${c.mix} x${c.length}: heap ${result.heapMB.toFixed(0)} MB, rss ${result.rssBeforeMB.toFixed(0)} -> ${result.rssAfterGcMB.toFixed(0)} MB after gc, peak ${result.peakRssMB.toFixed(0)} MB, ${times}, instances ${result.instances.created}/${result.instances.dropped}, frames copied/view ${result.frames.copied}/${result.frames.views}`);
      }
    }
  }
  console.log(`\nmedians over ${runs} run(s); reset threshold ${JPEG_WASM_RESET_PIXELS / 1e6} MP; per-decode ms = mean within a run, median across runs`);
  console.log('case         arm    heap MB  rss before  rss after gc  peak rss   12MP ms  24MP ms  36MP ms  64MP ms  created/dropped');
  const summary = [];
  for (const c of cases) {
    for (const arm of arms) {
      const rows = all.filter((r) => r.arm === arm && r.mix === c.mix && r.length === c.length);
      const ms = Object.fromEntries((Object.keys(SIZES) as Size[]).map((size) => [size, median(rows.filter((r) => r.ms[size]).map((r) => mean(r.ms[size]!)))])) as Record<Size, number>;
      const row = {
        case: `${c.mix} x${c.length}`, arm,
        heapMB: median(rows.map((r) => r.heapMB)),
        rssBeforeMB: median(rows.map((r) => r.rssBeforeMB)),
        rssAfterGcMB: median(rows.map((r) => r.rssAfterGcMB)),
        peakRssMB: median(rows.map((r) => r.peakRssMB)),
        ms,
        instances: rows[0]!.instances,
        frames: rows[0]!.frames,
        maxLoad: Math.max(...rows.map((r) => r.load)),
      };
      summary.push(row);
      console.log(`${row.case.padEnd(12)} ${arm.padEnd(6)} ${fmt(row.heapMB, 7)}  ${fmt(row.rssBeforeMB, 10)}  ${fmt(row.rssAfterGcMB, 12)}  ${fmt(row.peakRssMB, 8)}  ${fmt(ms['12'], 8)} ${fmt(ms['24'], 8)} ${fmt(ms['36'], 8)} ${fmt(ms['64'], 8)}  ${row.instances.created}/${row.instances.dropped}`);
    }
  }
  if (out) writeFileSync(out, JSON.stringify({ runs, thresholdPixels: JPEG_WASM_RESET_PIXELS, summary, all }, null, 2) + '\n');
}

const childCase = process.env.JPEG_WASM_HEAP_CHILD;
if (childCase) {
  const { arm, mix, length, cache } = JSON.parse(childCase) as { arm: Arm; mix: Mix; length: number; cache: string };
  await child(arm, mix, length, refuseHeldOut(cache));
} else {
  await parent();
}
