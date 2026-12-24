import type { Server } from 'node:net';
import { mkdir, open } from 'node:fs/promises';
import { dirname } from 'node:path';
import { acquireLoopbackLock, releaseLoopbackLock, resolveSpendLedgerRealPath, type ImageReservationRecord } from '../generalImageWorker/imageReservationLedger';
import { effectiveSpendCallChargedMicros } from '@/lib/automation/generalImage/spendLedgerProtocol';
import { failedSpendLog, openSharedCalls, readToolSpendFile, spendCallKey, spendRunKey, wouldExceedCombinedDailyLimit, type SpendEvent, type SpendLogEntry } from './read';

export interface SpendRecordInput {
  readonly event: SpendEvent;
  readonly tool: string;
  /** From `spendRunKey` and `spendCallKey`: hashes, so no folder or photo name reaches the file. */
  readonly run: string;
  readonly call: string;
  readonly micros: number;
  readonly reservedMicros: number;
  readonly model?: string;
  readonly at?: string;
}

const LOCK_WAIT_MS = 500;

async function lock(path: string): Promise<Server | null> {
  const realPath = await resolveSpendLedgerRealPath(path);
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    const server = await acquireLoopbackLock(realPath);
    if (server || Date.now() >= deadline) return server;
    await new Promise(resolve => setTimeout(resolve, 5 + Math.random() * 10));
  }
}

async function append(path: string, entry: SpendLogEntry): Promise<void> {
  const file = await open(path, 'a', 0o600);
  try {
    // The leading newline ends a line that a crash cut short, so it cannot swallow this one.
    await file.writeFile('\n' + JSON.stringify(entry) + '\n');
    await file.sync();
  } finally { await file.close(); }
}

/**
 * Adds one line to the shared record of uncapped spending. It never throws and never refuses, so it cannot change whether
 * a paid call happens. If the record cannot be written the line goes to a file beside it, which the total also reads, and
 * stderr says so. A lock that stays busy does not lose the line either: one append of one line is whole on its own.
 */
export async function recordSpend(logPath: string | null, input: SpendRecordInput): Promise<void> {
  if (logPath === null) return;
  const { model, at, ...rest } = input;
  const entry: SpendLogEntry = { v: 1, ...rest, at: at ?? new Date().toISOString(), capped: false,
    ...(model && /^[\w.:/-]{1,80}$/u.test(model) ? { model } : {}) };
  let held: Server | null = null;
  try {
    await mkdir(dirname(logPath), { recursive: true, mode: 0o700 });
    held = await lock(logPath);
    const exceeds = input.event === 'reserved' ? await wouldExceedCombinedDailyLimit(input.reservedMicros, dirname(logPath)).catch(() => null) : null;
    await append(logPath, exceeds === null ? entry : { ...entry, wouldExceedDailyLimit: exceeds });
  } catch (error) {
    const kept = await append(failedSpendLog(logPath), entry).then(() => true, () => false);
    // A closed terminal can make this throw, and callers sit between a hold and its call: nothing may escape to them.
    try { process.stderr.write(`SPEND RECORDING FAILED (${error instanceof Error && 'code' in error ? String(error.code) : 'unknown error'}): ${entry.tool} ${entry.event} $${(entry.micros / 1_000_000).toFixed(6)}. `
      + (kept ? 'The line was kept in the fallback record.\n' : 'The spend total will be short by this amount.\n')); } catch { /* Nowhere left to say it. */ }
  } finally {
    if (held) await releaseLoopbackLock(held).catch(() => undefined);
  }
}

/**
 * A run that was stopped after it wrote a charge to its own file and before it wrote it here left a hold open that nothing
 * else would ever close. This writes the charge its own file has.
 */
export async function closeSharedHolds(logPath: string, toolFile: string): Promise<void> {
  const own = await readToolSpendFile(toolFile).catch((error: unknown) => { if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return []; throw error; });
  const settled = own.filter(call => call.call !== null && call.chargedMicros !== null);
  if (!settled.length) return;
  const open = await openSharedCalls(logPath);
  for (const { call, tool, run, chargedMicros, reservedMicros, at } of settled) {
    if (open.has(call!)) await recordSpend(logPath, { event: 'settled', tool, run, call: call!, micros: chargedMicros!, reservedMicros, at: new Date(at).toISOString() });
  }
}

interface AuthoringCall { readonly ordinal: number; readonly status: 'reserved' | 'actual' | 'uncertain'; readonly reservedMicros: number; readonly chargedMicros: number; readonly model: string }

/** `sent` is how many calls were dispatched; a call past it closed without leaving the machine. */
export async function recordAuthoringCall(logPath: string | null, tool: 'method-authoring' | 'capability-authoring', runId: string, call: AuthoringCall | undefined, sent: number): Promise<void> {
  if (!call) return;
  const event = call.status === 'reserved' ? 'reserved' : call.status === 'uncertain' ? 'unconfirmed' : call.ordinal > sent ? 'released' : 'settled';
  await recordSpend(logPath, { event, tool, run: spendRunKey(runId), call: spendCallKey(tool, runId, call.ordinal), model: call.model,
    micros: event === 'reserved' || event === 'unconfirmed' ? call.reservedMicros : call.chargedMicros, reservedMicros: call.reservedMicros });
}

/** For an engine whose ledger lives in memory: each change of a call is also added to the shared record. */
export function spendLedgerMirror(logPath: string, tool: string) {
  const run = spendRunKey(`${tool}:${String(process.pid)}:${String(Date.now())}`);
  return async (record: ImageReservationRecord, previous: ImageReservationRecord | undefined): Promise<void> => {
    if (record.status === 'held' && previous) return;
    const event = record.status === 'held' ? 'reserved' : record.status === 'cleared' ? 'released' : record.status;
    await recordSpend(logPath, { event, tool, run, call: spendCallKey(tool, run, record.reservationId), reservedMicros: record.reservedMicros,
      micros: event === 'settled' ? effectiveSpendCallChargedMicros(record) : event === 'released' ? 0 : record.reservedMicros });
  };
}
