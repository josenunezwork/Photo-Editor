// Hand-run frame-stage timing: `npx vite-node scripts/bench/frameRender/measure.ts [--label <name>] [--size 12MP|2MP]`.
// Times the Method frame render (`frameSubjectOnBackground` with the stroke filter and the enclosed-backdrop search on,
// as `methodLocalRunner` calls it), the same render with the search off, and with the stroke filter off too (as Ask and
// the catalogue call it), on a synthetic studio scene: a mug with an
// open handle loop over a lit sweep with floor shade (`--pale` makes it white on white; `--working-sweep` fits the sweep
// on the 768 px working copy, as the Method path does, instead of on the full frame). Median of 3 runs after 1
// warm-up. Synthetic pixels only; numbers go to stdout and .tmp/bench/frameRender/<label>.json, with the largest RSS
// seen while timing.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

import { localMethodWorkingSource } from '@/lib/automation/generalImage/methodLocalSubject';
import { estimateStudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
import { frameSubjectOnBackground } from '@/lib/selection/subjectBackgroundFill';

const WARMUPS = 1, RUNS = 3;
const repoRoot = resolve(import.meta.dirname, '../../..');

function argValue(name: string): string | null {
  const at = process.argv.indexOf(name);
  return at >= 0 ? process.argv[at + 1] ?? null : null;
}

/** A pale mug body with a handle loop that shows the sweep through it, plus a floor shade under the foot. */
function syntheticMug(width: number, height: number, pale: boolean) {
  const rgba = new Uint8Array(width * height * 4), subjectAlpha = new Uint8Array(width * height);
  const cx = width * 0.45, cy = height * 0.5, rx = width * 0.2, ry = height * 0.3;
  const hx = cx + rx, hy = cy, hOuter = ry * 0.45, hInner = ry * 0.28;
  const soft = Math.max(2, width / 800);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x, p = i * 4;
      const sweep = 232 + Math.round(12 * (y / height));
      const bx = Math.abs(x - cx) / rx, by = Math.abs(y - cy) / ry;
      const body = Math.min(1 - bx, 1 - by) * Math.min(rx, ry) / soft;
      const hr = Math.hypot(x - hx, y - hy);
      const handle = x > hx - rx * 0.1 ? Math.min(hOuter - hr, hr - hInner) / soft : -Infinity;
      const a = Math.max(0, Math.min(1, Math.max(body, handle) + 0.5));
      const footY = cy + ry;
      const shade = y > footY && y < footY + height * 0.05 && Math.abs(x - cx) < rx ? 20 * (1 - (y - footY) / (height * 0.05)) : 0;
      const bg = sweep - shade;
      const fr = pale ? 226 + ((x * 3) & 3) : 120 + ((x * 3) & 31), fg = pale ? 226 + ((y * 5) & 3) : 60 + ((y * 5) & 31), fb = pale ? 228 : 50;
      rgba[p] = Math.round(a * fr + (1 - a) * bg);
      rgba[p + 1] = Math.round(a * fg + (1 - a) * bg);
      rgba[p + 2] = Math.round(a * fb + (1 - a) * bg);
      rgba[p + 3] = 255;
      // The outline closed over the handle loop: the matte is solid through the hole.
      const closed = hr < hOuter && x > hx - rx * 0.1;
      subjectAlpha[i] = closed ? 255 : Math.round(a * 255);
    }
  }
  return { width, height, rgba, subjectAlpha };
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

let peakRss = 0;
function time(fn: () => void): number {
  for (let i = 0; i < WARMUPS; i += 1) fn();
  const samples: number[] = [];
  for (let i = 0; i < RUNS; i += 1) {
    const start = performance.now();
    fn();
    samples.push(performance.now() - start);
    peakRss = Math.max(peakRss, process.memoryUsage().rss);
  }
  return Math.round(median(samples) * 10) / 10;
}

async function main(): Promise<void> {
  const label = argValue('--label') ?? 'run';
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u.test(label)) throw new Error(`Refusing --label ${JSON.stringify(label)}: use letters, digits, '.', '_' or '-' only.`);
  if (/holdout|heldout/iu.test(label)) throw new Error('Refusing a held-out label.');
  const sizeName = argValue('--size') ?? '12MP';
  const size = sizeName === '2MP' ? { width: 1732, height: 1155 } : { width: 4243, height: 2828 };
  const pale = process.argv.includes('--pale');
  const source = syntheticMug(size.width, size.height, pale);
  const workingSweep = process.argv.includes('--working-sweep');
  const sweep = estimateStudioSweepField(workingSweep ? localMethodWorkingSource(source)
    : { width: source.width, height: source.height, data: source.rgba });
  if (!sweep) throw new Error('The synthetic scene produced no studio sweep.');
  const frame = (glassBodyOnlyWhenRecognised: boolean, filterStudioShadowStrokes = true) => () => {
    frameSubjectOnBackground({ ...source, sweep, shadow: 'keep', targetSize: { width: 2000, height: 2000 },
      filterStudioShadowStrokes, glassBodyOnlyWhenRecognised }, false);
  };
  const frameMs = time(frame(true));
  const frameWithoutSearchMs = time(frame(false));
  const frameWithoutFilterMs = time(frame(false, false));
  const row = {
    label, size: sizeName, pale, ...(workingSweep ? { workingSweep } : {}), warmups: WARMUPS, runs: RUNS, frameMs, frameWithoutSearchMs, frameWithoutFilterMs,
    peakRssMb: Math.round(peakRss / 2 ** 20),
  };
  console.log(`${sizeName}${pale ? ' pale' : ''}${workingSweep ? ' working-sweep' : ''} frame ${frameMs} ms  (search off ${frameWithoutSearchMs} ms, `
    + `stroke filter off too ${frameWithoutFilterMs} ms)  peak RSS ${row.peakRssMb} MB`);
  const outDir = resolve(repoRoot, '.tmp/bench/frameRender');
  const outFile = resolve(outDir, `${label}.json`);
  if (dirname(outFile) !== outDir) throw new Error(`Refusing --label ${JSON.stringify(label)}: it leaves ${outDir}.`);
  await mkdir(outDir, { recursive: true });
  await writeFile(outFile, `${JSON.stringify(row, null, 2)}\n`);
}

await main();
