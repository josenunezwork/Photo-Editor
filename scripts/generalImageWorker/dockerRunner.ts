import { randomBytes } from 'node:crypto';
import { spawn as nodeSpawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { stat } from 'node:fs/promises';

import { GENERAL_IMAGE_LIMITS, type GeneralImageExperimentRequest, type GeneralImageExperimentResult } from '@/lib/automation/generalImage/types';

export const GENERAL_IMAGE_DOCKER_IMAGE = 'gimpshop/general-image-worker:1' as const;
export const GENERAL_IMAGE_DOCKER_SOCKET = '/var/run/docker.sock' as const;
export const GENERAL_IMAGE_DOCKER_LIMITS = Object.freeze({ cpuCount: 1, memoryBytes: 512 * 1024 * 1024, outputBytes: 24 * 1024 * 1024, pids: 32, scratchBytes: 64 * 1024 * 1024 });

export type GeneralImageSpawn = (command: string, arguments_: readonly string[]) => ChildProcessWithoutNullStreams;
export interface GeneralImageDockerRunnerOptions { readonly dockerCommand?: string; readonly dockerSocket?: string; readonly image?: string; readonly spawn?: GeneralImageSpawn }
export class GeneralImageRuntimeUnavailableError extends Error { constructor() { super('The isolated image-compute runtime is unavailable.'); this.name = 'GeneralImageRuntimeUnavailableError'; } }
export class GeneralImageExperimentCancelledError extends Error { constructor() { super('The image experiment was cancelled.'); this.name = 'GeneralImageExperimentCancelledError'; } }
interface RunningJob { readonly name: string; containerId: string | null; cancelled: boolean; cleanup: Promise<void> | null }

function socketArgument(socket: string): string {
  if (!socket.startsWith('/') || socket.includes('\0')) throw new GeneralImageRuntimeUnavailableError();
  return 'unix://' + socket;
}
function dockerArguments(socket: string, name: string, image: string): readonly string[] {
  return ['--host', socketArgument(socket), 'create', '--name', name, '--pull', 'never', '--label', 'gimpshop.general-image-worker=1', '--label', 'gimpshop.general-image-owner=' + name, '--network', 'none', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--pids-limit', String(GENERAL_IMAGE_DOCKER_LIMITS.pids), '--memory', String(GENERAL_IMAGE_DOCKER_LIMITS.memoryBytes), '--memory-swap', String(GENERAL_IMAGE_DOCKER_LIMITS.memoryBytes), '--cpus', String(GENERAL_IMAGE_DOCKER_LIMITS.cpuCount), '--user', '65534:65534', '--tmpfs', '/tmp:rw,noexec,nosuid,size=' + String(GENERAL_IMAGE_DOCKER_LIMITS.scratchBytes), '--env', 'OPENBLAS_NUM_THREADS=1', '--env', 'OMP_NUM_THREADS=1', '--env', 'MKL_NUM_THREADS=1', '--env', 'NUMEXPR_NUM_THREADS=1', '--interactive', image];
}
function parseResult(text: string): GeneralImageExperimentResult {
  const value: unknown = JSON.parse(text);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('The isolated worker returned malformed JSON.');
  const record = value as Record<string, unknown>;
  const pixels = record.pixels;
  if (!pixels || typeof pixels !== 'object' || Array.isArray(pixels)) throw new Error('The isolated worker returned no pixels.');
  const raw = pixels as Record<string, unknown>;
  if (typeof raw.width !== 'number' || typeof raw.height !== 'number' || !Number.isInteger(raw.width) || !Number.isInteger(raw.height) || raw.width < 1 || raw.height < 1 || raw.width * raw.height > GENERAL_IMAGE_LIMITS.maxPixels || typeof raw.rgbaBase64 !== 'string' || typeof record.summary !== 'string' || !record.measurements || typeof record.measurements !== 'object' || Array.isArray(record.measurements)) throw new Error('The isolated worker returned an invalid result.');
  if (Buffer.from(raw.rgbaBase64, 'base64').byteLength !== raw.width * raw.height * 4) throw new Error('The isolated worker returned an invalid pixel length.');
  const measurements: Record<string, number> = {};
  for (const [key, number] of Object.entries(record.measurements as Record<string, unknown>)) {
    if (typeof number !== 'number' || !Number.isFinite(number)) throw new Error('The isolated worker returned an invalid measurement.');
    measurements[key] = number;
  }
  return { pixels: { width: raw.width, height: raw.height, rgbaBase64: raw.rgbaBase64 }, summary: record.summary, measurements };
}

export class GeneralImageDockerRunner {
  private readonly dockerCommand: string;
  private readonly dockerSocket: string;
  private readonly image: string;
  private readonly spawn: GeneralImageSpawn;
  private readonly jobs = new Map<string, RunningJob>();
  constructor(options: GeneralImageDockerRunnerOptions = {}) {
    this.dockerCommand = options.dockerCommand ?? 'docker'; this.dockerSocket = options.dockerSocket ?? GENERAL_IMAGE_DOCKER_SOCKET; this.image = options.image ?? GENERAL_IMAGE_DOCKER_IMAGE;
    this.spawn = options.spawn ?? ((command, arguments_) => nodeSpawn(command, [...arguments_], { stdio: 'pipe' }));
  }
  async available(): Promise<boolean> { try { return (await stat(this.dockerSocket)).isSocket(); } catch { return false; } }
  async experiment(request: GeneralImageExperimentRequest, signal: AbortSignal): Promise<GeneralImageExperimentResult> {
    if (!(await this.available())) throw new GeneralImageRuntimeUnavailableError();
    if (signal.aborted) throw new GeneralImageExperimentCancelledError();
    const name = 'gimpshop-general-image-' + randomBytes(16).toString('hex');
    const job: RunningJob = { name, containerId: null, cancelled: false, cleanup: null }; this.jobs.set(request.taskId, job);
    const abort = () => { void this.cancel(request.taskId).catch(() => undefined); }; signal.addEventListener('abort', abort, { once: true });
    const deadline = setTimeout(abort, GENERAL_IMAGE_LIMITS.experimentTimeoutMs);
    try {
      const created = await this.run(dockerArguments(this.dockerSocket, name, this.image)); job.containerId = created.stdout.trim();
      if (!/^[a-f0-9]{64}$/.test(job.containerId)) throw new Error('Docker did not return a container ID.');
      if (job.cancelled) throw new GeneralImageExperimentCancelledError();
      return await this.start(job, request);
    } finally { clearTimeout(deadline); signal.removeEventListener('abort', abort); await this.cleanup(job); this.jobs.delete(request.taskId); }
  }
  async cancel(taskId: string): Promise<void> {
    const job = this.jobs.get(taskId); if (!job || job.cancelled) return;
    job.cancelled = true; await this.cleanup(job);
  }
  private async cleanup(job: RunningJob): Promise<void> {
    if (job.cleanup) return job.cleanup;
    // Creation may still be resolving. Leave cleanup unset so its finally path removes the returned ID.
    if (job.containerId === null) return;
    job.cleanup = (async () => { if (job.containerId) await this.run(['--host', socketArgument(this.dockerSocket), 'rm', '--force', job.containerId]); })();
    return job.cleanup;
  }
  private async start(job: RunningJob, request: GeneralImageExperimentRequest): Promise<GeneralImageExperimentResult> {
    const stdout: Buffer[] = [], stderr: Buffer[] = []; let outputBytes = 0;
    const retain = (target: Buffer[], chunk: Buffer) => { outputBytes += chunk.length; if (outputBytes > GENERAL_IMAGE_DOCKER_LIMITS.outputBytes) void this.cancel(request.taskId); else target.push(chunk); };
    const process = this.spawn(this.dockerCommand, ['--host', socketArgument(this.dockerSocket), 'start', '--attach', '--interactive', job.containerId!]);
    process.stdout.on('data', (chunk: Buffer) => { retain(stdout, chunk); }); process.stderr.on('data', (chunk: Buffer) => { retain(stderr, chunk); });
    const outcome = new Promise<number | null>((resolve, reject) => { process.once('error', reject); process.once('close', resolve); }); process.stdin.end(JSON.stringify({ program: request.program, assets: request.assets }));
    const code = await outcome;
    if (job.cancelled) throw new GeneralImageExperimentCancelledError();
    if (code !== 0 || outputBytes > GENERAL_IMAGE_DOCKER_LIMITS.outputBytes) throw new Error('The isolated worker failed: ' + Buffer.concat(stderr).toString('utf8').slice(0, 2048));
    return parseResult(Buffer.concat(stdout).toString('utf8'));
  }
  private async run(arguments_: readonly string[]): Promise<{ readonly stdout: string }> {
    const process = this.spawn(this.dockerCommand, arguments_); const stdout: Buffer[] = [], stderr: Buffer[] = [];
    process.stdout.on('data', (chunk: Buffer) => stdout.push(chunk)); process.stderr.on('data', (chunk: Buffer) => stderr.push(chunk));
    const code = await new Promise<number | null>((resolve, reject) => { process.once('error', reject); process.once('close', resolve); });
    if (code !== 0) throw new Error('Docker command failed: ' + Buffer.concat(stderr).toString('utf8').slice(0, 2048)); return { stdout: Buffer.concat(stdout).toString('utf8') };
  }
}
