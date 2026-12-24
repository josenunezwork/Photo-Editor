/**
 * One total of what the tools on this machine spent. Two files sit side by side in the engine's state directory:
 *
 * - `image-reservations.json`: the worker's reservation ledger. Its session and daily caps bind every record in it.
 * - `uncapped-spend.jsonl`: every other paid path, counted and not capped. It is a separate file because the worker locks
 *   its ledger for its whole life, and because any record in that ledger uses up the daily cap. No cap reads this file.
 *
 * Reading takes no lock and changes no record. It writes one thing: the ledger's marker, where a ledger has none, so that a
 * ledger lost later is not read as a first run.
 */
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { isRecord } from '@/lib/guards';
import { DAILY_SPEND_WINDOW_MS, DEFAULT_SPEND_CAPS, readSpendLedgerFile } from '../generalImageWorker/imageReservationLedger';

export type SpendEvent = 'reserved' | 'settled' | 'released' | 'unconfirmed';
/** One line. It holds amounts, tool, model, hashed run and call ids and time: never a key, a prompt, a path or a photo name. */
export interface SpendLogEntry {
  readonly v: 1;
  readonly event: SpendEvent;
  readonly at: string;
  readonly tool: string;
  readonly run: string;
  readonly call: string;
  /** The hold on `reserved`; the charge on `settled`; 0 on `released`; the hold still counted on `unconfirmed`. */
  readonly micros: number;
  readonly reservedMicros: number;
  readonly capped: false;
  readonly model?: string;
  /** On `reserved` only: a combined daily limit equal to the engine's daily cap would have refused this call. Nothing did. */
  readonly wouldExceedDailyLimit?: boolean;
}

export interface SpendCall {
  readonly tool: string;
  readonly run: string;
  readonly capped: boolean;
  readonly reservedMicros: number;
  /** Null while the hold is open; it then counts at `reservedMicros`, because the provider may have billed it. */
  readonly chargedMicros: number | null;
  readonly at: number;
}
export interface SpendRecords {
  readonly calls: readonly SpendCall[];
  readonly dailyCapMicros: number;
  /** Lines written to the fallback file because the shared log refused them. They are included in `calls`. */
  readonly recordingFailures: number;
  /** A whole file could not be read, so no sum over these records can be trusted. */
  readonly unreadable: boolean;
  /** Anything that means the total may be short. */
  readonly problems: readonly string[];
}

const LEDGER_FILE = 'image-reservations.json';
const digest = (value: string, length: number) => createHash('sha256').update(value).digest('hex').slice(0, length);

/** A run is named by a hash of its folder (or run id), so the record can group a project without naming it. */
export function spendRunKey(folderOrRunId: string): string {
  let name = folderOrRunId;
  try { name = realpathSync(folderOrRunId); } catch { /* A run id, or a folder that is gone. */ }
  return digest(name, 12);
}
export const spendCallKey = (tool: string, ...parts: readonly (string | number)[]) => digest([tool, ...parts].join('\n'), 24);

export const spendLogBeside = (ledgerPath: string) => join(dirname(ledgerPath), 'uncapped-spend.jsonl');
export const failedSpendLog = (logPath: string) => logPath.replace(/\.jsonl$/u, '') + '.failed.jsonl';
export const machineSpendDirectory = () => join(homedir(), 'Library', 'Application Support', 'GIMPshop Web');
/** The log a command-line tool adds to. Null under the test runner: a stubbed charge must never reach the real total. */
export function machineSpendLogPath(environment: NodeJS.ProcessEnv = process.env): string | null {
  return environment.VITEST ? null : join(machineSpendDirectory(), 'uncapped-spend.jsonl');
}

const count = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const missing = (error: unknown) => error instanceof Error && 'code' in error && error.code === 'ENOENT';

function parseEntry(line: string): SpendLogEntry | null {
  try {
    const row: unknown = JSON.parse(line);
    return isRecord(row) && row.v === 1 && ['reserved', 'settled', 'released', 'unconfirmed'].includes(row.event as string)
      && typeof row.at === 'string' && Number.isFinite(Date.parse(row.at)) && typeof row.tool === 'string' && typeof row.run === 'string'
      && typeof row.call === 'string' && count(row.micros) && count(row.reservedMicros) ? row as unknown as SpendLogEntry : null;
  } catch { return null; }
}

