// Hand-run frame-render timing: `npx vite-node scripts/bench/frame/measure.ts [--label <name>]`.
// Times `frameSubjectOnBackground` and `decontaminateSubjectForeground` on a synthetic product (soft-edged body,
// studio-sweep backdrop, floor shade) at 2 MP and 12 MP: median of 9 runs after 3 warm-ups. Synthetic pixels only;
// numbers go to .tmp/bench/frame/<label>.json and stdout. `--plain` times the plain (pre-fast-path) computation.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

import { estimateStudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
import { decontaminateSubjectForeground, frameSubjectOnBackground, setFrameFastPathsForTest } from '@/lib/selection/subjectBackgroundFill';

const WARMUPS = 3, RUNS = 9;
const repoRoot = resolve(import.meta.dirname, '../../..');

function argValue(name: string): string | null {
  const at = process.argv.indexOf(name);
  return at >= 0 ? process.argv[at + 1] ?? null : null;
}

/** A lit studio sweep with a soft-edged rounded product and a grey floor shade under it. */
function syntheticProduct(width: number, height: number) {
  const rgba = new Uint8Array(width * height * 4), subjectAlpha = new Uint8Array(width * height);
  const cx = width / 2, cy = height * 0.48, rx = width * 0.28, ry = height * 0.36, soft = Math.max(2, width / 600);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x, p = i * 4;
      const sweep = 236 + Math.round(10 * (y / height));
      const dx = (x - cx) / rx, dy = (y - cy) / ry;
      const r = Math.sqrt(dx * dx + dy * dy);
      const edge = (1 - r) * Math.min(rx, ry) / soft;
      const a = Math.max(0, Math.min(1, edge + 0.5));
      const footY = cy + ry;
      const shade = y > footY && y < footY + height * 0.04 && Math.abs(x - cx) < rx * 0.8 ? 18 * (1 - (y - footY) / (height * 0.04)) : 0;
      const bg = sweep - shade;
      const fr = 40 + ((x * 7) & 63), fg = 90 + ((y * 5) & 63), fb = 150;
      rgba[p] = Math.round(a * fr + (1 - a) * bg);
      rgba[p + 1] = Math.round(a * fg + (1 - a) * bg);
      rgba[p + 2] = Math.round(a * fb + (1 - a) * bg);
      rgba[p + 3] = 255;
      subjectAlpha[i] = Math.round(a * 255);
    }
  }
  return { width, height, rgba, subjectAlpha };
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

function time(fn: () => void): number {
  for (let i = 0; i < WARMUPS; i += 1) fn();
  const samples: number[] = [];
  for (let i = 0; i < RUNS; i += 1) {
    const start = performance.now();
    fn();
    samples.push(performance.now() - start);
  }
  return median(samples);
}

async function main(): Promise<void> {
  const label = argValue('--label') ?? 'run';
  // The label becomes a file name under .tmp/bench/frame: a plain name only, so it can never reach another path.
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u.test(label)) throw new Error(`Refusing --label ${JSON.stringify(label)}: use letters, digits, '.', '_' or '-' only.`);
  if (/holdout|heldout/iu.test(label)) throw new Error('Refusing a held-out label.');
  const plain = process.argv.includes('--plain');
  setFrameFastPathsForTest(!plain);
  const sizes = [{ name: '2MP', width: 1732, height: 1155 }, { name: '12MP', width: 4243, height: 2828 }];
  const rows: Record<string, { frameMs: number; decontaminateMs: number }> = {};
  for (const size of sizes) {
    const source = syntheticProduct(size.width, size.height);
    const sweep = estimateStudioSweepField({ width: source.width, height: source.height, data: source.rgba });
    const target = { width: 2000, height: 2000 };
    const frameMs = time(() => {
      frameSubjectOnBackground({ ...source, sweep, shadow: 'keep', targetSize: target }, false);
    });
    const decontaminateMs = time(() => {
      decontaminateSubjectForeground({ ...source, sweep });
    });
    rows[size.name] = { frameMs: Math.round(frameMs * 10) / 10, decontaminateMs: Math.round(decontaminateMs * 10) / 10 };
    console.log(`${size.name} frame ${rows[size.name]!.frameMs} ms  decontaminate ${rows[size.name]!.decontaminateMs} ms  (sweep ${sweep ? 'yes' : 'no'})`);
  }
  const outDir = resolve(repoRoot, '.tmp/bench/frame');
  const outFile = resolve(outDir, `${label}.json`);
  if (dirname(outFile) !== outDir) throw new Error(`Refusing --label ${JSON.stringify(label)}: it leaves ${outDir}.`);
  await mkdir(outDir, { recursive: true });
  await writeFile(outFile, `${JSON.stringify({ label, plain, warmups: WARMUPS, runs: RUNS, rows }, null, 2)}\n`);
}

await main();
