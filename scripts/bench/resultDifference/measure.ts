// Hand-run timing for Review's "Most Different First": `npx vite-node scripts/bench/resultDifference/measure.ts`.
// 300 synthetic 640 px results (the Review preview edge), each measured the way the idle pass does (one row per task:
// scale to ~512 px, then the set measure), then one ranking of all 300. Three passes; prints the median pass.
// Synthetic pixels only; reads and writes no files.
import { performance } from 'node:perf_hooks';
import { measureResult, rankResults, type ResultPixels } from '@/ui/projects/project-methods-lazy/projectMethodResultDifference';

const ROWS = 300;
const EDGE = 640;
const PASSES = 3;

const toLinear = (c: number) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const toSrgb = (v: number) => Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));

function result(i: number): ResultPixels {
  const rgba = new Uint8Array(EDGE * EDGE * 4).fill(255);
  const jitter = (i % 7) - 3;
  const x0 = 192 + jitter; const y0 = 160 + jitter; const x1 = x0 + 256; const y1 = y0 + 288;
  const shade = toSrgb(toLinear(255) * 0.75);
  for (let y = y1; y < y1 + 20; y++) for (let x = x0 + 8; x < x1 - 8; x++) rgba.set([shade, shade, shade, 255], (y * EDGE + x) * 4);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) rgba.set([200, 40 + (i % 30), 40, 255], (y * EDGE + x) * 4);
  return { width: EDGE, height: EDGE, rgba };
}

const median = (values: readonly number[]) => { const s = [...values].sort((a, b) => a - b); return s[s.length >> 1]!; };
const round = (value: number) => Math.round(value * 100) / 100;

const inputs = Array.from({ length: ROWS }, (_, i) => result(i));
interface Pass { medianRowMs: number; longestRowMs: number; rankMs: number; totalMs: number; comparable: number; flagged: number }
const passes: Pass[] = [];
for (let pass = 0; pass < PASSES; pass++) {
  const perRow: number[] = [];
  const rows = inputs.map((pixels, i) => {
    const start = performance.now();
    const metrics = measureResult(`r${i}`, pixels);
    perRow.push(performance.now() - start);
    return { key: i, metrics };
  });
  const rankStart = performance.now();
  const ranking = rankResults(rows);
  const rankMs = performance.now() - rankStart;
  passes.push({ medianRowMs: median(perRow), longestRowMs: Math.max(...perRow), rankMs, totalMs: perRow.reduce((a, b) => a + b, 0) + rankMs,
    comparable: ranking.comparable, flagged: ranking.flagged });
}
const pick = (key: keyof Pass) => round(median(passes.map(pass => pass[key])));
const summary = {
  rows: ROWS, edge: EDGE, passes: PASSES,
  medianRowMs: pick('medianRowMs'), longestRowMs: pick('longestRowMs'), rankAllMs: pick('rankMs'), totalMs: pick('totalMs'),
  longestTaskMs: round(Math.max(pick('longestRowMs'), pick('rankMs'))),
  comparable: passes[0]!.comparable, flaggedOnCleanSet: passes[0]!.flagged,
};
console.log(JSON.stringify(summary, null, 2));
