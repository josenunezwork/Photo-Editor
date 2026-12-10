// Hand-run, in no gate: `npx vite-node scripts/bench/qualify/measure.ts [--label <name>] [--overwrite]`. Times
// `qualifyEncodedProductImage` on synthetic canvases built here (no photos, no file decoding): median of 9 runs after
// 3 warm-ups per canvas, written as numbers only to `.tmp/bench/qualify/<label>.json`. An existing receipt for the
// same label is kept unless `--overwrite` is passed.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus, totalmem } from 'node:os';
import { join, resolve } from 'node:path';

import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { qualifyEncodedProductImage, type QualifyEncodedProductInput } from '@/lib/marketplace/qualification';

export type SyntheticShape = 'ellipse' | 'ring' | 'strap' | 'fragments';
export const SYNTHETIC_SHAPES: readonly SyntheticShape[] = ['ellipse', 'ring', 'strap', 'fragments'];

const BACKGROUND = [245, 245, 245] as const;

/** Deterministic 32-bit generator, so every run builds the same canvases. */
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

/** Signed distance (negative inside) of a pixel centre to the shape, in pixels. */
function shapeDistance(shape: SyntheticShape, width: number, height: number): (x: number, y: number) => number {
  const cx = width / 2, cy = height / 2, s = Math.min(width, height);
  if (shape === 'ellipse') {
    const rx = 0.3 * width, ry = 0.36 * height;
    return (x, y) => {
      const nx = (x - cx) / rx, ny = (y - cy) / ry, r = Math.hypot(nx, ny);
      return (r - 1) * Math.min(rx, ry);
    };
  }
  if (shape === 'ring') {
    const outer = 0.36 * s, inner = 0.2 * s;
    return (x, y) => {
      const r = Math.hypot(x - cx, y - cy);
      return Math.max(r - outer, inner - r);
    };
  }
  if (shape === 'strap') {
    // A 5 px band following a sine from 18 % to 82 % of the width, hanging from a small buckle.
    const half = 2.5, amp = 0.12 * height, x0 = 0.18 * width, x1 = 0.82 * width;
    return (x, y) => {
      const buckle = Math.max(Math.abs(x - cx) - 0.04 * s, Math.abs(y - (cy - amp - 0.05 * s)) - 0.03 * s);
      const xc = Math.min(x1, Math.max(x0, x));
      const yc = cy + amp * Math.sin(((xc - x0) / (x1 - x0)) * Math.PI * 2);
      return Math.min(buckle, Math.hypot(x - xc, y - yc) - half);
    };
  }
  const rand = mulberry32(0x5eed);
  const blobs = Array.from({ length: 14 }, () => ({
    x: (0.25 + 0.5 * rand()) * width, y: (0.22 + 0.56 * rand()) * height, r: (0.02 + 0.06 * rand()) * s,
  }));
  return (x, y) => {
    let best = Infinity;
    for (const b of blobs) best = Math.min(best, Math.hypot(x - b.x, y - b.y) - b.r);
    return best;
  };
}

/** A product on a plain backdrop: soft 2 px edge, textured interior, ±1 encoder-like noise on the backdrop. */
export function buildSyntheticQualifyInput(shape: SyntheticShape, width: number, height: number): QualifyEncodedProductInput {
  const N = width * height, rgba = new Uint8Array(N * 4), canvasAlpha = new Float32Array(N);
  const sd = shapeDistance(shape, width, height), rand = mulberry32(width * 7919 + height * 31 + shape.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x, p = i * 4;
      const a = Math.max(0, Math.min(1, 0.5 - sd(x + 0.5, y + 0.5) / 2));
      canvasAlpha[i] = a;
      const noise = rand() < 0.002 ? 1 : 0;
      const pr = 60 + ((x * 3 + y) & 31), pg = 90 + ((x + y * 5) & 15), pb = 140 - ((x ^ y) & 7);
      rgba[p] = Math.round(a * pr + (1 - a) * (BACKGROUND[0] - noise));
      rgba[p + 1] = Math.round(a * pg + (1 - a) * BACKGROUND[1]);
      rgba[p + 2] = Math.round(a * pb + (1 - a) * BACKGROUND[2]);
      rgba[p + 3] = 255;
    }
  }
  return {
    encodedBytes: encodeRgba8Png({ width, height, data: rgba }),
    expectedFormat: 'png',
    decoded: { width, height, rgba },
    expectedSize: { width, height },
    backgroundRgb: BACKGROUND,
    targetFill: 0.72,
    canvasAlpha,
    segmentationStatus: 'ok',
    sourceBorderContact: 0,
    sourceSize: { width: Math.round(width * 0.8), height: Math.round(height * 0.8) },
  };
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b), mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Writes `<outDir>/<label>.json`; refuses to replace an existing receipt unless `overwrite` is set. */
export function writeBenchReceipt(outDir: string, label: string, receipt: unknown, overwrite = false): string {
  const path = join(outDir, `${label}.json`);
  try {
    writeFileSync(path, `${JSON.stringify(receipt, null, 2)}\n`, { flag: overwrite ? 'w' : 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new Error(`receipt ${path} already exists; pass --overwrite or choose another --label`);
    }
    throw error;
  }
  return path;
}

function main(): void {
  const args = process.argv.slice(2), labelAt = args.indexOf('--label');
  const label = labelAt >= 0 ? args[labelAt + 1] ?? 'run' : 'run', overwrite = args.includes('--overwrite');
  if (/holdout|heldout/i.test(label)) throw new Error('refusing a held-out label');
  const repoRoot = resolve(import.meta.dirname, '../../..');
  const rows: { shape: SyntheticShape; size: number; medianMs: number; minMs: number }[] = [];
  for (const size of [1000, 2000]) {
    for (const shape of SYNTHETIC_SHAPES) {
      const input = buildSyntheticQualifyInput(shape, size, size), times: number[] = [];
      for (let run = 0; run < 12; run += 1) {
        const start = performance.now();
        qualifyEncodedProductImage(input);
        if (run >= 3) times.push(performance.now() - start);
      }
      const row = { shape, size, medianMs: Number(median(times).toFixed(1)), minMs: Number(Math.min(...times).toFixed(1)) };
      rows.push(row);
      console.log(`${String(size).padStart(4)}  ${shape.padEnd(9)}  median ${row.medianMs.toFixed(1)} ms  min ${row.minMs.toFixed(1)} ms`);
    }
  }
  let commit: string | null = null;
  try { commit = execFileSync('git', ['rev-parse', '--short=10', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }).trim(); } catch { commit = null; }
  const outDir = join(repoRoot, '.tmp/bench/qualify');
  mkdirSync(outDir, { recursive: true });
  const receipt = { label, commit, cpu: cpus()[0]?.model ?? null, cores: cpus().length, memGiB: Math.round(totalmem() / 2 ** 30), node: process.version, rows };
  writeBenchReceipt(outDir, label, receipt, overwrite);
  console.log(`wrote .tmp/bench/qualify/${label}.json`);
}

// vite-node drops the script path from argv, so the entry check is the runner itself.
if (/(?:^|[\\/])vite-node(?:\.m?js)?$/u.test(process.argv[1] ?? '')) main();
