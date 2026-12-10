// Hand-run IS-Net timing (in no gate): `npx vite-node scripts/bench/isnet/measure.ts [--label NAME] [--source DIR]`.
// Each configuration runs in its own child process (LiteRT is one runtime per process): the single-thread build
// ("off") and the threaded build at 1, 2, 4 and 8 threads. A child opens the command-line object model, runs it on a
// seeded synthetic 2000x2000 RGBA once to warm up and five more times, and reports the median, the output SHA-256,
// and the resident set size before the first load and after the runs. `--source DIR` measures another checkout's
// `scripts/marketplaceBatch` (for example main's, to record the baseline). Only numbers are written, under
// .tmp/bench/isnet/. No photograph is read.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const CONFIGS = ['off', '1', '2', '4', '8'] as const;
const SIZE = 2000, RUNS = 5;

function flag(name: string): string | undefined { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; }

/** Seeded uniform noise with a brighter centred square, so the model has a subject-like region to find. */
export function syntheticRgba(seed: number, width = SIZE, height = SIZE): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  let state = seed >>> 0 || 1;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const inside = Math.abs(x - width / 2) < width / 4 && Math.abs(y - height / 2) < height / 4;
    for (let c = 0; c < 3; c += 1) { state = (Math.imul(state, 1103515245) + 12345) >>> 0; rgba[(y * width + x) * 4 + c] = inside ? 160 + (state >>> 26) : state >>> 24; }
    rgba[(y * width + x) * 4 + 3] = 255;
  }
  return rgba;
}

const gib = (bytes: number) => Math.round(bytes / 2 ** 30 * 1000) / 1000;

async function child(config: string, source: string): Promise<void> {
  const rssBefore = process.memoryUsage().rss;
  const base = join(source, 'scripts/marketplaceBatch');
  const liteRt = await import(/* @vite-ignore */ pathToFileURL(join(base, 'liteRtNode.ts')).href) as { loadLiteRtInNode(options?: { threads?: number }): Promise<unknown> };
  const local = await import(/* @vite-ignore */ pathToFileURL(join(base, 'localObjectModel.ts')).href) as typeof import('../../marketplaceBatch/localObjectModel');
  const started = performance.now();
  await liteRt.loadLiteRtInNode({ threads: config === 'off' ? 0 : Number(config) });
  const model = local.openLocalObjectModel();
  const source2k = { rgba: syntheticRgba(7), width: SIZE, height: SIZE };
  await model.segmentObject(source2k as never);
  const firstMs = performance.now() - started;
  const times: number[] = [];
  let digest = '';
  for (let run = 0; run < RUNS; run += 1) {
    const at = performance.now();
    const output = await model.segmentObject(source2k as never) as unknown;
    times.push(performance.now() - at);
    digest = createHash('sha256').update(JSON.stringify(output, (_key, value: unknown) => ArrayBuffer.isView(value) ? Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString('base64') : value)).digest('hex');
  }
  times.sort((a, b) => a - b);
  // Collect the JS garbage (model bytes, preprocessed inputs) so the number is the runtime's, not the GC's timing.
  (globalThis as { gc?: () => void }).gc?.();
  const rssAfter = process.memoryUsage().rss;
  model.close();
  process.stdout.write(JSON.stringify({ config, firstLoadCompileRunMs: Math.round(firstMs), medianMs: Math.round(times[Math.floor(RUNS / 2)]!), runsMs: times.map(Math.round), outputSha256: digest, rssBeforeGiB: gib(rssBefore), rssAfterGiB: gib(rssAfter) }) + '\n');
}

async function main(): Promise<void> {
  const source = resolve(flag('--source') ?? join(fileURLToPath(import.meta.url), '../../../..'));
  if (/hold-?out|held-?out/i.test(source)) throw new Error('Refusing a held-out path.');
  const one = flag('--child');
  if (one) return child(one, source);
  const label = flag('--label') ?? 'branch';
  const configs = (flag('--configs')?.split(',') ?? [...CONFIGS]);
  const results: unknown[] = [];
  for (const config of configs) {
    // argv[1] is the vite-node binary (it drops the script from argv); each child gets a fresh runtime.
    const run = spawnSync(process.execPath, [...process.execArgv, '--expose-gc', process.argv[1]!, fileURLToPath(import.meta.url), '--child', config, '--source', source], { encoding: 'utf8', env: process.env, maxBuffer: 1 << 24 });
    const line = run.stdout.trim().split('\n').at(-1) ?? '';
    const result = line.startsWith('{') ? JSON.parse(line) as unknown : { config, error: (run.stderr || run.stdout).trim().split('\n').slice(-3).join(' ') };
    process.stderr.write(JSON.stringify(result) + '\n');
    results.push(result);
  }
  const directory = resolve('.tmp/bench/isnet');
  mkdirSync(directory, { recursive: true });
  const path = join(directory, `${label}.json`);
  writeFileSync(path, JSON.stringify({ label, source, cores: (await import('node:os')).availableParallelism(), size: SIZE, runs: RUNS, results }, null, 2) + '\n');
  process.stderr.write(`wrote ${path}\n`);
}

await main();
