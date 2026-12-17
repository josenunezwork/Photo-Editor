/**
 * Hand-run: how long a vite-node CLI process takes to start, with and without the dev-server file watcher.
 *
 *   npx vite-node scripts/bench/startup/measure.ts [runs]
 *
 * For each arm (watcher on = `GIMPSHOP_VITE_NODE_WATCH=1`, watcher off = default) it spawns
 * `vite-node scripts/method.ts run --dry-run` over one synthetic photo in a temp folder, `runs` times, and records
 * wall time to the first stdout byte and to exit, plus the CPU spent in fsevents `watch` from `--cpu-prof`.
 * Numbers go to `.tmp/bench/startup/result.json`; nothing else is written outside the temp folder.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==', 'base64');

interface Sample { readonly firstOutputMs: number; readonly exitMs: number; readonly watchCpuMs: number }

function watchCpuMs(profileDir: string): number {
  let total = 0;
  for (const name of readdirSync(profileDir).filter(entry => entry.endsWith('.cpuprofile'))) {
    const profile = JSON.parse(readFileSync(join(profileDir, name), 'utf8')) as {
      nodes: { id: number; callFrame: { functionName: string; url: string } }[]; samples: number[]; timeDeltas: number[];
    };
    const byId = new Map(profile.nodes.map(node => [node.id, node]));
    profile.samples.forEach((id, index) => {
      const frame = byId.get(id)?.callFrame;
      if (frame?.functionName === 'watch' && frame.url.includes('fsevents')) total += (profile.timeDeltas[index] ?? 0) / 1000;
    });
  }
  return Math.round(total);
}

function createLook(file: string): Promise<void> {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(process.execPath, [resolve('node_modules/vite-node/vite-node.mjs'), 'scripts/method.ts', 'create', '--file', file, '--name', 'bench', '--size', '64x64'], { stdio: ['ignore', 'ignore', 'inherit'] });
    child.on('error', rejectRun);
    child.on('close', code => (code === 0 ? resolveRun() : rejectRun(new Error(`method create exited ${code}`))));
  });
}

function once(input: string, look: string, watcher: boolean): Promise<Sample> {
  const profileDir = mkdtempSync(join(tmpdir(), 'startup-prof-'));
  const started = performance.now();
  return new Promise((resolveRun, rejectRun) => {
    let firstOutputMs = 0;
    const child = spawn(process.execPath, ['--cpu-prof', `--cpu-prof-dir=${profileDir}`, resolve('node_modules/vite-node/vite-node.mjs'), 'scripts/method.ts', 'run', '--method', look, '--in', input, '--out', join(input, '..', 'out'), '--dry-run'], {
      env: { ...process.env, ...(watcher ? { GIMPSHOP_VITE_NODE_WATCH: '1' } : {}) },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    child.stdout.on('data', () => { if (firstOutputMs === 0) firstOutputMs = performance.now() - started; });
    child.on('error', rejectRun);
    child.on('close', () => {
      const sample = { firstOutputMs: Math.round(firstOutputMs), exitMs: Math.round(performance.now() - started), watchCpuMs: watchCpuMs(profileDir) };
      rmSync(profileDir, { recursive: true, force: true });
      resolveRun(sample);
    });
  });
}

const runs = Number(process.argv[2] ?? 3);
const root = mkdtempSync(join(tmpdir(), 'startup-bench-'));
const input = join(root, 'in');
mkdirSync(input);
writeFileSync(join(input, 'synthetic.png'), PNG_1X1);
const look = join(root, 'bench.look.json');
await createLook(look);
const result: Record<string, Sample[]> = { watcherOn: [], watcherOff: [] };
for (let run = 0; run < runs; run += 1) {
  result.watcherOn!.push(await once(input, look, true));
  result.watcherOff!.push(await once(input, look, false));
}
rmSync(root, { recursive: true, force: true });
mkdirSync('.tmp/bench/startup', { recursive: true });
writeFileSync('.tmp/bench/startup/result.json', JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
