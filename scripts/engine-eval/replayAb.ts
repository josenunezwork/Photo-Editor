/**
 * Paired frozen replay: run the frozen solver on two revisions over the same captures and report
 * what changed, at $0. No planner, critic, judge or paid image call; ties are decided on raster digests.
 *
 *   npm run engine:replay-ab -- --arm A=<rev> --arm B=<rev> --bank <dir> --out <private dir>
 *     --docker-image <tag|build> [--docker-context <name>] [--split tune|check|all] [--only ids]
 *     [--workers n] [--stale-after landings] [--require-reach] [--keep-arms] [--ranking source|compete]
 *
 * `--ranking source` (default) replays the source each program recorded, so a change to a competitor the program did
 * not name never shows. `--ranking compete` runs the frozen solver's proposal and layer competition with deterministic
 * ranking (see FrozenSolverRankingMode); its first line states the competitions each arm ran, and `--require-reach`
 * treats zero competitions as no evidence. Both arms must hold a solver that knows the mode.
 *
 * The bank is read through its own manifest.json; nothing here lists a photo or fixture folder.
 * Each arm is a detached clone of its revision that runs this same file as a child (`arm-worker`),
 * so both arms share one harness and differ only in engine code and, when asked, sandbox image.
 */
import { execFile, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { copyFile, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { loadavg, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { parseArgs, promisify } from 'node:util';
import { isRecord } from '@/lib/guards';
import type { Layer, Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import type { GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { readImageRgba, resizeAlpha8Bilinear, writePngRgba, type RgbaImage } from './imageIo';
import {
  buildReplayAbReport,
  renderReplayAbMarkdown,
  replayAbExitCode,
  type ReplayAbArmMeasures,
  type ReplayAbArmName,
  type ReplayAbArmOutcome,
  type ReplayAbItemInput,
  type ReplayAbLayerMeasure,
  type ReplayAbMeasures,
  type ReplayAbRanking,
  type ReplayAbReport,
  type ReplayAbSplit,
  type ReplayAbStaleness,
} from './replayAbReport';
import type { FrozenSolverReplayHooks } from './rehearseFrozenSolver';
import type { EvalTaskRunRecord } from './types';
import { isEntryModule } from '../lib/isEntryModule';

const exec = promisify(execFile);
const SELF = 'scripts/engine-eval/replayAb.ts';
const REPORT_MODULE = 'scripts/engine-eval/replayAbReport.ts';
const RUNTIME = 'runtime/general-image-worker';
const HOST_WORKER = 'scripts/generalImageWorker';
const SHA256 = /^[a-f0-9]{64}$/;
const CAPTURE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const FORBIDDEN_PATH = /hold[-_ ]?out|held[-_ ]?out/i;
const CROP_PAD_PX = 24;
const CROP_MAX_EDGE_PX = 1024;

// ── Paths ────────────────────────────────────────────────────────────────────────────────────

function refuseHeldOut(path: string): string {
  if (FORBIDDEN_PATH.test(path)) throw new Error('Replay A/B accepts development paths only.');
  return path;
}

/** Resolves `path` through symlinks and refuses any spelling of a held-out folder, before and after resolution. */
export async function replayAbPath(path: string, mayCreate = false): Promise<string> {
  const absolute = refuseHeldOut(resolve(refuseHeldOut(path)));
  try {
    return refuseHeldOut(await realpath(absolute));
  } catch (error) {
    if (!mayCreate || (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    // A dangling symlink would let a later mkdir land somewhere this check never saw.
    if (await lstat(absolute).then(() => true, () => false)) throw new Error('Replay A/B refuses a dangling link.');
    const parent = dirname(absolute);
    if (parent === absolute) throw error;
    return refuseHeldOut(join(await replayAbPath(parent, true), basename(absolute)));
  }
}

/** Results and crops are photo-derived: they may not land in a repository checkout outside its ignored scratch folder. */
export function assertPrivateOutDir(outDir: string, repositoryRoot: string): void {
  const inside = relative(repositoryRoot, outDir);
  if (inside.startsWith('..') || isAbsolute(inside)) return;
  const [first, second] = inside.split(sep);
  if (first !== '.tmp' || !second || second === 'c4i6') {
    throw new Error('Replay A/B writes photo-derived files: choose --out outside the repository, or under its ignored .tmp/<name>/.');
  }
}

// ── Bank ─────────────────────────────────────────────────────────────────────────────────────

export interface BankCapture {
  readonly id: string;
  /** Resolved capture directory (holds `runs/<runKey>.json` and the files it names). */
  readonly dir: string;
  /** The capture's run inside a shared bank directory (its id); null when the capture has a directory of its own. */
  readonly runKey: string | null;
  readonly family: string;
  readonly sourceSha256: string;
  readonly engineRevision: string | null;
  readonly split: ReplayAbSplit;
  /** Planted truth raster for the capture, when the bank holds one. */
  readonly truthFile: string | null;
}

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);

/**
 * Reads `<bank>/manifest.json` (an array, or `{ captures: [...] }`). Per entry: `captureId` (or `id`),
 * `sourceSha256`, `split`, and optionally `taskFamily`, `engineRevision`, `truthFile`, `dir`.
 * Without `dir` the capture is the run `<bank>/runs/<captureId>.json` of the shared bank directory;
 * with it, the capture is a receipt directory of its own under the bank.
 * An entry without a valid split is treated as check, so its per-item results are never shown.
 */
export async function loadCaptureBank(
  bankDir: string,
  options: Readonly<{ split?: ReplayAbSplit | 'all'; only?: readonly string[] | null }> = {},
): Promise<BankCapture[]> {
  const bank = await replayAbPath(bankDir);
  const raw: unknown = JSON.parse(await readFile(join(bank, 'manifest.json'), 'utf8'));
  const entries = Array.isArray(raw) ? raw : isRecord(raw) && Array.isArray(raw.captures) ? raw.captures : null;
  if (!entries) throw new Error('The bank manifest must list its captures.');
  const captures: BankCapture[] = [];
  const splitByPhoto = new Map<string, ReplayAbSplit>();
  const seen = new Set<string>();
  for (const entry of entries as unknown[]) {
    if (!isRecord(entry)) throw new Error('Invalid bank manifest entry.');
    const id = text(entry.captureId) ?? text(entry.id);
    const sourceSha256 = text(entry.sourceSha256)?.toLowerCase();
    if (!id || !CAPTURE_ID.test(id) || seen.has(id)) throw new Error('A bank capture needs a unique plain id.');
    if (!sourceSha256 || !SHA256.test(sourceSha256)) throw new Error(`Bank capture ${id} needs the source photo sha256.`);
    seen.add(id);
    const split: ReplayAbSplit = entry.split === 'tune' ? 'tune' : 'check';
    // One photo in both splits would leak check results into tuning.
    if ((splitByPhoto.get(sourceSha256) ?? split) !== split) throw new Error(`Source photo of ${id} appears in both splits.`);
    splitByPhoto.set(sourceSha256, split);
    const own = text(entry.dir);
    const dir = own ? await replayAbPath(resolve(bank, own)) : bank;
    if (own && (dir === bank || !dir.startsWith(bank + sep))) throw new Error(`Bank capture ${id} resolves outside the bank.`);
    const truth = text(entry.truthFile);
    const truthFile = truth ? await replayAbPath(resolve(dir, truth)) : null;
    if (truthFile && !truthFile.startsWith(dir + sep)) throw new Error(`Truth of ${id} resolves outside its capture.`);
    const revision = text(entry.engineRevision);
    captures.push({
      id, dir, sourceSha256, split, truthFile, runKey: own ? null : id,
      family: text(entry.taskFamily) ?? text(entry.family) ?? 'unknown',
      engineRevision: revision && /^[a-f0-9]{7,40}$/i.test(revision) ? revision : null,
    });
  }
  const only = options.only?.length ? new Set(options.only) : null;
  return captures.filter(capture => (!options.split || options.split === 'all' || capture.split === options.split)
    && (!only || only.has(capture.id)));
}

// ── One arm ──────────────────────────────────────────────────────────────────────────────────

export type ArmResults = ReadonlyMap<string, ReplayAbArmOutcome>;

/**
 * Replays captures through the frozen solver of the code this module was loaded from, by default with the
 * program's own source choice (`ranking: 'source'`). A refusal or a crash is an outcome, not an abort:
 * the capture stays in the denominator.
 */
export async function replayCapturesInProcess(input: {
  readonly captures: readonly Pick<BankCapture, 'id' | 'dir' | 'runKey'>[];
  readonly worker: GeneralImageWorkerPort;
  readonly outDir: string;
  readonly dockerImageId: string;
  readonly memory: string;
  readonly signal: AbortSignal;
  readonly hooks?: FrozenSolverReplayHooks;
  readonly afterCapture?: (id: string) => Promise<void> | void;
  readonly ranking?: ReplayAbRanking;
}): Promise<Map<string, ReplayAbArmOutcome>> {
  const solver = await import('./rehearseFrozenSolver');
  const ranking = input.ranking ?? 'source';
  // An older arm's solver reads an unknown mode as `off`, which would measure the two arms under different rankings.
  const modes = (solver as { readonly FROZEN_SOLVER_RANKING_MODES?: readonly string[] }).FROZEN_SOLVER_RANKING_MODES;
  if (ranking !== 'source' && !modes?.includes(ranking)) {
    throw new Error(`This arm's frozen solver predates --ranking ${ranking}; pick revisions that both have it.`);
  }
  const results = new Map<string, ReplayAbArmOutcome>();
  for (const capture of input.captures) {
    input.signal.throwIfAborted();
    const start = performance.now();
    const outDir = join(input.outDir, capture.id);
    try {
      const report = await solver.rehearseFrozenSolver({
        captureDir: capture.dir, worker: input.worker, dockerImageId: input.dockerImageId, memory: input.memory,
        ranking, outDir, signal: input.signal, hooks: input.hooks,
        ...(capture.runKey ? { only: [capture.runKey] } : {}),
      });
      await input.afterCapture?.(capture.id);
      // The solver's `only` also matches task ids; the capture is exactly its own run.
      const cases = capture.runKey ? report.cases.filter(item => item.runKey === capture.runKey) : report.cases;
      if (!cases.length) throw new Error('The capture holds no replayable run.');
      results.set(capture.id, {
        status: 'ok',
        digest: solver.frozenReplayDigestSummary({ ...report, cases }),
        runs: cases.map(item => ({
          runKey: item.runKey, sha256: item.sha256, width: item.width, height: item.height, file: join(outDir, `${item.runKey}.png`),
        })),
        wallMs: Math.round(performance.now() - start),
        // Only this capture's runs: the solver's report also counts the siblings its `only` matched.
        competitionsRun: cases.reduce((sum, item) => sum + item.competitionsRun, 0),
      });
    } catch (error) {
      if (input.signal.aborted) throw error;
      const refused = error instanceof Error && error.name === 'LayerSourceRefusedError';
      results.set(capture.id, {
        status: refused ? 'refused' : 'error',
        message: (error instanceof Error ? error.message : 'Replay failed.').slice(0, 300),
        wallMs: Math.round(performance.now() - start),
      });
    }
  }
  return results;
}

interface ArmWorkerPlan {
  readonly captures: readonly Pick<BankCapture, 'id' | 'dir' | 'runKey'>[];
  readonly outDir: string;
  readonly resultFile: string;
  readonly dockerImageId: string;
  readonly dockerContext: string;
  readonly memory: string;
  readonly ranking?: ReplayAbRanking;
}

/** Child entry: runs inside an arm checkout, so every import below resolves to that arm's engine code. */
async function armWorkerMain(planFile: string, signal: AbortSignal) {
  const plan = JSON.parse(await readFile(planFile, 'utf8')) as ArmWorkerPlan;
  const { startOfflineRunner, offlineWorker } = await import('./rehearseStructuredRemoval');
  const results: Record<string, ReplayAbArmOutcome> = {};
  let backend: ReturnType<typeof startOfflineRunner> | null = null;
  try {
    for (const capture of plan.captures) {
      backend ??= startOfflineRunner(plan.dockerImageId, plan.dockerContext, plan.memory);
      const sandbox = backend;
      const outcome = (await replayCapturesInProcess({
        captures: [capture], worker: offlineWorker(sandbox.runner), outDir: plan.outDir,
        dockerImageId: plan.dockerImageId, memory: plan.memory, signal, ranking: plan.ranking ?? 'source',
        // A sandbox killed at the memory limit must read as this arm's failure on this capture.
        afterCapture: () => sandbox.assertHealthy(),
      })).get(capture.id)!;
      results[capture.id] = outcome;
      if (outcome.status === 'error') {
        await sandbox.close().catch(() => undefined);
        backend = null;
      }
    }
  } finally {
    await backend?.close().catch(() => undefined);
  }
  await writeFile(plan.resultFile, `${JSON.stringify(results)}\n`, { mode: 0o600 });
}

/** The arm child gets no inherited environment: no provider key or engine setting can reach it. */
export function armChildEnv(temp: string): NodeJS.ProcessEnv {
  return { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: temp, VITE_AGENTIC_BUILD: 'true' };
}

function docker(context: string, args: readonly string[], signal: AbortSignal, cwd?: string) {
  return exec('docker', ['--context', context, ...args], { cwd, signal, maxBuffer: 4 * 1024 * 1024 });
}

/** Arguments of the one container this wrapper starts itself (to read the image's baked Python). */
export function bakedPythonProbeArgs(name: string, imageId: string): string[] {
  const read = [
    'import hashlib,json,pathlib',
    'root=pathlib.Path("/opt/gimpshop")',
    'print(json.dumps({p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in root.glob("*.py")}))',
  ].join('\n');
  return ['run', '--rm', '--name', name, '--pull=never', '--network', 'none', '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges', '--memory', '128m', '--pids-limit', '32', '--read-only',
    '--entrypoint', 'python', imageId, '-I', '-c', read];
}

/**
 * Every Python file baked into the image must equal the arm's own copy. A shared image is therefore
 * refused as soon as the two revisions differ under the worker runtime, instead of silently
 * measuring one arm on the other's sandbox.
 */
export function assertImageMatchesArm(
  baked: Readonly<Record<string, string>>, armFiles: Readonly<Record<string, string>>, revision: string,
): void {
  if (!Object.hasOwn(baked, 'bootstrap.py')) throw new Error('Sandbox image lacks bootstrap.py.');
  for (const [file, digest] of Object.entries(baked)) {
    if (!/^[\w-]+\.py$/.test(file) || !SHA256.test(digest)) throw new Error('Invalid baked Python digest.');
    const expected = armFiles[file];
    if (!expected) throw new Error(`Sandbox image has unaccounted Python source ${file}.`);
    if (expected !== digest) {
      throw new Error(`Sandbox image ${file} differs from arm ${revision.slice(0, 12)}: pass --docker-image build to build one image per arm.`);
    }
  }
}

async function armPythonDigests(checkout: string): Promise<Record<string, string>> {
  const digests: Record<string, string> = {};
  // Host helpers first so a runtime file of the same name wins, as in the image.
  for (const directory of [HOST_WORKER, RUNTIME]) {
    for (const file of (await readdir(join(checkout, directory))).filter(name => /^[\w-]+\.py$/.test(name))) {
      digests[file] = createHash('sha256').update(await readFile(join(checkout, directory, file))).digest('hex');
    }
  }
  return digests;
}

async function prepareArmImage(checkout: string, spec: string, revision: string, context: string, signal: AbortSignal) {
  const tag = spec === 'build' ? `gimpshop/replay-ab:${revision.slice(0, 12)}-${randomBytes(4).toString('hex')}` : spec;
  if (spec === 'build') {
    await docker(context, ['build', '--label', `org.opencontainers.image.revision=${revision}`, '-t', tag, '.'], signal, join(checkout, RUNTIME))
      .catch(() => { throw new Error('Unable to build the arm sandbox image.'); });
  }
  const id = (await docker(context, ['image', 'inspect', '--format', '{{.Id}}', tag], signal)
    .catch(() => { throw new Error(`Sandbox image ${tag} is unavailable in the selected Docker context.`); })).stdout.trim();
  if (!/^sha256:[a-f0-9]{64}$/.test(id)) throw new Error('Docker did not resolve an immutable image id.');
  const name = `gimpshop-replay-ab-${randomBytes(8).toString('hex')}`;
  const probe = await docker(context, bakedPythonProbeArgs(name, id), AbortSignal.any([signal, AbortSignal.timeout(60_000)]))
    .catch(() => { throw new Error(`Could not read baked Python hashes from image ${id}.`); });
  const baked: unknown = JSON.parse(probe.stdout);
  if (!isRecord(baked)) throw new Error('Invalid sandbox Python receipt.');
  assertImageMatchesArm(baked as Record<string, string>, await armPythonDigests(checkout), revision);
  return id;
}

async function exportArm(root: string, name: ReplayAbArmName, revision: string, repositoryRoot: string, signal: AbortSignal) {
  const checkout = join(root, 'arms', name);
  await exec('git', ['clone', '--quiet', '--shared', '--no-checkout', repositoryRoot, checkout], { signal });
  await exec('git', ['-c', 'core.hooksPath=/dev/null', 'switch', '--detach', '--quiet', revision], { cwd: checkout, signal });
  const dependencies = join(repositoryRoot, 'node_modules');
  if (await realpath(dependencies) !== dependencies) throw new Error('Replay A/B needs a local node_modules directory.');
  const [armLock, ownLock] = await Promise.all([readFile(join(checkout, 'package-lock.json')), readFile(join(repositoryRoot, 'package-lock.json'))]);
  if (!armLock.equals(ownLock)) throw new Error(`Arm ${name} needs dependencies from a different lockfile.`);
  await exec('cp', [...(process.platform === 'darwin' ? ['-Rc'] : ['-a', '--reflink=auto']), dependencies, join(checkout, 'node_modules')], { signal });
  // Both arms run this harness, not the one their revision may hold.
  await copyFile(join(repositoryRoot, SELF), join(checkout, SELF));
  await copyFile(join(repositoryRoot, REPORT_MODULE), join(checkout, REPORT_MODULE));
  return checkout;
}

async function runArmChildren(input: {
  readonly name: ReplayAbArmName;
  readonly checkout: string;
  readonly captures: readonly BankCapture[];
  readonly outDir: string;
  readonly imageId: string;
  readonly dockerContext: string;
  readonly memory: string;
  readonly workers: number;
  readonly ranking: ReplayAbRanking;
  readonly signal: AbortSignal;
}): Promise<Map<string, ReplayAbArmOutcome>> {
  const shards = Array.from({ length: Math.min(input.workers, Math.max(1, input.captures.length)) }, () => [] as BankCapture[]);
  input.captures.forEach((capture, index) => shards[index % shards.length]!.push(capture));
  const results = new Map<string, ReplayAbArmOutcome>();
  await Promise.all(shards.map(async (captures, shard) => {
    const temp = await mkdtemp(join(await realpath(tmpdir()), `gimpshop-replay-ab-${input.name}-`));
    const planFile = join(input.outDir, `plan-${shard}.json`);
    const plan: ArmWorkerPlan = {
      captures: captures.map(({ id, dir, runKey }) => ({ id, dir, runKey })), outDir: join(input.outDir, 'results'),
      resultFile: join(input.outDir, `result-${shard}.json`), dockerImageId: input.imageId,
      dockerContext: input.dockerContext, memory: input.memory, ranking: input.ranking,
    };
    await writeFile(planFile, JSON.stringify(plan), { mode: 0o600 });
    try {
      const child = spawn(process.execPath, [join(input.checkout, 'node_modules/vite-node/vite-node.mjs'), '--script',
        join(input.checkout, SELF), 'arm-worker', planFile], {
        cwd: input.checkout, env: armChildEnv(temp), stdio: ['ignore', 'ignore', 'pipe'], signal: input.signal,
      });
      let stderrTail = '';
      child.stderr.setEncoding('utf8').on('data', chunk => { stderrTail = (stderrTail + chunk).slice(-1500); });
      const code = await new Promise<number | null>((answer, reject) => {
        child.once('error', reject);
        child.once('exit', answer);
      });
      if (code !== 0) throw new Error(`Arm ${input.name} replay worker failed (code ${code ?? 'signal'}): ${stderrTail.trim()}`);
      const parsed = JSON.parse(await readFile(plan.resultFile, 'utf8')) as Record<string, ReplayAbArmOutcome>;
      for (const capture of captures) {
        const outcome = parsed[capture.id];
        if (!outcome) throw new Error(`Arm ${input.name} returned no outcome for ${capture.id}.`);
        results.set(capture.id, outcome);
      }
    } finally {
      await rm(temp, { recursive: true, force: true }).catch(() => undefined);
    }
  }));
  return results;
}

// ── Measures on changed items (evaluator code, identical for both arms) ───────────────────────

function isRemovalLayer(layer: Layer): boolean {
  if (layer.kind !== 'patch') return false;
  const source = layer.source;
  return ('op' in source && (source.op === 'remove-mark' || source.op === 'remove-corner-mark'))
    || ('inpaint' in source && (source.inpaint === 'donor' || source.inpaint === 'lama'))
    || ('fill' in source && source.fill === 'match-ring');
}

function differs(a: Uint8Array, b: Uint8Array, offset: number, over: number): boolean {
  return Math.abs(a[offset]! - b[offset]!) > over || Math.abs(a[offset + 1]! - b[offset + 1]!) > over
    || Math.abs(a[offset + 2]! - b[offset + 2]!) > over;
}

function sideBySide(left: RgbaImage, right: RgbaImage): RgbaImage {
  const gap = 4;
  const width = left.width + gap + right.width;
  const data = new Uint8Array(width * left.height * 4).fill(255);
  for (let y = 0; y < left.height; y += 1) {
    data.set(left.data.subarray(y * left.width * 4, (y + 1) * left.width * 4), y * width * 4);
    data.set(right.data.subarray(y * right.width * 4, (y + 1) * right.width * 4), (y * width + left.width + gap) * 4);
  }
  return { width, height: left.height, data };
}

/**
 * Deterministic measures for one capture whose two arms delivered different pixels. Both drafts are
 * measured against the same captured source and mattes with the evaluator's rulers.
 */
export async function measureChangedCapture(input: {
  readonly capture: BankCapture;
  readonly A: Extract<ReplayAbArmOutcome, { status: 'ok' }>;
  readonly B: Extract<ReplayAbArmOutcome, { status: 'ok' }>;
  /** Crops are written here (tune items only); null writes none. */
  readonly cropDir: string | null;
}): Promise<ReplayAbMeasures> {
  const [solver, signals, witness, scale, matteExpr, { cropRgba }] = await Promise.all([
    import('./rehearseFrozenSolver'),
    import('@/lib/automation/generalImage/sources/removalDraftSignals'),
    import('@/lib/automation/generalImage/sources/removalFloorTrigger'),
    import('@/lib/automation/generalImage/wholePhotoScale'),
    import('@/lib/automation/generalImage/matteExpr'),
    import('./imageIo'),
  ]);
  const ring = matteExpr.DEFAULT_MATTE_BAND_PX;
  const empty = (): { truthSum: number; truthPixels: number; outside: number; layers: ReplayAbLayerMeasure[] } =>
    ({ truthSum: 0, truthPixels: 0, outside: 0, layers: [] });
  const totals = { A: empty(), B: empty() };
  const votes = { A: 0, B: 0 };
  const cropFiles: string[] = [];
  let changedPixels = 0;
  let truthSeen = false;
  const runsB = new Map(input.B.runs.map(run => [run.runKey, run]));
  for (const runA of input.A.runs) {
    const runB = runsB.get(runA.runKey);
    if (!runB || runA.sha256 === runB.sha256 || !runA.file || !runB.file) continue;
    const record = JSON.parse(await readFile(join(input.capture.dir, 'runs', `${runA.runKey}.json`), 'utf8')) as EvalTaskRunRecord;
    const loaded = await solver.loadCapturedCase(input.capture.dir, runA.runKey, record, ring);
    const native = loaded.nativeSource;
    const working = loaded.workingSource;
    const images = { A: await readImageRgba(runA.file), B: await readImageRgba(runB.file) };
    if ([images.A, images.B].some(image => image.width !== native.width || image.height !== native.height)) continue;
    const toWorking = (image: RgbaImage): Raster => working.width === native.width && working.height === native.height ? image : {
      width: working.width, height: working.height,
      data: scale.downsampleWholePhotoRgba(image.data, image.width, image.height, working.width, working.height),
    };
    const drafts = { A: toWorking(images.A), B: toWorking(images.B) };

    // Scope = every captured matte plus its ring, on the native grid.
    const count = native.width * native.height;
    const scope = new Uint8Array(count);
    for (const entry of loaded.mattesByLayerId.values()) {
      const projected = working.width === native.width && working.height === native.height ? entry.fullWorkingAlpha
        : resizeAlpha8Bilinear(entry.fullWorkingAlpha, working.width, working.height, native.width, native.height);
      for (let i = 0; i < count; i += 1) if (projected[i]! > scope[i]!) scope[i] = projected[i]!;
    }
    const band = matteExpr.computeRing(scope, native.width, native.height, Math.max(ring, Math.ceil(ring * native.width / working.width)));
    const truth = input.capture.truthFile ? await readImageRgba(input.capture.truthFile) : null;
    const usableTruth = truth && truth.width === native.width && truth.height === native.height ? truth : null;
    truthSeen ||= usableTruth !== null;
    let x0 = native.width, y0 = native.height, x1 = -1, y1 = -1;
    for (let i = 0; i < count; i += 1) {
      const o = i * 4;
      const inScope = scope[i]! > 0 || band[i]! > 0;
      for (const arm of ['A', 'B'] as const) {
        if (!inScope && differs(native.data, images[arm].data, o, 2)) totals[arm].outside += 1;
        if (inScope && usableTruth) {
          totals[arm].truthSum += (Math.abs(images[arm].data[o]! - usableTruth.data[o]!) + Math.abs(images[arm].data[o + 1]! - usableTruth.data[o + 1]!)
            + Math.abs(images[arm].data[o + 2]! - usableTruth.data[o + 2]!)) / 3;
          totals[arm].truthPixels += 1;
        }
      }
      if (differs(images.A.data, images.B.data, o, 0)) {
        changedPixels += 1;
        const x = i % native.width, y = (i - x) / native.width;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }

    for (const layer of [...loaded.program.pre, ...loaded.program.post]) {
      const entry = loaded.mattesByLayerId.get(layer.id);
      if (!entry || !isRemovalLayer(layer)) continue;
      const matte: ResolvedMatte = entry.authoredResolved ?? entry.resolved;
      if (!matte.roi.width || !matte.roi.height) continue;
      const model = signals.buildRemovalSurroundModel(working, matte);
      const vectors = { A: signals.measureRemovalDraftSignals(working, drafts.A, matte, model, 1),
        B: signals.measureRemovalDraftSignals(working, drafts.B, matte, model, 1) };
      for (const arm of ['A', 'B'] as const) {
        const seen = witness.measureRemovalDraftDefects({ before: working, draft: drafts[arm], matte });
        totals[arm].layers.push({
          runKey: runA.runKey, layerId: layer.id, witnessDefect: seen.defect, witnessKinds: [...seen.kinds],
          seamStep: seen.scores.seamStep, haloFraction: seen.scores.haloFraction, retainedContour: seen.scores.retainedContour,
          textureRatio: seen.scores.textureRatio, residue: vectors[arm].residue, penalty: vectors[arm].penalty,
        });
      }
      // Asked both ways round so the comparator's incumbent bias cannot favour an arm.
      if (signals.compareRemovalDrafts(vectors.A, vectors.B).challengerWins) votes.B += 1;
      else if (signals.compareRemovalDrafts(vectors.B, vectors.A).challengerWins) votes.A += 1;
    }

    if (input.cropDir && x1 >= x0) {
      const width = Math.min(CROP_MAX_EDGE_PX, native.width, x1 - x0 + 1 + 2 * CROP_PAD_PX);
      const height = Math.min(CROP_MAX_EDGE_PX, native.height, y1 - y0 + 1 + 2 * CROP_PAD_PX);
      const box = {
        x: Math.max(0, Math.min(native.width - width, Math.round((x0 + x1 + 1 - width) / 2))),
        y: Math.max(0, Math.min(native.height - height, Math.round((y0 + y1 + 1 - height) / 2))),
        width, height,
      };
      await mkdir(input.cropDir, { recursive: true, mode: 0o700 });
      const [a, b] = [cropRgba(images.A, box), cropRgba(images.B, box)];
      for (const [order, image] of [['AB', sideBySide(a, b)], ['BA', sideBySide(b, a)]] as const) {
        const file = join(input.cropDir, `${input.capture.runKey ? input.capture.id : `${input.capture.id}.${runA.runKey}`}.${order}.png`);
        await writePngRgba(file, image);
        cropFiles.push(file);
      }
    }
  }
  const finish = (arm: ReplayAbArmName): ReplayAbArmMeasures => ({
    truthLoss: truthSeen && totals[arm].truthPixels > 0 ? totals[arm].truthSum / totals[arm].truthPixels : null,
    outsideScopeChangedPx: totals[arm].outside,
    layers: totals[arm].layers,
  });
  return { A: finish('A'), B: finish('B'), signalVotes: votes, changedPixels, cropFiles };
}

/** Captured rank picks that no longer describe the replayed program, read from the receipts alone. */
export async function readCaptureStaleness(capture: BankCapture, runKeys: readonly string[]): Promise<Omit<ReplayAbStaleness, 'ageLandings'>> {
  const { parseLayerProgram } = await import('@/lib/automation/generalImage/layerProgramContract');
  const { describeSourceKind } = await import('@/lib/automation/generalImage/sources/types');
  let stalePicks = 0;
  let rankDisagreements = 0;
  for (const runKey of runKeys) {
    const record = JSON.parse(await readFile(join(capture.dir, 'runs', `${runKey}.json`), 'utf8')) as EvalTaskRunRecord;
    const programs = record.capturedReplay?.programs ?? [];
    const picks = record.capturedReplay?.rankPicks ?? [];
    if (!programs.length || !picks.length) continue;
    const chosen = programs.find(entry => entry.mode === 'final') ?? [...programs].sort((a, b) => a.turnIndex - b.turnIndex).at(-1)!;
    const turn = record.capturedReplay?.programTurnIndex ?? Math.max(0, ...programs.map(entry => entry.turnIndex));
    const file = await replayAbPath(resolve(capture.dir, chosen.file));
    if (!file.startsWith(capture.dir + sep)) throw new Error(`Program of ${capture.id} resolves outside its capture.`);
    const program = parseLayerProgram(JSON.parse(await readFile(file, 'utf8')) as unknown);
    const layers = new Map((program ? [...program.pre, ...program.post] : []).map(layer => [layer.id, layer]));
    for (const pick of picks) {
      if (pick.turnIndex < turn) { stalePicks += 1; continue; }
      const layer = pick.layerId ? layers.get(pick.layerId) : undefined;
      if (layer?.kind === 'patch' && pick.winnerSourceKind && describeSourceKind(layer.source) !== pick.winnerSourceKind) rankDisagreements += 1;
    }
  }
  return { stalePicks, rankDisagreements };
}

// ── The paired run ───────────────────────────────────────────────────────────────────────────

export interface ReplayAbArm {
  readonly revision: string;
  readonly imageId: string | null;
  readonly run: (captures: readonly BankCapture[]) => Promise<ArmResults>;
}

export async function runReplayAb(input: {
  readonly captures: readonly BankCapture[];
  readonly arms: Readonly<Record<ReplayAbArmName, ReplayAbArm>>;
  /** Private directory for crops and the report. */
  readonly outDir: string;
  readonly memory: string;
  readonly workers: number;
  readonly staleAfterLandings: number;
  readonly evaluatorRevision: string | null;
  /** Landings between a capture's engine revision and arm A; null when unknown. */
  readonly landingsBehind?: (revision: string) => Promise<number | null>;
  /** The ranking both arms ran; labels the report. Defaults to source. */
  readonly ranking?: ReplayAbRanking;
}): Promise<ReplayAbReport> {
  const start = performance.now();
  const loadStart = loadavg()[0]!;
  const [resultsA, resultsB] = await Promise.all([input.arms.A.run(input.captures), input.arms.B.run(input.captures)]);
  const items: ReplayAbItemInput[] = [];
  for (const capture of input.captures) {
    const arms = { A: resultsA.get(capture.id), B: resultsB.get(capture.id) };
    if (!arms.A || !arms.B) throw new Error(`An arm returned no outcome for ${capture.id}.`);
    const A = arms.A, B = arms.B;
    const changed = A.status === 'ok' && B.status === 'ok' && A.digest !== B.digest;
    const measures = changed
      ? await measureChangedCapture({ capture, A, B, cropDir: capture.split === 'tune' ? join(input.outDir, 'crops') : null })
      : null;
    const runKeys = [...new Set([A, B].flatMap(outcome => outcome.status === 'ok' ? outcome.runs.map(run => run.runKey) : []))];
    items.push({
      id: capture.id, photo: capture.sourceSha256, family: capture.family, split: capture.split, arms: { A, B }, measures,
      staleness: {
        ageLandings: capture.engineRevision && input.landingsBehind ? await input.landingsBehind(capture.engineRevision) : null,
        ...await readCaptureStaleness(capture, runKeys),
      },
    });
  }
  for (const arm of ['A', 'B'] as const) {
    const errors = items.filter(item => item.arms[arm].status === 'error');
    // Every capture crashing in one arm is a broken sandbox or export, not a finding about the change.
    if (errors.length === items.length && items.length > 1) {
      const first = errors[0]!.arms[arm];
      throw new Error(`Arm ${arm} failed on every capture: ${first.status === 'error' ? first.message : ''}`);
    }
  }
  return buildReplayAbReport({
    arms: { A: { revision: input.arms.A.revision, imageId: input.arms.A.imageId }, B: { revision: input.arms.B.revision, imageId: input.arms.B.imageId } },
    evaluatorRevision: input.evaluatorRevision,
    memory: input.memory,
    workers: input.workers,
    wallMs: Math.round(performance.now() - start),
    loadAverage: { start: loadStart, end: loadavg()[0]! },
    staleAfterLandings: input.staleAfterLandings,
    items,
    ...(input.ranking ? { ranking: input.ranking } : {}),
  });
}

// ── Command line ─────────────────────────────────────────────────────────────────────────────

export interface ReplayAbCliOptions {
  readonly arms: Readonly<Record<ReplayAbArmName, string>>;
  readonly bank: string;
  readonly out: string;
  readonly split: ReplayAbSplit | 'all';
  readonly only: readonly string[] | null;
  readonly dockerImage: string;
  readonly dockerContext: string;
  readonly workers: number;
  readonly staleAfterLandings: number;
  readonly requireReach: boolean;
  readonly keepArms: boolean;
  readonly ranking: ReplayAbRanking;
}

export function parseReplayAbArgs(args: readonly string[]): ReplayAbCliOptions {
  const { values } = parseArgs({
    args: args.filter(arg => arg !== '--'),
    options: {
      arm: { type: 'string', multiple: true },
      bank: { type: 'string' },
      out: { type: 'string' },
      split: { type: 'string', default: 'all' },
      only: { type: 'string' },
      'docker-image': { type: 'string' },
      'docker-context': { type: 'string', default: 'default' },
      workers: { type: 'string', default: '2' },
      'stale-after': { type: 'string', default: '30' },
      'require-reach': { type: 'boolean', default: false },
      'keep-arms': { type: 'boolean', default: false },
      ranking: { type: 'string', default: 'source' },
    },
  });
  const arms: Partial<Record<ReplayAbArmName, string>> = {};
  for (const spec of values.arm ?? []) {
    const match = /^([AB])=([\w./@^~-]+)$/.exec(spec);
    if (!match || arms[match[1] as ReplayAbArmName]) throw new Error('Supply exactly --arm A=<revision> --arm B=<revision>.');
    arms[match[1] as ReplayAbArmName] = match[2]!;
  }
  if (!arms.A || !arms.B) throw new Error('Supply exactly --arm A=<revision> --arm B=<revision>.');
  if (!values.bank) throw new Error('Supply --bank <capture bank directory>.');
  if (!values.out) throw new Error('Supply --out <private output directory>.');
  if (!values['docker-image']) throw new Error('Supply --docker-image <tag> or --docker-image build.');
  if (values.split !== 'tune' && values.split !== 'check' && values.split !== 'all') throw new Error('Invalid --split value. Use tune, check or all.');
  const workers = Number(values.workers);
  const staleAfterLandings = Number(values['stale-after']);
  if (!Number.isInteger(workers) || workers < 1 || workers > 8) throw new Error('Invalid --workers value. Use 1 to 8.');
  if (!Number.isInteger(staleAfterLandings) || staleAfterLandings < 0) throw new Error('Invalid --stale-after value.');
  if (values.ranking !== 'source' && values.ranking !== 'compete') throw new Error('Invalid --ranking value. Use source or compete.');
  const only = values.only?.split(',').map(item => item.trim()).filter(Boolean) ?? [];
  return {
    arms: { A: arms.A, B: arms.B }, bank: values.bank, out: values.out, split: values.split,
    only: only.length ? only : null, dockerImage: values['docker-image'], dockerContext: values['docker-context'] ?? 'default',
    workers, staleAfterLandings, requireReach: values['require-reach'] ?? false, keepArms: values['keep-arms'] ?? false,
    ranking: values.ranking,
  };
}

async function revisionOf(revision: string, cwd: string, signal: AbortSignal): Promise<string> {
  const { stdout } = await exec('git', ['rev-parse', '--verify', '--end-of-options', `${revision}^{commit}`], { cwd, signal });
  if (!/^[a-f0-9]{40}$/.test(stdout.trim())) throw new Error('Expected a Git commit.');
  return stdout.trim();
}

export async function replayAb(args: readonly string[], signal: AbortSignal): Promise<{ report: ReplayAbReport; exitCode: 0 | 2 }> {
  const options = parseReplayAbArgs(args);
  const repositoryRoot = await realpath(process.cwd());
  const out = await replayAbPath(options.out, true);
  assertPrivateOutDir(out, repositoryRoot);
  const captures = await loadCaptureBank(options.bank, { split: options.split, only: options.only });
  if (!captures.length) throw new Error('The bank selection holds no capture.');
  const revisions = { A: await revisionOf(options.arms.A, repositoryRoot, signal), B: await revisionOf(options.arms.B, repositoryRoot, signal) };
  const { askTierDockerMemoryLimit } = await import('./rehearseFrozenSolver');
  const memory = askTierDockerMemoryLimit();
  await mkdir(out, { recursive: true, mode: 0o700 });
  const root = await mkdtemp(join(await realpath(tmpdir()), 'gimpshop-replay-ab-'));
  try {
    const arms = {} as Record<ReplayAbArmName, ReplayAbArm>;
    for (const name of ['A', 'B'] as const) {
      const checkout = await exportArm(root, name, revisions[name], repositoryRoot, signal);
      const imageId = await prepareArmImage(checkout, options.dockerImage, revisions[name], options.dockerContext, signal);
      const armOut = join(out, `arm-${name}`);
      await mkdir(armOut, { recursive: true, mode: 0o700 });
      arms[name] = {
        revision: revisions[name], imageId,
        run: selected => runArmChildren({
          name, checkout, captures: selected, outDir: armOut, imageId, dockerContext: options.dockerContext,
          memory, workers: options.workers, ranking: options.ranking, signal,
        }),
      };
    }
    const report = await runReplayAb({
      captures, arms, outDir: out, memory, workers: options.workers, staleAfterLandings: options.staleAfterLandings, ranking: options.ranking,
      evaluatorRevision: await revisionOf('HEAD', repositoryRoot, signal).catch(() => null),
      landingsBehind: async revision => {
        const counted = await exec('git', ['rev-list', '--count', '--first-parent', `${revision}..${revisions.A}`], { cwd: repositoryRoot, signal })
          .catch(() => null);
        return counted && /^\d+$/.test(counted.stdout.trim()) ? Number(counted.stdout.trim()) : null;
      },
    });
    await writeFile(join(out, 'report.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
    await writeFile(join(out, 'report.md'), renderReplayAbMarkdown(report), { mode: 0o600 });
    return { report, exitCode: replayAbExitCode(report, { requireReach: options.requireReach }) };
  } finally {
    if (!options.keepArms) await rm(root, { recursive: true, force: true }).catch(() => undefined);
  }
}

if (isEntryModule(import.meta.url)) {
  const stop = new AbortController();
  const abort = () => stop.abort(new Error('Interrupted.'));
  process.once('SIGINT', abort);
  process.once('SIGTERM', abort);
  try {
    const args = process.argv.slice(2);
    if (args[0] === 'arm-worker' && args[1]) {
      await armWorkerMain(args[1], stop.signal);
    } else {
      const { report, exitCode } = await replayAb(args, stop.signal);
      process.stdout.write(renderReplayAbMarkdown(report).split('\n# ')[0]!);
      process.exitCode = exitCode;
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Replay A/B failed.');
    process.exitCode = 1;
  } finally {
    process.off('SIGINT', abort);
    process.off('SIGTERM', abort);
  }
}
