import { MAX_WORKER_COMPUTE_SLOTS, WorkerComputeCleanupUncertainError } from './computePool';
import { qualifiedGeneralImagePythonTools, parseGeneralImagePythonToolQualification, type GeneralImagePythonToolQualification, type GeneralImageQualifiedPythonTools } from './pythonToolContext';
import { methodContext, validMethodExecution } from './methodExecution';
import { prepareGeneralImageProgram, programLineWithoutPrelude } from './pythonPreludes';
import { randomBytes } from 'node:crypto';
import { spawn as nodeSpawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { isRecord } from '@/lib/guards';
import { parseGeneralImageExperimentOutcome, parseGeneralImageExperimentRequest } from '@/lib/automation/generalImage/protocol';
import { GENERAL_IMAGE_LIMITS, type GeneralImageExperimentOutcome, type GeneralImageExperimentRequest } from '@/lib/automation/generalImage/types';

export const GENERAL_IMAGE_DOCKER_IMAGE = 'gimpshop/general-image-worker:1' as const;
export const GENERAL_IMAGE_DOCKER_SOCKET = '/var/run/docker.sock' as const;
export const GENERAL_IMAGE_DOCKER_LIMITS = Object.freeze({ cpuCount: 1, memoryBytes: 512 * 1024 * 1024, outputBytes: 24 * 1024 * 1024, pids: 32, scratchBytes: 64 * 1024 * 1024 });
const LABEL_KEY = 'gimpshop.general-image-worker';
const CLI_TIMEOUT = 10_000;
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
}
interface CommandResult { readonly stdout: string; readonly code: number | null }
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
  }
  async experiment(value: GeneralImageExperimentRequest, signal: AbortSignal): Promise<GeneralImageExperimentOutcome> {
    const request = parseGeneralImageExperimentRequest(value);
    if (!request || !await validMethodExecution(request) || this.jobs.size >= this.maxConcurrentJobs || signal.aborted) throw new GeneralImageRuntimeUnavailableError();
    let settle!: () => void;
    const job: RunningJob = { taskId: request.taskId, name: `gimpshop-general-image-${randomBytes(16).toString('hex')}`, containerId: null, cancelled: signal.aborted, created: false, cleanup: null, cleanupError: null, settled: new Promise<void>(resolve => { settle = resolve; }), settle: () => settle() };
    this.jobs.set(job.name, job);
    const revoke = () => {
      job.cancelled = true;
      if (job.containerId) void this.cleanup(job).catch(() => undefined);
    };
    signal.addEventListener('abort', revoke, { once: true });
    let timedOut = false;
    const deadline = setTimeout(() => { timedOut = true; revoke(); }, GENERAL_IMAGE_LIMITS.experimentTimeoutMs);
    const active = (): GeneralImageExperimentOutcome | null => {
      if (!job.cancelled) return null;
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
      try { created = await this.command(this.createArguments(job.name, image)); }
      catch { this.quarantined = true; return { kind: 'refused', diagnostic: { stage: 'runtime', code: 'runtime-unavailable', exceptionClass: 'other', programLine: null } }; }
      job.containerId = created.stdout.trim();
      if (!/^[a-f0-9]{64}$/.test(job.containerId)) { this.quarantined = true; throw new Error('Docker did not return a valid container identity.'); }
      const createdCancelled = active(); if (createdCancelled) return createdCancelled;
      await this.verifyContainer(job.containerId, image);
      const verifiedCancelled = active(); if (verifiedCancelled) return verifiedCancelled;
      let result: CommandResult;
      try {
        result = await this.command(['start', '--attach', '--interactive', job.containerId], {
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
        });
      } catch {
        return { kind: 'refused', diagnostic: { stage: 'runtime', code: 'resource-limit', exceptionClass: null, programLine: null } };
      }
      const finishedCancelled = active(); if (finishedCancelled) return finishedCancelled;
      let parsed: GeneralImageExperimentOutcome | null = null;
      try { parsed = parseGeneralImageExperimentOutcome(JSON.parse(result.stdout) as unknown); } catch { /* A nonzero worker can still emit a valid closed refusal. */ }
      if (parsed?.kind === 'refused') return prepared.lineOffset === 0 ? parsed : { ...parsed, diagnostic: { ...parsed.diagnostic, programLine: programLineWithoutPrelude(parsed.diagnostic.programLine, prepared.lineOffset) } };
      // 137 is the kill at the memory or time limit. Any other death by signal (139 segfault, 134 abort) is the program crashing the
      // interpreter, not the runtime being down: saying so lets the planner change the program instead of abandoning local compute.
      if (result.code === 137) return { kind: 'refused', diagnostic: { stage: 'runtime', code: 'resource-limit', exceptionClass: null, programLine: null } };
      if (result.code !== null && result.code > 128) return { kind: 'refused', diagnostic: { stage: 'execute', code: 'program-error', exceptionClass: 'other', programLine: null } };
      if (result.code !== 0) return { kind: 'refused', diagnostic: { stage: 'runtime', code: 'runtime-unavailable', exceptionClass: null, programLine: null } };
      if (!parsed || (parsed.kind === 'candidate' && parsed.frame)) {
        process.stderr.write('experiment-outcome: failed to parse worker JSON outcome; refusing with invalid-result.\n');
        return { kind: 'refused', diagnostic: { stage: 'result', code: 'invalid-result', exceptionClass: null, programLine: null } };
      }
      return parsed;
    } finally {
      clearTimeout(deadline); signal.removeEventListener('abort', revoke);
      try { await this.cleanup(job); }
      finally { if (!job.cleanupError && !this.quarantined) this.jobs.delete(job.name); job.settle(); }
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
    job.cleanup = this.remove(identity).catch((error: unknown) => {
      this.quarantined = true;
      job.cleanupError = new WorkerComputeCleanupUncertainError(error instanceof Error ? error.message : 'Container cleanup failed.');
      throw job.cleanupError;
    });
    return job.cleanup;
  }
  private async remove(identity: string): Promise<void> {
    await this.command(['rm', '--force', identity], { allowFailure: true });
    // A successful list distinguishes absence from an unreachable daemon or an inspect permission failure.
    const filter = /^[a-f0-9]{64}$/.test(identity) ? `id=${identity}` : `name=^/${identity}$`;
    const remaining = await this.command(['ps', '--all', '--quiet', '--no-trunc', '--filter', filter]);
    if (remaining.stdout.trim()) throw new Error('The container remained after removal.');
  }
  private createArguments(name: string, image: string): readonly string[] {
    return ['create', '--name', name, '--pull', 'never', '--label', this.label, '--network', 'none', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--security-opt', 'seccomp=builtin', '--pids-limit', String(GENERAL_IMAGE_DOCKER_LIMITS.pids), '--memory', String(GENERAL_IMAGE_DOCKER_LIMITS.memoryBytes), '--memory-swap', String(GENERAL_IMAGE_DOCKER_LIMITS.memoryBytes), '--cpus', '1', '--user', '65534:65534', '--tmpfs', `/tmp:rw,noexec,nosuid,size=${GENERAL_IMAGE_DOCKER_LIMITS.scratchBytes}`, '--ulimit', 'nofile=64:64', '--ulimit', 'fsize=67108864:67108864', '--env', 'OPENBLAS_NUM_THREADS=1', '--env', 'OMP_NUM_THREADS=1', '--env', 'MKL_NUM_THREADS=1', '--env', 'NUMEXPR_NUM_THREADS=1', '--entrypoint', 'python', '--interactive', image, '/opt/gimpshop/bootstrap.py'];
  }
  private async verifyContainer(id: string, image: string): Promise<void> {
    const value: unknown = JSON.parse((await this.command(['container', 'inspect', id])).stdout);
    const entry: unknown = Array.isArray(value) ? value[0] : null;
    if (!isRecord(entry) || !isRecord(entry.Config) || !isRecord(entry.HostConfig) || !isRecord(entry.NetworkSettings)) throw new Error('Invalid container configuration.');
    const config = entry.Config; const host = entry.HostConfig; const networks = entry.NetworkSettings.Networks;
    const exact = (v: unknown, wanted: unknown) => JSON.stringify(v) === JSON.stringify(wanted);
    if (entry.Image !== image || config.User !== '65534:65534' || !exact(config.Entrypoint, ['python']) || !exact(config.Cmd, ['/opt/gimpshop/bootstrap.py'])
      || host.NetworkMode !== 'none' || host.ReadonlyRootfs !== true || host.PidsLimit !== GENERAL_IMAGE_DOCKER_LIMITS.pids
      || host.Memory !== GENERAL_IMAGE_DOCKER_LIMITS.memoryBytes || host.MemorySwap !== GENERAL_IMAGE_DOCKER_LIMITS.memoryBytes || host.NanoCpus !== 1_000_000_000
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
      let settled = false; let size = 0; const output: Buffer[] = [];
      const finish = (error: Error | null, code: number | null = null) => {
        if (settled) return; settled = true; clearTimeout(timer);
        if (error) reject(error); else resolve({ stdout: Buffer.concat(output).toString('utf8'), code });
      };
      const limit = (message: string) => {
        options.onLimit?.(); child.kill('SIGKILL'); finish(new Error(message));
      };
      const timer = setTimeout(() => limit('The Docker command deadline was reached.'), options.timeout ?? CLI_TIMEOUT);
      const receive = (chunk: Buffer, retain: boolean) => {
        size += chunk.length;
        if (size > maximum) limit('The Docker output limit was reached.');
        else if (retain && !settled) output.push(chunk);
      };
      child.stdout.on('data', (chunk: Buffer) => receive(chunk, true));
      child.stderr.on('data', (chunk: Buffer) => receive(chunk, false));
      child.once('error', error => finish(error));
      child.stdin.on('error', () => { /* Early container exit can close stdin before the bounded request is written. */ });
      child.once('close', code => finish(code !== 0 && !options.allowFailure ? new Error('The isolated Docker command failed.') : null, code));
      child.stdin.end(options.input);
    });
  }
}
