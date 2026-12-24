// Hand-run bench (in no gate): one shared IS-Net per worker group against one per worker, on a forked Method run.
// Usage: npx vite-node scripts/bench/isnetShare/measure.ts [--jobs 4,8] [--runs 3] [--photos 8] [--width 4000 --height 3000]
//   [--out .tmp/w-isnetshare]
// Writes seeded synthetic scenes (no photographs; the w-memsharespike generator), makes a `--shadow add` Look, and
// runs `method run --catalogue-release --allow-smaller --brand-marks off --jobs N` with GIMPSHOP_SHARED_OBJECT_MODEL
// off (a session per worker) and on (the default), alternating, `--runs` times each. A `ps -A` snapshot every 250 ms
// gives each descendant's RSS by class (parent, worker, shared IS-Net child, SAM 3.1, other); `footprint` peaks are
// polled for the parent, workers, the shared child and SAM 3.1, and summed per process. Every output PNG and every receipt (timings removed) is hashed, and the
// two modes must agree file for file. Only numbers are kept: <out>/isnetShare.json; outputs are deleted.
import { createHash } from 'node:crypto';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { join, relative, resolve } from 'node:path';

const MB = 1e6;
const repoRoot = resolve(import.meta.dirname, '../../..');
const round1 = (n: number) => Math.round(n * 10) / 10;

// Copied from scripts/bench/modelShare/measure.ts (w-memsharespike), whose module runs its own bench on import.
/** Throws on any path naming held-out data; every path this bench reads or writes goes through it. */
export function refuseHeldOutPath(path: string): string {
  if (/hold-?out|held-?out/i.test(path)) throw new Error(`Refusing a held-out path: ${path}`);
  return path;
}

export interface PsSample { readonly t: number; readonly pid: number; readonly ppid: number; readonly rssKb: number; readonly command: string }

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

export function parseFootprint(text: string): { footprintMb: number | null; peakMb: number | null } {
  const read = (label: string) => { const m = text.match(new RegExp(`${label}:\\s+(\\d+)`)); return m ? round1(Number(m[1]) / MB) : null; };
  return { footprintMb: read('phys_footprint'), peakMb: read('phys_footprint_peak') };
}

type Mode = 'per-worker' | 'shared';
type Role = 'parent' | 'worker' | 'isnet' | 'sam' | 'other';

export function classifyRole(pid: number, rootPid: number, command: string): Role {
  if (pid === rootPid) return 'parent';
  if (/--method-worker\b/.test(command)) return 'worker';
  if (/--shared-object-model\b/.test(command)) return 'isnet';
  if (/--checkpoint\b/.test(command) && /python/i.test(command)) return 'sam';
  return 'other';
}

/** Peak RSS per process of each class, and the largest per-snapshot sums (all descendants; workers + shared IS-Net). */
export function attribute(samples: readonly PsSample[], rootPid: number) {
  const peak = new Map<number, { role: Role; kb: number }>();
  const at = new Map<number, { total: number; models: number }>();
  for (const s of samples) {
    const role = classifyRole(s.pid, rootPid, s.command);
    const prior = peak.get(s.pid);
    if (!prior || s.rssKb > prior.kb) peak.set(s.pid, { role, kb: s.rssKb });
    const sum = at.get(s.t) ?? { total: 0, models: 0 };
    sum.total += s.rssKb; if (role === 'worker' || role === 'isnet') sum.models += s.rssKb;
    at.set(s.t, sum);
  }
  const of = (role: Role) => [...peak.values()].filter(p => p.role === role).map(p => round1(p.kb * 1024 / MB)).sort((a, b) => b - a);
  const sums = [...at.values()];
  return { parentMb: of('parent')[0] ?? 0, workersMb: of('worker'), isnetMb: of('isnet'), samMb: of('sam'), otherMb: of('other'),
    totalPeakMb: round1(Math.max(0, ...sums.map(s => s.total)) * 1024 / MB),
    workersPlusIsnetPeakMb: round1(Math.max(0, ...sums.map(s => s.models)) * 1024 / MB) };
}

/** Receipts with their timing fields removed, so two runs of the same work compare equal. */
export function stripTimings(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripTimings);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).filter(([key]) => !/(Ms|Seconds|elapsed|duration|At|timing|timings|startedAt|finishedAt)$/i.test(key))
      .map(([key, inner]) => [key, stripTimings(inner)]));
  }
  return value;
}

/**
 * sha256 of every output file under `root`: PNG bytes as written, JSON receipts without timings. The `run-v1` record is left out: it names
 * the run and times each photo, so two runs of the same work never share its bytes. */
