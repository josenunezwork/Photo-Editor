/**
 * Shared-SAM scaling bench (w-samscale): wall time and process-tree memory of `method run` and of the release person
 * check at several workers-per-SAM-child ratios, arms interleaved round by round. Measurement only; never imported by
 * product code.
 *
 *   npx vite-node scripts/bench/samScale/measure.ts --mode method --look <look.json> --in <dir> --work <dir> \
 *     --arms 4/1,8/1,8/2 --rounds 3 [--encoder auto|off] [--per-worker-gib 1.9 --child-gib 6.75]
 *   npx vite-node scripts/bench/samScale/measure.ts --mode person --method <method.json> --in <dir> --work <dir> --arms 4/1,8/2
 *
 * Method arms whose ratio is not 4 need the uncommitted ratio patch (it reads GIMPSHOP_SAMSCALE_PER_CHILD); the bench
 * sets that variable on every arm. Results append to `<work>/results.jsonl`.
 */
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const GIB = 1024 ** 3;

export interface Arm { readonly workers: number; readonly children: number }
export interface BenchArgs {
  readonly mode: 'method' | 'person';
  readonly arms: readonly Arm[];
  readonly rounds: number;
  readonly input: string;
  readonly work: string;
  readonly look?: string;
  readonly method?: string;
  readonly encoder: 'auto' | 'off';
  readonly perWorkerBytes: number;
  readonly childBytes: number;
  readonly marginBytes: number;
}

/** Refuses any held-out path before it is read. */
export function refuseHeldOut(path: string): string {
  if (/holdout|heldout/i.test(path)) throw new Error(`refused held-out path: ${path}`);
  return path;
}

/** `8/2` -> eight workers sharing two SAM 3.1 children; workers must divide evenly. */
export function parseArm(text: string): Arm {
  const match = /^(\d+)\/(\d+)$/.exec(text.trim());
  if (!match) throw new Error(`arm must be workers/children: ${text}`);
  const workers = Number(match[1]), children = Number(match[2]);
  if (workers < 1 || children < 1 || children > workers || workers % children !== 0) throw new Error(`arm ${text}: children must divide workers`);
  return { workers, children };
}

export function parseBenchArgs(argv: readonly string[]): BenchArgs {
  const flags = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]!;
    if (!flag.startsWith('--')) throw new Error(`unexpected argument: ${flag}`);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`${flag} needs a value`);
    flags.set(flag.slice(2), value); i++;
  }
  const mode = flags.get('mode') ?? 'method';
  if (mode !== 'method' && mode !== 'person') throw new Error('--mode is method or person');
  const encoder = flags.get('encoder') ?? 'auto';
  if (encoder !== 'auto' && encoder !== 'off') throw new Error('--encoder is auto or off');
  const required = (name: string) => { const v = flags.get(name); if (!v) throw new Error(`--${name} is required`); return refuseHeldOut(resolve(v)); };
  const gib = (name: string, fallback: number) => { const v = Number(flags.get(name) ?? fallback); if (!(v > 0)) throw new Error(`--${name} must be positive`); return v * GIB; };
  const rounds = Number(flags.get('rounds') ?? 3);
  if (!Number.isSafeInteger(rounds) || rounds < 1) throw new Error('--rounds must be a positive integer');
  return {
    mode, encoder, rounds,
    arms: (flags.get('arms') ?? '4/1').split(',').map(parseArm),
    input: required('in'), work: required('work'),
    ...(mode === 'method' ? { look: required('look') } : { method: required('method') }),
    perWorkerBytes: gib('per-worker-gib', mode === 'method' ? 1.9 : 1.75),
    childBytes: gib('child-gib', mode === 'method' ? 6.75 : 7),
    marginBytes: gib('margin-gib', 4),
  };
}

/** Median and spread ((max - min) / median) of a run set. */
export function medianSpread(values: readonly number[]): { median: number; spread: number } {
  if (values.length === 0) throw new Error('no values');
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const median = sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
  return { median, spread: median === 0 ? 0 : (sorted.at(-1)! - sorted[0]!) / median };
}

/** `top -stats mem` sizes: `1234K`, `6.5G`, `512M+`, `80B-`. */
export function parseTopBytes(text: string): number | undefined {
  const match = /^([0-9.]+)([BKMG])[+-]?$/.exec(text.trim());
  if (!match) return undefined;
  return Number(match[1]) * { B: 1, K: 1024, M: 1024 ** 2, G: GIB }[match[2] as 'B' | 'K' | 'M' | 'G'];
}

export interface ProcessSample { readonly pid: number; readonly ppid: number; readonly bytes: number; readonly command: string }

/**
 * Peaks over snapshots of one process table: the summed tree under `root` (by ppid), the largest SAM 3.1 child
 * (a Python process) and the largest worker (a node process whose parent is the tree's node process with the most node
 * children, i.e. the Method or person-check parent; the worker's own non-Python descendants included).
 */
