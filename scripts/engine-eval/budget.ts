import { randomBytes } from 'node:crypto';
import { mkdir, open, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { machineSpendLogPath, spendCallKey, spendRunKey } from '../spendTotal/read';
import { recordSpend } from '../spendTotal/record';
import type { BudgetLedgerEntry, BudgetLedgerSnapshot } from './types';

export const DEFAULT_EVAL_BUDGET_MICROS = 8_000_000;

const LOCK_RETRY_MIN_MS = 5;
const LOCK_RETRY_MAX_MS = 18;
const DEFAULT_LOCK_TIMEOUT_MS = 30_000;
const STALE_LOCK_MS = 30_000;

const inProcessLedgerLocks = new Map<string, Promise<void>>();

function isErrno(error: unknown, code: string): boolean {
  return typeof error === 'object' && error !== null && (error as NodeJS.ErrnoException).code === code;
}

function isProcessAlive(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return !isErrno(error, 'ESRCH');
  }
}

function maxCallSequence(entries: readonly BudgetLedgerEntry[]): number {
  let max = entries.length;
  for (const entry of entries) {
    const match = /^call-(\d+)$/.exec(entry.callId);
    if (match) {
      const value = Number(match[1]);
      if (Number.isSafeInteger(value) && value > max) max = value;
    }
  }
  return max;
}

async function withInProcessMutex<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const previous = inProcessLedgerLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>(resolveWait => {
    release = resolveWait;
  });
  const chained = previous.then(() => current);
  inProcessLedgerLocks.set(key, chained);
  await previous;
  try {
    return await fn();
  } finally {
    release();
    if (inProcessLedgerLocks.get(key) === chained) {
      inProcessLedgerLocks.delete(key);
    }
  }
}

async function tryReclaimStaleLock(lockPath: string): Promise<void> {
  let info;
  try {
    info = await stat(lockPath);
  } catch {
    return;
  }
  if (Date.now() - info.mtimeMs < STALE_LOCK_MS) return;
  let ownerAlive = false;
  try {
    const text = await readFile(lockPath, 'utf8');
    const pid = Number(text.split('\n')[0]?.trim() ?? '');
    ownerAlive = isProcessAlive(pid);
  } catch {
    ownerAlive = false;
  }
  if (ownerAlive) return;
  // Rename before unlink so two concurrent reclaimers cannot delete a freshly acquired lock.
  const stalePath = `${lockPath}.stale.${process.pid}.${randomBytes(4).toString('hex')}`;
  try {
    await rename(lockPath, stalePath);
    await unlink(stalePath).catch(() => undefined);
  } catch {
    // Another process already moved or released the lock.
  }
}

export async function withCrossProcessFileLock<T>(
  ledgerPath: string,
  fn: () => Promise<T>,
  timeoutMs = DEFAULT_LOCK_TIMEOUT_MS,
): Promise<T> {
  const resolvedPath = resolve(ledgerPath);
  const lockPath = `${resolvedPath}.lock`;
  return await withInProcessMutex(resolvedPath, async () => {
    await mkdir(dirname(resolvedPath), { recursive: true });
    const deadline = Date.now() + timeoutMs;
    let acquired = false;
    while (!acquired) {
      try {
        const handle = await open(lockPath, 'wx', 0o600);
        try {
          await handle.writeFile(`${process.pid}\n${Date.now()}\n`, 'utf8');
        } finally {
          await handle.close();
        }
        acquired = true;
      } catch (error) {
        if (!isErrno(error, 'EEXIST')) throw error;
        if (Date.now() >= deadline) {
          throw new Error(`Timed out waiting for budget ledger lock "${lockPath}".`);
        }
        await tryReclaimStaleLock(lockPath);
        const delay = LOCK_RETRY_MIN_MS + Math.floor(Math.random() * (LOCK_RETRY_MAX_MS - LOCK_RETRY_MIN_MS + 1));
        await new Promise(resolveWait => setTimeout(resolveWait, delay));
      }
    }
    try {
      return await fn();
    } finally {
      await unlink(lockPath).catch(() => undefined);
    }
  });
}

