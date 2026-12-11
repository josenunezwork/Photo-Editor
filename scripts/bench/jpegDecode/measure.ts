// Hand-run JPEG decode bench for the CLI/Method source decoder (in no gate): libjpeg-turbo add-on vs mozjpeg WASM vs
// the vendored jpeg-js, picked by GIMPSHOP_JPEG_DECODER.
// Usage: npx vite-node scripts/bench/jpegDecode/measure.ts [--photos 8] [--width 4000 --height 3000] [--repeats 5]
//   [--runs 3] [--backends turbo,wasm,js] [--method-backends turbo,js] [--skip-method] [--out .tmp/jpeg-decode-bench]
// 1. Writes seeded synthetic scenes (no photographs) as q90 JPEGs, half 4:2:0 and half 4:4:4.
// 2. Decode speed: one child process per backend decodes every file once (warm-up) then --repeats times; the result is
//    the median per file and the median of those, with min/max spread; `--runs` children per backend, median of runs.
//    Each child also reports its peak RSS (process.resourceUsage().maxRSS) after decoding through decodeSource.
// 3. Method memory: `method run --jobs 1 --catalogue-release` on the same files per backend, `--runs` times; one
//    `ps -A` snapshot every 250 ms gives the Method worker's peak RSS.
// Only numbers are kept: <out>/jpegDecode.json. Method outputs are deleted.
import { execFile, execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { loadavg } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

type Backend = 'turbo' | 'wasm' | 'js';
const BACKENDS: readonly Backend[] = ['turbo', 'wasm', 'js'];
const MB = 1e6;
const repoRoot = resolve(import.meta.dirname, '../../..');
const viteNode = join(repoRoot, 'node_modules/vite-node/vite-node.mjs');

/** Throws on any path naming held-out data; every path this bench reads or writes goes through it. */
export function refuseHeldOutPath(path: string): string {
  if (/hold-?out|held-?out/i.test(path)) throw new Error(`Refusing a held-out path: ${path}`);
  return path;
}

interface Args {
  photos: number; width: number; height: number; repeats: number; runs: number;
  backends: Backend[]; methodBackends: Backend[]; skipMethod: boolean; out: string; child: Backend | null;
}

function parseArgs(argv: readonly string[]): Args {
  const value = (name: string): string | undefined => { const at = argv.indexOf(name); return at >= 0 ? argv[at + 1] : undefined; };
  const int = (name: string, fallback: number, min: number, max: number): number => {
    const n = Number(value(name) ?? fallback);
    if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${name} must be an integer ${min}-${max}.`);
    return n;
  };
  const list = (name: string, fallback: string): Backend[] => {
    const items = (value(name) ?? fallback).split(',') as Backend[];
    if (items.some(b => !BACKENDS.includes(b))) throw new Error(`${name} takes a comma list of turbo, wasm, js.`);
    return items;
  };
  const child = value('--child') as Backend | undefined;
  if (child !== undefined && !BACKENDS.includes(child)) throw new Error('--child takes turbo, wasm or js.');
  return {
    photos: int('--photos', 8, 2, 64), width: int('--width', 4000, 64, 8000), height: int('--height', 3000, 64, 8000),
    repeats: int('--repeats', 5, 1, 50), runs: int('--runs', 3, 1, 10),
    backends: list('--backends', 'turbo,wasm,js'), methodBackends: list('--method-backends', 'turbo,js'),
    skipMethod: argv.includes('--skip-method'), out: refuseHeldOutPath(resolve(repoRoot, value('--out') ?? '.tmp/jpeg-decode-bench')),
    child: child ?? null,
  };
}

const round1 = (n: number) => Math.round(n * 10) / 10;
function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b), mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}
const spread = (values: readonly number[]) => ({ median: round1(median(values)), min: round1(Math.min(...values)), max: round1(Math.max(...values)) });

/** Seeded synthetic product scene: a lit disc on a graded noisy backdrop (same generator as the modelShare bench). */
function syntheticScene(n: number, width: number, height: number): Uint8Array {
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

function writeInputs(args: Args): string[] {
  const dir = refuseHeldOutPath(join(args.out, `synthetic-${args.width}x${args.height}`));
  mkdirSync(dir, { recursive: true });
  const turbo = createRequire(import.meta.url)('@julusian/jpeg-turbo') as {
    FORMAT_RGBA: number; SAMP_420: number; SAMP_444: number;
    compressSync(raw: Buffer, options: { format: number; width: number; height: number; quality: number; subsampling: number }): Buffer;
  };
  const files: string[] = [];
  for (let n = 0; n < args.photos; n++) {
    const sampling = n % 2 ? '444' : '420';
    const file = join(dir, `scene-${String(n).padStart(2, '0')}-${sampling}.jpg`);
    if (!existsSync(file)) {
      const encoded = turbo.compressSync(Buffer.from(syntheticScene(n, args.width, args.height)), {
        format: turbo.FORMAT_RGBA, width: args.width, height: args.height, quality: 90, subsampling: sampling === '444' ? turbo.SAMP_444 : turbo.SAMP_420,
      });
      writeFileSync(file, encoded);
    }
    files.push(file);
  }
  return files;
}

/** Child: time decodeJpegRgbaFast on every file with the backend the environment names. */
async function decodeChild(args: Args, files: readonly string[]): Promise<void> {
  const { decodeJpegRgbaFast, activeJpegDecoder } = await import('../../marketplaceBatch/jpegTurboDecode');
  const { decodeSource } = await import('../../marketplaceBatch/decode');
  if (activeJpegDecoder() !== args.child) throw new Error(`asked for ${args.child}, got ${activeJpegDecoder()}`);
  const perFile: { file: string; ms: number[] }[] = [];
  for (const file of files) {
    const bytes = new Uint8Array(readFileSync(refuseHeldOutPath(file)));
    decodeJpegRgbaFast(bytes);
    const ms: number[] = [];
    for (let r = 0; r < args.repeats; r++) {
      const started = performance.now();
      decodeJpegRgbaFast(bytes);
      ms.push(performance.now() - started);
    }
    perFile.push({ file: file.slice(file.lastIndexOf('/') + 1), ms });
  }
  const rssBeforeSource = process.resourceUsage().maxRSS * 1024;
  const sourceMs: number[] = [];
  for (const file of files) {
    const bytes = new Uint8Array(readFileSync(file));
    const started = performance.now();
    const result = decodeSource(bytes);
    sourceMs.push(performance.now() - started);
    if (!result.ok) throw new Error(result.reason);
  }
  process.stdout.write(JSON.stringify({
    backend: args.child, perFile, decodeSourceMs: sourceMs, peakRssMb: round1(process.resourceUsage().maxRSS * 1024 / MB),
    peakRssBeforeDecodeSourceMb: round1(rssBeforeSource / MB),
  }) + '\n');
}

async function runChild(backend: Backend, argv: readonly string[]): Promise<{ perFile: { ms: number[] }[]; decodeSourceMs: number[]; peakRssMb: number }> {
  const stdout = await new Promise<string>((done, fail) => execFile(process.execPath, [viteNode, fileURLToPath(import.meta.url), ...argv, '--child', backend],
    { cwd: repoRoot, env: { ...process.env, GIMPSHOP_JPEG_DECODER: backend }, maxBuffer: 1 << 24 }, (error, out, err) => (error ? fail(new Error(err.slice(-2000))) : done(out))));
  return JSON.parse(stdout.trim().split('\n').filter(line => line.startsWith('{')).at(-1)!) as never;
}

/** Peak RSS of the Method worker (`--method-worker`) of one `method run --jobs 1`. */
async function methodRun(args: Args, backend: Backend, look: string, input: string, run: number): Promise<{ wallS: number; workerPeakMb: number; parentPeakMb: number; exit: number | null; load1: number }> {
  const output = refuseHeldOutPath(join(args.out, `method-${backend}-${run}`));
  rmSync(output, { recursive: true, force: true });
  const load1 = round1(loadavg()[0]!);
  const started = performance.now();
  const child = spawn(process.execPath, [viteNode, join(repoRoot, 'scripts/method.ts'), 'run', '--method', look, '--in', input, '--out', output,
    '--catalogue-release', '--allow-smaller', '--jobs', '1', '--brand-marks', 'off', '--json'],
  { cwd: repoRoot, stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, GIMPSHOP_JPEG_DECODER: backend } });
  let stderr = '';
  child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString(); });
  const rootPid = child.pid!;
  let workerPeakKb = 0, parentPeakKb = 0, polling = false;
  const sampler = setInterval(() => {
    if (polling) return;
    polling = true;
    execFile('ps', ['-A', '-o', 'pid=,ppid=,rss=,command='], { maxBuffer: 1 << 26 }, (error, listing) => {
      polling = false;
      if (error) return;
      const rows = listing.split('\n').map(line => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/u.exec(line)).filter(m => m !== null)
        .map(m => ({ pid: Number(m[1]), ppid: Number(m[2]), rssKb: Number(m[3]), command: m[4]! }));
      const mine = new Set([rootPid]);
      for (let grew = true; grew;) { grew = false; for (const r of rows) if (!mine.has(r.pid) && mine.has(r.ppid)) { mine.add(r.pid); grew = true; } }
      for (const r of rows) {
        if (!mine.has(r.pid)) continue;
        if (r.pid === rootPid) parentPeakKb = Math.max(parentPeakKb, r.rssKb);
        else if (/--method-worker\b/u.test(r.command)) workerPeakKb = Math.max(workerPeakKb, r.rssKb);
      }
    });
  }, 250);
  const exit = await new Promise<number | null>(done => child.on('close', code => done(code)));
  clearInterval(sampler);
  if (exit !== 0) process.stderr.write(`method ${backend}#${run} exit ${exit}: ${stderr.slice(-800)}\n`);
  rmSync(output, { recursive: true, force: true });
  return { wallS: round1((performance.now() - started) / 1000), workerPeakMb: round1(workerPeakKb * 1024 / MB), parentPeakMb: round1(parentPeakKb * 1024 / MB), exit, load1 };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv);
  const files = writeInputs(args);
  if (args.child) return decodeChild(args, files);
  const passthrough = ['--photos', String(args.photos), '--width', String(args.width), '--height', String(args.height), '--repeats', String(args.repeats), '--out', args.out];
  const result: Record<string, unknown> = { args: { ...args, out: undefined }, startedAt: new Date().toISOString(), load: loadavg(), files: files.map(f => f.slice(f.lastIndexOf('/') + 1)) };
  const decode: Record<string, unknown> = {};
  const medians: Partial<Record<Backend, number>> = {};
  for (const backend of args.backends) {
    const runs = [];
    for (let run = 0; run < args.runs; run++) runs.push(await runChild(backend, passthrough));
    const runMedians = runs.map(r => median(r.perFile.map(f => median(f.ms))));
    medians[backend] = median(runMedians);
    decode[backend] = {
      decodeMsPerPhoto: spread(runMedians), decodeSourceMsPerPhoto: spread(runs.map(r => median(r.decodeSourceMs))),
      childPeakRssMb: spread(runs.map(r => r.peakRssMb)),
    };
    process.stderr.write(`${backend}: ${JSON.stringify(decode[backend])}\n`);
  }
  result.decode = decode;
  if (medians.js !== undefined) result.speedupVsJs = Object.fromEntries(Object.entries(medians).map(([k, v]) => [k, round1(medians.js! / v)]));
  if (!args.skipMethod) {
    const look = refuseHeldOutPath(join(args.out, 'bench.look.json'));
    if (!existsSync(look)) {
      execFileSync(process.execPath, [viteNode, join(repoRoot, 'scripts/method.ts'), 'create', '--file', look, '--name', 'bench', '--size', '2000x2000'],
        { cwd: repoRoot, stdio: ['ignore', 'ignore', 'inherit'] });
    }
    const input = files[0]!.slice(0, files[0]!.lastIndexOf('/'));
    const method: Record<string, unknown> = {};
    for (const backend of args.methodBackends) {
      const runs = [];
      for (let run = 1; run <= args.runs; run++) {
        const measured = await methodRun(args, backend, look, input, run);
        process.stderr.write(`method ${backend}#${run}: ${JSON.stringify(measured)}\n`);
        runs.push(measured);
      }
      const ok = runs.filter(r => r.exit === 0);
      method[backend] = ok.length
        ? { runs: ok.length, wallS: spread(ok.map(r => r.wallS)), workerPeakMb: spread(ok.map(r => r.workerPeakMb)), parentPeakMb: spread(ok.map(r => r.parentPeakMb)) }
        : { runs: 0, failed: runs.map(r => r.exit) };
    }
    result.method = method;
  }
  mkdirSync(args.out, { recursive: true });
  writeFileSync(join(args.out, 'jpegDecode.json'), JSON.stringify(result, null, 2) + '\n');
  process.stderr.write(JSON.stringify({ decode: result.decode, speedupVsJs: result.speedupVsJs, method: result.method }, null, 1) + '\n');
  process.stderr.write(`wrote ${join(args.out, 'jpegDecode.json')}\n`);
}

if (!process.env.VITEST) await main();
