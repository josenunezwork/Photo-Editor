// Hand-run timing of the studio sweep fit and cutout (not in any gate). Synthetic pixels only: a pale sweep with a
// vertical falloff, a product box with a darker label and a soft floor shadow, so the fit and every cutout stage run.
// A memory miss clears the per-worker sweep memo first (a fresh raster); a hit repeats the same raster.
// Usage: npx vite-node scripts/bench/sweepFit/measure.ts [--width 4000 --height 3000] [--runs 3] [--caption] [--profile]
//   --caption adds dark caption glyphs on the sweep below the product (the found-caption path's raster).
//   --profile writes a CPU profile of one miss + cutout to .tmp/bench/sweepFit/ and prints the top self-time functions.
import { mkdir, writeFile } from 'node:fs/promises';
import { Session } from 'node:inspector/promises';
import { resolve } from 'node:path';
import {
  estimateStudioSweepField, resetStudioSweepMemoryForTests, studioSweepCutout,
} from '@/lib/marketplace/plainBackgroundCutout';

const repoRoot = resolve(import.meta.dirname, '../../..');
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  return at >= 0 && process.argv[at + 1] ? process.argv[at + 1]! : fallback;
}
const width = Number(arg('width', '4000')), height = Number(arg('height', '3000')), runs = Number(arg('runs', '3'));
const outDir = resolve(repoRoot, arg('out', '.tmp/bench/sweepFit'));
if (/holdout|heldout/i.test(outDir)) throw new Error('Refusing a held-out path.');
if (![width, height].every(v => Number.isInteger(v) && v >= 160 && v <= 20000)) throw new Error('--width and --height must be integers 160-20000.');
if (!Number.isInteger(runs) || runs < 1) throw new Error('--runs must be a positive integer.');
const caption = process.argv.includes('--caption');

/** A pale studio sweep with falloff, sensor noise, a product box with a label, a soft floor shadow and an optional caption. */
function studioScene(): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  let s = 12345;
  const rand = (): number => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return s / 4294967296; };
  const left = Math.round(width * 0.35), right = Math.round(width * 0.65), top = Math.round(height * 0.2), bottom = Math.round(height * 0.75);
  const capTop = Math.round(height * 0.86), capBottom = Math.round(height * 0.92), capLeft = Math.round(width * 0.2), capRight = Math.round(width * 0.8);
  const glyph = Math.max(3, Math.round(width / 160));
  const inCaption = (x: number, y: number): boolean => caption && y >= capTop && y < capBottom && x >= capLeft && x < capRight
    && Math.floor((x - capLeft) / glyph) % 3 !== 2 && (Math.floor((x - capLeft) / (glyph * 3)) + Math.floor((y - capTop) / glyph)) % 2 === 0;
  for (let y = 0; y < height; y += 1) {
    const t = y / (height - 1), sweep = 246 - 22 * t * t;
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4, e = (rand() - 0.5) * 2;
      let r: number, g: number, b: number;
      if (x >= left && x < right && y >= top && y < bottom) {
        const label = y > top + (bottom - top) * 0.4 && y < top + (bottom - top) * 0.7;
        r = label ? 190 : 60; g = label ? 40 : 90; b = label ? 50 : 140;
      } else if (inCaption(x, y)) {
        r = 30; g = 30; b = 34;
      } else {
        const dy = (y - bottom) / (height * 0.06), dx = Math.max(0, Math.abs(x - (left + right) / 2) - (right - left) / 2) / (width * 0.05);
        const shade = y >= bottom ? 1 - 0.25 * Math.exp(-(dx * dx + dy * dy)) : 1;
        r = sweep * shade; g = sweep * 0.99 * shade; b = sweep * 0.97 * shade;
      }
      data[p] = r + e; data[p + 1] = g + e; data[p + 2] = b + e; data[p + 3] = 255;
    }
  }
  return data;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1]!;
}

const data = studioScene();
const source = { width, height, data };
const miss: number[] = [], hit: number[] = [], cut: number[] = [];
let heapPeak = 0;
for (let run = 0; run < runs; run += 1) {
  resetStudioSweepMemoryForTests();
  let t0 = performance.now();
  const field = estimateStudioSweepField(source);
  miss.push(performance.now() - t0);
  if (!field) throw new Error('The synthetic scene did not fit a studio sweep.');
  t0 = performance.now();
  const again = estimateStudioSweepField(source);
  hit.push(performance.now() - t0);
  if (again !== field) throw new Error('The repeat raster missed the memo.');
  t0 = performance.now();
  const result = studioSweepCutout(source, field);
  cut.push(performance.now() - t0);
  if (!result) throw new Error('The synthetic scene did not cut out.');
  heapPeak = Math.max(heapPeak, process.memoryUsage().arrayBuffers);
}
const round = (v: number): number => Math.round(v * 10) / 10;
console.log(JSON.stringify({
  width, height, runs, caption,
  fitMissMs: round(median(miss)), fitHitMs: round(median(hit)), cutoutMs: round(median(cut)),
  missPlusCutoutMs: round(median(miss) + median(cut)),
  arrayBuffersMB: round(heapPeak / 1e6),
}));

if (process.argv.includes('--profile')) {
  const session = new Session();
  session.connect();
  await session.post('Profiler.enable');
  await session.post('Profiler.setSamplingInterval', { interval: 200 });
  await session.post('Profiler.start');
  resetStudioSweepMemoryForTests();
  const field = estimateStudioSweepField(source);
  studioSweepCutout(source, field);
  const { profile } = await session.post('Profiler.stop');
  await mkdir(outDir, { recursive: true });
  await writeFile(resolve(outDir, 'sweepFit.cpuprofile'), JSON.stringify(profile));
  const self = new Map<string, number>();
  const dt = new Map<number, number>();
  for (let k = 0; k < (profile.samples?.length ?? 0); k += 1) {
    const id = profile.samples![k]!;
    dt.set(id, (dt.get(id) ?? 0) + (profile.timeDeltas?.[k] ?? 0));
  }
  for (const node of profile.nodes) {
    const key = `${node.callFrame.functionName || '(anon)'}:${node.callFrame.lineNumber + 1}`;
    self.set(key, (self.get(key) ?? 0) + (dt.get(node.id) ?? 0) / 1000);
  }
  const top = [...self].sort((a, b) => b[1] - a[1]).slice(0, 15);
  for (const [name, ms] of top) console.log(`${ms.toFixed(1).padStart(8)} ms  ${name}`);
}
