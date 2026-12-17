// Hand-run timing for Review's "Most Different First": `npx vite-node scripts/bench/resultDifference/measure.ts`.
// The idle pass measures one row per task on the main thread: `measureResult` = `scaleForMeasure` (area average to
// ~512 px) + `measureCatalogueSetRow`. The candidate preview it reads is the rendered output frame, so rows are timed at
// output sizes (long edge 640, 1000, 1600, 2048, 3000; square and 4:3), then one ranking of all rows at 640 px.
// Prints p50/p95/max ms per row for the scale, the set measure and the whole row. Synthetic pixels only (plain
// backdrop, product rectangle, soft contact shadow); reads and writes no files.
// Optional: `--rows N` (default 300 at 640 px, 60 at the larger sizes; each row is generated outside the timer).
import { performance } from 'node:perf_hooks';
import { measureCatalogueSetRow } from '@/lib/automation/generalImage/catalogueSetSummary';
import { measureResult, rankResults, scaleForMeasure, type ResultPixels } from '@/ui/projects/project-methods-lazy/projectMethodResultDifference';

const SIZES: readonly (readonly [number, number])[] = [
  [640, 640], [1000, 1000], [1000, 750], [1600, 1600], [1600, 1200], [2048, 2048], [2048, 1536], [3000, 3000], [3000, 2250],
];
const rowsArg = process.argv.indexOf('--rows');
const ROWS_OVERRIDE = rowsArg > 0 ? Number(process.argv[rowsArg + 1]) : 0;
const WARMUP = 5;

const toLinear = (c: number) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const toSrgb = (v: number) => Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));

/** White sweep, a red product box near the centre, a soft contact shadow under it that fades over ~6% of the height. */
function result(i: number, width: number, height: number): ResultPixels {
  const rgba = new Uint8Array(width * height * 4).fill(255);
  const s = Math.min(width, height) / 640;
  const jitter = Math.round(((i % 7) - 3) * s);
  const boxW = Math.round(256 * s); const boxH = Math.round(288 * s);
  const x0 = (width - boxW >> 1) + jitter; const y0 = (height - boxH >> 1) - Math.round(16 * s) + jitter;
  const x1 = x0 + boxW; const y1 = y0 + boxH;
  const fall = Math.max(2, Math.round(height * 0.06));
  for (let y = y1; y < Math.min(height, y1 + fall); y++) {
    const shade = toSrgb(toLinear(255) * (0.7 + 0.3 * (y - y1) / fall));
    for (let x = x0 + Math.round(8 * s); x < x1 - Math.round(8 * s); x++) { const p = (y * width + x) * 4; rgba[p] = rgba[p + 1] = rgba[p + 2] = shade; }
  }
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const p = (y * width + x) * 4; rgba[p] = 200; rgba[p + 1] = 40 + (i % 30); rgba[p + 2] = 40; }
  return { width, height, rgba };
}

const quantile = (values: readonly number[], q: number) => { const s = [...values].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))]!; };
const round = (value: number) => Math.round(value * 10) / 10;
const stats = (values: readonly number[]) => ({ p50: round(quantile(values, 0.5)), p95: round(quantile(values, 0.95)), max: round(Math.max(...values)) });

interface SizeRow { size: string; rows: number; comparable: number; scale: ReturnType<typeof stats>; measure: ReturnType<typeof stats>; row: ReturnType<typeof stats> }
const table: SizeRow[] = [];
let rankAllMs = 0;
for (const [width, height] of SIZES) {
  const rows = ROWS_OVERRIDE || (width === 640 ? 300 : 60);
  const scaleMs: number[] = []; const measureMs: number[] = []; const rowMs: number[] = [];
  let comparable = 0;
  const ranked: { key: number; metrics: ReturnType<typeof measureResult> }[] = [];
  for (let i = -WARMUP; i < rows; i++) {
    const pixels = result(Math.abs(i), width, height);
    const t0 = performance.now();
    const raster = scaleForMeasure(pixels);
    const t1 = performance.now();
    measureCatalogueSetRow({ photoId: `r${i}`, raster });
    const t2 = performance.now();
    // The whole row exactly as the idle pass runs it (scale, border check, set measure).
    const metrics = measureResult(`r${i}`, pixels);
    const t3 = performance.now();
    if (i < 0) continue;
    scaleMs.push(t1 - t0); measureMs.push(t2 - t1); rowMs.push(t3 - t2);
    if (metrics) comparable++;
    if (width === 640) ranked.push({ key: i, metrics });
  }
  if (width === 640) { const t = performance.now(); rankResults(ranked); rankAllMs = round(performance.now() - t); }
  table.push({ size: `${width}x${height}`, rows, comparable, scale: stats(scaleMs), measure: stats(measureMs), row: stats(rowMs) });
}

const cell = (s: { p50: number; p95: number; max: number }) => `${s.p50} / ${s.p95} / ${s.max}`;
console.log('| result | rows | comparable | scale p50/p95/max ms | set measure p50/p95/max ms | whole row p50/p95/max ms |');
console.log('|---|---|---|---|---|---|');
for (const r of table) console.log(`| ${r.size} | ${r.rows} | ${r.comparable} | ${cell(r.scale)} | ${cell(r.measure)} | ${cell(r.row)} |`);
console.log(`\nrank all 300 rows at 640 px: ${rankAllMs} ms`);
const over = table.filter(r => r.row.p95 > 30 || r.row.max >= 50).map(r => r.size);
console.log(over.length ? `over the bar (p95 > 30 ms or max >= 50 ms): ${over.join(', ')}` : 'every size within the bar (p95 <= 30 ms, max < 50 ms)');
