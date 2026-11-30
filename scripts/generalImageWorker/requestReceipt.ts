import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomUUID } from 'node:crypto';
import { channel } from 'node:diagnostics_channel';

export const REQUEST_ID_HEADER = 'X-Gimpshop-Request-Id';
export const requestReceipts = channel('gimpshop:request-receipt-v1');
const MAX_STAGES = 48;
const MAX_SANDBOX_RUNS = 24;
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export type ReceiptStage = 'turn-body' | 'planner' | 'critic' | 'region-chain' | 'sam' | 'photo-warmup'
  | 'sandbox' | 'image-service' | 'gate-prepare' | 'gate-evaluate' | 'encode-response'
  | 'queue-task' | 'queue-model' | 'queue-image' | 'queue-sandbox' | 'queue-sam' | 'queue-native'
  | 'docker-create' | 'docker-execute' | 'docker-cleanup' | 'sam-encode' | 'sam-decode';
export type SandboxExit = 'ok' | 'legacy-transport' | 'oom-killed' | 'python-memory-error' | 'program-error' | 'deadline'
  | 'output-limit' | 'cancelled' | 'runtime-unavailable' | 'cleanup-uncertain';

interface SandboxRun {
  readonly cause: SandboxExit;
  readonly exitCode: number | null;
  readonly peakMemoryBytes: number | null;
  readonly stderrBytes: number;
  readonly dockerProcesses: number;
}
export interface WorkerRequestReceipt {
  readonly schema: 'request-receipt-v1';
  readonly requestId: string;
  readonly status: number | null;
  readonly totalMs: number;
  readonly stages: ReadonlyArray<{ stage: ReceiptStage; durationMs: number }>;
  readonly sandbox: readonly SandboxRun[];
}

export class WorkerRequestJournal {
  private readonly entries: WorkerRequestReceipt[] = [];

  append(receipt: WorkerRequestReceipt): void {
    if (this.entries.length >= 128) this.entries.shift();
    this.entries.push(receipt);
  }

  get(requestId: string): readonly WorkerRequestReceipt[] {
    return this.entries.filter(receipt => receipt.requestId === requestId);
  }
}

interface Trace {
  readonly requestId: string;
  readonly startedAt: number;
  readonly stages: Array<{ stage: ReceiptStage; durationMs: number }>;
  readonly sandbox: SandboxRun[];
}

const active = new AsyncLocalStorage<Trace>();
const workerSalt = randomUUID();

export function workerRequestId(header: unknown): string {
  // The caller's ID is derived, never copied into diagnostics. Equal IDs share a trace
  // across the planner and sandbox on this worker without recording caller-supplied text.
  if (typeof header !== 'string' || !UUID_V4.test(header)) return randomUUID();
  return createHash('sha256').update(workerSalt).update(header).digest('hex').slice(0, 32);
}

export function currentWorkerRequestId(): string | undefined { return active.getStore()?.requestId; }

export function recordWorkerStage(stage: ReceiptStage, durationMs: number): void {
  const stages = active.getStore()?.stages;
  if (stages && stages.length < MAX_STAGES && Number.isFinite(durationMs) && durationMs >= 0) {
    stages.push({ stage, durationMs });
  }
}

export function recordWorkerSandbox(run: SandboxRun): void {
  const sandbox = active.getStore()?.sandbox;
  if (sandbox && sandbox.length < MAX_SANDBOX_RUNS) sandbox.push({
    cause: run.cause, exitCode: run.exitCode, peakMemoryBytes: run.peakMemoryBytes,
    stderrBytes: run.stderrBytes, dockerProcesses: run.dockerProcesses,
  });
}

export async function withWorkerRequestReceipt<T>(requestId: string, work: () => Promise<T>, status: () => number | null, journal?: WorkerRequestJournal): Promise<T> {
  const trace: Trace = { requestId, startedAt: performance.now(), stages: [], sandbox: [] };
  try {
    return await active.run(trace, work);
  } finally {
    const receipt: WorkerRequestReceipt = { schema: 'request-receipt-v1', requestId, status: status(),
      totalMs: performance.now() - trace.startedAt, stages: trace.stages.slice(), sandbox: trace.sandbox.slice() };
    journal?.append(receipt);
    requestReceipts.publish(receipt);
    if (process.env.GENERAL_IMAGE_WORKER_DEBUG === '1') process.stderr.write(`request-receipt ${JSON.stringify(receipt)}\n`);
  }
}