/** The calls of a log that began and have no end in it. */
export async function openSharedCalls(logPath: string): Promise<ReadonlySet<string>> {
  const calls = new Map<string, FoldedCall>();
  const entries = (await Promise.all([logPath, failedSpendLog(logPath)].map(readLog))).flatMap(log => log.entries);
  for (const entry of entries.sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) fold(calls, entry);
  return new Set([...calls.values()].filter(call => !call.finished).map(call => call.call));
}

interface FoldedCall extends SpendCall { readonly call: string; readonly finished: boolean }

async function readLog(path: string): Promise<{ entries: SpendLogEntry[]; damaged: number }> {
  const text = await readFile(path, 'utf8').catch((error: unknown) => { if (missing(error)) return ''; throw error; });
  const parsed = text.split('\n').filter(Boolean).map(parseEntry);
  const entries = parsed.filter(entry => entry !== null);
  return { entries, damaged: parsed.length - entries.length };
}

function fold(calls: Map<string, FoldedCall>, entry: SpendLogEntry): void {
  let before = calls.get(entry.call);
  const closed = entry.event === 'settled' || entry.event === 'released', at = Date.parse(entry.at);
  // Some ids come from the output folder's name, so deleting a folder and running again repeats them. A later hold is a new
  // paid call: the earlier one keeps its charge under a key of its own.
  if (before && entry.event === 'reserved' && at > before.at) {
    calls.set(`${entry.call}@${String(before.at)}`, before);
    before = undefined;
  }
  // A repeated or late line never lowers a charge: the higher settlement counts, as it does in the worker's ledger.
  if (before && before.chargedMicros !== null && (!closed || entry.micros <= before.chargedMicros)) return;
  // The batch settles without its hold's amount, so the larger figure is the hold.
  calls.set(entry.call, { call: entry.call, tool: entry.tool, run: entry.run, capped: false, reservedMicros: Math.max(before?.reservedMicros ?? 0, entry.reservedMicros),
    chargedMicros: closed ? entry.micros : null, at, finished: entry.event !== 'reserved' });
}

/** A call read from a tool's own file. `call` is null when that format has no id shared with the log; `at` then matches. */
interface OwnCall { readonly call: string | null; readonly tool: string; readonly run: string; readonly reservedMicros: number; readonly chargedMicros: number | null; readonly at: number }

/** Adds what the log is missing: charges older than it, and calls it only saw begin. */
function merge(calls: Map<string, FoldedCall>, own: readonly OwnCall[]): void {
  const times = new Set([...calls.values()].map(call => `${call.tool}@${String(call.at)}`));
  own.forEach((item, index) => {
    if (item.call === null) {
      if (!times.has(`${item.tool}@${String(item.at)}`)) calls.set(`${item.run}:${item.tool}:${String(item.at)}:${String(index)}`, { ...item, call: '', capped: false, finished: true });
      return;
    }
    const logged = calls.get(item.call);
    if (!logged || !logged.finished) calls.set(item.call, { ...item, call: item.call, capped: false, finished: item.chargedMicros !== null });
  });
}

async function readAuthorReceipts(stateDirectory: string, tool: string): Promise<OwnCall[]> {
  const root = join(stateDirectory, tool);
  const runs = await readdir(root).catch((error: unknown) => { if (missing(error)) return []; throw error; });
  const own: OwnCall[] = [];
  for (const run of runs) {
    const path = join(root, run, 'receipt.json');
    const text = await readFile(path, 'utf8').catch((error: unknown) => { if (missing(error)) return null; throw error; });
    if (text !== null) own.push(...authorCalls(JSON.parse(text), tool, run, (await stat(path)).mtimeMs));
  }
  return own;
}

/** A route receipt (`{ calls, ledger }`) or the command's bare ledger. A hold past the dispatched count was never sent. */
function authorCalls(value: unknown, tool: string, runId: string, at: number): OwnCall[] {
  const receipt = isRecord(value) && isRecord(value.ledger) ? value.ledger : value;
  if (!isRecord(receipt) || !Array.isArray(receipt.calls)) throw new Error('not an authoring receipt');
  const sent = isRecord(value) && typeof value.calls === 'number' ? value.calls : receipt.calls.length;
  return receipt.calls.map((call: unknown): OwnCall => {
    if (!isRecord(call) || !count(call.ordinal) || !count(call.reservedMicros) || !count(call.chargedMicros)) throw new Error('damaged authoring receipt');
    return { call: spendCallKey(tool, runId, call.ordinal), tool, run: spendRunKey(runId), reservedMicros: call.reservedMicros,
      chargedMicros: call.status === 'actual' ? call.chargedMicros : call.ordinal > sent ? 0 : null, at };
  });
}