export function digestOutputs(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      if (dir === root && name === 'run-v1') continue;
      if (statSync(path).isDirectory()) { walk(path); continue; }
      const bytes = readFileSync(path);
      const body = name.endsWith('.json') ? JSON.stringify(stripTimings(JSON.parse(bytes.toString('utf8')))) : bytes;
      out[relative(root, path)] = createHash('sha256').update(body).digest('hex');
    }
  };
  walk(root);
  return out;
}

interface RunMeasure { mode: Mode; jobs: number; run: number; wallS: number; load1: number; exit: number | null; attribution: ReturnType<typeof attribute>;
  footprintPeakMb: { worker: number; isnet: number }; footprintSumMb: { modelHolders: number; all: number }; digests: Record<string, string>; routes: Record<string, number> }

async function oneRun(out: string, look: string, input: string, mode: Mode, jobs: number, run: number): Promise<RunMeasure> {
  const output = refuseHeldOutPath(join(out, `run-${mode}-j${jobs}-${run}`));
  rmSync(output, { recursive: true, force: true });
  const load1 = round1(loadavg()[0]!);
  const started = performance.now();
  const child = spawn(process.execPath, [join(repoRoot, 'node_modules/vite-node/vite-node.mjs'), join(repoRoot, 'scripts/method.ts'), 'run', '--method', look,
    '--in', input, '--out', output, '--catalogue-release', '--allow-smaller', '--jobs', String(jobs), '--brand-marks', 'off', '--json'],
  { cwd: repoRoot, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIMPSHOP_SHARED_OBJECT_MODEL: mode === 'shared' ? 'on' : 'off' } });
  let stderr = '';
  child.stdout.resume();
  child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString(); });
  const rootPid = child.pid!;
  const samples: PsSample[] = [];
  const footprint = { worker: 0, isnet: 0 };
  // Each process's lifetime footprint peak (phys_footprint_peak, compressed pages included, which RSS misses).
  const peaks = new Map<number, { role: Role; mb: number }>();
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
      if (t % 8 === 0) for (const r of rows) {
        const role = classifyRole(r.pid, rootPid, r.command);
        if (role === 'other') continue;
        execFile('footprint', ['--noCategories', '-f', 'bytes', String(r.pid)], (fe, text) => {
          if (fe) return;
          const mb = parseFootprint(text).peakMb ?? 0;
          if (role === 'worker' || role === 'isnet') footprint[role] = Math.max(footprint[role], mb);
          peaks.set(r.pid, { role, mb: Math.max(mb, peaks.get(r.pid)?.mb ?? 0) });
        });
      }
    });
  }, 250);
  const exit = await new Promise<number | null>(done => child.on('close', code => done(code)));
  clearInterval(sampler);
  const wallS = round1((performance.now() - started) / 1000);
  if (exit !== 0) process.stderr.write(`run ${mode} j${jobs}#${run} exit ${exit}: ${stderr.slice(-800)}\n`);
  const digests = existsSync(output) ? digestOutputs(output) : {};
  // Every route a receipt names (the attempts included): enough to see the photos reached the object model.
  const routes: Record<string, number> = {};
  const receipts = Object.keys(digests).filter(name => name.endsWith('.json')).map(name => readFileSync(join(output, name), 'utf8')).join('\n');
  for (const match of receipts.matchAll(/"route"\s*:\s*"([^"]+)"/g)) routes[match[1]!] = (routes[match[1]!] ?? 0) + 1;
  rmSync(output, { recursive: true, force: true });
  const sum = (keep: (role: Role) => boolean) => round1([...peaks.values()].filter(p => keep(p.role)).reduce((total, p) => total + p.mb, 0));
  const footprintSumMb = { modelHolders: sum(role => role === 'worker' || role === 'isnet'), all: sum(() => true) };
  return { mode, jobs, run, wallS, load1, exit, attribution: attribute(samples, rootPid), footprintPeakMb: footprint, footprintSumMb, digests, routes };
}

/** Exit 0, or 2 (some photos need a check): either way every photo ran and its outputs are comparable. */
const finished = (m: RunMeasure) => m.exit === 0 || m.exit === 2;

