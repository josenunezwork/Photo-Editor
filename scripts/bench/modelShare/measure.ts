// Hand-run memory attribution for a forked Method run (in no gate), and the cost side of one shared IS-Net.
// Usage: npx vite-node scripts/bench/modelShare/measure.ts [--jobs 1,4] [--runs 3] [--photos 8] [--width 4000 --height 3000]
//   [--out .tmp/w-memsharespike] [--skip-run] [--keep-outputs]
// 1. Writes seeded synthetic scenes (no photographs) as JPEGs, makes a `--shadow add` Look, and runs `method run
//    --catalogue-release --allow-smaller --brand-marks off --jobs N` `--runs` times per job count. One `ps -A` snapshot
//    every 250 ms gives each descendant's RSS; processes are classed by command line (parent, Method worker, SAM 3.1
//    child, other). `footprint` (phys_footprint and its peak) is polled for each worker every 2 s beside RSS.
// 2. A child process loads the command-line object model (IS-Net) alone and reports its resident size: RSS after one
//    inference minus RSS before the load, after a full collection.
// 3. The IPC cost of a shared model: one IS-Net input (1x3x1024x1024 Float32) out and its 1024x1024 Float32 output back,
//    over a worker_threads MessagePort (copy and transfer) and over a forked child's IPC channel (advanced
//    serialization, as Method workers use). Median ms per photo of 20 round trips.
// Only numbers are kept: <out>/modelShare.json. Photo outputs are deleted unless --keep-outputs.
import { execFile, execFileSync, fork, spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { loadavg } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';

const MB = 1e6;
const repoRoot = resolve(import.meta.dirname, '../../..');

export interface ModelShareArgs {
  readonly jobs: readonly number[];
  readonly runs: number;
  readonly photos: number;
  readonly width: number;
  readonly height: number;
  readonly out: string;
  readonly skipRun: boolean;
  readonly keepOutputs: boolean;
  readonly child: 'isnet' | 'ipc-echo' | null;
}

/** Throws on any path naming held-out data; every path this bench reads or writes goes through it. */
export function refuseHeldOutPath(path: string): string {
  if (/hold-?out|held-?out/i.test(path)) throw new Error(`Refusing a held-out path: ${path}`);
  return path;
}

export function parseModelShareArgs(argv: readonly string[]): ModelShareArgs {
  const value = (name: string): string | undefined => { const at = argv.indexOf(name); return at >= 0 ? argv[at + 1] : undefined; };
  const int = (name: string, fallback: number, min: number, max: number): number => {
    const raw = value(name);
    const n = raw === undefined ? fallback : Number(raw);
    if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${name} must be an integer ${min}-${max}.`);
    return n;
  };
  const jobs = (value('--jobs') ?? '1,4').split(',').map(Number);
  if (!jobs.length || jobs.some(n => !Number.isInteger(n) || n < 1 || n > 32)) throw new Error('--jobs must be a comma list of integers 1-32.');
  const child = value('--child');
  if (child !== undefined && child !== 'isnet' && child !== 'ipc-echo') throw new Error('--child must be isnet or ipc-echo.');
  return {
    jobs, runs: int('--runs', 3, 1, 20), photos: int('--photos', 8, 1, 64),
    width: int('--width', 4000, 64, 12000), height: int('--height', 3000, 64, 12000),
    out: refuseHeldOutPath(resolve(repoRoot, value('--out') ?? '.tmp/w-memsharespike')),
    skipRun: argv.includes('--skip-run'), keepOutputs: argv.includes('--keep-outputs'), child: child ?? null,
  };
}

export type ProcessRole = 'parent' | 'worker' | 'sam' | 'other';

/** The role of one descendant of the run, by its command line. */
export function classifyProcess(pid: number, rootPid: number, command: string): ProcessRole {
  if (pid === rootPid) return 'parent';
  if (/--method-worker\b/.test(command)) return 'worker';
  if (/--checkpoint\b/.test(command) && /python/i.test(command)) return 'sam';
  return 'other';
}

export interface PsSample { readonly t: number; readonly pid: number; readonly ppid: number; readonly rssKb: number; readonly command: string }

export interface Attribution {
  /** Peak RSS of the parent process. */
  readonly parentPeakMb: number;
  /** Peak RSS of each worker process, largest first. */
  readonly workerPeaksMb: readonly number[];
  /** Peak RSS of each SAM child, largest first. */
  readonly samPeaksMb: readonly number[];
  readonly otherPeakMb: number;
  /** Largest sum over one snapshot of every descendant (shared pages counted in each process). */
  readonly totalPeakMb: number;
  /** Largest sum over one snapshot of the workers only. */
  readonly workersTotalPeakMb: number;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Per-role peaks from a table of snapshots; samples are attributed to the root and its descendants only. */
export function attributeSamples(samples: readonly PsSample[], rootPid: number): Attribution {
  const peak = new Map<number, { role: ProcessRole; kb: number }>();
  const byTime = new Map<number, { total: number; workers: number }>();
  for (const s of samples) {
    const role = classifyProcess(s.pid, rootPid, s.command);
    const prior = peak.get(s.pid);
    if (!prior || s.rssKb > prior.kb) peak.set(s.pid, { role, kb: s.rssKb });
    const at = byTime.get(s.t) ?? { total: 0, workers: 0 };
    at.total += s.rssKb; if (role === 'worker') at.workers += s.rssKb;
    byTime.set(s.t, at);
  }
  const of = (role: ProcessRole) => [...peak.values()].filter(p => p.role === role).map(p => round1(p.kb * 1024 / MB)).sort((a, b) => b - a);
  const sums = [...byTime.values()];
  return {
    parentPeakMb: of('parent')[0] ?? 0, workerPeaksMb: of('worker'), samPeaksMb: of('sam'), otherPeakMb: of('other')[0] ?? 0,
    totalPeakMb: round1(Math.max(0, ...sums.map(s => s.total)) * 1024 / MB),
    workersTotalPeakMb: round1(Math.max(0, ...sums.map(s => s.workers)) * 1024 / MB),
  };
}

/** The descendants of `rootPid` (itself included) in one `ps -A -o pid=,ppid=,rss=,command=` listing. */
export function descendantsOf(listing: string, rootPid: number, t: number): PsSample[] {
  const rows = listing.split('\n').map(line => line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/)).filter(m => m !== null)
    .map(m => ({ t, pid: Number(m[1]), ppid: Number(m[2]), rssKb: Number(m[3]), command: m[4]! }));
  const keep = new Set([rootPid]);
  for (let grew = true; grew;) { grew = false; for (const r of rows) if (!keep.has(r.pid) && keep.has(r.ppid)) { keep.add(r.pid); grew = true; } }
  return rows.filter(r => keep.has(r.pid));
}

export function median(values: readonly number[]): number {
  if (!values.length) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b), mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** One shared IS-Net in place of one per worker saves every worker's session but one. */
export function sharedModelSavingMb(modelResidentMb: number, jobs: number): number { return round1(Math.max(0, jobs - 1) * modelResidentMb); }

/** The owner's stop rule: a saving under 10% of the worker peak or under 50 MB is not worth a build. */
export function stopRule(savingMb: number, workerPeakMb: number): { readonly build: boolean; readonly reason: string } {
  if (savingMb < 50) return { build: false, reason: `saves ${savingMb} MB, under 50 MB` };
  if (savingMb < 0.1 * workerPeakMb) return { build: false, reason: `saves ${savingMb} MB, under 10% of the ${workerPeakMb} MB worker peak` };
  return { build: true, reason: `saves ${savingMb} MB (${Math.round(savingMb / workerPeakMb * 100)}% of the ${workerPeakMb} MB worker peak)` };
}

/** Free plus inactive memory from vm_stat, in GB (inactive pages are reclaimable without swapping). */
export function availableGbFromVmStat(text: string): number {
  const page = Number(text.match(/page size of (\d+) bytes/)?.[1] ?? 16384);
  const count = (label: string) => Number(text.match(new RegExp(`Pages ${label}:\\s+(\\d+)`))?.[1] ?? 0);
  return round1((count('free') + count('inactive') + count('speculative')) * page / 1e9);
}

/** Seeded synthetic product scene (the native-speed bench generator): a lit disc on a graded noisy backdrop. */
export function syntheticScene(n: number, width: number, height: number): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  let s = 7 + n * 7919;
  const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
  const cx = width / 2, cy = height * 0.52, r = Math.min(width, height) * (0.3 + n * 0.008);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4;
    const d = Math.hypot((x - cx) / 1.2, y - cy);
    const bg = 150 + 80 * (x / width) + 30 * Math.sin(y * 1000 / height / 37) + 25 * (rnd() - 0.5);
    const c = d < r ? [235 - 40 * (d / r), 228 - 40 * (d / r), 215 - 30 * (d / r)] : [bg, bg * 0.92, bg * 0.85];
    data[i] = Math.max(0, Math.min(255, c[0]!)); data[i + 1] = Math.max(0, Math.min(255, c[1]!)); data[i + 2] = Math.max(0, Math.min(255, c[2]!)); data[i + 3] = 255;
  }
  return data;
}

// ---------------------------------------------------------------------------------------------------------------
// Child modes

async function isnetChild(): Promise<void> {
  const gc = (globalThis as { gc?: () => void }).gc ?? (() => undefined);
  const { loadLiteRtInNode } = await import('../../marketplaceBatch/liteRtNode');
  const { openLocalObjectModel } = await import('../../marketplaceBatch/localObjectModel');
  gc();
  const before = process.memoryUsage();
  const source = { width: 4000, height: 3000, rgba: syntheticScene(0, 4000, 3000) };
  gc();
  const withSource = process.memoryUsage();
  const started = performance.now();
  await loadLiteRtInNode();
  const model = openLocalObjectModel();
  await model.segmentObject(source as never);
  const firstMs = performance.now() - started;
  const times: number[] = [];
  for (let i = 0; i < 5; i++) { const at = performance.now(); await model.segmentObject(source as never); times.push(performance.now() - at); }
  gc();
  const after = process.memoryUsage();
  let footprintMb = null as number | null;
  try { footprintMb = parseFootprint(execFileSync('footprint', ['--noCategories', '-f', 'bytes', String(process.pid)], { encoding: 'utf8' })).footprintMb; } catch { /* footprint unavailable */ }
  model.close();
  process.stdout.write(JSON.stringify({
    rssBeforeMb: round1(before.rss / MB), rssWithSourceMb: round1(withSource.rss / MB), rssAfterMb: round1(after.rss / MB),
    residentMb: round1((after.rss - withSource.rss) / MB), arrayBuffersAfterMb: round1(after.arrayBuffers / MB), footprintAfterMb: footprintMb,
    firstLoadCompileRunMs: Math.round(firstMs), inferenceMedianMs: Math.round(median(times)),
  }) + '\n');
}

function ipcEchoChild(): void {
  process.on('message', (message: { input: Float32Array }) => {
    const output = new Float32Array(1024 * 1024);
    output[0] = message.input[0]!;
    process.send!({ output });
  });
  process.on('disconnect', () => process.exit(0));
}

// ---------------------------------------------------------------------------------------------------------------
// Parent

export function parseFootprint(text: string): { footprintMb: number | null; peakMb: number | null } {
  const read = (label: string) => { const m = text.match(new RegExp(`${label}:\\s+(\\d+)`)); return m ? round1(Number(m[1]) / MB) : null; };
  return { footprintMb: read('phys_footprint'), peakMb: read('phys_footprint_peak') };
}

async function runIsnetChild(): Promise<unknown> {
  const runs: unknown[] = [];
  for (let i = 0; i < 3; i++) {
    const out = execFileSync(process.execPath, [...process.execArgv, '--expose-gc', process.argv[1]!, fileURLToPath(import.meta.url), '--child', 'isnet'],
      { encoding: 'utf8', maxBuffer: 1 << 24, cwd: repoRoot });
    runs.push(JSON.parse(out.trim().split('\n').at(-1)!));
  }
  const residents = runs.map(r => (r as { residentMb: number }).residentMb);
  return { runs, residentMedianMb: median(residents), residentSpreadMb: [Math.min(...residents), Math.max(...residents)],
    inferenceMedianMs: median(runs.map(r => (r as { inferenceMedianMs: number }).inferenceMedianMs)) };
}

async function measureIpc(): Promise<unknown> {
  const ROUNDS = 20;
  const input = () => { const a = new Float32Array(3 * 1024 * 1024); a[0] = 1; return a; };
  const time = async (once: () => Promise<void>) => {
    await once(); await once();
    const ms: number[] = [];
    for (let i = 0; i < ROUNDS; i++) { const at = performance.now(); await once(); ms.push(performance.now() - at); }
    return { medianMs: round1(median(ms)), maxMs: round1(Math.max(...ms)) };
  };
  const worker = new Worker(`const { parentPort } = require('node:worker_threads');
parentPort.on('message', ({ input, transfer }) => { const output = new Float32Array(1024 * 1024); output[0] = input[0];
  parentPort.postMessage({ output }, transfer ? [output.buffer] : []); });`, { eval: true });
  const viaPort = (transfer: boolean) => () => new Promise<void>(done => {
    worker.once('message', () => done());
    const a = input();
    worker.postMessage({ input: a, transfer }, transfer ? [a.buffer] : []);
  });
  const portCopy = await time(viaPort(false));
  const portTransfer = await time(viaPort(true));
  await worker.terminate();
  // argv[1] is the vite-node binary: the forked child loads this TypeScript file the way Method workers load theirs.
  const viaVite = fork(process.argv[1]!, [fileURLToPath(import.meta.url), '--child', 'ipc-echo'], { serialization: 'advanced', stdio: ['ignore', 'ignore', 'inherit', 'ipc'], cwd: repoRoot });
  await new Promise(done => setTimeout(done, 1500));
  const childIpc = await time(() => new Promise<void>(done => { viaVite.once('message', () => done()); viaVite.send({ input: input() }); }));
  viaVite.disconnect();
  return { inputBytes: 3 * 1024 * 1024 * 4, outputBytes: 1024 * 1024 * 4, rounds: ROUNDS, messagePortCopy: portCopy, messagePortTransfer: portTransfer, childIpcAdvanced: childIpc };
}

interface RunMeasure { jobs: number; run: number; wallS: number; load1: number; attribution: Attribution; workerFootprint: { pid: number; footprintMb: number | null; peakMb: number | null }[]; exit: number | null; summary: unknown }

async function oneRun(args: ModelShareArgs, look: string, input: string, jobs: number, run: number): Promise<RunMeasure> {
  const output = refuseHeldOutPath(join(args.out, `run-j${jobs}-${run}`));
  rmSync(output, { recursive: true, force: true });
  const load1 = round1(loadavg()[0]!);
  const started = performance.now();
  const child = spawn(process.execPath, [join(repoRoot, 'node_modules/vite-node/vite-node.mjs'), join(repoRoot, 'scripts/method.ts'), 'run', '--method', look,
    '--in', input, '--out', output, '--catalogue-release', '--allow-smaller', '--jobs', String(jobs), '--brand-marks', 'off', '--json'],
  { cwd: repoRoot, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', stderr = '';
  child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString(); });
  child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString(); });
  const rootPid = child.pid!;
  const samples: PsSample[] = [];
  const footprints = new Map<number, { pid: number; footprintMb: number | null; peakMb: number | null }>();
  let tick = 0, polling = false;
  const sampler = setInterval(() => {
    if (polling) return;
    polling = true;
    const t = tick++;
    execFile('ps', ['-A', '-o', 'pid=,ppid=,rss=,command='], { maxBuffer: 1 << 26 }, (error, listing) => {
      polling = false;
      if (error) return;
      const rows = descendantsOf(listing, rootPid, t);
      samples.push(...rows);
      if (t % 8 === 0) for (const r of rows) if (classifyProcess(r.pid, rootPid, r.command) === 'worker') {
        execFile('footprint', ['--noCategories', '-f', 'bytes', String(r.pid)], (fe, text) => {
          if (fe) return;
          const parsed = parseFootprint(text);
          const prior = footprints.get(r.pid);
          if (!prior || (parsed.peakMb ?? 0) >= (prior.peakMb ?? 0)) footprints.set(r.pid, { pid: r.pid, ...parsed });
        });
      }
    });
  }, 250);
  const exit = await new Promise<number | null>(done => child.on('close', code => done(code)));
  clearInterval(sampler);
  const wallS = round1((performance.now() - started) / 1000);
  let summary: unknown = null;
  try { summary = JSON.parse(stdout.trim().split('\n').filter(l => l.startsWith('{')).at(-1) ?? 'null'); } catch { summary = stdout.slice(-400); }
  if (exit !== 0) process.stderr.write(`run j${jobs}#${run} exit ${exit}: ${stderr.slice(-800)}\n`);
  writeFileSync(join(args.out, `stderr-j${jobs}-${run}.txt`), stderr.slice(-20000));
  if (!args.keepOutputs) rmSync(output, { recursive: true, force: true });
  return { jobs, run, wallS, load1, attribution: attributeSamples(samples, rootPid), workerFootprint: [...footprints.values()], exit, summary };
}

async function main(): Promise<void> {
  const args = parseModelShareArgs(process.argv);
  if (args.child === 'isnet') return isnetChild();
  if (args.child === 'ipc-echo') return ipcEchoChild();
  mkdirSync(args.out, { recursive: true });
  const result: Record<string, unknown> = { args, startedAt: new Date().toISOString(), load: loadavg() };
  process.stderr.write('IS-Net alone in a child (3x)...\n');
  result.isnet = await runIsnetChild();
  process.stderr.write(JSON.stringify(result.isnet) + '\n');
  process.stderr.write('IPC round trips...\n');
  result.ipc = await measureIpc();
  process.stderr.write(JSON.stringify(result.ipc) + '\n');
  if (!args.skipRun) {
    const input = refuseHeldOutPath(join(args.out, 'synthetic'));
    if (!existsSync(join(input, `scene-${String(args.photos - 1).padStart(2, '0')}.jpg`))) {
      const jpeg = (await import('jpeg-js')).default;
      mkdirSync(input, { recursive: true });
      for (let n = 0; n < args.photos; n++) {
        writeFileSync(join(input, `scene-${String(n).padStart(2, '0')}.jpg`), jpeg.encode({ data: syntheticScene(n, args.width, args.height), width: args.width, height: args.height }, 90).data);
      }
    }
    const look = refuseHeldOutPath(join(args.out, 'bench.look.json'));
    execFileSync(process.execPath, [join(repoRoot, 'node_modules/vite-node/vite-node.mjs'), join(repoRoot, 'scripts/method.ts'), 'create', '--file', look, '--name', 'bench',
      '--size', '2000x2000', '--shadow', 'add'], { cwd: repoRoot, stdio: ['ignore', 'ignore', 'inherit'] });
    const runs: RunMeasure[] = [];
    for (const jobs of args.jobs) {
      if (jobs > 1) {
        const free = availableGbFromVmStat(execFileSync('vm_stat', { encoding: 'utf8' }));
        if (free < 12) { process.stderr.write(`only ${free} GB free+inactive: skipping --jobs ${jobs}\n`); result[`skippedJobs${jobs}`] = free; continue; }
      }
      for (let run = 1; run <= args.runs; run++) {
        const measured = await oneRun(args, look, input, jobs, run);
        process.stderr.write(`j${jobs}#${run}: wall ${measured.wallS}s load ${measured.load1} ${JSON.stringify(measured.attribution)} fp ${JSON.stringify(measured.workerFootprint)}\n`);
        runs.push(measured);
      }
    }
    result.runs = runs;
    const isnetMb = (result.isnet as { residentMedianMb: number }).residentMedianMb;
    result.byJobs = args.jobs.map(jobs => {
      const mine = runs.filter(r => r.jobs === jobs && r.exit === 0);
      if (!mine.length) return { jobs, measured: false };
      const pick = (f: (r: RunMeasure) => number) => { const v = mine.map(f); return { median: median(v), min: Math.min(...v), max: Math.max(...v) }; };
      const workerPeak = pick(r => r.attribution.workerPeaksMb[0] ?? 0);
      const saving = sharedModelSavingMb(isnetMb, jobs);
      return {
        jobs, runs: mine.length, wallS: pick(r => r.wallS), parentPeakMb: pick(r => r.attribution.parentPeakMb), workerPeakMb: workerPeak,
        workersTotalPeakMb: pick(r => r.attribution.workersTotalPeakMb), samPeakMb: pick(r => r.attribution.samPeaksMb[0] ?? 0),
        totalPeakMb: pick(r => r.attribution.totalPeakMb), workerFootprintPeakMb: pick(r => Math.max(0, ...r.workerFootprint.map(f => f.peakMb ?? 0))),
        isnetResidentMb: isnetMb, workerRemainderMb: round1(workerPeak.median - isnetMb), sharedIsNetSavingMb: saving,
        stopRule: stopRule(saving, workerPeak.median),
      };
    });
    process.stderr.write(JSON.stringify(result.byJobs, null, 1) + '\n');
  }
  writeFileSync(join(args.out, 'modelShare.json'), JSON.stringify(result, null, 2) + '\n');
  process.stderr.write(`wrote ${join(args.out, 'modelShare.json')}\n`);
}

if (process.argv.includes('--child') || !process.env.VITEST) await main();