/**
 * Reads one spend file a tool wrote for itself, whichever of the known formats it is in. A call's id includes its folder:
 * two runs started together do share photo ids and millisecond times. So a folder moved after its charges were shared
 * counts twice when it is named here; the total errs high, never low.
 */
export async function readToolSpendFile(path: string): Promise<OwnCall[]> {
  const text = await readFile(path, 'utf8');
  const fallbackAt = (await stat(path)).mtimeMs;
  const folder = dirname(resolve(path)), run = spendRunKey(folder);
  if (basename(path) === 'author-ledger.json') return authorCalls(JSON.parse(text), 'method-authoring', authorRunId(folder), fallbackAt);
  if (path.endsWith('.json')) {
    const value: unknown = JSON.parse(text);
    if (!isRecord(value) || !Array.isArray(value.entries)) throw new Error('unknown format');
    // Image calls in an evaluation budget went through a worker, whose own ledger has them.
    return value.entries.filter(isRecord).filter(entry => entry.kind === 'judge').map((entry): OwnCall => ({
      call: spendCallKey('eval-judge', run, String(entry.callId), String(entry.startedAt)), tool: 'eval-judge', run,
      reservedMicros: Number(entry.holdMicros), chargedMicros: entry.status === 'held' ? null : Number(entry.settledMicros ?? entry.holdMicros),
      at: Date.parse(String(entry.finishedAt ?? entry.startedAt)) }));
  }
  const own = new Map<string, OwnCall>();
  const lines = text.split('\n').filter(Boolean);
  lines.forEach((line, index) => {
    let row: unknown;
    try { row = JSON.parse(line); } catch (error) { if (index === lines.length - 1) return; throw error; }
    if (!isRecord(row)) throw new Error('unknown format');
    const time = (value: unknown) => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? Date.parse(value) : fallbackAt;
    if (typeof row.costUsd === 'number') {
      const micros = Math.ceil(row.costUsd * 1_000_000);
      if (row.skipped === undefined) own.set(String(index), { call: null, tool: 'code' in row ? 'eval-compare' : 'eval-nb3', run, reservedMicros: typeof row.heldUsd === 'number' ? Math.ceil(row.heldUsd * 1_000_000) : micros, chargedMicros: micros, at: time(row.at) });
      return;
    }
    if (row.event === 'case-outcome' || row.event === 'job' || row.mode === 'dry-run') return;
    const hold = (key: string, tool: string, call: string, micros: unknown) =>
      own.set(key, { call, tool, run, reservedMicros: Number(micros), chargedMicros: null, at: time(row.at ?? row.timestamp) });
    const close = (key: string, micros: unknown) => {
      const held = own.get(key);
      if (held) own.set(key, { ...held, chargedMicros: Number(micros), at: time(row.at ?? row.timestamp) });
    };
    if (typeof row.reservationId === 'number') {
      const key = String(row.reservationId);
      if (row.event === 'call-reserved') hold(key, 'eval-pilot', spendCallKey('eval-pilot', run, key), row.reservedMicros);
      else close(key, row.settledMicros);
    } else if (basename(path) === 'batch-ledger.jsonl') {
      // The first batch runs wrote no round number; they had only one.
      const round = Number(row.round ?? 1), key = `${String(round)}:${String(row.id)}`;
      if (row.event === 'reserved') hold(key, 'clean-plate-batch', spendCallKey('clean-plate-batch', run, round, String(row.id)), row.micros);
      else if (row.event === 'settled' || row.status === 'not-submitted') close(key, row.micros);
    } else if (typeof row.spendCapMicros === 'number' || typeof row.capMicros === 'number') {
      const tool = row.spendCapMicros === undefined ? 'paid-outline' : 'clean-plate';
      // One id can hold again after it settled, so each hold keeps its own entry; `open` points at the latest.
      const open = `open:${String(row.id)}`;
      if (row.event === 'reserved') {
        const previous = own.get(open);
        if (previous) own.set(`done:${String(index)}`, previous);
        hold(open, tool, spendCallKey(tool, run, String(row.id), Number(row.attempt ?? 1), String(row.timestamp ?? row.at)), row.micros);
      } else close(open, row.micros);
    } else throw new Error('unknown format');
  });
  return [...own.values()];
}
/** The command's run id lives in its admission, not its ledger, so its folder names the run. */
export const authorRunId = (folder: string) => spendRunKey(folder);