async function main(): Promise<void> {
  const argv = process.argv;
  const value = (name: string, fallback: string) => { const at = argv.indexOf(name); return at >= 0 ? argv[at + 1]! : fallback; };
  const jobsList = value('--jobs', '4,8').split(',').map(Number);
  const runs = Number(value('--runs', '3')), photos = Number(value('--photos', '8'));
  const width = Number(value('--width', '4000')), height = Number(value('--height', '3000'));
  const out = refuseHeldOutPath(resolve(repoRoot, value('--out', '.tmp/w-isnetshare')));
  mkdirSync(out, { recursive: true });
  const input = refuseHeldOutPath(join(out, 'synthetic'));
  if (!existsSync(join(input, `scene-${String(photos - 1).padStart(2, '0')}.jpg`))) {
    const jpeg = (await import('jpeg-js')).default;
    mkdirSync(input, { recursive: true });
    for (let n = 0; n < photos; n++) {
      writeFileSync(join(input, `scene-${String(n).padStart(2, '0')}.jpg`), jpeg.encode({ data: syntheticScene(n, width, height), width, height }, 90).data);
    }
  }
  const look = refuseHeldOutPath(join(out, 'bench.look.json'));
  rmSync(look, { force: true });
  execFileSync(process.execPath, [join(repoRoot, 'node_modules/vite-node/vite-node.mjs'), join(repoRoot, 'scripts/method.ts'), 'create', '--file', look, '--name', 'bench',
    '--size', '2000x2000', '--shadow', 'add'], { cwd: repoRoot, stdio: ['ignore', 'ignore', 'inherit'] });
  const result: Record<string, unknown> = { args: { jobsList, runs, photos, width, height }, startedAt: new Date().toISOString() };
  const measured: RunMeasure[] = [];
  for (const jobs of jobsList) {
    const free = availableGbFromVmStat(execFileSync('vm_stat', { encoding: 'utf8' }));
    if (jobs > 4 && free < 16) { process.stderr.write(`only ${free} GB free+inactive: skipping --jobs ${jobs}\n`); result[`skippedJobs${jobs}`] = free; continue; }
    for (let run = 1; run <= runs; run++) {
      // Alternate which mode goes first, so machine drift lands on both.
      for (const mode of (run % 2 ? ['per-worker', 'shared'] : ['shared', 'per-worker']) as Mode[]) {
        const m = await oneRun(out, look, input, mode, jobs, run);
        process.stderr.write(`${mode} j${jobs}#${run}: wall ${m.wallS}s load ${m.load1} exit ${m.exit} total ${m.attribution.totalPeakMb} MB workers+isnet ${m.attribution.workersPlusIsnetPeakMb} MB workers ${JSON.stringify(m.attribution.workersMb)} isnet ${JSON.stringify(m.attribution.isnetMb)} fp ${JSON.stringify(m.footprintPeakMb)} fpSum ${JSON.stringify(m.footprintSumMb)} routes ${JSON.stringify(m.routes)}\n`);
        measured.push(m);
      }
    }
  }
  const reference = measured.find(m => m.mode === 'per-worker' && finished(m))?.digests ?? {};
  result.identical = measured.filter(m => finished(m)).map(m => ({ mode: m.mode, jobs: m.jobs, run: m.run, files: Object.keys(m.digests).length,
    differing: Object.keys({ ...reference, ...m.digests }).filter(key => reference[key] !== m.digests[key]) }));
  result.byJobs = jobsList.flatMap(jobs => (['per-worker', 'shared'] as Mode[]).map(mode => {
    const mine = measured.filter(m => m.jobs === jobs && m.mode === mode && finished(m));
    if (!mine.length) return { jobs, mode, measured: false };
    const pick = (f: (m: RunMeasure) => number) => { const v = mine.map(f); return { median: median(v), min: Math.min(...v), max: Math.max(...v) }; };
    return { jobs, mode, runs: mine.length, wallS: pick(m => m.wallS), totalPeakMb: pick(m => m.attribution.totalPeakMb),
      workersPlusIsnetPeakMb: pick(m => m.attribution.workersPlusIsnetPeakMb), workerPeakMb: pick(m => m.attribution.workersMb[0] ?? 0),
      isnetChildPeakMb: pick(m => m.attribution.isnetMb[0] ?? 0), isnetChildren: pick(m => m.attribution.isnetMb.length),
      parentPeakMb: pick(m => m.attribution.parentMb), workerFootprintPeakMb: pick(m => m.footprintPeakMb.worker),
      isnetFootprintPeakMb: pick(m => m.footprintPeakMb.isnet), workersPlusIsnetFootprintSumMb: pick(m => m.footprintSumMb.modelHolders),
      allFootprintSumMb: pick(m => m.footprintSumMb.all), routes: mine[0]!.routes };
  }));
  result.runs = measured.map(({ digests, ...rest }) => ({ ...rest, files: Object.keys(digests).length }));
  process.stderr.write(JSON.stringify({ byJobs: result.byJobs, identical: result.identical }, null, 1) + '\n');
  writeFileSync(join(out, 'isnetShare.json'), JSON.stringify(result, null, 2) + '\n');
  rmSync(input, { recursive: true, force: true });
  rmSync(look, { force: true });
  process.stderr.write(`wrote ${join(out, 'isnetShare.json')}\n`);
}

if (!process.env.VITEST) await main();