export function treePeaks(snapshots: readonly (readonly ProcessSample[])[], root: number) {
  let tree = 0, child = 0, worker = 0;
  const seen = new Set<number>();
  const isNode = (row: ProcessSample) => /node/i.test(row.command);
  for (const rows of snapshots) {
    const parent = new Map(rows.map(row => [row.pid, row.ppid]));
    const inTree = (pid: number) => { for (let q = pid, n = 0; n < 64 && q > 1; q = parent.get(q) ?? 0, n++) if (q === root) return true; return false; };
    const members = rows.filter(row => inTree(row.pid));
    for (const row of members) seen.add(row.pid);
    tree = Math.max(tree, members.reduce((sum, row) => sum + row.bytes, 0));
    for (const row of members) if (/python/i.test(row.command)) child = Math.max(child, row.bytes);
    const nodeChildren = new Map<number, ProcessSample[]>();
    for (const row of members) if (isNode(row)) nodeChildren.set(row.ppid, [...nodeChildren.get(row.ppid) ?? [], row]);
    let main: number | undefined, most = 1;
    for (const [pid, kids] of nodeChildren) if (kids.length > most && members.some(m => m.pid === pid && isNode(m))) { main = pid; most = kids.length; }
    if (main === undefined) continue;
    for (const w of nodeChildren.get(main)!) {
      const sub = members.filter(m => !/python/i.test(m.command) && (m.pid === w.pid || m.ppid === w.pid)).reduce((s, m) => s + m.bytes, 0);
      worker = Math.max(worker, sub);
    }
  }
  return { tree, child, worker, pids: [...seen] };
}

/** One `top -l 1 -stats pid,ppid,mem,command` table. */
export function parseTopTable(text: string): ProcessSample[] {
  const rows: ProcessSample[] = [];
  for (const line of text.split('\n')) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 4 || !/^\d+$/.test(parts[0]!) || !/^\d+$/.test(parts[1]!)) continue;
    const bytes = parseTopBytes(parts[2]!);
    if (bytes !== undefined) rows.push({ pid: Number(parts[0]), ppid: Number(parts[1]), bytes, command: parts.slice(3).join(' ') });
  }
  return rows;
}

/** `ps -axo pid=,ppid=,rss=,comm=` (rss in KiB). */
export function parsePsTable(text: string): ProcessSample[] {
  return text.split('\n').map(line => line.trim().split(/\s+/)).filter(p => p.length >= 4 && /^\d+$/.test(p[0]!))
    .map(p => ({ pid: Number(p[0]), ppid: Number(p[1]), bytes: Number(p[2]) * 1024, command: p.slice(3).join(' ') }));
}

const sh = (file: string, args: readonly string[]) => execFileSync(file, args, { encoding: 'utf8' });
const available = () => process.availableMemory?.() ?? 0;
const swapUsedMb = () => Number(/used = ([0-9.]+)M/.exec(sh('sysctl', ['vm.swapusage']))?.[1] ?? 0);

function sha256Files(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => { for (const name of readdirSync(d).sort()) { const p = join(d, name); if (statSync(p).isDirectory()) walk(p); else if (/\.(png|jpe?g|webp)$/i.test(name)) out.push(`${createHash('sha256').update(readFileSync(p)).digest('hex')}  ${p.slice(dir.length + 1)}`); } };
  walk(dir);
  return out;
}