const TOOL_FILES = ['spend-ledger.jsonl', 'batch-ledger.jsonl', 'author-ledger.json', join('outline', 'spend-ledger.jsonl')];

/** Every record in one engine state directory, plus any older tool files or output folders named in `toolFiles`. */
export async function readSpendRecords(stateDirectory: string, options: Readonly<{ receipts?: boolean; toolFiles?: readonly string[] }> = {}): Promise<SpendRecords> {
  const problems: string[] = [];
  let unreadable = false;
  const attempt = async <T>(label: string, read: () => Promise<T>, otherwise: T): Promise<T> => {
    try { return await read(); } catch (error) { unreadable = true; problems.push(`${label} could not be read (${error instanceof Error ? error.message : 'unknown error'}).`); return otherwise; }
  };
  const ledger = await readSpendLedgerFile(join(stateDirectory, LEDGER_FILE));
  if (ledger.state === 'unreadable') { unreadable = true; problems.push("The image engine's spending record could not be read."); }
  if (ledger.state === 'ready' && ledger.priorSpendUnknown) problems.push("The image engine's spending record was reset, so spending before the reset is unknown.");
  const capped = ledger.state !== 'ready' ? [] : ledger.calls.map((call): SpendCall => ({
    tool: call.kind === 'image' ? 'engine-images' : 'engine-model', run: spendRunKey(call.assignmentId), capped: true,
    reservedMicros: call.reservedMicros, chargedMicros: call.chargedMicros, at: call.at }));

  const logPath = spendLogBeside(join(stateDirectory, LEDGER_FILE));
  const empty = { entries: [] as SpendLogEntry[], damaged: 0 };
  const log = await attempt('The shared record of uncapped spending', () => readLog(logPath), empty);
  const failed = await attempt('The fallback spending record', () => readLog(failedSpendLog(logPath)), empty);
  const calls = new Map<string, FoldedCall>();
  // In time order across both files, so a line that fell back lands where it belongs and counts once.
  for (const entry of [...log.entries, ...failed.entries].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) fold(calls, entry);
  if (log.damaged + failed.damaged > 0) problems.push(`${String(log.damaged + failed.damaged)} damaged line(s) in the record of uncapped spending were skipped.`);
  if (options.receipts !== false) for (const tool of ['method-authoring', 'capability-authoring']) {
    merge(calls, await attempt(`The ${tool} receipts`, () => readAuthorReceipts(stateDirectory, tool), []));
  }
  for (const named of options.toolFiles ?? []) {
    const folder = await stat(named).then(info => info.isDirectory(), () => false);
    const paths = folder ? TOOL_FILES.map(name => join(named, name)) : [named];
    for (const path of paths) {
      if (folder && !await stat(path).then(() => true, () => false)) continue;
      merge(calls, await attempt(path, () => readToolSpendFile(path), []));
    }
  }
  return { calls: [...capped, ...calls.values()], problems, unreadable, recordingFailures: failed.entries.length,
    dailyCapMicros: ledger.state === 'ready' ? ledger.dailyMicros : DEFAULT_SPEND_CAPS.dailyMicros };
}

export const countedMicros = (call: SpendCall) => call.chargedMicros ?? call.reservedMicros;

/** The engine's own daily rule, over every tool: charges of the last 24 hours plus every open hold, however old. */
export function rollingDayMicros(calls: readonly SpendCall[], now = Date.now()): number {
  return calls.reduce((sum, call) => call.chargedMicros === null || call.at >= now - DAILY_SPEND_WINDOW_MS ? sum + countedMicros(call) : sum, 0);
}

/**
 * Would one more call of `amountMicros` pass the engine's daily cap if that cap covered every tool? Recorded, never
 * enforced: refusing calls under one limit is the owner's decision. Null when a record is unreadable.
 */
export async function wouldExceedCombinedDailyLimit(amountMicros: number, stateDirectory = machineSpendDirectory()): Promise<boolean | null> {
  const { calls, dailyCapMicros, unreadable } = await readSpendRecords(stateDirectory, { receipts: false });
  return unreadable ? null : rollingDayMicros(calls) + amountMicros > dailyCapMicros;
}
