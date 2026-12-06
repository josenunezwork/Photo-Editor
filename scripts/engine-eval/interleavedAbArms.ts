// Internal arm lifecycle for runInterleavedAb.ts. Each arm owns its checkout, worker, port and scratch directory.
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { copyFile, cp, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { isDeepStrictEqual } from 'node:util';
import { isRecord } from '@/lib/guards';
import { AGY_CLI_DEFAULT_MODEL } from '../generalImageWorker/agyCliProtocol';
import { GENERAL_IMAGE_HOST_PYTHON_HEADER } from '../generalImageWorker/pythonPreludes';
import { assertEvalHostPythonIdentity } from './hostPythonIdentity';
import type { probeArmPrograms, sealAbInputs } from './interleavedAbWorkerEntry';

const exec = promisify(execFile);
const ENTRY = 'scripts/engine-eval/interleavedAbWorkerHarness.entry.ts';
const PROBE = 'scripts/engine-eval/interleavedAbWorkerEntry.ts';
const TRIAL_RUNNER_SRC = 'scripts/engine-eval/run.ts';
const TRIAL_RUNNER_ENTRY = 'scripts/engine-eval/interleavedAbTrialRunner.entry.ts';
const DEFAULT_ROUTE_SMOKE = 'scripts/engine-eval/defaultRouteSmoke.ts';
const WORKER = 'scripts/generalImageWorker/';
const RUNTIME = 'runtime/general-image-worker';
const SHA256 = /^[a-f0-9]{64}$/;
const DEFAULT_SOCKET = join(homedir(), '.colima/gimpshop-image-agent/docker.sock');
export const AB_ORIGIN = 'http://127.0.0.1:5173';
export const AB_IMAGE_HOLD = 500_000;
export type AbPlannerProvider = 'codex-cli' | 'agy-cli';
export const AB_DEFAULT_PLANNER_PROVIDER: AbPlannerProvider = 'agy-cli';
export const AB_PLANNER_MODELS: Readonly<Record<AbPlannerProvider, string>> = Object.freeze({
  'codex-cli': 'gpt-6.2-sol',
  'agy-cli': AGY_CLI_DEFAULT_MODEL,
});
export const AB_PLANNER = AB_PLANNER_MODELS[AB_DEFAULT_PLANNER_PROVIDER];

export function resolveAbPlanner(provider?: string, model?: string): { readonly provider: AbPlannerProvider; readonly model: string } {
  const resolvedProvider = provider ?? AB_DEFAULT_PLANNER_PROVIDER;
  if (resolvedProvider !== 'codex-cli' && resolvedProvider !== 'agy-cli') {
    throw new Error('Invalid --planner-provider value. Use codex-cli or agy-cli.');
  }
  const resolvedModel = model?.trim() || AB_PLANNER_MODELS[resolvedProvider];
  return { provider: resolvedProvider, model: resolvedModel };
}

export type ArmName = 'A' | 'B' | 'C';
export type PackingProbe = Awaited<ReturnType<typeof probeArmPrograms>>;

export async function verifyArmPacking(revision: string, stamp: string | null, probe: PackingProbe, signal: AbortSignal) {
  if (!Object.keys(probe.programs).length || Object.values(probe.programs).some(({ sha256, characters }) =>
    !SHA256.test(sha256) || !Number.isInteger(characters) || characters <= 0)) throw new Error('Invalid packed program receipt.');
  const files = probe.hostPythonFiles;
  if (!files.length || new Set(files).size !== files.length || files.some(file => !/^[\w-]+\.py$/.test(file))) {
    throw new Error('Invalid arm host Python file list.');
  }
  // The arm supplies its packer file set. Git supplies the bytes independently of the running worker.
  const expected = Object.fromEntries(await Promise.all(files.map(async file => {
    const { stdout } = await exec('git', ['cat-file', 'blob', `${revision}:${WORKER}${file}`], { signal, encoding: 'buffer' });
    return [file, createHash('sha256').update(stdout).digest('hex')] as const;
  })));
  return assertEvalHostPythonIdentity(stamp, expected);
}

export async function armRevision(revision: string, signal: AbortSignal) {
  const { stdout } = await exec('git', ['rev-parse', '--verify', '--end-of-options', `${revision}^{commit}`], { signal });
  const sha = stdout.trim();
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error('Expected a SHA-1 Git revision.');
  return sha;
}

async function copyTree(source: string, target: string, signal: AbortSignal) {
  const options = process.platform === 'darwin' ? ['-Rc'] : ['-a', '--reflink=auto'];
  await exec('cp', [...options, source, target], { signal });
}

export async function prepareArmScratch(checkout: string) {
  // Revisions with tracked files under .tmp already create that directory on checkout.
  const scratch = join(checkout, '.tmp', 'ab-scratch');
  await mkdir(scratch, { recursive: true, mode: 0o700 });
  return scratch;
}

export async function prepareArmTempDir(name: ArmName) {
  // Keep TMPDIR outside the Git checkout so codex app-server does not inherit repo instructions or .git.
  return mkdtemp(join(await realpath(tmpdir()), `gimpshop-ab-${name}-`));
}

async function snapshot(root: string, name: ArmName, revision: string, signal: AbortSignal) {
  const checkout = join(root, 'arms', name);
  await exec('git', ['clone', '--quiet', '--shared', '--no-checkout', process.cwd(), checkout], { signal });
  await exec('git', ['-c', 'core.hooksPath=/dev/null', 'switch', '--detach', '--quiet', revision], { cwd: checkout, signal });
  const dependencies = resolve('node_modules');
  if (await realpath(dependencies) !== dependencies) throw new Error('The evaluator needs a local node_modules directory.');
  const [engineLock, evalLock] = await Promise.all([readFile(join(checkout, 'package-lock.json')), readFile('package-lock.json')]);
  if (!engineLock.equals(evalLock)) throw new Error(`Arm ${name} needs dependencies from a different lockfile.`);
  await copyTree(dependencies, join(checkout, 'node_modules'), signal);
  await copyFile(PROBE, join(checkout, ENTRY));
  await copyFile(TRIAL_RUNNER_SRC, join(checkout, TRIAL_RUNNER_ENTRY));
  // Older arm revisions may predate defaultRouteSmoke.ts, which run.ts statically imports.
  await copyFile(DEFAULT_ROUTE_SMOKE, join(checkout, DEFAULT_ROUTE_SMOKE));
  const scratch = await prepareArmScratch(checkout);
  return { checkout, scratch };
}

async function localPort() {
  const server = createServer();
  return new Promise<number>((answer, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const bound = server.address();
      server.close(error => error || !bound || typeof bound === 'string' ? reject(error ?? new Error('No loopback port.')) : answer(bound.port));
    });
  });
}