async function runOne(args: BenchArgs, arm: Arm, round: number) {
  const tag = `${arm.workers}-${arm.children}-${args.encoder}-${round}`;
  const need = arm.children * args.childBytes + arm.workers * args.perWorkerBytes;
  const free = available();
  const load = sh('uptime', []).trim().replace(/.*load averages?: /, '');
  if (free - need < args.marginBytes) return { arm, round, tag, skipped: `memory: needs ${(need / GIB).toFixed(1)} GiB, ${(free / GIB).toFixed(1)} available` };
  const out = join(args.work, `out-${tag}`);
  rmSync(out, { recursive: true, force: true });
  const perChild = String(arm.workers / arm.children);
  const env = { ...process.env, GIMPSHOP_SAMSCALE_PER_CHILD: perChild, ...(args.encoder === 'off' ? { GIMPSHOP_SAM31_COREML: 'off' } : {}) };
  const command = args.mode === 'method'
    ? ['npm', '--silent', 'run', 'method', '--', 'run', '--method', args.look!, '--in', args.input, '--out', out, '--jobs', String(arm.workers), '--catalogue-release', '--allow-smaller', '--json']
    : ['npx', 'vite-node', 'scripts/bench/samScale/measure.ts', '--', '--person-child', args.method!, args.input, out, String(arm.workers), perChild];
  const swapBefore = swapUsedMb();
  const started = performance.now();
  const child = spawn('/usr/bin/time', ['-l', ...command], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', stderr = '';
  child.stdout.on('data', chunk => { stdout += chunk; });
  child.stderr.on('data', chunk => { stderr += chunk; });
  const exited = new Promise<number>(done => child.on('exit', code => done(code ?? -1)));
  const top: ProcessSample[][] = [], ps: ProcessSample[][] = [];
  let coremlFlag = false, swapStop = false, running = true;
  void exited.then(() => { running = false; });
  while (running) {
    top.push(parseTopTable(sh('top', ['-l', '1', '-stats', 'pid,ppid,mem,command'])));
    const psText = sh('ps', ['-axo', 'pid=,ppid=,rss=,comm=']);
    ps.push(parsePsTable(psText));
    if (!coremlFlag && /--coreml-cache/.test(sh('ps', ['-axo', 'args=']))) coremlFlag = true;
    if (swapUsedMb() - swapBefore > 512) { swapStop = true; child.kill('SIGINT'); break; }
    await new Promise(done => setTimeout(done, 300));
  }
  const code = await exited;
  const wall = Number(/([0-9.]+) real/.exec(stderr)?.[1] ?? (performance.now() - started) / 1000);
  const topPeak = treePeaks(top, child.pid!), psPeak = treePeaks(ps, child.pid!);
  let written: number | undefined, needsCheck: number | undefined, readings: unknown, encoder: unknown;
  if (args.mode === 'method') {
    try { const json = JSON.parse(stdout) as { written: number; needsCheck: number }; ({ written, needsCheck } = json); } catch { /* reported as undefined */ }
    try { encoder = (JSON.parse(readFileSync(join(out, 'run.json'), 'utf8')) as { subjectAdmission?: { sam31?: { encoder?: string } } }).subjectAdmission?.sam31?.encoder; } catch { /* absent */ }
  } else {
    try { readings = JSON.parse(readFileSync(join(out, 'readings.json'), 'utf8')); } catch { /* reported as undefined */ }
  }
  writeFileSync(join(args.work, `log-${tag}.txt`), `${stderr}\n--- stdout ---\n${stdout.slice(0, 20000)}`);
  const hashes = args.mode === 'method' && existsSync(out) ? sha256Files(out) : [];
  rmSync(out, { recursive: true, force: true });
  return {
    arm, round, tag, code, wall, load, availableGiB: free / GIB, swapBeforeMb: swapBefore, swapAfterMb: swapUsedMb(), swapStop,
    treeGiB: topPeak.tree / GIB, childGiB: topPeak.child / GIB, workerGiB: topPeak.worker / GIB,
    psTreeGiB: psPeak.tree / GIB, psChildGiB: psPeak.child / GIB, psWorkerGiB: psPeak.worker / GIB,
    coremlFlag, encoder, written, needsCheck, hashes, readings, pids: topPeak.pids,
  };
}

/** Child mode for `--mode person`: one person check at a forced worker count and per-child ratio. */
async function personChild([method, input, out, workers, perChild]: readonly string[]) {
  refuseHeldOut(input!);
  const { runReleasePersonCheck } = await import('../../catalogue/releasePersonCheck');
  const sources = readdirSync(input!).filter(name => /\.(jpe?g|png)$/i.test(name)).sort();
  const readings = await runReleasePersonCheck(input!, JSON.parse(readFileSync(method!, 'utf8')), sources, Number(workers),
    { workers: Number(workers), perChild: Number(perChild) });
  mkdirSync(out!, { recursive: true });
  writeFileSync(join(out!, 'readings.json'), JSON.stringify(Object.fromEntries(readings)));
}

async function main(argv: readonly string[]) {
  if (argv[0] === '--person-child') return personChild(argv.slice(1));
  const args = parseBenchArgs(argv);
  mkdirSync(args.work, { recursive: true });
  const results = join(args.work, 'results.jsonl');
  for (let round = 0; round < args.rounds; round++) for (const arm of args.arms) {
    const result = await runOne(args, arm, round);
    appendFileSync(results, `${JSON.stringify({ mode: args.mode, encoder: args.encoder, ...result })}\n`);
    const r = result as Partial<Awaited<ReturnType<typeof runOne>>> & { skipped?: string };
    console.error(`${args.mode} ${result.tag} ${r.skipped ?? `exit ${r.code} wall ${r.wall?.toFixed(1)} s tree ${r.treeGiB?.toFixed(2)} GiB child ${r.childGiB?.toFixed(2)} worker ${r.workerGiB?.toFixed(2)} written ${r.written} swap ${r.swapBeforeMb}->${r.swapAfterMb}${r.swapStop ? ' STOPPED' : ''}`}`);
    if (r.swapStop) return;
  }
}

if (!process.env.VITEST) {
  // vite-node rewrites argv; the bench's own arguments are everything from the first flag on.
  const argv = process.argv.slice(2).filter(arg => arg !== '--');
  main(argv.slice(Math.max(0, argv.findIndex(arg => arg.startsWith('--'))))).catch(error => { console.error(error); process.exitCode = 1; });
}