export async function writeEvalJsonAtomic(filePath: string, value: unknown): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp.${process.pid}.${randomBytes(6).toString('hex')}`;
  try {
    await writeFile(tmpPath, JSON.stringify(value, null, 2) + '\n', { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    await rename(tmpPath, filePath);
  } catch (error) {
    await unlink(tmpPath).catch(() => undefined);
    throw error;
  }
}

function parseLedgerSnapshotText(text: string, ledgerPath: string): BudgetLedgerSnapshot {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`Unreadable budget ledger "${ledgerPath}": invalid JSON.`);
  }
  if (
    typeof parsed !== 'object'
    || parsed === null
    || !Array.isArray((parsed as Partial<BudgetLedgerSnapshot>).entries)
  ) {
    throw new Error(`Unreadable budget ledger "${ledgerPath}": missing entries array.`);
  }
  return parsed as BudgetLedgerSnapshot;
}

export class EvalBudgetExceededError extends Error {
  readonly code = 'eval-budget-exceeded';
  constructor(
    readonly settledMicros: number,
    readonly heldMicros: number,
    readonly requestedHoldMicros: number,
    readonly budgetMicros: number,
  ) {
    super(
      `Hard eval budget stop: settled ($${(settledMicros / 1_000_000).toFixed(6)}) + held ($${(heldMicros / 1_000_000).toFixed(6)}) + next hold ($${(requestedHoldMicros / 1_000_000).toFixed(6)}) would exceed cap ($${(budgetMicros / 1_000_000).toFixed(2)}).`,
    );
    this.name = 'EvalBudgetExceededError';
  }
}

export class EvalSettledStopError extends Error {
  constructor(readonly settledMicros: number, readonly stopMicros: number) {
    super(`Settled eval spend (${settledMicros} micros) reached the stop threshold (${stopMicros} micros).`);
    this.name = 'EvalSettledStopError';
  }
}

export class EvalTaskCallCapError extends Error {
  readonly code = 'eval-task-call-cap';
  constructor(readonly taskRunId: string, readonly usedCalls: number, readonly cap: number) {
    super(`Task ${taskRunId} reached its per-task paid-call cap (${usedCalls}/${cap}).`);
    this.name = 'EvalTaskCallCapError';
  }
}

export interface ReserveBudgetInput {
  readonly taskRunId: string;
  readonly kind: BudgetLedgerEntry['kind'];
  readonly holdMicros: number;
  readonly taskImageCap?: number;
  readonly callWeight?: number;
  readonly note?: string;
}

/**
 * Enforces a cumulative admission ceiling across tasks, parallel workers, and judge calls.
 * Reservations check settled plus held spend before dispatch. Settlement records provider charges even above the hold.
 * Cross-process mutations serialize under an exclusive lock file and atomic temp-file rename.
 */
export class EvalBudgetTracker {
  private budgetMicros: number;
  private readonly settledStopMicros: number | null;
  private entries: BudgetLedgerEntry[];
  private sequence = 0;
  private readonly attemptCalls = new Set<string>();
  private readonly ledgerPath: string | null;
  private readonly memoryMutexKey: string;
  private loaded: readonly BudgetLedgerEntry[] = [];

  constructor(options: { readonly budgetMicros?: number; readonly settledStopMicros?: number | null; readonly ledgerPath?: string | null; readonly initial?: BudgetLedgerSnapshot } = {}) {
    const budgetMicros = options.budgetMicros ?? options.initial?.budgetMicros ?? DEFAULT_EVAL_BUDGET_MICROS;
    if (!Number.isSafeInteger(budgetMicros) || budgetMicros < 0) {
      throw new Error('Budget ceiling must be a non-negative integer in micros.');
    }
    const stop = options.settledStopMicros ?? null;
    if (stop !== null && (!Number.isSafeInteger(stop) || stop < 1 || stop > budgetMicros)) throw new Error('Settled spend stop must fit the budget ceiling.');
    this.settledStopMicros = stop;
    this.budgetMicros = budgetMicros;
    this.ledgerPath = options.ledgerPath ?? null;
    this.memoryMutexKey = this.ledgerPath ? resolve(this.ledgerPath) : `mem:${randomBytes(8).toString('hex')}`;
    this.entries = options.initial ? [...options.initial.entries] : [];
    this.sequence = maxCallSequence(this.entries);
  }

  static async open(ledgerPath: string, budgetMicros = DEFAULT_EVAL_BUDGET_MICROS, settledStopMicros: number | null = null): Promise<EvalBudgetTracker> {
    try {
      const text = await readFile(ledgerPath, 'utf8');
      const parsed = parseLedgerSnapshotText(text, ledgerPath);
      // Any in-flight hold left behind by a crashed prior run remains held fail-closed.
      return new EvalBudgetTracker({
        budgetMicros: Math.min(budgetMicros, parsed.budgetMicros ?? budgetMicros),
        ledgerPath,
        settledStopMicros,
        initial: parsed,
      });
    } catch (error) {
      if (isErrno(error, 'ENOENT')) {
        return new EvalBudgetTracker({ budgetMicros, ledgerPath, settledStopMicros });
      }
      throw error;
    }
  }

  get capMicros(): number {
    return this.budgetMicros;
  }

  settledMicros(): number {
    let total = 0;
    for (const entry of this.entries) {
      if (entry.status === 'settled' || entry.status === 'fail-closed') {
        total += entry.settledMicros ?? entry.holdMicros;
      }
    }
    return total;
  }

  heldMicros(): number {
    let total = 0;
    for (const entry of this.entries) {
      if (entry.status === 'held') total += entry.holdMicros;
    }
    return total;
  }

  accountedMicros(): number {
    return this.settledMicros() + this.heldMicros();
  }

  remainingMicros(): number {
    return Math.max(0, this.budgetMicros - this.accountedMicros());
  }

  canReserve(holdMicros: number): boolean {
    if (!Number.isSafeInteger(holdMicros) || holdMicros < 0) return false;
    const settled = this.settledMicros();
    return settled < (this.settledStopMicros ?? Infinity) && settled + this.heldMicros() + holdMicros <= this.budgetMicros;
  }

  taskImageCalls(taskRunId: string): number {
    return this.entries.filter(
      entry => entry.taskRunId === taskRunId
        && (entry.kind === 'image-edit' || entry.kind === 'image-variants')
        && entry.status !== 'released',
    ).reduce((count, entry) => count + (entry.callWeight ?? 1), 0);
  }

  reserve(input: ReserveBudgetInput): string {
    if (!Number.isSafeInteger(input.holdMicros) || input.holdMicros < 0) {
      throw new Error('Reservation holdMicros must be a non-negative integer.');
    }
    const weight = input.callWeight ?? 1;
    if (!Number.isSafeInteger(weight) || weight < 1) throw new Error('Reservation call weight must be a positive integer.');
    if ((input.kind === 'image-edit' || input.kind === 'image-variants') && input.taskImageCap !== undefined) {
      const used = this.taskImageCalls(input.taskRunId);
      if (used + weight > input.taskImageCap) {
        throw new EvalTaskCallCapError(input.taskRunId, used, input.taskImageCap);
      }
    }
    const settled = this.settledMicros();
    if (this.settledStopMicros !== null && settled >= this.settledStopMicros) throw new EvalSettledStopError(settled, this.settledStopMicros);
    const held = this.heldMicros();
    if (settled + held + input.holdMicros > this.budgetMicros) {
      throw new EvalBudgetExceededError(settled, held, input.holdMicros, this.budgetMicros);
    }
    const callId = `call-${++this.sequence}`;
    this.entries.push(Object.freeze({
      callId,
      taskRunId: input.taskRunId,
      kind: input.kind,
      holdMicros: input.holdMicros,
      ...(weight > 1 ? { callWeight: weight } : {}),
      settledMicros: null,
      status: 'held',
      startedAt: new Date().toISOString(),
      finishedAt: null,
      ...(input.note ? { note: input.note } : {}),
    }));
    return callId;
  }

  settle(callId: string, actualMicros: number, note?: string): void {
    if (!Number.isSafeInteger(actualMicros) || actualMicros < 0) {
      throw new Error('Settled cost must be a non-negative integer.');
    }
    const index = this.entries.findIndex(entry => entry.callId === callId);
    if (index < 0) throw new Error(`Unknown budget callId "${callId}".`);
    const existing = this.entries[index]!;
    if (existing.status !== 'held') return;
    this.entries[index] = Object.freeze({
      ...existing,
      settledMicros: actualMicros,
      status: 'settled',
      finishedAt: new Date().toISOString(),
      ...(note ? { note } : {}),
    });
  }

  /** Keeps the full hold when a request may have reached the provider without a verified charge. */
  settleFailClosed(callId: string, note?: string): void {
    const index = this.entries.findIndex(entry => entry.callId === callId);
    if (index < 0) throw new Error(`Unknown budget callId "${callId}".`);
    const existing = this.entries[index]!;
    if (existing.status !== 'held') return;
    this.entries[index] = Object.freeze({
      ...existing,
      settledMicros: existing.holdMicros,
      status: 'fail-closed',
      finishedAt: new Date().toISOString(),
      ...(note ? { note } : {}),
    });
  }

  /** Releases a hold only when the provider request is guaranteed not to have been dispatched. */
  releaseUnsent(callId: string, note?: string): void {
    const index = this.entries.findIndex(entry => entry.callId === callId);
    if (index < 0) throw new Error(`Unknown budget callId "${callId}".`);
    const existing = this.entries[index]!;
    if (existing.status !== 'held') return;
    this.entries[index] = Object.freeze({
      ...existing,
      settledMicros: 0,
      status: 'released',
      finishedAt: new Date().toISOString(),
      ...(note ? { note } : {}),
    });
  }

  private async runLocked<T>(fn: () => Promise<T>): Promise<T> {
    if (this.ledgerPath) {
      return await withCrossProcessFileLock(this.ledgerPath, fn);
    }
    return await withInProcessMutex(this.memoryMutexKey, fn);
  }

  private async reloadFromDiskUnlocked(): Promise<void> {
    if (!this.ledgerPath) return;
    try {
      const text = await readFile(this.ledgerPath, 'utf8');
      const parsed = parseLedgerSnapshotText(text, this.ledgerPath);
      if (typeof parsed.budgetMicros === 'number' && Number.isSafeInteger(parsed.budgetMicros) && parsed.budgetMicros >= 0) {
        this.budgetMicros = Math.min(this.budgetMicros, parsed.budgetMicros);
      }
      this.entries = [...parsed.entries];
      this.loaded = parsed.entries;
      this.sequence = maxCallSequence(this.entries);
    } catch (error) {
      if (isErrno(error, 'ENOENT')) return;
      throw error;
    }
  }

  private async writeToDiskUnlocked(): Promise<void> {
    if (!this.ledgerPath) return;
    await writeEvalJsonAtomic(this.ledgerPath, this.snapshot());
    // Judge calls are also counted, not capped, in the shared record. Image calls go through a worker, whose ledger has them.
    const run = spendRunKey(dirname(this.ledgerPath));
    for (const entry of this.entries.filter(item => item.kind === 'judge' && !this.loaded.includes(item))) {
      await recordSpend(machineSpendLogPath(), { event: entry.status === 'held' ? 'reserved' : entry.status === 'released' ? 'released' : 'settled', tool: 'eval-judge',
        run, call: spendCallKey('eval-judge', run, entry.callId, entry.startedAt),
        micros: entry.settledMicros ?? entry.holdMicros, reservedMicros: entry.holdMicros, at: entry.finishedAt ?? entry.startedAt });
    }
    this.loaded = this.entries;
  }

  /** Reloads the latest persisted ledger state under lock so cross-process holds and settlements are visible. */
  async refresh(): Promise<BudgetLedgerSnapshot> {
    return await this.runLocked(async () => {
      await this.reloadFromDiskUnlocked();
      return this.snapshot();
    });
  }

  /** Atomically checks the shared cap across processes, records a hold, and persists before returning. */
  async reserveAtomic(input: ReserveBudgetInput): Promise<string> {
    return await this.runLocked(async () => {
      await this.reloadFromDiskUnlocked();
      const callId = this.reserve(input);
      await this.writeToDiskUnlocked();
      this.attemptCalls.add(callId);
      return callId;
    });
  }

  /**
   * Reserves atomically under the exact same hard cap as `reserveAtomic`, but when parallel workers
   * temporarily fill the ceiling with in-flight upper-bound holds (while settled + nextHold <= cap),
   * waits up to `maxWaitMs` for sibling holds to settle instead of aborting early.
   * Fails closed immediately whenever settled + nextHold exceeds the cap or no holds are in flight.
   */
  async reserveAtomicWaiting(
    input: ReserveBudgetInput,
    options: { readonly maxWaitMs?: number; readonly pollIntervalMs?: number; readonly signal?: AbortSignal } = {},
  ): Promise<string> {
    const maxWaitMs = options.maxWaitMs ?? 120_000;
    const pollIntervalMs = options.pollIntervalMs ?? 200;
    const deadline = Date.now() + maxWaitMs;
    for (;;) {
      if (options.signal?.aborted) {
        throw options.signal.reason ?? new Error('Aborted while waiting for budget hold capacity.');
      }
      try {
        return await this.reserveAtomic(input);
      } catch (error) {
        if (!(error instanceof EvalBudgetExceededError)) throw error;
        if (error.heldMicros <= 0 || error.settledMicros + error.requestedHoldMicros > error.budgetMicros) {
          throw error;
        }
        const remainingMs = deadline - Date.now();
        if (remainingMs <= 0) throw error;
        await new Promise<void>((resolveWait, rejectWait) => {
          const onAbort = () => {
            clearTimeout(timer);
            rejectWait(options.signal?.reason ?? new Error('Aborted while waiting for budget hold capacity.'));
          };
          const timer = setTimeout(() => {
            options.signal?.removeEventListener('abort', onAbort);
            resolveWait();
          }, Math.min(pollIntervalMs, remainingMs));
          options.signal?.addEventListener('abort', onAbort, { once: true });
        });
      }
    }
  }

  /** Atomically settles a held reservation across processes and persists the updated ledger. */
  async settleAtomic(callId: string, actualMicros: number, note?: string): Promise<void> {
    await this.runLocked(async () => {
      await this.reloadFromDiskUnlocked();
      this.settle(callId, actualMicros, note);
      await this.writeToDiskUnlocked();
    });
  }

  /** Atomically settles a held reservation fail-closed (retaining full hold) and persists the ledger. */
  async settleFailClosedAtomic(callId: string, note?: string): Promise<void> {
    await this.runLocked(async () => {
      await this.reloadFromDiskUnlocked();
      this.settleFailClosed(callId, note);
      await this.writeToDiskUnlocked();
    });
  }

  /** Atomically releases an unsent hold across processes and persists the ledger. */
  async releaseUnsentAtomic(callId: string, note?: string): Promise<void> {
    await this.runLocked(async () => {
      await this.reloadFromDiskUnlocked();
      this.releaseUnsent(callId, note);
      await this.writeToDiskUnlocked();
    });
  }

  /** A dispatched call without a final receipt keeps its entire hold. Other scopes may still be running. */
  async closeAttempt(orphanedCalls: readonly string[] = []): Promise<BudgetLedgerSnapshot> {
    return this.runLocked(async () => {
      await this.reloadFromDiskUnlocked();
      for (const id of [...orphanedCalls, ...this.attemptCalls]) {
        this.settleFailClosed(id, 'Evaluation stopped without a confirmed provider charge');
      }
      await this.writeToDiskUnlocked();
      return this.snapshot();
    });
  }

  snapshot(): BudgetLedgerSnapshot {
    return Object.freeze({
      budgetMicros: this.budgetMicros,
      settledMicros: this.settledMicros(),
      heldMicros: this.heldMicros(),
      entries: Object.freeze([...this.entries]),
    });
  }

  async persist(): Promise<void> {
    if (!this.ledgerPath) return;
    await this.runLocked(async () => {
      await this.writeToDiskUnlocked();
    });
  }
}
