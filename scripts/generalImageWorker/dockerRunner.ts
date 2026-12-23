import { MAX_WORKER_COMPUTE_SLOTS, WorkerComputeCleanupUncertainError } from './computePool';
import { qualifiedGeneralImagePythonTools, parseGeneralImagePythonToolQualification, type GeneralImagePythonToolQualification, type GeneralImageQualifiedPythonTools } from './pythonToolContext';
import { methodContext, validMethodExecution } from './methodExecution';
import { timeImageWorkerPhase } from './phaseTiming';
import { currentWorkerRequestId, recordWorkerSandbox, type SandboxExit } from './requestReceipt';
import { prepareGeneralImageProgram, programLineWithoutPrelude } from './pythonPreludes';
import { randomBytes } from 'node:crypto';
import { spawn as nodeSpawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { isRecord } from '@/lib/guards';
import { WORKER_SANDBOX_MEMORY_REFUSAL } from '@/lib/automation/generalImage/sources/workerRefusalReasons';
import { GENERAL_IMAGE_LAYER_SOURCE_CONCURRENCY } from '@/lib/automation/generalImage/layerSourceProtocol';
import { parseGeneralImageExperimentOutcome, parseGeneralImageExperimentRequest } from '@/lib/automation/generalImage/protocol';
import { GENERAL_IMAGE_LIMITS, type GeneralImageExperimentOutcome, type GeneralImageExperimentRequest } from '@/lib/automation/generalImage/types';

export const GENERAL_IMAGE_DOCKER_IMAGE = 'gimpshop/general-image-worker:1' as const;
export const GENERAL_IMAGE_DOCKER_SOCKET = '/var/run/docker.sock' as const;
export const GENERAL_IMAGE_DOCKER_LIMITS = Object.freeze({ cpuCount: 1, memoryBytes: 512 * 1024 * 1024, outputBytes: 24 * 1024 * 1024, pids: 32, scratchBytes: 64 * 1024 * 1024 });
/** A program's frame from this size can need more than the standard limit (measured: 481 MiB at 2.1 MP, killed at 2.7 MP). */
export const LARGE_PROGRAM_PIXELS = 2_000_000;
const HEAVY_MEMORY_BYTES = 1024 * 1024 * 1024;
/** Memory of the Docker machine left to its own system when one large program is admitted. */
const DAEMON_RESERVE_BYTES = 512 * 1024 * 1024;
const LABEL_KEY = 'gimpshop.general-image-worker';
/** Names the one runner that created a container; the namespace label is shared with an earlier or later engine. */
const OWNER_LABEL_KEY = 'gimpshop.general-image-runner';
const CLI_TIMEOUT = 10_000;
const LAYER_SOURCE_FRAME_TIMEOUT = 90_000;
const MAX_LAYER_SOURCE_FRAMES = 32;
const LAYER_SOURCE_IDLE_MS = 20_000;
/** Longest idle window a runner may set for parked layer-source containers. */
export const MAX_LAYER_SOURCE_IDLE_MS = 600_000;
/** A standby container nobody leased in this long is removed; the next cold attach starts a new one. */
export const LAYER_SOURCE_STANDBY_IDLE_MS = 300_000;
/** Most CPUs one trusted layer-source container may use. One-shot planner and capability programs keep one CPU. */
export const MAX_LAYER_SOURCE_CPUS = 4;
/** A warm container whose cgroup peak passed this share of its memory limit is recycled instead of parked. */
const LAYER_SOURCE_RECYCLE_MEMORY_SHARE = 0.75;
/** Wait before the runner checks whether its containers are gone; doubled after each repeat, up to the maximum. */
export const SANDBOX_RECOVERY_COOLDOWN_MS = 60_000;
/** The check is a local container listing, so the wait stays short enough to notice Docker coming back. */
const MAX_SANDBOX_RECOVERY_COOLDOWN_MS = 300_000;
/** After a clean listing, how long an interrupted create may still land before the second listing decides. */
export const SANDBOX_LATE_CREATE_MS = CLI_TIMEOUT;
const MAX_SANDBOX_RECOVERY_SWEEPS = 3;
/** A person who sends after a failed check starts the next one at once, but not more often than this. */
const SANDBOX_CHECK_INTERVAL_MS = 10_000;
/** How long that send waits to learn whether Docker is back. */
const SANDBOX_CHECK_ANSWER_MS = 3_000;
const BOOTSTRAP = '/opt/gimpshop/bootstrap.py';
// Locate the feature inside the pinned image so already-installed images can keep serving.
// A warm container serves later requests of the same task, so each frame clears its scratch
// files. The sweep never raises: a failed delete must not turn a finished frame into a refusal.
// The matting cache is a copy of the read-only image seed and stays for the next frame.
const FRAMED_ENTRYPOINT = [
  'import gc, os, shutil, sys',
  'sys.path.insert(0, "/opt/gimpshop")',
  'import bootstrap',
  'run = getattr(bootstrap, "run_framed", None)',
  'if run is None:',
  '    print("gimpshop-legacy", flush=True)',
  'else:',
  '    execute = bootstrap.main',
  '    def run_frame(request):',
  '        try:',
  '            return execute(request)',
  '        finally:',
  '            sweep()',
  '            gc.collect()',
  '    def sweep():',
  '        try:',
  '            entries = list(os.scandir("/tmp"))',
  '        except OSError:',
  '            return',
  '        for entry in entries:',
  '            if entry.name == "gimpshop-numba-cache":',
  '                continue',
  '            try:',
  '                if entry.is_dir(follow_symlinks=False):',
  '                    shutil.rmtree(entry.path, ignore_errors=True)',
  '                else:',
  '                    os.unlink(entry.path)',
  '            except OSError:',
  '                pass',
  '    bootstrap.main = run_frame',
  '    run()',
].join('\n');
const MAX_FRAME_HEADER_BYTES = 192 * 1024;
type RunExperiment = (request: GeneralImageExperimentRequest, signal: AbortSignal) => Promise<GeneralImageExperimentOutcome>;

function* frameExperiment(request: GeneralImageExperimentRequest, program: string): Iterable<Buffer> {
  const assets = request.assets.map(({ rgbaBase64: _pixels, ...asset }) => asset);
  const header = Buffer.from(JSON.stringify({
    program, assets, openFindingBoxes: request.openFindingBoxes ?? [],
    ...(request.method ? { methodContext: methodContext(request) } : {}),
    ...(request.verifiedCleanBoxes?.length ? { verifiedCleanBoxes: request.verifiedCleanBoxes } : {}),
  }));
  if (header.length > MAX_FRAME_HEADER_BYTES) throw new RangeError('Sandbox frame header is too large.');
  const prefix = Buffer.alloc(4);
  prefix.writeUInt32BE(header.length);
  yield prefix;
  yield header;
  for (const asset of request.assets) yield Buffer.from(asset.rgbaBase64, 'base64');
}

function openFramedChannel(child: ChildProcessWithoutNullStreams, limitHandler: () => void) {
  let size = 0;
  let exceeded = false;
  let stderrBytes = 0;
  let exitCode: number | null = null;
  let stopped = false;
  let onLimit = limitHandler;
  let onClose: (() => void) | null = null;
  const reachLimit = () => {
    if (exceeded) return;
    exceeded = true;
    onLimit();
  };
  child.stdout.on('data', (chunk: Buffer) => {
    let offset = 0;
    for (let newline = chunk.indexOf(10); newline >= 0; newline = chunk.indexOf(10, offset)) {
      if (size + newline - offset > GENERAL_IMAGE_DOCKER_LIMITS.outputBytes) reachLimit();
      size = 0;
      offset = newline + 1;
    }
    size += chunk.length - offset;
    if (size > GENERAL_IMAGE_DOCKER_LIMITS.outputBytes) reachLimit();
  });
  child.stderr.on('data', (chunk: Buffer) => {
    stderrBytes += chunk.length;
    if (stderrBytes > GENERAL_IMAGE_DOCKER_LIMITS.outputBytes) reachLimit();
  });
  child.stdin.on('error', () => {});
  const closed = new Promise<void>(resolve => {
    const finish = () => {
      if (stopped) return;
      stopped = true;
      resolve();
      onClose?.();
    };
    child.once('error', finish);
    child.once('close', code => { exitCode = code; finish(); });
  });
  const reader = createInterface({ input: child.stdout });
  const replies = reader[Symbol.asyncIterator]();
  return {
    async next(): Promise<string | undefined> {
      const reply = await replies.next();
      if (exceeded) throw new DockerCommandError('output-limit', 'The sandbox output limit was reached.');
      return reply.value;
    },
    async send(frames: Iterable<Buffer>): Promise<void> {
      for (const frame of frames) {
        await new Promise<void>((resolve, reject) => {
          child.stdin.write(frame, error => error ? reject(error) : resolve());
        });
      }
    },
    async close(): Promise<number | null> {
      child.stdin.end();
      await closed;
      reader.close();
      return exitCode;
    },
    kill: () => { child.kill('SIGKILL'); },
    async exit(): Promise<number | null> { await closed; return exitCode; },
    stderrBytes: () => stderrBytes,
    isClosed: () => stopped,
    onLimit: (handler: () => void) => { onLimit = handler; },
    onClose: (handler: (() => void) | null) => { onClose = handler; },
  };
}
export type GeneralImageSpawn = (command: string, arguments_: readonly string[]) => ChildProcessWithoutNullStreams;
export interface GeneralImageDockerRunnerOptions { readonly dockerCommand?: string; readonly dockerSocket?: string; readonly image?: string; readonly spawn?: GeneralImageSpawn; readonly pythonToolQualification?: GeneralImagePythonToolQualification;
  /**
   * Which containers this runner owns and reconciles at startup ('1', the worker's, by default). A second runner on the
   * same Docker daemon (the live-task tool beside a running engine) takes its own value, so neither removes the other's
   * running container as an orphan.
   */
  readonly namespace?: string;
  /** Standalone runners default to three jobs. The worker sets this to its share of the host pool. */
  readonly maxConcurrentJobs?: number;
  /** The start-up sweep has proved that no container of this namespace is left. */
  readonly onReconciled?: () => void;
  /** A recovery has proved that no container this runner created is left; it says nothing about another engine's. */
  readonly onRecovered?: () => void;
  /** CPUs for trusted layer-source containers; by default the daemon's CPUs shared across the warm pool (1 to 4). */
  readonly layerSourceCpus?: number;
  /**
   * Keep one started, verified, never-used layer-source container ready for the next task's first frame. It is created
   * and verified exactly like a cold container, serves one task only, and is removed when idle, on drain, or on the next
   * start's reconcile. Off by default; the engine worker turns it on.
   */
  readonly layerSourceStandby?: boolean;
  /** How long a task's parked layer-source container waits for its next frame (20 s by default). */
  readonly layerSourceIdleMs?: number;
}
/** The daemon's CPUs split across the warm containers that can run at once, between 1 and MAX_LAYER_SOURCE_CPUS. */
export function layerSourceCpuShare(daemonCpus: unknown, containers: number): number {
  if (typeof daemonCpus !== 'number' || !Number.isSafeInteger(daemonCpus) || daemonCpus < 1) return 1;
  return Math.min(MAX_LAYER_SOURCE_CPUS, Math.max(1, Math.floor(daemonCpus / Math.max(1, containers))));
}
export class GeneralImageRuntimeUnavailableError extends Error { constructor() { super('The isolated image-compute runtime is unavailable.'); this.name = 'GeneralImageRuntimeUnavailableError'; } }
export class GeneralImageExperimentCancelledError extends Error { constructor() { super('The image experiment was cancelled.'); this.name = 'GeneralImageExperimentCancelledError'; } }
interface RunningJob {
  /** Empty for a standby container until a task leases it; set once and never changed after. */
  taskId: string;
  readonly name: string; containerId: string | null; cancelled: boolean; created: boolean;
  cleanup: Promise<void> | null; readonly settled: Promise<void>; settle(): void;
  cleanupError: Error | null;
  cleanupProcesses: number;
}
interface AttachedLayerSource {
  readonly job: RunningJob;
  readonly channel: ReturnType<typeof openFramedChannel>;
  readonly limit: number;
  frames: number;
}
interface IdleLayerSource {
  readonly key: string;
  readonly attached: AttachedLayerSource;
  readonly expiry: ReturnType<typeof setTimeout>;
}
interface StandbyLayerSource {
  /** Image id, CPU share, entrypoint and namespace the container was created and verified with (its limit is attached.limit). */
  readonly key: string;
  readonly attached: AttachedLayerSource;
  readonly expiry: ReturnType<typeof setTimeout>;
}
interface CommandResult {
  readonly stdout: string;
  readonly code: number | null;
  readonly stderrBytes: number;
  readonly peakMemoryBytes: number | null;
}
class DockerCommandError extends Error {
  constructor(readonly causeCode: 'exit' | 'deadline' | 'output-limit', message: string) { super(message); }
}
export const IMAGE_SANDBOX_MEMORY_MESSAGE = WORKER_SANDBOX_MEMORY_REFUSAL;
const empty = (value: unknown): boolean => value === null || value === undefined || (Array.isArray(value) && value.length === 0) || (isRecord(value) && Object.keys(value).length === 0);

/** The trusted supervisor owns container lifetime; generated code only sees bounded stdin and stdout. */
export class GeneralImageDockerRunner {
  private readonly dockerCommand: string;
  private readonly dockerSocket: string;
  private readonly image: string;
  private readonly spawn: GeneralImageSpawn;
  private readonly jobs = new Map<string, RunningJob>();
  private readonly idle = new Map<string, IdleLayerSource>();
  private readonly recycling = new Map<RunningJob, Promise<number | null>>();
  private peakIdle = 0;
  private memoryRecycles = 0;
  private initialization: Promise<void> | null = null;
  private resolvedImage: string | null = null;
  private quarantined = false;
  /** Tasks whose own container was not proved gone; their Stop and release fail until recovery proves it. */
  private readonly uncertainTasks = new Set<string>();
  private recoveryTimer = null as ReturnType<typeof setTimeout> | null;
  private recovery = null as Promise<void> | null;
  private endRecoveryWait = null as (() => void) | null;
  /** Quarantines and failed checks since the last proved cleanup; each doubles the next wait. */
  private recoveryAttempts = 0;
  private recoveryFailed = false;
  private lastRecoveryEnd = 0;
  /** Settles once the running check knows whether Docker, the image and removal work. */
  private recoveryAnswer: Promise<void> = Promise.resolve();
  private answerRecovery: () => void = () => undefined;
  private legacyImage = false;
  private heavyMemoryBytes = GENERAL_IMAGE_DOCKER_LIMITS.memoryBytes;
  private daemonMemoryBytes = 0;
  private largeProgramRunning = false;
  private readonly pythonToolQualification: GeneralImagePythonToolQualification | null;
  private readonly label: string;
  private readonly ownLabel = `${OWNER_LABEL_KEY}=${randomBytes(16).toString('hex')}`;
  private readonly maxIdleContainers: number;
  readonly maxConcurrentJobs: number;
  private readonly onReconciled: (() => void) | undefined;
  private readonly onRecovered: (() => void) | undefined;
  private readonly requestedLayerSourceCpus: number | undefined;
  private layerSourceCpus = 1;
  private readonly standbyEnabled: boolean;
  private readonly idleMs: number;
  private standby = null as StandbyLayerSource | null;
  private standbyStart = null as Promise<void> | null;
  /**
   * Bumped when a drain begins and again when it ends. Work that may start a standby captures it when it begins and
   * starts or parks one only if it is unchanged, so nothing that overlapped a drain leaves a standby behind.
   */
  private standbyGeneration = 0;
  /** Set for good when a drain begins: a replacement engine may own the namespace next, so this runner never recovers. */
  private drained = false;
  /** Drains in progress; no standby starts or parks while one runs. */
  private draining = 0;
  private readonly standbyCounts = { started: 0, leased: 0, expired: 0, mismatched: 0, heavySkipped: 0 };
  constructor(options: GeneralImageDockerRunnerOptions = {}) {
    const namespace = options.namespace ?? '1';
    if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(namespace)) throw new TypeError('Invalid container namespace.');
    this.label = `${LABEL_KEY}=${namespace}`;
    const maxConcurrentJobs = options.maxConcurrentJobs ?? 3;
    if (!Number.isSafeInteger(maxConcurrentJobs) || maxConcurrentJobs < 1 || maxConcurrentJobs > MAX_WORKER_COMPUTE_SLOTS) {
      throw new RangeError('Invalid concurrent container limit.');
    }
    this.maxConcurrentJobs = maxConcurrentJobs;
    this.maxIdleContainers = Math.min(GENERAL_IMAGE_LAYER_SOURCE_CONCURRENCY, maxConcurrentJobs);
    this.onReconciled = options.onReconciled;
    this.onRecovered = options.onRecovered;
    const cpus = options.layerSourceCpus;
    if (cpus !== undefined && (!Number.isSafeInteger(cpus) || cpus < 1 || cpus > MAX_LAYER_SOURCE_CPUS)) throw new RangeError('Invalid layer-source CPU limit.');
    this.requestedLayerSourceCpus = cpus;
    this.standbyEnabled = options.layerSourceStandby === true;
    const idleMs = options.layerSourceIdleMs ?? LAYER_SOURCE_IDLE_MS;
    if (!Number.isSafeInteger(idleMs) || idleMs < 1_000 || idleMs > MAX_LAYER_SOURCE_IDLE_MS) throw new RangeError('Invalid layer-source idle window.');
    this.idleMs = idleMs;
    this.pythonToolQualification = options.pythonToolQualification === undefined ? null : parseGeneralImagePythonToolQualification(options.pythonToolQualification);
    if (options.pythonToolQualification !== undefined && !this.pythonToolQualification) throw new TypeError('Invalid Python tool qualification.');
    this.dockerCommand = options.dockerCommand ?? 'docker';
    this.dockerSocket = options.dockerSocket ?? GENERAL_IMAGE_DOCKER_SOCKET;
    if (!this.dockerSocket.startsWith('/') || this.dockerSocket.includes('\0')) throw new GeneralImageRuntimeUnavailableError();
    this.image = options.image ?? GENERAL_IMAGE_DOCKER_IMAGE;
    this.spawn = options.spawn ?? ((command, args) => nodeSpawn(command, [...args], { stdio: 'pipe', env: { PATH: process.env.PATH, HOME: process.env.HOME, DOCKER_CONFIG: '/dev/null', LANG: 'C' } }));
  }
  async available(): Promise<boolean> {
    if (this.quarantined) { await this.checkOnRequest(); return !this.quarantined && this.resolvedImage !== null; }
    const initialization = this.initialization ??= this.initialize();
    try {
      await initialization;
      return !this.quarantined && this.resolvedImage !== null;
    } catch {
      if (this.initialization === initialization) this.initialization = null;
      return false;
    }
  }
  qualifiedPythonTools(): GeneralImageQualifiedPythonTools | null {
    const qualification = this.pythonToolQualification;
    return !this.quarantined && qualification && this.resolvedImage === qualification.imageId ? qualifiedGeneralImagePythonTools(qualification) : null;
  }
  /** Null while usable; `blocked` from a failed check until Docker, the image and removal work again; else `recovering`. */
  quarantineState(): 'recovering' | 'blocked' | null {
    return !this.quarantined ? null : this.recoveryFailed ? 'blocked' : 'recovering';
  }

  /** Refuses all sandbox work until `recover` has proved that no container of this runner is left. */
  private quarantine(taskId: string): void {
    this.quarantined = true;
    if (taskId) this.uncertainTasks.add(taskId);
    this.scheduleRecovery();
  }

  private scheduleRecovery(): void {
    if (!this.quarantined || this.recoveryTimer || this.recovery || this.drained) return;
    const wait = Math.min(MAX_SANDBOX_RECOVERY_COOLDOWN_MS, SANDBOX_RECOVERY_COOLDOWN_MS * 2 ** Math.min(this.recoveryAttempts++, 8));
    this.recoveryTimer = setTimeout(() => this.startRecovery(), wait);
    this.recoveryTimer.unref();
  }

  private startRecovery(): void {
    if (this.recoveryTimer) clearTimeout(this.recoveryTimer);
    this.recoveryTimer = null;
    this.recoveryAnswer = new Promise(resolve => { this.answerRecovery = resolve; });
    this.recovery = this.recover().catch(() => { this.recoveryFailed = true; }).finally(() => {
      this.recovery = null;
      this.lastRecoveryEnd = Date.now();
      this.answerRecovery();
      this.scheduleRecovery();
    });
  }

  /** After a failed check the person was told to start Docker and send again, so that send must look at once. */
  private async checkOnRequest(): Promise<void> {
    if (!this.recoveryFailed || this.drained) return;
    if (!this.recovery && Date.now() - this.lastRecoveryEnd >= SANDBOX_CHECK_INTERVAL_MS) {
      // It takes the place of the scheduled check, so sending does not lengthen the wait for the next one.
      if (this.recoveryAttempts > 0) this.recoveryAttempts--;
      this.startRecovery();
    }
    if (!this.recovery) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([this.recoveryAnswer, new Promise<void>(resolve => { timer = setTimeout(resolve, SANDBOX_CHECK_ANSWER_MS); })]);
    clearTimeout(timer);
  }

  /**
   * Proves, in place, that nothing of this runner is left: every live job ends, every container this runner created is
   * removed and proved absent, and a second listing after the late-create window must be empty. Anything else keeps the
   * refusal. A create that lands even later was never started and its id was never read, so nothing can run in it.
   * It works only on containers with this runner's own id, and `proceed` stops it at every await once a drain begins.
   */
  private async recover(): Promise<void> {
    const proceed = () => { if (this.drained) throw new Error('The runner is shutting down.'); };
    await this.standbyStart;
    proceed();
    this.retireStandby();
    for (const name of [...this.idle.keys()]) this.recycleIdle(this.takeIdle(name)!);
    await Promise.allSettled([...this.recycling.values()]);
    proceed();
    // New work is refused while quarantined, so this set only shrinks. Its jobs end at their own deadlines.
    await Promise.all([...this.jobs.values()].map(job => job.settled));
    proceed();
    await this.readMachine(proceed);
    proceed();
    await this.removeLabelled(this.ownLabel, proceed);
    proceed();
    this.recoveryFailed = false;
    this.answerRecovery();
    for (let sweep = 0; sweep < MAX_SANDBOX_RECOVERY_SWEEPS; sweep++) {
      await this.lateCreateWindow();
      proceed();
      if (await this.removeLabelled(this.ownLabel, proceed) > 0) continue;
      proceed();
      // Docker may have come back as a different machine: without the image, or with less memory.
      const machine = await this.readMachine(proceed);
      proceed();
      // Returns this worker's own compute slots; a failure here keeps the quarantine.
      this.onRecovered?.();
      this.adoptMachine(machine);
      for (const job of [...this.jobs.values()]) if (job.created) this.jobs.delete(job.name);
      this.uncertainTasks.clear();
      // The pause was proved needless, so a later slow step waits the short time again.
      this.recoveryAttempts = 0;
      this.recoveryFailed = false;
      this.quarantined = false;
      this.replenishStandby(this.standbyGeneration);
      return;
    }
    throw new Error('Containers kept appearing during recovery.');
  }

  /** Waits out the late-create window; a drain ends it early. */
  private async lateCreateWindow(): Promise<void> {
    if (this.drained) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await new Promise<void>(resolve => {
      this.endRecoveryWait = resolve;
      timer = setTimeout(resolve, SANDBOX_LATE_CREATE_MS);
      timer.unref();
    });
    clearTimeout(timer);
    this.endRecoveryWait = null;
  }

  /** What this runner depends on: a Linux daemon with every limit it enforces, and the pinned image. */
  private async readMachine(proceed: () => void = () => undefined): Promise<{ image: string; cpus: unknown; memoryBytes: number }> {
    if (!(await stat(this.dockerSocket)).isSocket()) throw new GeneralImageRuntimeUnavailableError();
    proceed();
    const info = await this.command(['info', '--format', '{{json .}}']);
    proceed();
    const daemon: unknown = JSON.parse(info.stdout);
    if (!isRecord(daemon) || daemon.OSType !== 'linux' || daemon.MemoryLimit !== true || daemon.PidsLimit !== true || daemon.CpuCfsQuota !== true) throw new GeneralImageRuntimeUnavailableError();
    const image = (await this.command(['image', 'inspect', '--format', '{{.Id}}', this.image])).stdout.trim();
    if (!/^sha256:[a-f0-9]{64}$/.test(image)) throw new GeneralImageRuntimeUnavailableError();
    return { image, cpus: daemon.NCPU, memoryBytes: typeof daemon.MemTotal === 'number' ? daemon.MemTotal : 0 };
  }

  private adoptMachine(machine: { image: string; cpus: unknown; memoryBytes: number }): void {
    this.resolvedImage = machine.image;
    this.layerSourceCpus = this.requestedLayerSourceCpus ?? layerSourceCpuShare(machine.cpus, this.maxIdleContainers);
    this.daemonMemoryBytes = machine.memoryBytes;
    this.heavyMemoryBytes = machine.memoryBytes >= (this.maxConcurrentJobs + 1) * HEAVY_MEMORY_BYTES ? HEAVY_MEMORY_BYTES : GENERAL_IMAGE_DOCKER_LIMITS.memoryBytes;
  }

  /** Removes every container with this label, proving each gone, and returns how many there were. */
  private async removeLabelled(label: string, proceed: () => void = () => undefined): Promise<number> {
    const listed = await this.command(['ps', '--all', '--quiet', '--no-trunc', '--filter', `label=${label}`]);
    const ids = listed.stdout.trim().split(/\s+/).filter(Boolean);
    for (const id of ids) {
      proceed();
      if (!/^[a-f0-9]{64}$/.test(id)) throw new GeneralImageRuntimeUnavailableError();
      await this.remove(id, undefined, proceed);
    }
    return ids.length;
  }

  private async initialize(): Promise<void> {
    const since = this.standbyGeneration;
    // A runner used again after a drain may read the machine, but the namespace may be another engine's by now.
    const sweeps = !this.drained;
    const proceed = () => { if (sweeps && this.drained) throw new Error('The runner is shutting down.'); };
    const machine = await this.readMachine(proceed);
    proceed();
    if (sweeps) {
      // The one sweep that removes containers this runner did not create: a crashed engine's leftovers. It is safe only
      // here: the CLI holds its fixed listening port before initialization and until a drain has waited for the command in
      // flight, and this runner has started nothing.
      await this.removeLabelled(this.label, proceed);
      proceed();
      this.onReconciled?.();
    }
    this.adoptMachine(machine);
    // The first standby starts now, in the background, so the process's first task finds it (ADR 0264).
    this.replenishStandby(since);
  }

  idleStats(): Readonly<{ current: number; peak: number; max: number }> {
    return { current: this.idle.size, peak: this.peakIdle, max: this.maxIdleContainers };
  }

  /**
   * Whether a standby container is ready, and how many were started, leased, expired, dropped for a settings mismatch,
   * or passed over by a task's first frame that needed the heavy limit.
   */
  standbyStats(): Readonly<{ ready: boolean; started: number; leased: number; expired: number; mismatched: number; heavySkipped: number }> {
    return { ready: this.standby !== null, ...this.standbyCounts };
  }

  /** The settings a standby was created and verified with; a standby made under other settings is never leased. */
  private standbyKey(image: string, entrypoint: readonly string[], cpus: number): string {
    return JSON.stringify([image, cpus, entrypoint, this.label]);
  }

  /**
   * Starts one standby in the background when none is ready or starting. Failures only leave the next frame cold.
   * `since` is the standby generation the calling work read when it began; a drain since then (or now) refuses the start.
   */
  private replenishStandby(since: number): void {
    if (!this.standbyEnabled || since !== this.standbyGeneration || this.draining > 0 || this.standby || this.standbyStart || this.legacyImage || this.quarantined || !this.resolvedImage) return;
    const start = this.startStandby(since).catch(() => undefined).finally(() => {
      if (this.standbyStart === start) this.standbyStart = null;
    });
    this.standbyStart = start;
  }

  private async startStandby(generation: number): Promise<void> {
    const image = this.resolvedImage!;
    const limit = GENERAL_IMAGE_DOCKER_LIMITS.memoryBytes;
    const entrypoint = ['-u', '-c', FRAMED_ENTRYPOINT];
    const cpus = this.layerSourceCpus;
    let settle!: () => void;
    const settled = new Promise<void>(resolve => { settle = resolve; });
    const job: RunningJob = { taskId: '', name: `gimpshop-general-image-${randomBytes(16).toString('hex')}`,
      containerId: null, cancelled: false, created: true, cleanup: null, cleanupError: null, cleanupProcesses: 0, settled, settle };
    let channel = null as AttachedLayerSource['channel'] | null;
    let parked = false;
    try {
      let created: CommandResult;
      try {
        // A standby is not created for a request, so it carries no request id; every confinement flag is the cold one.
        created = await this.command(this.createArguments(job.name, image, limit, entrypoint, cpus, null));
      } catch (error) {
        if (!(error instanceof DockerCommandError && error.causeCode === 'exit')) this.quarantine('');
        throw error;
      }
      job.containerId = created.stdout.trim();
      if (!/^[a-f0-9]{64}$/.test(job.containerId)) { this.quarantine(job.taskId); throw new Error('Docker did not return a valid container identity.'); }
      await this.verifyContainer(job.containerId, image, limit, entrypoint, cpus);
      const child = this.spawn(this.dockerCommand, ['--host', `unix://${this.dockerSocket}`, 'start', '--attach', '--interactive', job.containerId]);
      const opened = openFramedChannel(child, () => { job.cancelled = true; opened.kill(); });
      channel = opened;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const greeting = await Promise.race([opened.next(), new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), CLI_TIMEOUT); })]).finally(() => clearTimeout(timer));
      if (greeting !== 'gimpshop-binary-v1' || opened.isClosed() || job.cancelled) throw new Error('The standby sandbox did not greet.');
      if (generation !== this.standbyGeneration || this.draining > 0 || this.quarantined || this.standby) throw new Error('The standby sandbox is no longer wanted.');
      const attached: AttachedLayerSource = { job, channel: opened, limit, frames: 0 };
      const expire = () => {
        const current = this.standby;
        if (current?.attached !== attached) return;
        this.standbyCounts.expired++;
        this.retireStandby();
      };
      const expiry = setTimeout(expire, LAYER_SOURCE_STANDBY_IDLE_MS);
      expiry.unref();
      opened.onLimit(expire);
      opened.onClose(expire);
      this.standby = { key: this.standbyKey(image, entrypoint, cpus), attached, expiry };
      this.standbyCounts.started++;
      parked = true;
    } finally {
      if (!parked) {
        const removal = this.closeLayerSource(job, channel ?? undefined).finally(() => { job.settle(); this.recycling.delete(job); });
        this.recycling.set(job, removal);
        await removal.catch(() => undefined);
      }
    }
  }

  /** Removes the ready standby, if any; drain and expiry wait on it through the recycling set. */
  private retireStandby(): void {
    const current = this.standby;
    if (!current) return;
    this.standby = null;
    clearTimeout(current.expiry);
    current.attached.channel.onClose(null);
    this.recycleIdle(current.attached);
  }

  /** Hands the never-used standby to a task's first frame when it was made with exactly the settings the frame needs. */
  private leaseStandby(taskId: string, key: string, limit: number): AttachedLayerSource | undefined {
    const current = this.standby;
    if (!current) return undefined;
    // A heavy-limit frame leaves the standard standby for the next ordinary task.
    if (current.key === key && current.attached.limit !== limit) return undefined;
    if (current.key !== key || current.attached.frames !== 0 || current.attached.job.taskId !== '' || current.attached.channel.isClosed()) {
      if (current.key !== key) this.standbyCounts.mismatched++;
      this.retireStandby();
      return undefined;
    }
    this.standby = null;
    clearTimeout(current.expiry);
    current.attached.channel.onClose(null);
    current.attached.job.taskId = taskId;
    this.standbyCounts.leased++;
    return current.attached;
  }

  /** CPUs given to trusted layer-source containers and how many warm containers passed the memory mark. */
  layerSourceStats(): Readonly<{ cpus: number; memoryRecycles: number }> {
    return { cpus: this.layerSourceCpus, memoryRecycles: this.memoryRecycles };
  }

  /** Takes the most recently parked container for a task and memory limit. */
  private leaseIdle(key: string): AttachedLayerSource | undefined {
    const name = [...this.idle].reverse().find(([, entry]) => entry.key === key)?.[0];
    return name === undefined ? undefined : this.takeIdle(name);
  }

  private takeIdle(name: string): AttachedLayerSource | undefined {
    const entry = this.idle.get(name);
    if (!entry) return undefined;
    this.idle.delete(name);
    clearTimeout(entry.expiry);
    entry.attached.channel.onClose(null);
    return entry.attached;
  }

  private recycleIdle(attached: AttachedLayerSource): void {
    const { job, channel } = attached;
    channel.onLimit(() => {});
    const done = this.closeLayerSource(job, channel).finally(() => {
      job.settle();
      this.recycling.delete(job);
    });
    this.recycling.set(job, done);
    void done.catch(() => undefined);
  }

  private parkIdle(attached: AttachedLayerSource): void {
    const { job, channel, limit } = attached;
    this.jobs.delete(job.name);
    // Sources of one task render in parallel, so a task may park several containers.
    // The pool is ordered by park time and the oldest container makes room.
    while (this.idle.size >= this.maxIdleContainers) {
      const oldest = this.idle.keys().next().value!;
      this.recycleIdle(this.takeIdle(oldest)!);
    }
    const expire = () => {
      const expired = this.takeIdle(job.name);
      if (expired) this.recycleIdle(expired);
    };
    const expiry = setTimeout(expire, this.idleMs);
    expiry.unref();
    this.idle.set(job.name, { key: `${job.taskId}:${limit}`, attached, expiry });
    this.peakIdle = Math.max(this.peakIdle, this.idle.size);
    channel.onLimit(expire);
    channel.onClose(expire);
  }

  private async closeLayerSource(job: RunningJob, channel?: AttachedLayerSource['channel']): Promise<number | null> {
    if (!channel) {
      await this.cleanup(job);
      return null;
    }
    const closed = channel.close();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const grace = new Promise<void>(resolve => { timeout = setTimeout(resolve, 500); });
    try {
      if (!job.cancelled) await Promise.race([closed, grace]);
    } finally {
      clearTimeout(timeout);
      if (!channel.isClosed()) channel.kill();
      await this.cleanup(job);
    }
    return await closed;
  }

  /** Leases a verified framed sandbox only for host-authored layer sources. */
  async withLayerSourceSession<T>(taskId: string, signal: AbortSignal, work: (run: RunExperiment) => Promise<T>): Promise<T> {
    if (this.legacyImage) return await work(this.experiment.bind(this));
    let job = null as RunningJob | null;
    let attached = null as AttachedLayerSource | null;
    let deadline: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;
    let cancelled = false;
    let canReuse = false;
    let ranFrame = false;
    let peakMemoryBytes: number | null = null;
    let exitCode: number | null = null;
    let cause: SandboxExit = 'runtime-unavailable';
    let dockerProcesses = 0;
    let stderrBytes = 0;
    let leaseStderrStart = 0;
    let wantStandby = false;
    // A session a drain overlapped (begun before it or while it ran) does not start a standby afterwards.
    const since = this.standbyGeneration;
    const revoke = () => {
      if (!job) return;
      job.cancelled = true;
      attached?.channel.kill();
      if (job.containerId) void this.cleanup(job).catch(() => undefined);
    };
    const onLimit = () => { cause = 'output-limit'; revoke(); };
    const arm = (ms: number) => {
      clearTimeout(deadline);
      deadline = setTimeout(() => { timedOut = true; revoke(); }, ms);
    };
    const checkActive = () => {
      signal.throwIfAborted();
      if (cancelled || job?.cancelled) throw new GeneralImageExperimentCancelledError();
      if (this.quarantined) throw new GeneralImageRuntimeUnavailableError();
    };
    const finishJob = (finished: RunningJob) => {
      if (!finished.cleanupError && !this.quarantined) this.jobs.delete(finished.name);
      finished.settle();
    };
    const recycle = async () => {
      const finished = job;
      if (!finished) return;
      const channel = attached?.channel;
      try {
        const code = await timeImageWorkerPhase('docker-cleanup', () => this.closeLayerSource(finished, channel));
        exitCode ??= code;
      } finally {
        dockerProcesses += finished.cleanupProcesses;
        stderrBytes += (channel?.stderrBytes() ?? 0) - leaseStderrStart;
        leaseStderrStart = 0;
        if (finished.cleanupError) cause = 'cleanup-uncertain';
        else if (finished.cancelled && !timedOut && cause !== 'output-limit') cause = 'cancelled';
        cancelled ||= finished.cancelled;
        finishJob(finished);
        job = null;
        attached = null;
      }
    };
    const attach = async (limit: number) => {
      if (this.jobs.size >= this.maxConcurrentJobs) throw new GeneralImageRuntimeUnavailableError();
      const image = this.resolvedImage!;
      const entrypoint = ['-u', '-c', FRAMED_ENTRYPOINT];
      const cpus = this.layerSourceCpus;
      const parkedWarm = this.leaseIdle(`${taskId}:${limit}`);
      const standard = limit === GENERAL_IMAGE_DOCKER_LIMITS.memoryBytes;
      if (!parkedWarm && !standard && (this.standby || this.standbyStart)) this.standbyCounts.heavySkipped++;
      const starting = this.standbyStart;
      if (!parkedWarm && standard && !this.standby && starting) {
        // A standby already starting is bounded by its command deadlines and greeting race; waiting beats a second cold create.
        let onAbort: (() => void) | undefined;
        const aborted = new Promise<void>(resolve => { onAbort = resolve; signal.addEventListener('abort', onAbort, { once: true }); });
        await Promise.race([starting, aborted]).finally(() => signal.removeEventListener('abort', onAbort!));
        checkActive();
        // Other first frames may have taken job slots during the wait; the cap is checked again before leasing or creating.
        if (this.jobs.size >= this.maxConcurrentJobs) throw new GeneralImageRuntimeUnavailableError();
      }
      const standby = parkedWarm ? undefined : this.leaseStandby(taskId, this.standbyKey(image, entrypoint, cpus), limit);
      const warm = parkedWarm ?? standby;
      // The replacement starts when this session ends, so its setup does not compete with this task's frames.
      if (standby) wantStandby = true;
      if (warm) {
        job = warm.job;
        attached = warm;
        leaseStderrStart = warm.channel.stderrBytes();
        this.jobs.set(job.name, job);
        warm.channel.onLimit(onLimit);
        return { lease: warm, greeting: 'gimpshop-binary-v1' };
      }
      const trial = this.addJob(taskId);
      job = trial;
      trial.created = true;
      try {
        dockerProcesses++;
        const created = await timeImageWorkerPhase('docker-create', () => this.command(this.createArguments(trial.name, image, limit, entrypoint, cpus)));
        trial.containerId = created.stdout.trim();
        if (!/^[a-f0-9]{64}$/.test(trial.containerId)) throw new Error('Docker did not return a valid container identity.');
      } catch (error) {
        if (!(error instanceof DockerCommandError && error.causeCode === 'exit')) this.quarantine(taskId);
        throw new GeneralImageRuntimeUnavailableError();
      }
      checkActive();
      dockerProcesses++;
      await this.verifyContainer(trial.containerId, image, limit, entrypoint, cpus);
      checkActive();
      dockerProcesses++;
      const child = this.spawn(this.dockerCommand, ['--host', `unix://${this.dockerSocket}`, 'start', '--attach', '--interactive', trial.containerId]);
      const lease = { job: trial, channel: openFramedChannel(child, onLimit), limit, frames: 0 };
      attached = lease;
      arm(CLI_TIMEOUT);
      const greeting = await attached.channel.next();
      clearTimeout(deadline);
      if (greeting === 'gimpshop-binary-v1' && limit === GENERAL_IMAGE_DOCKER_LIMITS.memoryBytes) wantStandby = true;
      return { lease, greeting };
    };
    const run: RunExperiment = async (value, requestSignal) => {
      const request = parseGeneralImageExperimentRequest(value);
      if (!request || request.taskId !== taskId || requestSignal !== signal || request.method || signal.aborted) {
        throw new GeneralImageRuntimeUnavailableError();
      }
      const prepared = prepareGeneralImageProgram(request.program);
      if (!prepared) return { kind: 'refused', diagnostic: { stage: 'compile', code: 'resource-limit', exceptionClass: null, programLine: null } };
      if (!(await this.available())) throw new GeneralImageRuntimeUnavailableError();
      checkActive();
      const pixels = request.assets.reduce((sum, asset) => sum + asset.width * asset.height, 0);
      const limit = pixels >= 2_097_152 || request.program.includes('inpaint_local_region')
        ? this.heavyMemoryBytes : GENERAL_IMAGE_DOCKER_LIMITS.memoryBytes;
      if (attached && (attached.limit !== limit || !canReuse || attached.channel.isClosed())) {
        await recycle();
        checkActive();
      }
      if (!attached) {
        const { lease, greeting } = await attach(limit);
        if (timedOut) {
          cause = 'deadline';
          return { kind: 'refused', diagnostic: { stage: 'runtime', code: 'deadline', exceptionClass: null, programLine: null } };
        }
        checkActive();
        if (greeting === 'gimpshop-legacy') {
          cause = 'legacy-transport';
          this.legacyImage = true;
          await this.cleanup(lease.job);
          finishJob(lease.job);
          dockerProcesses += lease.job.cleanupProcesses;
          job = null;
          await lease.channel.close();
          stderrBytes += lease.channel.stderrBytes();
          attached = null;
          return await this.experiment(request, signal);
        }
        if (greeting !== 'gimpshop-binary-v1' || lease.channel.isClosed()) {
          throw new GeneralImageRuntimeUnavailableError();
        }
        attached = lease;
      }
      const lease = attached;
      // The service limits the entire fill. A worker-owned tile gets the local compute
      // allowance even when a shared host makes the model slower than a planner experiment.
      arm(LAYER_SOURCE_FRAME_TIMEOUT);
      canReuse = false;
      ranFrame = true;
      lease.frames++;
      try {
        const line = await timeImageWorkerPhase('docker-execute', async () => {
          await lease.channel.send(frameExperiment(request, prepared.program));
          return await lease.channel.next();
        });
        if (timedOut) throw new GeneralImageRuntimeUnavailableError();
        checkActive();
        if (line === undefined) {
          exitCode = await lease.channel.exit();
          throw new GeneralImageRuntimeUnavailableError();
        }
        const record: unknown = JSON.parse(line);
        const parsed = isRecord(record) ? parseGeneralImageExperimentOutcome(record.outcome) : null;
        if (!parsed || (parsed.kind === 'candidate' && parsed.frame)) throw new GeneralImageRuntimeUnavailableError();
        const framePeak = isRecord(record) && typeof record.peakMemoryBytes === 'number' && Number.isSafeInteger(record.peakMemoryBytes)
          && record.peakMemoryBytes >= 0 ? record.peakMemoryBytes : null;
        if (framePeak !== null) peakMemoryBytes = Math.max(peakMemoryBytes ?? 0, framePeak);
        cause = parsed.kind !== 'refused' ? 'ok'
          : parsed.diagnostic.exceptionClass === 'MemoryError' ? 'python-memory-error' : 'program-error';
        canReuse = parsed.kind !== 'refused' || (cause === 'program-error' && parsed.diagnostic.stage !== 'runtime'
          && parsed.diagnostic.code !== 'resource-limit' && parsed.diagnostic.code !== 'deadline');
        // The cgroup peak only grows, so a container near its limit would refuse the next large frame.
        if (canReuse && framePeak !== null && framePeak > lease.limit * LAYER_SOURCE_RECYCLE_MEMORY_SHARE) {
          canReuse = false;
          this.memoryRecycles++;
        }
        return parsed.kind === 'refused' && prepared.lineOffset !== 0 ? {
          ...parsed, diagnostic: { ...parsed.diagnostic, programLine: programLineWithoutPrelude(parsed.diagnostic.programLine, prepared.lineOffset) },
        } : parsed;
      } catch (error) {
        if (signal.aborted) { cause = 'cancelled'; signal.throwIfAborted(); }
        if (timedOut) {
          cause = 'deadline';
          return { kind: 'refused', diagnostic: { stage: 'execute', code: 'deadline', exceptionClass: null, programLine: null } };
        }
        if (error instanceof DockerCommandError && error.causeCode === 'output-limit') cause = 'output-limit';
        else if (lease.job.containerId && !lease.job.cancelled) {
          cause = 'runtime-unavailable';
          dockerProcesses++;
          const state = await this.containerExit(lease.job.containerId);
          if (state?.oom) {
            cause = 'oom-killed';
            exitCode = state.code;
            return { kind: 'refused', diagnostic: { stage: 'runtime', code: 'resource-limit', exceptionClass: 'MemoryError', programLine: null } };
          }
        }
        throw new GeneralImageRuntimeUnavailableError();
      } finally {
        clearTimeout(deadline);
        if (lease.frames >= MAX_LAYER_SOURCE_FRAMES) {
          await recycle();
        }
      }
    };
    signal.addEventListener('abort', revoke, { once: true });
    let completed = false;
    try {
      const result = await work((request, requestSignal) => this.legacyImage ? this.experiment(request, requestSignal) : run(request, requestSignal));
      completed = true;
      return result;
    } finally {
      clearTimeout(deadline);
      if (signal.aborted) cause = 'cancelled';
      try {
        if (completed && canReuse && attached && !signal.aborted && !attached.job.cancelled
            && !this.quarantined && !attached.channel.isClosed()) this.parkIdle(attached);
        else await recycle();
      } finally {
        signal.removeEventListener('abort', revoke);
        if (wantStandby) this.replenishStandby(since);
        if (ranFrame || dockerProcesses > 0) recordWorkerSandbox({ cause, exitCode, peakMemoryBytes,
          stderrBytes: stderrBytes + ((attached?.channel.stderrBytes() ?? 0) - leaseStderrStart), dockerProcesses });
      }
    }
  }

  private addJob(taskId: string): RunningJob {
    let settle!: () => void;
    const settled = new Promise<void>(resolve => { settle = resolve; });
    const job: RunningJob = { taskId, name: `gimpshop-general-image-${randomBytes(16).toString('hex')}`,
      containerId: null, cancelled: false, created: false, cleanup: null, cleanupError: null, cleanupProcesses: 0, settled, settle };
    this.jobs.set(job.name, job);
    return job;
  }
  /**
   * The heavy limit for a large frame's program. A Docker machine too small to give every job that much admits one such
   * program at a time, and only while all containers' limits still fit; otherwise the program gets the standard limit.
   */
  private programMemory(request: GeneralImageExperimentRequest): number {
    const standard = GENERAL_IMAGE_DOCKER_LIMITS.memoryBytes;
    if (!request.assets.some(asset => asset.width * asset.height >= LARGE_PROGRAM_PIXELS)) return standard;
    if (this.heavyMemoryBytes === HEAVY_MEMORY_BYTES) return HEAVY_MEMORY_BYTES;
    // This job is already listed, so it is taken out of the count of the others.
    const others = this.jobs.size - 1 + this.idle.size + this.recycling.size + Number(this.standby !== null || this.standbyStart !== null);
    const fits = others * standard + HEAVY_MEMORY_BYTES <= this.daemonMemoryBytes - DAEMON_RESERVE_BYTES;
    return fits && !this.largeProgramRunning ? HEAVY_MEMORY_BYTES : standard;
  }
  async experiment(value: GeneralImageExperimentRequest, signal: AbortSignal): Promise<GeneralImageExperimentOutcome> {
    const request = parseGeneralImageExperimentRequest(value);
    if (!request || !await validMethodExecution(request) || this.jobs.size >= this.maxConcurrentJobs || signal.aborted) throw new GeneralImageRuntimeUnavailableError();
    const job = this.addJob(request.taskId);
    const revoke = () => {
      job.cancelled = true;
      if (job.containerId) void this.cleanup(job).catch(() => undefined);
    };
    signal.addEventListener('abort', revoke, { once: true });
    let timedOut = false;
    let cause: SandboxExit = 'runtime-unavailable';
    let exitCode: number | null = null;
    let peakMemoryBytes: number | null = null;
    let stderrBytes = 0;
    let dockerProcesses = 0;
    let largeProgram = false;
    const deadline = setTimeout(() => { timedOut = true; revoke(); }, GENERAL_IMAGE_LIMITS.experimentTimeoutMs);
    const active = (): GeneralImageExperimentOutcome | null => {
      if (!job.cancelled) return null;
      cause = timedOut ? 'deadline' : 'cancelled';
      if (timedOut) return { kind: 'refused', diagnostic: { stage: 'execute', code: 'deadline', exceptionClass: null, programLine: null } };
      throw new GeneralImageExperimentCancelledError();
    };
    try {
      if (!(await this.available())) return { kind: 'refused', diagnostic: { stage: 'runtime', code: 'runtime-unavailable', exceptionClass: null, programLine: null } };
      const unavailable = active(); if (unavailable) return unavailable;
      const prepared = prepareGeneralImageProgram(request.program);
      if (!prepared) return { kind: 'refused', diagnostic: { stage: 'compile', code: 'resource-limit', exceptionClass: null, programLine: null } };
      const image = this.resolvedImage!;
      const memoryBytes = this.programMemory(request);
      largeProgram = memoryBytes > GENERAL_IMAGE_DOCKER_LIMITS.memoryBytes;
      if (largeProgram) this.largeProgramRunning = true;
      job.created = true;
      let created: CommandResult;
      try {
        dockerProcesses++;
        created = await timeImageWorkerPhase('docker-create', () => this.command(this.createArguments(job.name, image, memoryBytes)));
      } catch (error) {
        // An explicit CLI error can recover once the name is confirmed absent. An interrupted
        // create could still execute at the daemon after that check, so it retains quarantine.
        if (!(error instanceof DockerCommandError && error.causeCode === 'exit')) this.quarantine(job.taskId);
        return { kind: 'refused', diagnostic: { stage: 'runtime', code: 'runtime-unavailable', exceptionClass: 'other', programLine: null } };
      }
      job.containerId = created.stdout.trim();
      if (!/^[a-f0-9]{64}$/.test(job.containerId)) { this.quarantine(job.taskId); throw new Error('Docker did not return a valid container identity.'); }
      const createdCancelled = active(); if (createdCancelled) return createdCancelled;
      dockerProcesses++;
      await this.verifyContainer(job.containerId, image, memoryBytes);
      const verifiedCancelled = active(); if (verifiedCancelled) return verifiedCancelled;
      let result: CommandResult;
      try {
        dockerProcesses++;
        result = await timeImageWorkerPhase('docker-execute', () => this.command(['start', '--attach', '--interactive', job.containerId!], {
          input: JSON.stringify({
            program: prepared.program,
            assets: request.assets,
            ...(request.method ? { methodContext: methodContext(request) } : {}),
            openFindingBoxes: request.openFindingBoxes ?? [],
            ...(request.verifiedCleanBoxes?.length ? { verifiedCleanBoxes: request.verifiedCleanBoxes } : {}),
          }),
          timeout: GENERAL_IMAGE_LIMITS.experimentTimeoutMs,
          maximum: GENERAL_IMAGE_DOCKER_LIMITS.outputBytes,
          allowFailure: true,
          onLimit: revoke,
        }));
      } catch (error) {
        cause = error instanceof DockerCommandError && error.causeCode === 'output-limit' ? 'output-limit'
          : timedOut || error instanceof DockerCommandError && error.causeCode === 'deadline' ? 'deadline' : 'runtime-unavailable';
        return { kind: 'refused', diagnostic: { stage: 'runtime', code: 'resource-limit', exceptionClass: null, programLine: null } };
      }
      exitCode = result.code;
      peakMemoryBytes = result.peakMemoryBytes;
      stderrBytes = result.stderrBytes;
      const finishedCancelled = active(); if (finishedCancelled) return finishedCancelled;
      let parsed: GeneralImageExperimentOutcome | null = null;
      try { parsed = parseGeneralImageExperimentOutcome(JSON.parse(result.stdout) as unknown); } catch { /* A nonzero worker can still emit a valid closed refusal. */ }
      if (result.code === 137) {
        dockerProcesses++;
        const state = await this.containerExit(job.containerId);
        const cancelled = active(); if (cancelled) return cancelled;
        exitCode = state?.code ?? exitCode;
        if (state?.oom) cause = 'oom-killed';
        return { kind: 'refused', diagnostic: { stage: 'runtime', code: 'resource-limit', exceptionClass: state?.oom ? 'MemoryError' : null, programLine: null } };
      }
      if (parsed?.kind === 'refused') {
        cause = parsed.diagnostic.exceptionClass === 'MemoryError' ? 'python-memory-error' : 'program-error';
        return prepared.lineOffset === 0 ? parsed : { ...parsed, diagnostic: { ...parsed.diagnostic, programLine: programLineWithoutPrelude(parsed.diagnostic.programLine, prepared.lineOffset) } };
      }
      if (result.code !== null && result.code > 128) {
        cause = 'program-error';
        return { kind: 'refused', diagnostic: { stage: 'execute', code: 'program-error', exceptionClass: 'other', programLine: null } };
      }
      if (result.code !== 0) return { kind: 'refused', diagnostic: { stage: 'runtime', code: 'runtime-unavailable', exceptionClass: null, programLine: null } };
      if (!parsed || (parsed.kind === 'candidate' && parsed.frame)) {
        process.stderr.write('experiment-outcome: failed to parse worker JSON outcome; refusing with invalid-result.\n');
        return { kind: 'refused', diagnostic: { stage: 'result', code: 'invalid-result', exceptionClass: null, programLine: null } };
      }
      cause = 'ok';
      return parsed;
    } finally {
      clearTimeout(deadline); signal.removeEventListener('abort', revoke);
      try { await timeImageWorkerPhase('docker-cleanup', () => this.cleanup(job)); }
      finally {
        if (largeProgram) this.largeProgramRunning = false;
        recordWorkerSandbox({ cause: job.cleanupError ? 'cleanup-uncertain' : cause, exitCode, peakMemoryBytes, stderrBytes,
          dockerProcesses: dockerProcesses + job.cleanupProcesses });
        // While quarantined a job that may have a container stays listed for recovery; one that never made any does not.
        if (!job.cleanupError && (!this.quarantined || !job.created)) this.jobs.delete(job.name);
        job.settle();
      }
    }
  }
  async releaseTask(taskId: string): Promise<void> {
    for (const [name, { attached }] of [...this.idle]) {
      if (attached.job.taskId === taskId) this.recycleIdle(this.takeIdle(name)!);
    }
    const pending = [...this.recycling].filter(([job]) => job.taskId === taskId).map(([, done]) => done);
    const results = await Promise.allSettled(pending);
    if (results.some(result => result.status === 'rejected') || this.uncertainTasks.has(taskId)) {
      throw new WorkerComputeCleanupUncertainError('Container cleanup is uncertain; the sandbox stays off until it is proved.');
    }
  }
  async cancel(taskId: string): Promise<void> {
    const matching = [...this.jobs.values()].filter(job => job.taskId === taskId);
    for (const job of matching) {
      job.cancelled = true;
      if (job.containerId) void this.cleanup(job).catch(() => undefined);
    }
    const results = await Promise.allSettled([...matching.map(job => job.settled), this.releaseTask(taskId)]);
    if (results.some(result => result.status === 'rejected') || matching.some(job => job.cleanupError !== null) || this.uncertainTasks.has(taskId)) {
      throw new WorkerComputeCleanupUncertainError('Container cleanup is uncertain; the sandbox stays off until it is proved.');
    }
  }
  async drain(): Promise<void> {
    this.drained = true;
    this.standbyGeneration++;
    this.draining++;
    if (this.recoveryTimer) clearTimeout(this.recoveryTimer);
    this.recoveryTimer = null;
    this.endRecoveryWait?.();
    try {
      await this.standbyStart;
      this.retireStandby();
      const taskIds = new Set([
        ...[...this.jobs.values()].map(job => job.taskId),
        ...[...this.idle.values()].map(({ attached }) => attached.job.taskId),
        ...[...this.recycling.keys()].map(job => job.taskId),
      ]);
      const results = await Promise.allSettled([...taskIds].map(id => this.cancel(id)));
      await this.recovery;
      // The caller frees the port next, so a start-up command already sent must have ended; the rest are not sent.
      await this.initialization?.catch(() => undefined);
      if (results.some(result => result.status === 'rejected') || this.quarantined) throw new Error('Container cleanup requires reconciliation.');
    } finally {
      this.draining--;
      this.standbyGeneration++;
    }
  }
  private cleanup(job: RunningJob): Promise<void> {
    if (job.cleanup) return job.cleanup;
    if (!job.created) return Promise.resolve();
    const identity = job.containerId && /^[a-f0-9]{64}$/.test(job.containerId) ? job.containerId : job.name;
    job.cleanup = this.remove(identity, job).catch((error: unknown) => {
      this.quarantine(job.taskId);
      job.cleanupError = new WorkerComputeCleanupUncertainError(error instanceof Error ? error.message : 'Container cleanup failed.');
      throw job.cleanupError;
    });
    return job.cleanup;
  }
  private async remove(identity: string, job?: RunningJob, proceed: () => void = () => undefined): Promise<void> {
    const filter = /^[a-f0-9]{64}$/.test(identity) ? `id=${identity}` : `name=^/${identity}$`;
    for (let attempt = 0; attempt < 2; attempt++) {
      proceed();
      if (job) job.cleanupProcesses++;
      await this.command(['rm', '--force', identity], { allowFailure: true }).catch(() => {
        // The daemon can finish removal after its CLI times out. Only the independent
        // absence check has authority to return the compute permit.
      });
      proceed();
      if (job) job.cleanupProcesses++;
      try {
        const remaining = await this.command(['ps', '--all', '--quiet', '--no-trunc', '--filter', filter]);
        if (!remaining.stdout.trim()) return;
      } catch (error) {
        if (attempt === 1) throw error;
      }
    }
    throw new Error('The container remained after removal.');
  }
  private createArguments(name: string, image: string, memoryBytes = GENERAL_IMAGE_DOCKER_LIMITS.memoryBytes, entrypoint: readonly string[] = [BOOTSTRAP], cpus: number = GENERAL_IMAGE_DOCKER_LIMITS.cpuCount, requestId: string | null | undefined = currentWorkerRequestId()): readonly string[] {
    const threads = String(cpus);
    return ['create', '--name', name, '--pull', 'never', '--label', this.label, '--label', this.ownLabel, '--network', 'none', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--security-opt', 'seccomp=builtin', '--pids-limit', String(GENERAL_IMAGE_DOCKER_LIMITS.pids), '--memory', String(memoryBytes), '--memory-swap', String(memoryBytes), '--cpus', String(cpus), '--user', '65534:65534', '--tmpfs', `/tmp:rw,noexec,nosuid,size=${GENERAL_IMAGE_DOCKER_LIMITS.scratchBytes}`, '--ulimit', 'nofile=64:64', '--ulimit', 'fsize=67108864:67108864', '--env', `OPENBLAS_NUM_THREADS=${threads}`, '--env', `OMP_NUM_THREADS=${threads}`, '--env', `MKL_NUM_THREADS=${threads}`, '--env', `NUMEXPR_NUM_THREADS=${threads}`, ...(requestId ? ['--env', `GIMPSHOP_REQUEST_ID=${requestId}`] : []), '--entrypoint', 'python', '--interactive', image, ...entrypoint];
  }
  private async containerExit(id: string): Promise<{ oom: boolean; code: number } | null> {
    try {
      const { stdout } = await this.command(['container', 'inspect', '--format', '{{json .State}}', id]);
      const state: unknown = JSON.parse(stdout);
      return isRecord(state) && typeof state.OOMKilled === 'boolean' && typeof state.ExitCode === 'number'
        ? { oom: state.OOMKilled, code: state.ExitCode } : null;
    } catch { return null; }
  }
  private async verifyContainer(id: string, image: string, memoryBytes = GENERAL_IMAGE_DOCKER_LIMITS.memoryBytes, entrypoint: readonly string[] = [BOOTSTRAP], cpus: number = GENERAL_IMAGE_DOCKER_LIMITS.cpuCount): Promise<void> {
    const value: unknown = JSON.parse((await this.command(['container', 'inspect', id])).stdout);
    const entry: unknown = Array.isArray(value) ? value[0] : null;
    if (!isRecord(entry) || !isRecord(entry.Config) || !isRecord(entry.HostConfig) || !isRecord(entry.NetworkSettings)) throw new Error('Invalid container configuration.');
    const config = entry.Config; const host = entry.HostConfig; const networks = entry.NetworkSettings.Networks;
    const exact = (v: unknown, wanted: unknown) => JSON.stringify(v) === JSON.stringify(wanted);
    if (entry.Image !== image || config.User !== '65534:65534' || !exact(config.Entrypoint, ['python']) || !exact(config.Cmd, entrypoint)
      || host.NetworkMode !== 'none' || host.ReadonlyRootfs !== true || host.PidsLimit !== GENERAL_IMAGE_DOCKER_LIMITS.pids
      || host.Memory !== memoryBytes || host.MemorySwap !== memoryBytes || host.NanoCpus !== cpus * 1_000_000_000
      || host.Privileged !== false || !exact(host.CapDrop, ['ALL']) || !empty(host.CapAdd) || !empty(host.Binds) || !empty(host.Devices) || !empty(host.DeviceRequests)
      || !empty(host.PortBindings) || !empty(host.VolumesFrom) || !empty(host.Links) || !empty(entry.Mounts)
      || (host.PidMode !== '' && host.PidMode !== 'private') || (host.IpcMode !== 'private' && host.IpcMode !== '') || host.UTSMode !== ''
      || !isRecord(host.Tmpfs) || Object.keys(host.Tmpfs).length !== 1 || host.Tmpfs['/tmp'] !== `rw,noexec,nosuid,size=${GENERAL_IMAGE_DOCKER_LIMITS.scratchBytes}`
      || !Array.isArray(host.SecurityOpt) || !host.SecurityOpt.includes('no-new-privileges') || !host.SecurityOpt.includes('seccomp=builtin')
      || !isRecord(networks) || Object.keys(networks).some(key => key !== 'none')) throw new Error('Docker confinement verification failed.');
  }
  private command(args: readonly string[], options: Readonly<{ input?: string; timeout?: number; maximum?: number; allowFailure?: boolean; onLimit?: () => void }> = {}): Promise<CommandResult> {
    const child = this.spawn(this.dockerCommand, ['--host', `unix://${this.dockerSocket}`, ...args]);
    const maximum = options.maximum ?? 1024 * 1024;
    return new Promise((resolve, reject) => {
      let settled = false; let size = 0; let stderrBytes = 0; const output: Buffer[] = [];
      let stderrTail = Buffer.alloc(0);
      const finish = (error: Error | null, code: number | null = null) => {
        if (settled) return; settled = true; clearTimeout(timer);
        if (error) reject(error);
        else {
          const peak = /(?:^|\n)gimpshop-memory-peak ([0-9]{1,12})\r?\n$/.exec(stderrTail.toString('ascii'));
          resolve({ stdout: Buffer.concat(output).toString('utf8'), code, stderrBytes, peakMemoryBytes: peak ? Number(peak[1]) : null });
        }
      };
      const limit = (reason: 'deadline' | 'output-limit', message: string) => {
        options.onLimit?.(); child.kill('SIGKILL'); finish(new DockerCommandError(reason, message));
      };
      const timer = setTimeout(() => limit('deadline', 'The Docker command deadline was reached.'), options.timeout ?? CLI_TIMEOUT);
      const receive = (chunk: Buffer, retain: boolean) => {
        size += chunk.length;
        if (size > maximum) limit('output-limit', 'The Docker output limit was reached.');
        else if (retain && !settled) output.push(chunk);
        else if (!retain) {
          stderrBytes += chunk.length;
          stderrTail = Buffer.concat([stderrTail, chunk.subarray(-4096)]).subarray(-4096);
        }
      };
      child.stdout.on('data', (chunk: Buffer) => receive(chunk, true));
      child.stderr.on('data', (chunk: Buffer) => receive(chunk, false));
      child.once('error', error => finish(error));
      child.stdin.on('error', () => { /* Early container exit can close stdin before the bounded request is written. */ });
      child.once('close', code => finish(code !== 0 && !options.allowFailure ? code === null
        ? new Error('The isolated Docker command exited without a status.')
        : new DockerCommandError('exit', 'The isolated Docker command failed.') : null, code));
      child.stdin.end(options.input);
    });
  }
}