function launch(checkout: string, env: NodeJS.ProcessEnv, args: readonly string[], captureStderr = false) {
  return spawn(process.execPath, [join(checkout, 'node_modules/vite-node/vite-node.mjs'), '--script', join(checkout, ENTRY), ...args], {
    cwd: checkout, env, stdio: ['ignore', 'pipe', captureStderr ? 'pipe' : 'ignore', 'ipc'], detached: true,
  });
}

function completion(child: ChildProcess) {
  return new Promise<number | null>(answer => {
    child.once('error', () => answer(null));
    child.once('exit', code => answer(code));
  });
}

export function signalDetachedGroup(
  child: Pick<ChildProcess, 'pid' | 'exitCode' | 'signalCode'>,
  signal: NodeJS.Signals,
  killFn: (pid: number, sig: NodeJS.Signals) => void = process.kill,
) {
  if (child.pid === undefined) return;
  try { killFn(-child.pid, signal); } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    // On macOS, signalling the process group of an already-exited detached child can fail with EPERM.
    if (code !== 'ESRCH' && !(code === 'EPERM' && (child.exitCode !== null || child.signalCode !== null))) throw error;
  }
}

async function stopChild(child: ChildProcess, exited: Promise<number | null>, graceMs: number) {
  if (child.exitCode !== null || child.signalCode !== null) {
    signalDetachedGroup(child, 'SIGTERM');
    await exited;
    return;
  }
  signalDetachedGroup(child, 'SIGTERM');
  await Promise.race([exited, delay(graceMs, undefined, { ref: false })]);
  signalDetachedGroup(child, 'SIGKILL');
  await exited;
}

function docker(socket: string, args: string[], signal: AbortSignal, cwd?: string) {
  return exec('docker', ['--host', `unix://${socket}`, ...args], {
    env: { PATH: process.env.PATH, DOCKER_CONFIG: '/dev/null' }, cwd, signal, maxBuffer: 2 * 1024 * 1024,
  });
}

