// Hand-run measurement of the studio sweep fit (not in any gate). Synthetic canvases only, built here: a pale sweep
// with a vertical falloff and a product blob, a flat white backdrop, a mid-tone paper and a busy frame that the fit
// refuses, each at 768x768, 768x576 and 512x768. No photos, no file decoding. For each canvas and profile it times a
// fresh call, a repeat call with equal bytes in a different array (the remembered answer, when there is one), and a
// full byte comparison of the raster: median of 9 after 3 warm-ups. Prints one table; numbers go to .tmp/bench/sweep/.
// Usage: npx vite-node scripts/bench/sweep/measure.ts [--label main]. A label that already has a record is refused
// before any timing, so an earlier measurement is never replaced. The record is written to a scratch file and then
// linked into place (create-only and atomic), so a crash never leaves a cut-short record under the label. A target
// that is empty or a cut-short JSON object (left by an older interrupted run) is not a record: it is renamed aside to
// <label>.json.interrupted-<time>, never deleted, and the run goes on.
import { existsSync, readFileSync, renameSync } from 'node:fs';
import { link, mkdir, unlink, writeFile } from 'node:fs/promises';
import { arch, cpus, platform } from 'node:os';
import { resolve } from 'node:path';
import * as cutout from '@/lib/marketplace/plainBackgroundCutout';
import type { StudioSweepFieldOptions } from '@/lib/marketplace/plainBackgroundCutout';

const repoRoot = resolve(import.meta.dirname, '../../..');
const outDir = resolve(repoRoot, '.tmp/bench/sweep');
const WARMUPS = 3;
const SAMPLES = 9;
const SIZES: ReadonlyArray<readonly [number, number]> = [[768, 768], [768, 576], [512, 768]];
const PROFILES: ReadonlyArray<{ name: string; options?: StudioSweepFieldOptions }> = [
  { name: 'default' }, { name: 'mid-tone', options: { profile: 'mid-tone' } },
];

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  return at >= 0 && process.argv[at + 1] ? process.argv[at + 1]! : fallback;
}
const label = arg('label', 'run');
if (/hold-?out|held-?out/i.test(label)) throw new Error('Refusing a held-out label.');
const outFile = resolve(outDir, `${label}.json`);
function interruptedLeftover(text: string): boolean {
  if (text.trim() === '') return true;
  if (!text.trimStart().startsWith('{')) return false;
  try { JSON.parse(text); return false; } catch { return true; }
}
if (existsSync(outFile)) {
  if (!interruptedLeftover(readFileSync(outFile, 'utf8'))) {
    throw new Error(`${outFile} already holds a record; pass a new --label or move that file first.`);
  }
  const aside = `${outFile}.interrupted-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  renameSync(outFile, aside);
  console.warn(`${outFile} was left by an interrupted write; kept it as ${aside}.`);
}

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

type Kind = 'pale-sweep' | 'flat-white' | 'mid-tone-paper' | 'busy';
const KINDS: readonly Kind[] = ['pale-sweep', 'flat-white', 'mid-tone-paper', 'busy'];

function canvas(kind: Kind, width: number, height: number): Uint8ClampedArray {
  const rand = rng(width * 7919 + height * 31 + KINDS.indexOf(kind));
  const data = new Uint8ClampedArray(width * height * 4);
  const cx = width / 2, cy = height * 0.55, rx = width * 0.22, ry = height * 0.28;
  for (let y = 0; y < height; y += 1) {
    const t = y / (height - 1);
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4;
      const noise = (rand() - 0.5) * 3;
      let rgb: [number, number, number];
      if (kind === 'busy') rgb = [rand() * 255, rand() * 255, rand() * 255];
      else if (kind === 'flat-white') rgb = [250 + noise, 250 + noise, 250 + noise];
      else if (kind === 'pale-sweep') { const v = 244 - 26 * t * t + noise; rgb = [v, v - 2, v - 5]; }
      else { const v = 1 - 0.08 * t; rgb = [196 * v + noise, 172 * v + noise, 140 * v + noise]; }
      if (kind !== 'busy' && ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1) rgb = [58 + noise, 72 + noise, 96 + noise];
      data[p] = rgb[0]; data[p + 1] = rgb[1]; data[p + 2] = rgb[2]; data[p + 3] = 255;
    }
  }
  return data;
}

function bytesEqual(a: Uint8Array | Uint8ClampedArray, b: Uint8Array | Uint8ClampedArray): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1]!;
}

function time(fn: () => unknown, before?: () => void): number {
  for (let i = 0; i < WARMUPS; i += 1) { before?.(); fn(); }
  const samples: number[] = [];
  for (let i = 0; i < SAMPLES; i += 1) { before?.(); const t0 = performance.now(); fn(); samples.push(performance.now() - t0); }
  return median(samples);
}

const reset = (cutout as Record<string, unknown>).resetStudioSweepMemoryForTests as (() => void) | undefined;
interface Row { canvas: Kind; size: string; profile: string; fit: boolean; freshMs: number; repeatMs: number; compareMs: number }
const rows: Row[] = [];
for (const kind of KINDS) {
  for (const [width, height] of SIZES) {
    const data = canvas(kind, width, height);
    const copy = new Uint8ClampedArray(data);
    for (const profile of PROFILES) {
      const fit = cutout.estimateStudioSweepField({ width, height, data }, profile.options) !== null;
      // Fresh: the memory (when the build has one) is emptied before each call.
      const freshMs = time(() => cutout.estimateStudioSweepField({ width, height, data: copy }, profile.options), reset);
      // Repeat: equal bytes in a different array after one call on the original.
      const repeatMs = time(() => cutout.estimateStudioSweepField({ width, height, data: copy }, profile.options),
        () => { reset?.(); cutout.estimateStudioSweepField({ width, height, data }, profile.options); });
      const compareMs = time(() => bytesEqual(data, copy));
      rows.push({ canvas: kind, size: `${width}x${height}`, profile: profile.name, fit, freshMs, repeatMs, compareMs });
    }
  }
}

const machine = `${cpus()[0]?.model ?? 'unknown'} (${cpus().length} cores, ${platform()}/${arch()}, node ${process.version})`;
const lines = [`label ${label}; memory ${reset ? 'present' : 'absent'}; ${machine}`,
  'canvas          size     profile   fit   fresh ms  repeat ms  compare ms'];
for (const r of rows) {
  lines.push(`${r.canvas.padEnd(15)} ${r.size.padEnd(8)} ${r.profile.padEnd(9)} ${String(r.fit).padEnd(5)} ${r.freshMs.toFixed(2).padStart(8)} ${r.repeatMs.toFixed(2).padStart(10)} ${r.compareMs.toFixed(3).padStart(11)}`);
}
console.log(lines.join('\n'));
await mkdir(outDir, { recursive: true });
const scratch = `${outFile}.writing-${process.pid}`;
await writeFile(scratch, `${JSON.stringify({ label, machine, memory: Boolean(reset), warmups: WARMUPS, samples: SAMPLES, rows }, null, 2)}\n`, { flag: 'wx' });
try {
  await link(scratch, outFile); // fails with EEXIST if a record appeared meanwhile; never replaces one
} finally {
  await unlink(scratch); // the scratch name only; the record (if linked) keeps its own name
}
