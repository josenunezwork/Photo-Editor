import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { BudgetLedgerEntry, BudgetLedgerSnapshot } from './types';

export const DEFAULT_EVAL_BUDGET_MICROS = 8_000_000;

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

export class EvalTaskCallCapError extends Error {
  readonly code = 'eval-task-call-cap';
  constructor(readonly taskRunId: string, readonly usedCalls: number, readonly cap: number) {
    super(`Task ${taskRunId} reached its per-task paid-call cap (${usedCalls}/${cap}).`);
    this.name = 'EvalTaskCallCapError';
  }
}

/**
 * Enforces a hard cumulative spend ceiling across all tasks and judge calls.
 * Reservations are checked fail-closed before dispatch so settled + held never exceeds budgetMicros.
 */
export class EvalBudgetTracker {
  private readonly budgetMicros: number;
  private entries: BudgetLedgerEntry[];
  private sequence = 0;
  private readonly ledgerPath: string | null;

  constructor(options: { readonly budgetMicros?: number; readonly ledgerPath?: string | null; readonly initial?: BudgetLedgerSnapshot } = {}) {
    const budgetMicros = options.budgetMicros ?? options.initial?.budgetMicros ?? DEFAULT_EVAL_BUDGET_MICROS;
    if (!Number.isSafeInteger(budgetMicros) || budgetMicros < 0) {
      throw new Error('Budget ceiling must be a non-negative integer in micros.');
    }
    this.budgetMicros = budgetMicros;
    this.ledgerPath = options.ledgerPath ?? null;
    this.entries = options.initial ? [...options.initial.entries] : [];
    this.sequence = this.entries.length;
  }

  static async open(ledgerPath: string, budgetMicros = DEFAULT_EVAL_BUDGET_MICROS): Promise<EvalBudgetTracker> {
    try {
      const text = await readFile(ledgerPath, 'utf8');
      const parsed = JSON.parse(text) as BudgetLedgerSnapshot;
      if (parsed && Array.isArray(parsed.entries)) {
        // Any in-flight hold left behind by a crashed prior run remains held fail-closed.
        return new EvalBudgetTracker({
          budgetMicros: Math.min(budgetMicros, parsed.budgetMicros ?? budgetMicros),
          ledgerPath,
          initial: parsed,
        });
      }
    } catch {
      // Fresh ledger on first run.
    }
    return new EvalBudgetTracker({ budgetMicros, ledgerPath });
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
    return this.settledMicros() + this.heldMicros() + holdMicros <= this.budgetMicros;
  }

  taskImageCalls(taskRunId: string): number {
    return this.entries.filter(
      entry => entry.taskRunId === taskRunId
        && (entry.kind === 'image-edit' || entry.kind === 'image-variants')
        && entry.status !== 'released',
    ).length;
  }

  reserve(input: {
    readonly taskRunId: string;
    readonly kind: BudgetLedgerEntry['kind'];
    readonly holdMicros: number;
    readonly taskImageCap?: number;
    readonly callWeight?: number;
    readonly note?: string;
  }): string {
    if (!Number.isSafeInteger(input.holdMicros) || input.holdMicros < 0) {
      throw new Error('Reservation holdMicros must be a non-negative integer.');
    }
    if ((input.kind === 'image-edit' || input.kind === 'image-variants') && input.taskImageCap !== undefined) {
      const used = this.taskImageCalls(input.taskRunId);
      const weight = input.callWeight ?? 1;
      if (used + weight > input.taskImageCap) {
        throw new EvalTaskCallCapError(input.taskRunId, used, input.taskImageCap);
      }
    }
    const settled = this.settledMicros();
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
    await mkdir(dirname(this.ledgerPath), { recursive: true });
    await writeFile(this.ledgerPath, JSON.stringify(this.snapshot(), null, 2) + '\n', 'utf8');
  }
}