async function prepareImage(checkout: string, image: string, revision: string, socket: string, signal: AbortSignal) {
  const context = join(checkout, RUNTIME);
  const tag = image === 'build' ? `gimpshop/interleaved-ab:${revision.slice(0, 12)}-${randomBytes(4).toString('hex')}` : image;
  if (image === 'build') {
    await docker(socket, ['build', '--label', `org.opencontainers.image.revision=${revision}`, '-t', tag, '.'], signal, context)
      .catch(() => { throw new Error('Unable to build the arm sandbox image.'); });
  }
  const inspected = await docker(socket, ['image', 'inspect', '--format', '{{.Id}}', tag], signal)
    .catch(() => { throw new Error(`Sandbox image ${tag} is unavailable in the selected local daemon.`); });
  const id = inspected.stdout.trim();
  if (!/^sha256:[a-f0-9]{64}$/.test(id)) throw new Error('Docker did not resolve an immutable image ID.');
  const name = `gimpshop-ab-check-${randomBytes(8).toString('hex')}`;
  const readImage = [
    'import hashlib,json,pathlib',
    'root=pathlib.Path("/opt/gimpshop")',
    'print(json.dumps({p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in root.glob("*.py")}))',
  ].join('\n');
  let baked: Record<string, string>;
  try {
    const inspectedFiles = await docker(socket, ['run', '--rm', '--name', name, '--pull=never', '--network', 'none',
      '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--memory', '128m', '--pids-limit', '32', '--read-only',
      '--entrypoint', 'python', id, '-I', '-c', readImage], AbortSignal.any([signal, AbortSignal.timeout(30_000)]));
    baked = JSON.parse(inspectedFiles.stdout) as Record<string, string>;
  } catch {
    throw new Error(`Could not read baked Python hashes from image ${id}.`);
  } finally {
    await docker(socket, ['rm', '--force', name], AbortSignal.timeout(5000)).catch(() => undefined);
  }
  if (!isRecord(baked)) throw new Error('Invalid sandbox Python receipt.');
  // Match the built-in runtime files and any host helpers duplicated into a historical image.
  const runtime = new Set(await readdir(context));
  const host = new Set(await readdir(join(checkout, WORKER)));
  for (const file of ['bootstrap.py', 'matting.py', 'compositing.py', 'perspective.py', 'appearance.py']) {
    if (!Object.hasOwn(baked, file)) throw new Error(`Sandbox image lacks ${file}.`);
  }
  for (const [file, digest] of Object.entries(baked)) {
    if (!/^[\w-]+\.py$/.test(file) || !SHA256.test(digest)) throw new Error('Invalid baked Python digest.');
    const directory = runtime.has(file) ? RUNTIME : host.has(file) ? WORKER : null;
    if (!directory) throw new Error(`Sandbox has unaccounted Python source ${file}.`);
    const available = createHash('sha256').update(await readFile(join(checkout, directory, file))).digest('hex');
    if (available !== digest) throw new Error(`Sandbox ${file} differs from arm ${revision.slice(0, 12)}.`);
  }
  return { id, baked };
}

export interface AbWorkerOptions {
  readonly root: string;
  readonly name: ArmName;
  readonly revision: string;
  readonly image?: string;
  readonly socket?: string;
  readonly live: boolean;
  readonly paid: boolean;
  readonly plannerProvider?: AbPlannerProvider;
  readonly plannerModel?: string;
  readonly sam?: { python: string; checkpoint: string; code: string };
  readonly inputPlan?: string;
  readonly expectedInputs?: Awaited<ReturnType<typeof sealAbInputs>>;
  readonly signal: AbortSignal;
}

