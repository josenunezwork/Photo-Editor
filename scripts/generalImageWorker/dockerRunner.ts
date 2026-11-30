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
import { parseGeneralImageExperimentOutcome, parseGeneralImageExperimentRequest } from '@/lib/automation/generalImage/protocol';
import { GENERAL_IMAGE_LIMITS, type GeneralImageExperimentOutcome, type GeneralImageExperimentRequest } from '@/lib/automation/generalImage/types';

export const GENERAL_IMAGE_DOCKER_IMAGE = 'gimpshop/general-image-worker:1' as const;
export const GENERAL_IMAGE_DOCKER_SOCKET = '/var/run/docker.sock' as const;
export const GENERAL_IMAGE_DOCKER_LIMITS = Object.freeze({ cpuCount: 1, memoryBytes: 512 * 1024 * 1024, outputBytes: 24 * 1024 * 1024, pids: 32, scratchBytes: 64 * 1024 * 1024 });
const LABEL_KEY = 'gimpshop.general-image-worker';
const CLI_TIMEOUT = 10_000;
const LAYER_SOURCE_FRAME_TIMEOUT = 90_000;
const BOOTSTRAP = '/opt/gimpshop/bootstrap.py';
// Locate the feature inside the pinned image so already-installed images can keep serving.
const FRAMED_ENTRYPOINT = [
  'import sys',
  'sys.path.insert(0, "/opt/gimpshop")',
  'import bootstrap',
  'run = getattr(bootstrap, "run_framed", None)',
  'run() if run is not None else print("gimpshop-legacy", flush=True)',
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

function openFramedChannel(child: ChildProcessWithoutNullStreams, onLimit: () => void) {
  let size = 0;
  let exceeded = false;
  let stderrBytes = 0;
  let exitCode: number | null = null;
  child.stdout.on('data', (chunk: Buffer) => {
    const newline = chunk.lastIndexOf(10);
    if (size + (newline < 0 ? chunk.length : newline) > GENERAL_IMAGE_DOCKER_LIMITS.outputBytes) {
      exceeded = true;
      onLimit();
    }
    size = newline < 0 ? size + chunk.length : chunk.length - newline - 1;
  });
  child.stderr.on('data', (chunk: Buffer) => {
    stderrBytes += chunk.length;
    if (stderrBytes > GENERAL_IMAGE_DOCKER_LIMITS.outputBytes) {
      exceeded = true;
      onLimit();
    }
  });
  child.stdin.on('error', () => {});
  const closed = new Promise<void>(resolve => {
    child.once('error', () => resolve());
    child.once('close', code => { exitCode = code; resolve(); });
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
  readonly onReconciled?: () => void;
}
export class GeneralImageRuntimeUnavailableError extends Error { constructor() { super('The isolated image-compute runtime is unavailable.'); this.name = 'GeneralImageRuntimeUnavailableError'; } }
export class GeneralImageExperimentCancelledError extends Error { constructor() { super('The image experiment was cancelled.'); this.name = 'GeneralImageExperimentCancelledError'; } }
interface RunningJob {
  readonly taskId: string;
  readonly name: string; containerId: string | null; cancelled: boolean; created: boolean;
  cleanup: Promise<void> | null; readonly settled: Promise<void>; settle(): void;
  cleanupError: Error | null;
  cleanupProcesses: number;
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
export const IMAGE_SANDBOX_MEMORY_MESSAGE = 'The local image worker ran out of memory. Try selecting a smaller area or editing the photo in sections.';
const empty = (value: unknown): boolean => value === null || value === undefined || (Array.isArray(value) && value.length === 0) || (isRecord(value) && Object.keys(value).length === 0);

/** The trusted supervisor owns container lifetime; generated code only sees bounded stdin and stdout. */
export class GeneralImageDockerRunner {
  private readonly dockerCommand: string;
  private readonly dockerSocket: string;
  private readonly image: string;
  private readonly spawn: GeneralImageSpawn;
  private readonly jobs = new Map<string, RunningJob>();
  private initialization: Promise<void> | null = null;
  private resolvedImage: string | null = null;
  private quarantined = false;
  private legacyImage = false;
  private heavyMemoryBytes = GENERAL_IMAGE_DOCKER_LIMITS.memoryBytes;
  private readonly pythonToolQualification: GeneralImagePythonToolQualification | null;
  private readonly label: string;
  private readonly maxConcurrentJobs: number;
  private readonly onReconciled: (() => void) | undefined;
  constructor(options: GeneralImageDockerRunnerOptions = {}) {
    const namespace = options.namespace ?? '1';
    if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(namespace)) throw new TypeError('Invalid container namespace.');
    this.label = `${LABEL_KEY}=${namespace}`;
    const maxConcurrentJobs = options.maxConcurrentJobs ?? 3;
    if (!Number.isSafeInteger(maxConcurrentJobs) || maxConcurrentJobs < 1 || maxConcurrentJobs > MAX_WORKER_COMPUTE_SLOTS) {
      throw new RangeError('Invalid concurrent container limit.');
    }
    this.maxConcurrentJobs = maxConcurrentJobs;
    this.onReconciled = options.onReconciled;
    this.pythonToolQualification = options.pythonToolQualification === undefined ? null : parseGeneralImagePythonToolQualification(options.pythonToolQualification);
    if (options.pythonToolQualification !== undefined && !this.pythonToolQualification) throw new TypeError('Invalid Python tool qualification.');
    this.dockerCommand = options.dockerCommand ?? 'docker';
    this.dockerSocket = options.dockerSocket ?? GENERAL_IMAGE_DOCKER_SOCKET;
    if (!this.dockerSocket.startsWith('/') || this.dockerSocket.includes('\0')) throw new GeneralImageRuntimeUnavailableError();
    this.image = options.image ?? GENERAL_IMAGE_DOCKER_IMAGE;
    this.spawn = options.spawn ?? ((command, args) => nodeSpawn(command, [...args], { stdio: 'pipe', env: { PATH: process.env.PATH, HOME: process.env.HOME, DOCKER_CONFIG: '/dev/null', LANG: 'C' } }));
  }
  async available(): Promise<boolean> {
    if (this.quarantined) return false;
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
  private async initialize(): Promise<void> {
    if (!(await stat(this.dockerSocket)).isSocket()) throw new GeneralImageRuntimeUnavailableError();
    const info = await this.command(['info', '--format', '{{json .}}']);
    const daemon: unknown = JSON.parse(info.stdout);
    if (!isRecord(daemon) || daemon.OSType !== 'linux' || daemon.MemoryLimit !== true || daemon.PidsLimit !== true || daemon.CpuCfsQuota !== true) throw new GeneralImageRuntimeUnavailableError();
    const image = (await this.command(['image', 'inspect', '--format', '{{.Id}}', this.image])).stdout.trim();
    if (!/^sha256:[a-f0-9]{64}$/.test(image)) throw new GeneralImageRuntimeUnavailableError();
    // The CLI claims its fixed listening port before initialization; only this worker namespace is reconciled.
    const orphans = await this.command(['ps', '--all', '--quiet', '--no-trunc', '--filter', `label=${this.label}`]);
    for (const id of orphans.stdout.trim().split(/\s+/).filter(Boolean)) {
      if (!/^[a-f0-9]{64}$/.test(id)) throw new GeneralImageRuntimeUnavailableError();
      await this.remove(id);
    }
    this.onReconciled?.();
    this.resolvedImage = image;
    const heavyBytes = 1024 * 1024 * 1024;
    if (typeof daemon.MemTotal === 'number' && daemon.MemTotal >= (this.maxConcurrentJobs + 1) * heavyBytes) {
      this.heavyMemoryBytes = heavyBytes;
    }
  }

  /** Reuses only trusted layer-source programs, with one container per HTTP request. */
  async withLayerSourceSession<T>(taskId: string, signal: AbortSignal, work: (run: RunExperiment) => Promise<T>): Promise<T> {
    if (this.legacyImage) return await work(this.experiment.bind(this));
    let job: RunningJob | undefined;
    let measuredJob: RunningJob | undefined;
    let channel: ReturnType<typeof openFramedChannel> | undefined;
    let deadline: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;
    let peakMemoryBytes: number | null = null;
    let exitCode: number | null = null;
    let cause: SandboxExit = 'runtime-unavailable';
    let dockerProcesses = 0;
    const revoke = () => {
      if (!job) return;
      job.cancelled = true;
      channel?.kill();
      if (job.containerId) void this.cleanup(job).catch(() => undefined);
    };
    const arm = (ms: number) => {
      clearTimeout(deadline);
      deadline = setTimeout(() => { timedOut = true; revoke(); }, ms);
    };
    const run: RunExperiment = async (value, requestSignal) => {
      const request = parseGeneralImageExperimentRequest(value);
      if (!request || request.taskId !== taskId || requestSignal !== signal || request.method || signal.aborted) {
        throw new GeneralImageRuntimeUnavailableError();
      }
      const prepared = prepareGeneralImageProgram(request.program);
      if (!prepared) return { kind: 'refused', diagnostic: { stage: 'compile', code: 'resource-limit', exceptionClass: null, programLine: null } };
      if (!channel) {
        if (!(await this.available()) || this.jobs.size >= this.maxConcurrentJobs) throw new GeneralImageRuntimeUnavailableError();
        signal.throwIfAborted();
        const trial = this.addJob(taskId);
        job = trial;
        measuredJob = trial;
        const image = this.resolvedImage!;
        const pixels = request.assets.reduce((sum, asset) => sum + asset.width * asset.height, 0);
        const limit = pixels >= 2_097_152 || request.program.includes('inpaint_local_region')
          ? this.heavyMemoryBytes : GENERAL_IMAGE_DOCKER_LIMITS.memoryBytes;
        const entrypoint = ['-u', '-c', FRAMED_ENTRYPOINT];
        trial.created = true;
        try {
          dockerProcesses++;
          const created = await timeImageWorkerPhase('docker-create', () => this.command(this.createArguments(trial.name, image, limit, entrypoint)));
          trial.containerId = created.stdout.trim();
          if (!/^[a-f0-9]{64}$/.test(trial.containerId)) throw new Error('Docker did not return a valid container identity.');
        } catch (error) {
          if (!(error instanceof DockerCommandError && error.causeCode === 'exit')) this.quarantined = true;
          throw new GeneralImageRuntimeUnavailableError();
        }
        signal.throwIfAborted();
        dockerProcesses++;
        await this.verifyContainer(trial.containerId, image, limit, entrypoint);
        signal.throwIfAborted();
        dockerProcesses++;
        const child = this.spawn(this.dockerCommand, ['--host', `unix://${this.dockerSocket}`, 'start', '--attach', '--interactive', trial.containerId]);
        channel = openFramedChannel(child, revoke);
        arm(CLI_TIMEOUT);
        const greeting = await channel.next();
        clearTimeout(deadline);
        signal.throwIfAborted();
        if (greeting === 'gimpshop-legacy') {
          cause = 'legacy-transport';
          this.legacyImage = true;
          await this.cleanup(trial);
          finishJob(trial);
          job = undefined;
          return await this.experiment(request, signal);
        }
        if (greeting !== 'gimpshop-binary-v1') {
          if (timedOut) {
            cause = 'deadline';
            return { kind: 'refused', diagnostic: { stage: 'runtime', code: 'deadline', exceptionClass: null, programLine: null } };
          }
          throw new GeneralImageRuntimeUnavailableError();
        }
      }
      // The service limits the entire fill. A worker-owned tile gets the local compute
      // allowance even when a shared host makes the model slower than a planner experiment.
      arm(LAYER_SOURCE_FRAME_TIMEOUT);
      try {
        const attached = channel;
        const line = await timeImageWorkerPhase('docker-execute', async () => {
          await attached.send(frameExperiment(request, prepared.program));
          return await attached.next();
        });
        signal.throwIfAborted();
        if (line === undefined) {
          exitCode = await attached.exit();
          throw new GeneralImageRuntimeUnavailableError();
        }
        const record: unknown = JSON.parse(line);
        const parsed = isRecord(record) ? parseGeneralImageExperimentOutcome(record.outcome) : null;
        if (!parsed || (parsed.kind === 'candidate' && parsed.frame)) throw new GeneralImageRuntimeUnavailableError();
        if (isRecord(record) && typeof record.peakMemoryBytes === 'number' && Number.isSafeInteger(record.peakMemoryBytes)
          && record.peakMemoryBytes >= 0 && record.peakMemoryBytes <= this.heavyMemoryBytes) peakMemoryBytes = record.peakMemoryBytes;
        cause = parsed.kind !== 'refused' ? 'ok'
          : parsed.diagnostic.exceptionClass === 'MemoryError' ? 'python-memory-error' : 'program-error';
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
        else if (job?.containerId && !job.cancelled) {
          dockerProcesses++;
          const state = await this.containerExit(job.containerId);
          if (state?.oom) {
            cause = 'oom-killed';
            exitCode = state.code;
            return { kind: 'refused', diagnostic: { stage: 'runtime', code: 'resource-limit', exceptionClass: 'MemoryError', programLine: null } };
          }
        }
        throw new GeneralImageRuntimeUnavailableError();
      } finally { clearTimeout(deadline); }
    };
    const finishJob = (finished: RunningJob) => {
      if (!finished.cleanupError && !this.quarantined) this.jobs.delete(finished.name);
      finished.settle();
    };
    signal.addEventListener('abort', revoke, { once: true });
    try {
      return await work((request, requestSignal) => this.legacyImage ? this.experiment(request, requestSignal) : run(request, requestSignal));
    } finally {
      clearTimeout(deadline);
      signal.removeEventListener('abort', revoke);
      if (signal.aborted) cause = 'cancelled';
      const attached = channel as ReturnType<typeof openFramedChannel> | undefined;
      const finished = job as RunningJob | undefined;
      const measured = measuredJob as RunningJob | undefined;
      try {
        if (finished) await timeImageWorkerPhase('docker-cleanup', async () => {
          if (attached && !finished.cancelled) {
            // EOF lets the sandbox exit normally; a broken stdio session still has a
            // bounded grace period and must be removed before this permit is returned.
            const timeout = setTimeout(revoke, 500);
            try { exitCode ??= await attached.close(); } finally { clearTimeout(timeout); }
          }
          await this.cleanup(finished);
        });
      } finally {
        if (attached && !finished?.cleanupError) await attached.close();
        if (dockerProcesses > 0) recordWorkerSandbox({ cause: finished?.cleanupError ? 'cleanup-uncertain' : cause,
          exitCode, peakMemoryBytes, stderrBytes: attached?.stderrBytes() ?? 0, dockerProcesses: dockerProcesses + (measured?.cleanupProcesses ?? 0) });
        if (finished) finishJob(finished);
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
      job.created = true;
      let created: CommandResult;
      try {
        dockerProcesses++;
        created = await timeImageWorkerPhase('docker-create', () => this.command(this.createArguments(job.name, image)));
      } catch (error) {
        // An explicit CLI error can recover once the name is confirmed absent. An interrupted
        // create could still execute at the daemon after that check, so it retains quarantine.
        if (!(error instanceof DockerCommandError && error.causeCode === 'exit')) this.quarantined = true;
        return { kind: 'refused', diagnostic: { stage: 'runtime', code: 'runtime-unavailable', exceptionClass: 'other', programLine: null } };
      }
      job.containerId = created.stdout.trim();
      if (!/^[a-f0-9]{64}$/.test(job.containerId)) { this.quarantined = true; throw new Error('Docker did not return a valid container identity.'); }
      const createdCancelled = active(); if (createdCancelled) return createdCancelled;
      dockerProcesses++;
      await this.verifyContainer(job.containerId, image);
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
        recordWorkerSandbox({ cause: job.cleanupError ? 'cleanup-uncertain' : cause, exitCode, peakMemoryBytes, stderrBytes,
          dockerProcesses: dockerProcesses + job.cleanupProcesses });
        if (!job.cleanupError && !this.quarantined) this.jobs.delete(job.name);
        job.settle();
      }
    }
  }
  async cancel(taskId: string): Promise<void> {
    const matching = [...this.jobs.values()].filter(job => job.taskId === taskId);
    if (matching.length === 0) return;
    for (const job of matching) {
      job.cancelled = true;
      if (job.containerId) void this.cleanup(job).catch(() => undefined);
    }
    await Promise.all(matching.map(job => job.settled));
    if (matching.some(job => job.cleanupError !== null) || this.quarantined) throw new Error('Container cleanup is uncertain; restart the worker to reconcile it.');
  }
  async drain(): Promise<void> {
    const taskIds = [...new Set([...this.jobs.values()].map(job => job.taskId))];
    const results = await Promise.allSettled(taskIds.map(id => this.cancel(id)));
    if (results.some(result => result.status === 'rejected') || this.quarantined) throw new Error('Container cleanup requires reconciliation.');
  }
  private cleanup(job: RunningJob): Promise<void> {
    if (job.cleanup) return job.cleanup;
    if (!job.created) return Promise.resolve();
    const identity = job.containerId && /^[a-f0-9]{64}$/.test(job.containerId) ? job.containerId : job.name;
    job.cleanup = this.remove(identity, job).catch((error: unknown) => {
      this.quarantined = true;
      job.cleanupError = new WorkerComputeCleanupUncertainError(error instanceof Error ? error.message : 'Container cleanup failed.');
      throw job.cleanupError;
    });
    return job.cleanup;
  }
  private async remove(identity: string, job?: RunningJob): Promise<void> {
    const filter = /^[a-f0-9]{64}$/.test(identity) ? `id=${identity}` : `name=^/${identity}$`;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (job) job.cleanupProcesses++;
      await this.command(['rm', '--force', identity], { allowFailure: true }).catch(() => {
        // The daemon can finish removal after its CLI times out. Only the independent
        // absence check has authority to return the compute permit.
      });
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
  private createArguments(name: string, image: string, memoryBytes = GENERAL_IMAGE_DOCKER_LIMITS.memoryBytes, entrypoint: readonly string[] = [BOOTSTRAP]): readonly string[] {
    const requestId = currentWorkerRequestId();
    return ['create', '--name', name, '--pull', 'never', '--label', this.label, '--network', 'none', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--security-opt', 'seccomp=builtin', '--pids-limit', String(GENERAL_IMAGE_DOCKER_LIMITS.pids), '--memory', String(memoryBytes), '--memory-swap', String(memoryBytes), '--cpus', '1', '--user', '65534:65534', '--tmpfs', `/tmp:rw,noexec,nosuid,size=${GENERAL_IMAGE_DOCKER_LIMITS.scratchBytes}`, '--ulimit', 'nofile=64:64', '--ulimit', 'fsize=67108864:67108864', '--env', 'OPENBLAS_NUM_THREADS=1', '--env', 'OMP_NUM_THREADS=1', '--env', 'MKL_NUM_THREADS=1', '--env', 'NUMEXPR_NUM_THREADS=1', ...(requestId ? ['--env', `GIMPSHOP_REQUEST_ID=${requestId}`] : []), '--entrypoint', 'python', '--interactive', image, ...entrypoint];
  }
  private async containerExit(id: string): Promise<{ oom: boolean; code: number } | null> {
    try {
      const { stdout } = await this.command(['container', 'inspect', '--format', '{{json .State}}', id]);
      const state: unknown = JSON.parse(stdout);
      return isRecord(state) && typeof state.OOMKilled === 'boolean' && typeof state.ExitCode === 'number'
        ? { oom: state.OOMKilled, code: state.ExitCode } : null;
    } catch { return null; }
  }
  private async verifyContainer(id: string, image: string, memoryBytes = GENERAL_IMAGE_DOCKER_LIMITS.memoryBytes, entrypoint: readonly string[] = [BOOTSTRAP]): Promise<void> {
    const value: unknown = JSON.parse((await this.command(['container', 'inspect', id])).stdout);
    const entry: unknown = Array.isArray(value) ? value[0] : null;
    if (!isRecord(entry) || !isRecord(entry.Config) || !isRecord(entry.HostConfig) || !isRecord(entry.NetworkSettings)) throw new Error('Invalid container configuration.');
    const config = entry.Config; const host = entry.HostConfig; const networks = entry.NetworkSettings.Networks;
    const exact = (v: unknown, wanted: unknown) => JSON.stringify(v) === JSON.stringify(wanted);
    if (entry.Image !== image || config.User !== '65534:65534' || !exact(config.Entrypoint, ['python']) || !exact(config.Cmd, entrypoint)
      || host.NetworkMode !== 'none' || host.ReadonlyRootfs !== true || host.PidsLimit !== GENERAL_IMAGE_DOCKER_LIMITS.pids
      || host.Memory !== memoryBytes || host.MemorySwap !== memoryBytes || host.NanoCpus !== 1_000_000_000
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
