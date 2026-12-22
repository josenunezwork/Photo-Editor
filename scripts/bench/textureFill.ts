/**
 * Content-Aware Fill benchmark: time and peak memory of the texture fill on large, thin and striped selections.
 *
 *   npx vite-node scripts/bench/textureFill.ts -- [--cases small,half12] [--runs 3] [--jobs 2] [--kernel file.ts]
 *     [--js] [--raw decoded.rgba --raw-width 4032] [--save folder]
 *
 * `--js` leaves the native loops out, which is how the fill runs where fill.wasm cannot.
 * `--kernel` runs another copy of textureFill.ts, for a before and after on the same machine at the same time.
 * CPU seconds are the figure to compare: the wall clock also counts whatever else the machine is doing.
 */
import { execFile } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { cpus, loadavg, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs, promisify } from 'node:util';

import { build } from 'esbuild';

import { FILL_CASES } from './textureFillScenes';

const FORBIDDEN_PATH = /holdout|heldout|held[-_]out/i;

interface Row { name: string; w: number; h: number; selected: number; wall: number; cpu: number; stages: [number, number][]; peakMb: number; addedMb: number; hash: number }

const { values } = parseArgs({
  args: process.argv.slice(2).filter((arg) => arg !== '--'),
  options: {
    cases: { type: 'string', default: FILL_CASES.map((entry) => entry.name).join(',') },
    runs: { type: 'string', default: '3' }, jobs: { type: 'string', default: '2' },
    kernel: { type: 'string', default: 'src/lib/fill/textureFill.ts' },
    raw: { type: 'string' }, 'raw-width': { type: 'string' }, save: { type: 'string' }, prof: { type: 'string' },
    js: { type: 'boolean', default: false },
  },
});
for (const path of [values.raw, values.save, values.kernel]) if (path && FORBIDDEN_PATH.test(path)) throw new Error('Held-out photos are never read.');

const root = resolve(import.meta.dirname, '../..');
const folder = join(tmpdir(), `texture-fill-bench-${process.pid}`);
mkdirSync(folder, { recursive: true });
if (values.save) mkdirSync(values.save, { recursive: true });
const program = join(folder, 'run.mjs');
await build({
  entryPoints: [join(root, 'scripts/bench/textureFillRun.ts')], outfile: program, bundle: true, format: 'esm', platform: 'node', target: 'es2022',
  alias: { '@/lib/fill/textureFill': resolve(values.kernel), '@': join(root, 'src') }, logLevel: 'error',
});
const run = promisify(execFile);
const rows: Row[] = [];
const queue = Array.from({ length: Number(values.runs) }, (_, n) => values.cases.split(',').map((name) => ({ name, n }))).flat();
await Promise.all(Array.from({ length: Number(values.jobs) }, async () => {
  for (let next = queue.shift(); next; next = queue.shift()) {
    const job = {
      wasm: values.js ? undefined : join(root, 'native/fill-wasm/fill.wasm'),
      name: next.name, raw: values.raw, rawWidth: Number(values['raw-width']),
      out: values.save && next.n === 0 ? join(resolve(values.save), next.name) : undefined,
    };
    const flags = values.prof ? ['--cpu-prof', `--cpu-prof-dir=${resolve(values.prof)}`, `--cpu-prof-name=${next.name}.cpuprofile`] : [];
    const { stdout } = await run(process.execPath, [...flags, program, JSON.stringify(job)], { maxBuffer: 1 << 24 });
    rows.push(JSON.parse(stdout) as Row);
  }
}));
const middle = (list: number[]): number => [...list].sort((a, b) => a - b)[list.length >> 1]!;
console.log(`load ${loadavg().map((v) => v.toFixed(0)).join(' ')} on ${cpus().length} cores, node ${process.version}, kernel ${values.kernel}${values.js ? ', without fill.wasm' : ''}`);
console.log('case      region       selected    cpu s (each run)          wall s   peak MB  added MB  bytes  cpu at progress');
for (const { name } of FILL_CASES) {
  const own = rows.filter((row) => row.name === name);
  if (own.length === 0) continue;
  const first = own[0]!;
  console.log([
    name.padEnd(9), `${first.w}x${first.h}`.padEnd(12), String(first.selected).padEnd(9),
    `${middle(own.map((r) => r.cpu)).toFixed(2)} (${own.map((r) => r.cpu.toFixed(2)).join(' ')})`.padEnd(27),
    middle(own.map((r) => r.wall)).toFixed(2).padEnd(8), String(middle(own.map((r) => r.peakMb))).padEnd(8), String(middle(own.map((r) => r.addedMb))).padEnd(8),
    new Set(own.map((r) => r.hash)).size === 1 ? (first.hash >>> 0).toString(16) : 'DIFFER',
    first.stages.map(([f, s]) => `${f.toFixed(2)}:${s.toFixed(1)}`).join(' '),
  ].join(' '));
}