export async function startAbArm(options: AbWorkerOptions) {
  const { name, root, revision, signal, live, paid, sam } = options;
  const planner = resolveAbPlanner(options.plannerProvider, options.plannerModel);
  const { checkout, scratch } = await snapshot(root, name, revision, signal);
  const workerTmp = await prepareArmTempDir(name);
  const socket = options.socket ?? DEFAULT_SOCKET;
  const image = options.image ? await prepareImage(checkout, options.image, revision, socket, signal) : null;
  const port = await localPort();
  const env: NodeJS.ProcessEnv = {
    ...(live ? process.env : { PATH: process.env.PATH }),
    TMPDIR: workerTmp, GIMPSHOP_ENGINE_SETTINGS: join(scratch, 'empty-engine-settings.json'), VITE_AGENTIC_BUILD: 'true',
  };
  const args = ['worker', '--port', String(port), '--origin', AB_ORIGIN, '--max-active-tasks', '1'];
  if (options.inputPlan) args.push('--ab-inputs', options.inputPlan);
  if (live && image && sam) {
    const code = join(scratch, 'sam-code');
    await mkdir(code);
    await cp(join(sam.code, 'muggled_sam'), join(code, 'muggled_sam'), { recursive: true, dereference: true });
    args.push('--docker-socket', socket, '--docker-image', image.id, '--qualified-python-tools', 'installed',
      '--planner-provider', planner.provider, '--planner-model', planner.model, '--planner-executable-profile', 'installed',
      '--critic-provider', planner.provider, '--critic-model', planner.model, '--critic-executable-profile', 'installed',
      '--image-provider', paid ? 'openai' : 'none',
      '--sam31-python', sam.python, '--sam31-checkpoint', sam.checkpoint, '--sam31-code-root', code);
    if (paid) args.push('--image-cost-micros', String(AB_IMAGE_HOLD));
  } else if (!live) args.push('--bench-dry-run');
  else throw new Error('Live arms require an image and explicit SAM runtime paths.');

  const child = launch(checkout, env, args);
  const exited = completion(child);
  const close = async () => {
    try {
      await stopChild(child, exited, live ? 125_000 : 10_000);
    } finally {
      await rm(workerTmp, { recursive: true, force: true }).catch(() => undefined);
    }
  };
  const lines = createInterface({ input: child.stdout! });
  let probe: PackingProbe | undefined;
  let inputs: unknown;
  try {
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(120_000)]);
    const pair = await new Promise<string>((answer, reject) => {
      const abort = () => reject(deadline.reason);
      let uri: string | undefined;
      const ready = () => {
        if (probe && uri) {
          deadline.removeEventListener('abort', abort);
          answer(uri);
        }
      };
      deadline.throwIfAborted();
      deadline.addEventListener('abort', abort, { once: true });
      child.on('message', message => {
        if (!isRecord(message)) return;
        if (typeof message.probeError === 'string') reject(new Error(message.probeError));
        if (isRecord(message.probe)) {
          probe = message.probe as PackingProbe;
          inputs = message.inputs;
          ready();
        }
      });
      lines.on('line', line => {
        const match = /^General Image worker paired at (http:\/\/127\.0\.0\.1:(\d+)#[a-f0-9]{64})$/.exec(line);
        if (match && Number(match[2]) === port) {
          uri = match[1]!;
          ready();
        }
      });
      void exited.then(code => reject(new Error(`Arm ${name} worker exited before pairing (code ${code ?? 'unknown'}).`)));
    });
    if (!probe) throw new Error(`Arm ${name} did not report packed Python.`);
    if (options.expectedInputs && !isDeepStrictEqual(options.expectedInputs, inputs)) {
      throw new Error(`Arm ${name} selected incompatible DEV requests or fixture bytes.`);
    }
    const uri = new URL(pair);
    const statusResponse = await fetch(`${uri.origin}/v1/status`, {
      headers: { origin: AB_ORIGIN, authorization: `Bearer ${uri.hash.slice(1)}` },
      signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]), redirect: 'error',
    });
    const status: unknown = await statusResponse.json();
    if (!statusResponse.ok || !isRecord(status) || status.runtime !== 'ready' || status.providerReady !== true
      || (live ? status.provider !== planner.provider || status.model !== planner.model : status.model !== 'offline-eval')
      || (paid ? !isRecord(status.imageService) || status.imageService.provider !== 'openai' : status.imageService !== null)) {
      throw new Error(`Arm ${name} did not advertise the expected runtime and provider routes.`);
    }
    if (live && !statusResponse.headers.get('x-gimpshop-layer-sources')) throw new Error(`Arm ${name} did not qualify the Python toolkit.`);
    const hostPythonSha256 = await verifyArmPacking(revision, statusResponse.headers.get(GENERAL_IMAGE_HOST_PYTHON_HEADER), probe, signal);
    const receipt = {
      name, revision, checkout, port, pid: child.pid, image, probe: { programs: probe.programs }, hostPythonSha256, inputs,
      worker: { id: status.workerId, model: status.model, routing: status.modelRouting, imageService: status.imageService },
    };
    await writeFile(join(root, `arm-${name}.json`), JSON.stringify(receipt, null, 2) + '\n', { mode: 0o600 });
    return { receipt, pair, env, close, isAlive: () => child.exitCode === null && child.signalCode === null };
  } catch (error) {
    await close();
    throw error;
  }
}

type StartedArm = Awaited<ReturnType<typeof startAbArm>>;

export async function dispatchAbPass(arm: StartedArm, args: readonly string[], signal: AbortSignal) {
  signal.throwIfAborted();
  if (!arm.isAlive()) throw new Error(`Arm ${arm.receipt.name} worker exited before dispatch.`);
  const child = launch(arm.receipt.checkout, arm.env, ['trial', ...args], true);
  let stderrTail = '';
  child.stderr?.setEncoding('utf8');
  child.stderr?.on('data', chunk => {
    stderrTail = (stderrTail + chunk).slice(-2000);
  });
  child.stdout!.resume();
  const exited = completion(child);
  let abort!: () => void;
  const interrupted = new Promise<never>((_resolve, reject) => {
    abort = () => { reject(signal.reason); };
    signal.addEventListener('abort', abort, { once: true });
  });
  child.once('message', () => {
    if (child.connected && !signal.aborted) child.send(arm.pair, () => undefined);
  });
  try {
    signal.throwIfAborted();
    const code = await Promise.race([exited, interrupted]);
    signal.throwIfAborted();
    if (code !== 0 || !arm.isAlive()) {
      const detail = stderrTail.trim();
      throw new Error(`Arm ${arm.receipt.name} pass failed (code ${code ?? 'unknown'})${detail ? `: ${detail}` : '.'}`);
    }
  } finally {
    signal.removeEventListener('abort', abort);
    await stopChild(child, exited, 10_000);
  }
}
