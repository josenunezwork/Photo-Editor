// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
// 1. Contracts — records, limits and the ledger interface
// 2. Paths and the port lock — real path, links to nothing, the lock and its retry
// 3. Reading and writing the record — versions, markers and atomic writes
// 4. Spending rules — holds, settlements, caps and snapshots
// 5. Opening and the live ledger — load after the lock, reservations, close
// Search for "── N." to jump. Readers that parse this file as text: none.

import { createHash, randomBytes } from 'node:crypto';
import { link, lstat, mkdir, readFile, readlink, realpath, rename, symlink, unlink, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:net';
import { basename, dirname, join, resolve } from 'node:path';
import { isRecord } from '@/lib/guards';
import {
  MAX_SANE_IMAGE_CHARGE_MICROS,
  SPEND_LEDGER_LOCKED_MESSAGE,
  SPEND_LEDGER_UNREADABLE_MESSAGE,
  effectiveSpendCallChargedMicros,
  effectiveSpendCallOverageMicros,
  parseGeneralImageSpendCallEntry,
  parseGeneralImageSpendUnmatchedReceipt,
  serializeGeneralImageSpendCallEntry,
  serializeGeneralImageSpendConflictReceipt,
  serializeGeneralImageSpendLedgerSnapshot,
  serializeGeneralImageSpendUnmatchedReceipt,
  type GeneralImageSpendCallEntry,
  type GeneralImageSpendLedgerHealth,
  type GeneralImageSpendLedgerSnapshot,
  type GeneralImageSpendUnmatchedReceipt,
  type GeneralImageWorkerSpendCapsRefusal,
} from '@/lib/automation/generalImage/spendLedgerProtocol';
import type { GeneralImageImageUsage, GeneralImageOutboundDisclosure, GeneralImageUpstreamFailureReason, GeneralImageUsageStatus } from '@/lib/automation/generalImage/types';
import { createSpendCapGate, parseSpendCapRaise, type SpendCapRaiseEntry } from './spendCapRaise';
import { parseImageEscalationDisclosure, type ImageEscalationDisclosure, type ImageEscalationOutcome } from './imageEscalationReceipt';

// ── 1. Contracts ──

export type ImageReservationRecord = GeneralImageSpendCallEntry;

export interface ImageSpendSettlement {
  readonly chargedMicros: number;
  readonly costStatus: 'actual' | 'reported' | 'upper-bound';
  readonly estimated: boolean;
  readonly invalidUsageFlag?: boolean;
  readonly usage?: GeneralImageImageUsage;
  readonly usageStatus?: GeneralImageUsageStatus;
  readonly upstreamFailure?: GeneralImageUpstreamFailureReason;
  readonly disclosure?: GeneralImageOutboundDisclosure;
  readonly escalationOutcome?: ImageEscalationOutcome;
}

export interface AssignmentAllowanceCheckResult {
  readonly ok: boolean;
  readonly reason?: 'allowance-mismatch' | 'ledger-unreadable' | 'ledger-locked' | 'invalid-allowance';
  readonly snapshot: GeneralImageSpendLedgerSnapshot | null;
}

export interface ResetUnreadableResult {
  readonly ok: boolean;
  readonly archivedPath?: string;
  readonly priorSpendUnknown: boolean;
}

export interface AssignmentSpendLimits {
  readonly modelMicros: number;
  readonly totalMicros: number;
}

export interface WorkerSpendCaps {
  readonly sessionMicros: number;
  readonly dailyMicros: number;
}

type SpendKind = 'image' | 'model';

export interface ImageReservationLedger {
  health(): GeneralImageSpendLedgerHealth;
  healthMessage(): string | null;
  priorSpendUnknown(): boolean;
  spendCaps(): WorkerSpendCaps;
  /** Null once applied. A raise is refused until it carries the confirmation this ledger issued for those amounts. */
  setSpendCaps(caps: WorkerSpendCaps, confirmation?: string | null): Promise<GeneralImageWorkerSpendCapsRefusal | null>;
  checkOrCreateAssignment(assignmentId: string, allowanceMicros: number, limits?: AssignmentSpendLimits): Promise<AssignmentAllowanceCheckResult>;
  ensureAssignment(assignmentId: string, allowanceMicros: number): Promise<boolean>;
  setAllowance(assignmentId: string, allowanceMicros: number): Promise<GeneralImageSpendLedgerSnapshot | null>;
  reserve(record: Readonly<{ reservationId: string; assignmentId: string; taskId: string; reservedMicros: number }>): Promise<boolean>;
  watchAssignmentDispatch(assignmentId: string, signal: AbortSignal): Readonly<{ signal: AbortSignal; release(): void }>;
  reserveAssignmentCall(
    kind: SpendKind,
    record: Readonly<{ reservationId: string; assignmentId: string; taskId: string; reservedMicros: number }>,
    signal: AbortSignal,
  ): Promise<boolean>;
  reserveMany(
    assignmentId: string,
    taskId: string,
    items: readonly Readonly<{ reservationId: string; reservedMicros: number }>[],
  ): Promise<boolean>;
  admitForDispatch(reservationId: string): Promise<boolean>;
  recordImageEscalation(disclosure: ImageEscalationDisclosure, signal: AbortSignal): Promise<boolean>;
  admitBatchForDispatch(reservationIds: readonly string[]): Promise<boolean>;
  settle(reservationId: string, settlement: ImageSpendSettlement, fallbackAssignmentId?: string): Promise<ImageReservationRecord | null>;
  release(reservationId: string, proof?: 'notSent'): Promise<boolean>;
  markUnconfirmed(reservationId: string): Promise<boolean>;
  markAllHeldUnconfirmed(): Promise<readonly ImageReservationRecord[]>;
  clearUnconfirmed(assignmentId: string, reservationId: string): Promise<boolean>;
  resetUnreadable(): Promise<ResetUnreadableResult>;
  get(reservationId: string): ImageReservationRecord | null;
  active(): readonly ImageReservationRecord[];
  allUnconfirmed(): readonly ImageReservationRecord[];
  unconfirmedOnStartup(): readonly ImageReservationRecord[];
  assignmentSnapshot(assignmentId: string): GeneralImageSpendLedgerSnapshot;
  hasAssignment(assignmentId: string): boolean;
  remainingMicros(assignmentId: string): number;
  taskCostMicros(taskId: string): number;
  retryLock(signal?: AbortSignal): Promise<GeneralImageSpendLedgerHealth>;
  close(): Promise<void>;
}

const LEDGER_VERSION = 2;
const CAPPED_LEDGER_VERSION = 4;
const AUDITED_LEDGER_VERSION = 5;
export const DAILY_SPEND_WINDOW_MS = 24 * 60 * 60_000;
export const DEFAULT_SPEND_CAPS: WorkerSpendCaps = Object.freeze({ sessionMicros: 5_000_000, dailyMicros: 5_000_000 });
const UNASSIGNED_UNMATCHED_ASSIGNMENT = '__unassigned__';
const LOCK_PORT_MIN = 49_152;
const LOCK_PORT_MAX = 65_535;
const LOCK_PORT_SPAN = LOCK_PORT_MAX - LOCK_PORT_MIN + 1;
const LOCK_RETRY_MS = 1_000;
const LOCK_RETRY_INTERVAL_MS = 40;

interface LedgerDiskState {
  assignments: Map<string, number>;
  sharedLimits: Map<string, AssignmentSpendLimits>;
  modelReservations: Set<string>;
  imageEscalations: Map<string, ImageEscalationDisclosure>;
  blockedAssignments: Set<string>;
  records: Map<string, ImageReservationRecord>;
  unmatched: GeneralImageSpendUnmatchedReceipt[];
  priorSpendUnknown: boolean;
  spendCaps: WorkerSpendCaps | null;
  capRaises: SpendCapRaiseEntry[];
}

// ── 2. Paths and the port lock ──

function errorCode(error: unknown): string | undefined {
  return error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
    ? error.code
    : undefined;
}

type ResolvedLedgerTarget =
  | Readonly<{ kind: 'resolved'; realPath: string; existed: boolean }>
  | Readonly<{ kind: 'unreadable' }>;

/**
 * Resolves a ledger path to its canonical real path while using lstat at every walked folder level so
 * a missing plain path ("nothing here") is never confused with a symlink to a missing target ("a link to nothing").
 */
async function resolveSpendLedgerTarget(filePath: string): Promise<ResolvedLedgerTarget> {
  const absolute = resolve(filePath);
  try {
    return { kind: 'resolved', realPath: await realpath(absolute), existed: true };
  } catch (error) {
    if (errorCode(error) !== 'ENOENT') return { kind: 'unreadable' };
  }
  const trailing: string[] = [];
  let current = absolute;
  while (true) {
    try {
      const stat = await lstat(current);
      if (stat.isSymbolicLink()) return { kind: 'unreadable' };
      try {
        const realCurrent = await realpath(current);
        return {
          kind: 'resolved',
          realPath: trailing.length > 0 ? join(realCurrent, ...trailing.reverse()) : realCurrent,
          existed: trailing.length === 0,
        };
      } catch {
        return { kind: 'unreadable' };
      }
    } catch (lstatError) {
      if (errorCode(lstatError) !== 'ENOENT') return { kind: 'unreadable' };
    }
    const parent = dirname(current);
    if (parent === current) return { kind: 'unreadable' };
    trailing.push(basename(current));
    current = parent;
    try {
      const realAncestor = await realpath(current);
      return { kind: 'resolved', realPath: join(realAncestor, ...trailing.reverse()), existed: false };
    } catch (ancestorError) {
      if (errorCode(ancestorError) !== 'ENOENT') return { kind: 'unreadable' };
    }
  }
}

/**
 * Resolves the canonical real path of a ledger file without creating missing directories or touching the ledger.
 * Walking to the nearest existing ancestor ensures symlinks (such as /var -> /private/var) resolve identically
 * before and after the ledger file exists.
 */
export async function resolveSpendLedgerRealPath(filePath: string): Promise<string> {
  const absolute = resolve(filePath);
  try {
    return await realpath(absolute);
  } catch {
    const trailing: string[] = [];
    let current = absolute;
    while (true) {
      const parent = dirname(current);
      if (parent === current) {
        return trailing.length > 0 ? join(current, ...trailing.reverse()) : current;
      }
      trailing.push(basename(current));
      current = parent;
      try {
        const realAncestor = await realpath(current);
        return join(realAncestor, ...trailing.reverse());
      } catch {
        // Continue walking up to an existing ancestor directory.
      }
    }
  }
}

/**
 * The link nearest the end of the path, with the path parts after it. Asked only when the path does not resolve, so for
 * the opened path it is the link that lost its target (or points in a circle).
 */
async function findLink(filePath: string): Promise<Readonly<{ link: string; rest: readonly string[] }> | null> {
  const rest: string[] = [];
  let current = resolve(filePath);
  while (dirname(current) !== current) {
    let parent: string | null = null;
    try {
      parent = await realpath(dirname(current));
    } catch (error) {
      if (errorCode(error) !== 'ENOENT' && errorCode(error) !== 'ELOOP') throw error;
    }
    if (parent !== null) {
      const found = join(parent, basename(current));
      return await isLink(found) ? { link: found, rest } : null;
    }
    rest.unshift(basename(current));
    current = dirname(current);
  }
  return null;
}

async function isLink(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isSymbolicLink();
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return false;
    throw error;
  }
}

/** Where the record was while the links still led to it: an engine that opened it then holds that path's lock. Null for a circle. */
async function lostRecordPath(filePath: string): Promise<string | null> {
  let path = resolve(filePath);
  for (let hop = 0; hop < 40; hop++) {
    const found = await findLink(path);
    if (!found) return await resolveSpendLedgerRealPath(path);
    path = resolve(dirname(found.link), await readlink(found.link), ...found.rest);
  }
  return null;
}

/**
 * Deterministically maps a ledger's canonical real path onto an exclusive loopback lock port in 49152–65535.
 */
export function deriveSpendLedgerLockPort(realLedgerPath: string): number {
  const digest = createHash('sha256').update(realLedgerPath).digest();
  return LOCK_PORT_MIN + (digest.readUInt32BE(0) % LOCK_PORT_SPAN);
}

async function tryLoopbackLock(port: number): Promise<Server | 'in-use' | 'unavailable'> {
  return await new Promise(resolveLock => {
    const server = createServer(socket => {
      socket.destroy();
    });
    const onError = (error: NodeJS.ErrnoException) => {
      server.off('listening', onListening);
      try {
        server.close();
      } catch {
        // Ignore close errors on an unbound listener.
      }
      resolveLock(error.code === 'EADDRINUSE' ? 'in-use' : 'unavailable');
    };
    const onListening = () => {
      server.off('error', onError);
      server.on('error', () => {
        // Prevent late socket errors on the lock listener from crashing the worker process.
      });
      server.unref();
      resolveLock(server);
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen({ host: '127.0.0.1', port, exclusive: true });
  });
}

/** Exported for `scripts/spendTotal`, whose append-only log takes the same kind of lock, on its own path's port. */
export async function acquireLoopbackLock(realLedgerPath: string): Promise<Server | null> {
  const attempt = await tryLoopbackLock(deriveSpendLedgerLockPort(realLedgerPath));
  return typeof attempt === 'string' ? null : attempt;
}

async function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return;
  await new Promise<void>(resume => {
    const onAbort = () => {
      clearTimeout(timer);
      resume();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resume();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Other programs are handed ports from the same range, so a taken port may belong to one of them. That is retried
 * briefly and then refused: the holder cannot be told apart from an engine, and an older engine excludes this one
 * only through this port, so writing without holding it could let two engines write one record.
 * What blocks the bind depends on the system. macOS: only a listener on 127.0.0.1. Linux: also an outgoing loopback
 * connection, until about a minute after it closes.
 */
async function acquireLoopbackLockWithRetry(realLedgerPath: string, deadline: number, signal?: AbortSignal): Promise<Server | null> {
  const port = deriveSpendLedgerLockPort(realLedgerPath);
  while (true) {
    if (signal?.aborted) return null;
    const attempt = await tryLoopbackLock(port);
    if (typeof attempt !== 'string') {
      if (signal?.aborted) {
        await releaseLoopbackLock(attempt);
        return null;
      }
      return attempt;
    }
    if (attempt === 'unavailable' || signal?.aborted || performance.now() >= deadline) return null;
    const remainingMs = Math.max(1, Math.min(LOCK_RETRY_INTERVAL_MS, Math.ceil(deadline - performance.now())));
    await sleepAbortable(remainingMs, signal);
    if (signal?.aborted) return null;
  }
}

export async function releaseLoopbackLock(server: Server): Promise<void> {
  await new Promise<void>(resolveClose => {
    if (!server.listening) {
      resolveClose();
      return;
    }
    server.close(() => resolveClose());
  });
}

// ── 3. Reading and writing the record ──

async function removeLeftoverLockFiles(filePath: string): Promise<void> {
  await Promise.all([
    unlink(`${filePath}.lock`).catch(() => undefined),
    unlink(`${filePath}.lock.recover`).catch(() => undefined),
  ]);
}

function markerPathFor(filePath: string): string {
  return `${filePath}.initialized`;
}

function emptyState(priorSpendUnknown = false): LedgerDiskState {
  return {
    assignments: new Map(),
    sharedLimits: new Map(),
    modelReservations: new Set(),
    imageEscalations: new Map(),
    blockedAssignments: new Set(),
    records: new Map(),
    unmatched: [],
    priorSpendUnknown,
    spendCaps: null,
    capRaises: [],
  };
}

/**
 * Limits for a ledger that starts again after becoming unreadable: a person's lower limit is kept, never put back up to the
 * default unasked. The text is searched, not parsed, because the file is usually damaged somewhere after its limits; a
 * number cut short only reads lower.
 */
function capsAfterReset(raw: string, cached: WorkerSpendCaps | null): WorkerSpendCaps | null {
  const written = /"spendCaps"\s*:\s*\{([^}]*)/.exec(raw)?.[1] ?? '';
  const lowest = (key: keyof WorkerSpendCaps): number => {
    const found = new RegExp(`"${key}"\\s*:\\s*(\\d+)`).exec(written)?.[1];
    return Math.min(DEFAULT_SPEND_CAPS[key], cached?.[key] ?? Infinity, found ? Number(found) : Infinity);
  };
  const caps = { sessionMicros: lowest('sessionMicros'), dailyMicros: lowest('dailyMicros') };
  return caps.sessionMicros === DEFAULT_SPEND_CAPS.sessionMicros && caps.dailyMicros === DEFAULT_SPEND_CAPS.dailyMicros ? null : caps;
}

function parseV1Record(value: unknown): ImageReservationRecord | null {
  if (!isRecord(value)) return null;
  if (
    typeof value.reservationId !== 'string' || value.reservationId.length === 0 || value.reservationId.length > 128
    || typeof value.taskId !== 'string' || value.taskId.length === 0 || value.taskId.length > 128
    || typeof value.reservedMicros !== 'number' || !Number.isSafeInteger(value.reservedMicros) || value.reservedMicros <= 0 || value.reservedMicros > MAX_SANE_IMAGE_CHARGE_MICROS
    || typeof value.heldAt !== 'number' || !Number.isSafeInteger(value.heldAt) || value.heldAt < 0
  ) {
    return null;
  }
  return serializeGeneralImageSpendCallEntry({
    reservationId: value.reservationId,
    assignmentId: value.taskId,
    taskId: value.taskId,
    reservedMicros: value.reservedMicros,
    heldAt: value.heldAt,
    status: 'unconfirmed',
  });
}

type ParseDiskResult =
  | Readonly<{ ok: true; state: LedgerDiskState; migrated: boolean }>
  | Readonly<{ ok: false }>;

/**
 * Strict, fail-closed parser for the on-disk ledger file.
 * Any unknown version, malformed JSON, missing required field, or unparseable record fails closed as UNREADABLE.
 */
function parseLedgerDiskRaw(raw: string, transitionHeldToUnconfirmed: boolean): ParseDiskResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false };
  }
  if (!isRecord(parsed)) return { ok: false };

  if (parsed.version === 1) {
    if (!Array.isArray(parsed.active)) return { ok: false };
    const state = emptyState(false);
    for (const item of parsed.active) {
      const record = parseV1Record(item);
      if (!record || state.records.has(record.reservationId)) return { ok: false };
      if (!state.assignments.has(record.assignmentId)) {
        state.assignments.set(record.assignmentId, 0);
      }
      state.records.set(record.reservationId, record);
    }
    return { ok: true, state, migrated: true };
  }

  const capped = parsed.version === CAPPED_LEDGER_VERSION;
  const ordinaryModels = parsed.version === AUDITED_LEDGER_VERSION;
  const modelAccounting = parsed.version === LEDGER_VERSION + 1 || capped && parsed.modelReservations !== undefined || ordinaryModels;
  if ((!modelAccounting && !capped && parsed.version !== LEDGER_VERSION) || !Array.isArray(parsed.records) || !Array.isArray(parsed.assignments)
    || (modelAccounting ? !Array.isArray(parsed.modelReservations) : parsed.modelReservations !== undefined)) {
    return { ok: false };
  }
  if (parsed.priorSpendUnknown !== undefined && typeof parsed.priorSpendUnknown !== 'boolean') {
    return { ok: false };
  }
  if (parsed.unmatched !== undefined && !Array.isArray(parsed.unmatched)) {
    return { ok: false };
  }

  const state = emptyState(parsed.priorSpendUnknown === true);
  if (capped || ordinaryModels && parsed.spendCaps !== undefined) {
    if (!isRecord(parsed.spendCaps) || !isValidSettlementMicros(parsed.spendCaps.sessionMicros)
      || !isValidSettlementMicros(parsed.spendCaps.dailyMicros)) return { ok: false };
    state.spendCaps = {
      sessionMicros: parsed.spendCaps.sessionMicros,
      dailyMicros: parsed.spendCaps.dailyMicros,
    };
  } else if (parsed.spendCaps !== undefined) return { ok: false };
  if (parsed.capRaises !== undefined) {
    if (!Array.isArray(parsed.capRaises)) return { ok: false };
    for (const item of parsed.capRaises) {
      const raise = parseSpendCapRaise(item);
      if (!raise) return { ok: false };
      state.capRaises.push(raise);
    }
  }
  for (const item of parsed.assignments) {
    if (
      !isRecord(item)
      || typeof item.assignmentId !== 'string' || item.assignmentId.length === 0 || item.assignmentId.length > 128
      || typeof item.allowanceMicros !== 'number' || !Number.isSafeInteger(item.allowanceMicros) || item.allowanceMicros < 0 || item.allowanceMicros > MAX_SANE_IMAGE_CHARGE_MICROS
      || state.assignments.has(item.assignmentId)
    ) {
      return { ok: false };
    }
    state.assignments.set(item.assignmentId, item.allowanceMicros);
    if (isRecord(item.sharedLimits)) {
      const { modelMicros, totalMicros } = item.sharedLimits;
      if (!modelAccounting || !isValidSettlementMicros(modelMicros) || !isValidSettlementMicros(totalMicros)
        || modelMicros > totalMicros || item.allowanceMicros > totalMicros) return { ok: false };
      state.sharedLimits.set(item.assignmentId, { modelMicros, totalMicros });
    } else if (item.sharedLimits !== undefined) return { ok: false };
  }

  let migrated = false;
  for (const item of parsed.records) {
    const record = parseGeneralImageSpendCallEntry(item);
    if (!record || state.records.has(record.reservationId) || !state.assignments.has(record.assignmentId)) {
      return { ok: false };
    }
    if (transitionHeldToUnconfirmed && record.status === 'held') {
      state.records.set(record.reservationId, serializeGeneralImageSpendCallEntry({ ...record, status: 'unconfirmed' }));
      migrated = true;
    } else {
      state.records.set(record.reservationId, record);
    }
  }

  if (Array.isArray(parsed.modelReservations)) {
    for (const id of parsed.modelReservations) {
      const record = typeof id === 'string' ? state.records.get(id) : null;
      if (!record || state.modelReservations.has(id) || !ordinaryModels && !state.sharedLimits.has(record.assignmentId)) return { ok: false };
      state.modelReservations.add(id);
    }
    if ((!ordinaryModels && !state.sharedLimits.size) || parsed.blockedAssignments !== undefined && !Array.isArray(parsed.blockedAssignments)) return { ok: false };
    for (const id of parsed.blockedAssignments ?? []) {
      if (typeof id !== 'string' || !state.sharedLimits.has(id) || state.blockedAssignments.has(id)) return { ok: false };
      state.blockedAssignments.add(id);
    }
    for (const call of state.records.values()) {
      if (state.sharedLimits.has(call.assignmentId) && permanentlyBlocksAssignment(call)) {
        state.blockedAssignments.add(call.assignmentId);
      }
    }
  }

  if (parsed.imageEscalations !== undefined) {
    if (!ordinaryModels || !Array.isArray(parsed.imageEscalations)) return { ok: false };
    for (const item of parsed.imageEscalations) {
      const disclosure = parseImageEscalationDisclosure(item);
      const call = disclosure && state.records.get(disclosure.reservationId);
      if (!disclosure || !call?.dispatched || disclosure.quotedMicros > call.reservedMicros
        || state.modelReservations.has(call.reservationId) || state.imageEscalations.has(call.reservationId)
        || (call.status === 'settled') !== (disclosure.outcome !== undefined)) return { ok: false };
      state.imageEscalations.set(call.reservationId, disclosure);
    }
  }

  if (Array.isArray(parsed.unmatched)) {
    for (const item of parsed.unmatched) {
      const entry = parseGeneralImageSpendUnmatchedReceipt(item);
      if (!entry) return { ok: false };
      if (entry.assignmentId !== UNASSIGNED_UNMATCHED_ASSIGNMENT && !state.assignments.has(entry.assignmentId)) {
        return { ok: false };
      }
      state.unmatched.push(entry);
    }
  }

  return { ok: true, state, migrated };
}

async function atomicWriteState(filePath: string, state: LedgerDiskState): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${randomBytes(6).toString('hex')}.tmp`;
  const ordinaryModels = [...state.modelReservations].some(id => !state.sharedLimits.has(state.records.get(id)!.assignmentId));
  const audited = ordinaryModels || state.imageEscalations.size > 0;
  const body = JSON.stringify({
    // Older workers must refuse a ledger they cannot enforce.
    version: audited ? AUDITED_LEDGER_VERSION : state.spendCaps ? CAPPED_LEDGER_VERSION : state.sharedLimits.size ? LEDGER_VERSION + 1 : LEDGER_VERSION,
    ...(state.spendCaps ? { spendCaps: state.spendCaps } : {}),
    ...(state.capRaises.length ? { capRaises: state.capRaises } : {}),
    ...(state.priorSpendUnknown ? { priorSpendUnknown: true } : {}),
    assignments: [...state.assignments.entries()].map(([assignmentId, allowanceMicros]) => ({
      assignmentId, allowanceMicros, sharedLimits: state.sharedLimits.get(assignmentId),
    })),
    ...(audited || state.sharedLimits.size ? {
      modelReservations: [...state.modelReservations],
      blockedAssignments: [...state.blockedAssignments],
    } : {}),
    ...(state.imageEscalations.size ? { imageEscalations: [...state.imageEscalations.values()] } : {}),
    records: [...state.records.values()].map(serializeGeneralImageSpendCallEntry),
    ...(state.unmatched.length > 0 ? { unmatched: state.unmatched.map(serializeGeneralImageSpendUnmatchedReceipt) } : {}),
  });
  await writeFile(tempPath, body, { encoding: 'utf8', mode: 0o600 });
  await rename(tempPath, filePath);
}

async function hasMarkerOrUnknown(filePath: string): Promise<boolean> {
  try {
    await lstat(markerPathFor(filePath));
    return true;
  } catch (error) {
    return errorCode(error) !== 'ENOENT';
  }
}

async function hasAnyInitializationMarker(realPath: string, openedPath: string): Promise<boolean> {
  if (await hasMarkerOrUnknown(realPath)) return true;
  if (openedPath !== realPath && await hasMarkerOrUnknown(openedPath)) return true;
  return false;
}

async function ensureMarkerFile(filePath: string): Promise<void> {
  if (await hasMarkerOrUnknown(filePath)) return;
  const marker = markerPathFor(filePath);
  await mkdir(dirname(marker), { recursive: true });
  const tempPath = `${marker}.${randomBytes(6).toString('hex')}.tmp`;
  await writeFile(tempPath, JSON.stringify({ version: 1, createdAt: Date.now() }), { encoding: 'utf8', mode: 0o600 });
  await rename(tempPath, marker);
}

/** Writes the initialization marker beside both the canonical real file and the path as given. */
async function ensureMarkerFiles(realPath: string, openedPath: string): Promise<void> {
  await ensureMarkerFile(realPath);
  if (openedPath !== realPath) {
    await ensureMarkerFile(openedPath);
  }
}

type DiskLedgerReadResult =
  | Readonly<{ state: 'missing'; realPath: string; openedPath: string }>
  | Readonly<{ state: 'ready'; realPath: string; openedPath: string; parsed: LedgerDiskState; migrated: boolean }>
  | Readonly<{ state: 'unreadable' }>;

/** For a record that was seen but not opened: a folder that refuses the marker must not turn a refusal into a crash. */
async function markSeen(realPath: string, openedPath: string): Promise<void> {
  await ensureMarkerFile(realPath).catch(() => undefined);
  if (openedPath !== realPath) await ensureMarkerFile(openedPath).catch(() => undefined);
}

/**
 * Single shared reader for on-disk spending records. Resolves symlinks at every path level, checks
 * initialization markers beside both the canonical target and the path as given, and fails closed
 * as unreadable whenever the path, marker, or file state is missing-but-expected or unknown.
 * Whatever it finds at the path, readable or not, gets its marker here, so that no later reader takes its loss for a
 * first run. The marker is looked for after the file: a reset writes it before it moves anything.
 */
async function readDiskLedgerAtPath(
  filePath: string,
  transitionHeldToUnconfirmed: boolean,
  resolved?: Extract<ResolvedLedgerTarget, { kind: 'resolved' }>,
): Promise<DiskLedgerReadResult> {
  const openedPath = resolve(filePath);
  const target = resolved ?? await resolveSpendLedgerTarget(filePath);
  if (target.kind === 'unreadable') {
    if (await isLink(openedPath).catch(() => false)) await markSeen(openedPath, openedPath);
    return { state: 'unreadable' };
  }

  let raw: string | null = null;
  let seen = target.existed;
  try {
    raw = await readFile(target.realPath, 'utf8');
    seen = true;
  } catch (error) {
    seen ||= errorCode(error) !== 'ENOENT';
  }
  if (seen) await markSeen(target.realPath, openedPath);
  if (raw === null) {
    if (seen || await hasAnyInitializationMarker(target.realPath, openedPath)) return { state: 'unreadable' };
    return { state: 'missing', realPath: target.realPath, openedPath };
  }

  const parsed = parseLedgerDiskRaw(raw, transitionHeldToUnconfirmed);
  if (!parsed.ok) return { state: 'unreadable' };
  return { state: 'ready', realPath: target.realPath, openedPath, parsed: parsed.state, migrated: parsed.migrated };
}

// ── 4. Spending rules ──

function isValidSettlementMicros(micros: unknown): micros is number {
  return typeof micros === 'number'
    && Number.isFinite(micros)
    && Number.isSafeInteger(micros)
    && micros >= 0
    && micros <= MAX_SANE_IMAGE_CHARGE_MICROS;
}

function receiptMatchesSettlement(
  existing: Readonly<{
    chargedMicros?: number;
    costStatus?: 'actual' | 'reported' | 'upper-bound';
    estimated?: boolean;
    invalidUsageFlag?: boolean;
    usage?: GeneralImageImageUsage;
    usageStatus?: GeneralImageUsageStatus;
  }>,
  incoming: ImageSpendSettlement,
): boolean {
  if (existing.chargedMicros !== incoming.chargedMicros) return false;
  if (existing.costStatus !== incoming.costStatus) return false;
  if (Boolean(existing.estimated) !== incoming.estimated) return false;
  if (Boolean(existing.invalidUsageFlag) !== Boolean(incoming.invalidUsageFlag)) return false;
  if (existing.usageStatus !== incoming.usageStatus) return false;
  return JSON.stringify(existing.usage ?? null) === JSON.stringify(incoming.usage ?? null);
}

function sameSettlementAlreadyStored(existing: ImageReservationRecord, incoming: ImageSpendSettlement): boolean {
  if (receiptMatchesSettlement(existing, incoming)) return true;
  if (existing.conflicts?.some(conflict => receiptMatchesSettlement(conflict, incoming))) return true;
  return false;
}

function permanentlyBlocksAssignment(record: ImageReservationRecord): boolean {
  return record.clearedAt !== undefined || effectiveSpendCallOverageMicros(record) > 0;
}

function storeSpendRecord(state: LedgerDiskState, record: ImageReservationRecord): void {
  state.records.set(record.reservationId, record);
  if (state.sharedLimits.has(record.assignmentId) && permanentlyBlocksAssignment(record)) {
    state.blockedAssignments.add(record.assignmentId);
  }
}

function assignmentDispatchBlocked(state: LedgerDiskState, assignmentId: string): boolean {
  if (!state.sharedLimits.has(assignmentId)) return false;
  if (state.blockedAssignments.has(assignmentId)) return true;
  for (const record of state.records.values()) {
    if (record.assignmentId === assignmentId && record.status === 'unconfirmed') return true;
  }
  return false;
}

function assignmentSpend(state: LedgerDiskState, assignmentId: string) {
  const shared = state.sharedLimits.get(assignmentId);
  let settledMicros = 0;
  let heldMicros = 0;
  let unconfirmedMicros = 0;
  let modelMicros = 0;
  let heldModelMicros = 0;
  const calls: ImageReservationRecord[] = [];
  for (const record of state.records.values()) {
    if (record.assignmentId !== assignmentId) continue;
    // Image-only assignment allowances are independent of each task's model allowance.
    if (!shared && state.modelReservations.has(record.reservationId)) continue;
    calls.push(record);
    let committed = 0;
    if (record.status === 'settled') settledMicros += committed = effectiveSpendCallChargedMicros(record);
    else if (record.status === 'held') heldMicros += committed = record.reservedMicros;
    else if (record.status === 'unconfirmed') unconfirmedMicros += committed = record.reservedMicros;
    if (state.modelReservations.has(record.reservationId)) {
      modelMicros += committed;
      if (record.status === 'held') heldModelMicros += committed;
    }
  }
  const unmatched = state.unmatched.filter(entry =>
    entry.assignmentId === assignmentId || entry.assignmentId === UNASSIGNED_UNMATCHED_ASSIGNMENT);
  const unmatchedMicros = unmatched.reduce((sum, entry) => sum + entry.chargedMicros, 0);
  const total = settledMicros + heldMicros + unconfirmedMicros + unmatchedMicros;
  const imageAllowance = state.assignments.get(assignmentId) ?? 0;
  const allowanceMicros = shared?.totalMicros ?? imageAllowance;
  return {
    shared, blocked: state.blockedAssignments.has(assignmentId) || (!!shared && unconfirmedMicros > 0), calls, unmatched,
    settledMicros, heldMicros, unconfirmedMicros, unmatchedMicros, allowanceMicros, heldModelMicros,
    modelLeft: (shared?.modelMicros ?? 0) - modelMicros,
    imageLeft: imageAllowance - (total - modelMicros),
    totalLeft: allowanceMicros - total,
  };
}

function computeAssignmentSnapshot(state: LedgerDiskState, assignmentId: string): GeneralImageSpendLedgerSnapshot {
  const { shared, blocked, calls, unmatched, settledMicros, heldMicros, unconfirmedMicros, unmatchedMicros,
    allowanceMicros, totalLeft, modelLeft, imageLeft } = assignmentSpend(state, assignmentId);
  calls.sort((a, b) => a.heldAt - b.heldAt);
  return serializeGeneralImageSpendLedgerSnapshot({
    assignmentId, allowanceMicros, settledMicros, heldMicros, unconfirmedMicros, unmatchedMicros,
    remainingMicros: Math.max(0, totalLeft),
    ...(blocked ? { blocked: true } : {}),
    ...(shared ? { remainingModelMicros: Math.max(0, Math.min(modelLeft, totalLeft)), remainingImageMicros: Math.max(0, Math.min(imageLeft, totalLeft)) } : {}),
    ...(state.priorSpendUnknown ? { priorSpendUnknown: true } : {}),
    calls, unmatched,
  });
}

function reservationOutcome(state: LedgerDiskState, assignmentId: string, kind: SpendKind, amount: number): 'fits' | 'wait' | 'refuse' {
  const spend = assignmentSpend(state, assignmentId);
  if (spend.blocked || kind === 'model' && !spend.shared) return 'refuse';
  const categoryLeft = kind === 'model' ? spend.modelLeft : spend.imageLeft;
  if (categoryLeft >= amount && spend.totalLeft >= amount) return 'fits';
  const heldForCategory = kind === 'model' ? spend.heldModelMicros : spend.heldMicros - spend.heldModelMicros;
  return spend.shared && categoryLeft + heldForCategory >= amount && spend.totalLeft + spend.heldMicros >= amount ? 'wait' : 'refuse';
}

function settledChargeAt(record: ImageReservationRecord): number {
  return Math.max(record.settledAt ?? record.heldAt, ...(record.conflicts ?? []).map(conflict => conflict.recordedAt));
}

function remainingWorkerSpend(state: LedgerDiskState, sessionStartedAt: number): number {
  const { sessionMicros, dailyMicros } = state.spendCaps ?? DEFAULT_SPEND_CAPS;
  let sessionLeft = sessionMicros;
  let dailyLeft = dailyMicros;
  const dailyStart = Date.now() - DAILY_SPEND_WINDOW_MS;
  for (const record of state.records.values()) {
    if (record.status === 'held' || record.status === 'unconfirmed') {
      // A provider may settle old unresolved calls during this session or rolling day.
      sessionLeft -= record.reservedMicros;
      dailyLeft -= record.reservedMicros;
    } else if (record.status === 'settled') {
      const charged = effectiveSpendCallChargedMicros(record);
      const chargedAt = settledChargeAt(record);
      if (chargedAt >= sessionStartedAt) sessionLeft -= charged;
      if (chargedAt >= dailyStart) dailyLeft -= charged;
    }
  }
  for (const record of state.unmatched) {
    if (record.recordedAt >= sessionStartedAt) sessionLeft -= record.chargedMicros;
    if (record.recordedAt >= dailyStart) dailyLeft -= record.chargedMicros;
  }
  return Math.min(sessionLeft, dailyLeft);
}

export interface SpendLedgerCall {
  readonly kind: SpendKind;
  readonly assignmentId: string;
  readonly reservedMicros: number;
  /** Null while the hold is open (held or unconfirmed), which counts in full; 0 when it was released or cleared. */
  readonly chargedMicros: number | null;
  readonly at: number;
}
export type SpendLedgerFile =
  | Readonly<{ state: 'missing' | 'unreadable' }>
  | Readonly<{ state: 'ready'; calls: readonly SpendLedgerCall[]; dailyMicros: number; priorSpendUnknown: boolean }>;

/**
 * Reads the ledger for a total. It takes no lock and writes nothing but a missing marker, so it is safe while a worker holds the file: writes
 * are atomic renames. Never open the ledger for this instead: opening turns another process's live holds unconfirmed.
 */
export async function readSpendLedgerFile(filePath: string): Promise<SpendLedgerFile> {
  const read = await readDiskLedgerAtPath(filePath, false);
  if (read.state !== 'ready') return { state: read.state };
  const { records, unmatched, modelReservations, spendCaps, priorSpendUnknown } = read.parsed;
  const calls = [...records.values()].map((record): SpendLedgerCall => {
    const open = record.status === 'held' || record.status === 'unconfirmed';
    return {
      kind: modelReservations.has(record.reservationId) ? 'model' : 'image',
      assignmentId: record.assignmentId,
      reservedMicros: record.reservedMicros,
      chargedMicros: open ? null : record.status === 'settled' ? effectiveSpendCallChargedMicros(record) : 0,
      at: open ? record.heldAt : settledChargeAt(record),
    };
  });
  for (const entry of unmatched) {
    calls.push({ kind: 'image', assignmentId: entry.assignmentId, reservedMicros: 0, chargedMicros: entry.chargedMicros, at: entry.recordedAt });
  }
  return { state: 'ready', calls, dailyMicros: (spendCaps ?? DEFAULT_SPEND_CAPS).dailyMicros, priorSpendUnknown };
}

function addHold(state: LedgerDiskState, record: Readonly<{ reservationId: string; assignmentId: string; taskId: string; reservedMicros: number }>): void {
  state.records.set(record.reservationId, serializeGeneralImageSpendCallEntry({ ...record, heldAt: Date.now(), status: 'held' }));
}

// ── 5. Opening and the live ledger ──

interface DiskBacking {
  readonly filePath: string;
  readonly openedPath: string;
  readonly lockServer: Server;
}

async function loadDiskLedgerAfterLock(
  filePath: string,
  verified: Extract<ResolvedLedgerTarget, { kind: 'resolved' }>,
  signal?: AbortSignal,
): Promise<Readonly<{ health: 'ready' | 'unreadable'; state: LedgerDiskState }> | null> {
  if (signal?.aborted) return null;
  // Ignore and remove any leftover lock files from the older file-lock scheme.
  await removeLeftoverLockFiles(verified.realPath);
  if (signal?.aborted) return null;

  const read = await readDiskLedgerAtPath(filePath, true, verified);
  if (signal?.aborted) return null;

  if (read.state === 'unreadable') {
    return { health: 'unreadable', state: emptyState(false) };
  }

  if (read.state === 'missing') {
    // First-ever run with no ledger file and no marker: initialize at zero and write markers beside both paths.
    const initial = emptyState(false);
    if (signal?.aborted) return null;
    await atomicWriteState(read.realPath, initial);
    await ensureMarkerFiles(read.realPath, read.openedPath);
    return { health: 'ready', state: initial };
  }

  if (read.migrated) {
    if (signal?.aborted) return null;
    await atomicWriteState(read.realPath, read.parsed);
  }
  if (signal?.aborted) return null;
  await ensureMarkerFiles(read.realPath, read.openedPath);
  return { health: 'ready', state: read.parsed };
}

type OpenDiskLedgerResult =
  | Readonly<{ kind: 'opened'; disk: DiskBacking; loaded: Readonly<{ health: 'ready' | 'unreadable'; state: LedgerDiskState }> }>
  | Readonly<{ kind: 'unreadable' }>
  | Readonly<{ kind: 'locked' }>;

/**
 * Takes the lock, re-checks the real path before touching disk, then reads the record.
 * If the real path changed while waiting for the lock, releases it and retries inside the same 1 s limit.
 * Any cancellation or read/write failure gives the lock back.
 */
async function openDiskLedger(filePath: string, signal?: AbortSignal): Promise<OpenDiskLedgerResult> {
  const openedPath = resolve(filePath);
  const deadline = performance.now() + LOCK_RETRY_MS;
  while (true) {
    if (signal?.aborted) return { kind: 'locked' };
    const initial = await resolveSpendLedgerTarget(filePath);
    if (signal?.aborted) return { kind: 'locked' };
    if (initial.kind === 'unreadable') {
      await readDiskLedgerAtPath(filePath, false);
      return { kind: 'unreadable' };
    }

    const lockServer = await acquireLoopbackLockWithRetry(initial.realPath, deadline, signal);
    if (!lockServer) return { kind: 'locked' };

    let shouldRetryWithNewPath = false;
    try {
      if (signal?.aborted) {
        await releaseLoopbackLock(lockServer);
        return { kind: 'locked' };
      }
      const verified = await resolveSpendLedgerTarget(filePath);
      if (signal?.aborted) {
        await releaseLoopbackLock(lockServer);
        return { kind: 'locked' };
      }
      if (verified.kind === 'unreadable') {
        await releaseLoopbackLock(lockServer);
        return { kind: 'unreadable' };
      }
      if (verified.realPath !== initial.realPath) {
        await releaseLoopbackLock(lockServer);
        if (signal?.aborted || performance.now() >= deadline) return { kind: 'locked' };
        shouldRetryWithNewPath = true;
      } else {
        const loaded = await loadDiskLedgerAfterLock(filePath, verified, signal);
        if (!loaded || signal?.aborted) {
          await releaseLoopbackLock(lockServer);
          return { kind: 'locked' };
        }
        // The record is written at the path the lock names, so a symlink to the record is never replaced by a second one.
        const disk: DiskBacking = { filePath: verified.realPath, openedPath, lockServer };
        return { kind: 'opened', disk, loaded };
      }
    } catch (error) {
      await releaseLoopbackLock(lockServer);
      throw error;
    }
    if (shouldRetryWithNewPath) continue;
  }
}

/** Keeps what is at `path` under another name. A hard link, where there can be one, never leaves the path empty. */
async function archiveUnreadable(path: string): Promise<string | undefined> {
  const archivedPath = `${path}.unreadable-${String(Date.now())}-${randomBytes(4).toString('hex')}.bak`;
  try {
    if (await isLink(path)) await symlink(await readlink(path), archivedPath);
    else await link(path, archivedPath).catch(() => rename(path, archivedPath));
    return archivedPath;
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return undefined;
    throw error;
  }
}

/**
 * Starts a new record where the person's path leads, under the lock of every path an engine could be using for it.
 * A link that lost its target is replaced, because the target's disk may be gone for good. At every step the path reads
 * as unreadable or as the new record, never as a first run. A record that turns out to be readable is kept, with its
 * spending counted. Null when another program holds a lock or the path changed meanwhile.
 */
async function startNewRecord(
  openedPath: string,
  held: DiskBacking | null,
  cachedCaps: WorkerSpendCaps | null,
  signal: AbortSignal,
): Promise<Readonly<{ disk: DiskBacking; state: LedgerDiskState; archivedPath?: string }> | null> {
  const deadline = performance.now() + LOCK_RETRY_MS;
  const target = await resolveSpendLedgerTarget(openedPath);
  const lost = target.kind === 'unreadable' ? await findLink(openedPath) : null;
  const lostPath = lost && await lostRecordPath(openedPath);
  if (target.kind === 'unreadable' && !lost) throw new Error(SPEND_LEDGER_UNREADABLE_MESSAGE);
  const givenPath = target.kind === 'resolved' ? target.realPath : join(lost!.link, ...lost!.rest);
  // A lost folder is replaced by a link to a new folder in one rename: a new folder in its place would first be empty.
  const newFolder = lost?.rest.length ? `${lost.link}.new-${randomBytes(6).toString('hex')}` : null;
  const recordPath = newFolder ? join(newFolder, ...lost!.rest) : givenPath;

  const locks = new Map<number, Server>();
  if (held?.lockServer.listening) locks.set(deriveSpendLedgerLockPort(held.filePath), held.lockServer);
  let kept: Server | undefined = held?.lockServer;
  try {
    for (const path of [givenPath, lostPath, recordPath]) {
      if (path === null || locks.has(deriveSpendLedgerLockPort(path))) continue;
      const server = await acquireLoopbackLockWithRetry(path, deadline, signal);
      if (!server) return null;
      locks.set(deriveSpendLedgerLockPort(path), server);
    }
    const now = await resolveSpendLedgerTarget(openedPath);
    if (now.kind === 'resolved' ? target.kind !== 'resolved' || now.realPath !== target.realPath
      : !lost || await lostRecordPath(openedPath) !== lostPath) return null;

    const lockServer = locks.get(deriveSpendLedgerLockPort(recordPath))!;
    let state: LedgerDiskState = { ...emptyState(true), spendCaps: capsAfterReset('', cachedCaps) };
    let archivedPath: string | undefined;
    if (newFolder) {
      await atomicWriteState(recordPath, state);
      await ensureMarkerFile(recordPath);
      archivedPath = await archiveUnreadable(lost!.link);
      const replacement = `${newFolder}.tmp`;
      await symlink(basename(newFolder), replacement);
      await rename(replacement, lost!.link);
    } else {
      await ensureMarkerFiles(recordPath, openedPath);
      // Calls this engine still has open stay held; another engine's can no longer be settled by it.
      const read = await readDiskLedgerAtPath(openedPath, lockServer !== held?.lockServer);
      if (read.state === 'ready') state = { ...read.parsed, priorSpendUnknown: true };
      else {
        if (!lost) state.spendCaps = capsAfterReset(await readFile(recordPath, 'utf8').catch(() => ''), cachedCaps);
        archivedPath = await archiveUnreadable(recordPath);
      }
      try {
        await atomicWriteState(recordPath, state);
      } catch (error) {
        // Put back what had to be moved: its text is all that still knows a lowered limit.
        if (archivedPath) await rename(archivedPath, recordPath).catch(() => undefined);
        throw error;
      }
    }
    kept = lockServer;
    return { disk: { filePath: recordPath, openedPath, lockServer }, state, ...(archivedPath ? { archivedPath } : {}) };
  } finally {
    for (const server of locks.values()) if (server !== kept) await releaseLoopbackLock(server);
  }
}

interface ActiveLockRetry {
  readonly promise: Promise<GeneralImageSpendLedgerHealth>;
  readonly controller: AbortController;
  waiters: number;
}

function buildLedger(
  initialHealth: GeneralImageSpendLedgerHealth,
  initialState: LedgerDiskState,
  initialDisk: DiskBacking | null,
  lockedFilePath: string | null,
  observe?: SpendRecordObserver,
): ImageReservationLedger {
  const sessionStartedAt = Date.now();
  let healthState: GeneralImageSpendLedgerHealth = initialHealth;
  let cache: LedgerDiskState = initialState;
  let disk: DiskBacking | null = initialDisk;
  let startupUnconfirmed: readonly ImageReservationRecord[] = Object.freeze(
    [...initialState.records.values()].filter(record => record.status === 'unconfirmed'),
  );
  let closed = false;
  let closing = false;
  const closeController = new AbortController();
  let activeRetry: ActiveLockRetry | null = null;
  let opChain: Promise<unknown> = Promise.resolve();
  let changes = new AbortController();
  const dispatchObservers = new Set<() => void>();
  const decideSpendCaps = createSpendCapGate();
  const notify = () => {
    const previous = changes;
    changes = new AbortController();
    previous.abort();
    for (const observe of dispatchObservers) observe();
  };

  const healthMessage = (): string | null =>
    healthState === 'unreadable'
      ? SPEND_LEDGER_UNREADABLE_MESSAGE
      : healthState === 'locked'
        ? SPEND_LEDGER_LOCKED_MESSAGE
        : null;

  const enqueue = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = opChain.then(fn, fn);
    opChain = run.catch(() => undefined);
    return run;
  };

  /**
   * Executes a state mutation serialized under our kernel-owned loopback lock.
   * For disk-backed ledgers, re-reads and parses the on-disk file on every mutation and commits via atomic rename,
   * never trusting an in-memory copy across awaits.
   */
  const mutate = <T>(
    onUnhealthy: () => T,
    apply: (state: LedgerDiskState) => { changed: boolean; result: T },
  ): Promise<T> =>
    enqueue(async () => {
      if (closed || healthState !== 'ready') return onUnhealthy();
      if (disk) {
        if (!disk.lockServer.listening) {
          healthState = 'locked';
          notify();
          return onUnhealthy();
        }
        let raw: string;
        try {
          raw = await readFile(disk.filePath, 'utf8');
        } catch {
          healthState = 'unreadable';
          notify();
          return onUnhealthy();
        }
        const parsed = parseLedgerDiskRaw(raw, false);
        if (!parsed.ok) {
          healthState = 'unreadable';
          notify();
          return onUnhealthy();
        }
        const { changed, result } = apply(parsed.state);
        if (changed) {
          try { await atomicWriteState(disk.filePath, parsed.state); }
          catch { healthState = 'unreadable'; notify(); return onUnhealthy(); }
        }
        cache = parsed.state;
        if (changed) notify();
        return result;
      }
      const before = observe ? new Map(cache.records) : null;
      const { changed, result } = apply(cache);
      if (before && changed) {
        // Records are replaced, never edited, so identity shows which calls changed. Awaited: a hold is shared before its call.
        for (const record of [...cache.records.values()].filter(item => before.get(item.reservationId) !== item)) {
          await observe!(record, before.get(record.reservationId));
        }
      }
      if (changed) notify();
      return result;
    });

  return {
    health: () => healthState,
    healthMessage,
    priorSpendUnknown: () => cache.priorSpendUnknown,
    spendCaps: () => Object.freeze({ ...(cache.spendCaps ?? DEFAULT_SPEND_CAPS) }),
    setSpendCaps(caps, confirmation = null) {
      const { sessionMicros, dailyMicros } = caps;
      const unavailable = { code: 'spend-caps-unavailable' } as const;
      if (!isValidSettlementMicros(sessionMicros) || !isValidSettlementMicros(dailyMicros)) return Promise.resolve(unavailable);
      return mutate<GeneralImageWorkerSpendCapsRefusal | null>(
        () => unavailable,
        state => {
          const next = { sessionMicros, dailyMicros };
          const refusal = decideSpendCaps(state.spendCaps ?? DEFAULT_SPEND_CAPS, next, confirmation, state.capRaises);
          if (!refusal) state.spendCaps = next;
          return { changed: true, result: refusal };
        },
      );
    },

    async checkOrCreateAssignment(assignmentId, allowanceMicros, limits) {
      if (!assignmentId || assignmentId.length > 128 || !Number.isSafeInteger(allowanceMicros) || allowanceMicros < 0 || allowanceMicros > MAX_SANE_IMAGE_CHARGE_MICROS) {
        return { ok: false, reason: 'invalid-allowance', snapshot: null };
      }
      if (limits && (!isValidSettlementMicros(limits.modelMicros) || !isValidSettlementMicros(limits.totalMicros)
        || limits.modelMicros > limits.totalMicros || allowanceMicros > limits.totalMicros)) {
        return { ok: false, reason: 'invalid-allowance', snapshot: null };
      }
      return await mutate<AssignmentAllowanceCheckResult>(
        () => ({
          ok: false,
          reason: healthState === 'locked' ? 'ledger-locked' : 'ledger-unreadable',
          snapshot: null,
        }),
        state => {
          const existing = state.assignments.get(assignmentId);
          if (existing !== undefined) {
            const snapshot = computeAssignmentSnapshot(state, assignmentId);
            const previousLimits = state.sharedLimits.get(assignmentId);
            if (existing !== allowanceMicros || previousLimits?.modelMicros !== limits?.modelMicros
              || previousLimits?.totalMicros !== limits?.totalMicros) {
              return { changed: false, result: { ok: false, reason: 'allowance-mismatch', snapshot } };
            }
            return { changed: false, result: { ok: true, snapshot } };
          }
          state.assignments.set(assignmentId, allowanceMicros);
          if (limits) state.sharedLimits.set(assignmentId, { ...limits });
          return { changed: true, result: { ok: true, snapshot: computeAssignmentSnapshot(state, assignmentId) } };
        },
      );
    },

    async ensureAssignment(assignmentId, allowanceMicros) {
      const checked = await this.checkOrCreateAssignment(assignmentId, allowanceMicros);
      return checked.ok;
    },

    async setAllowance(assignmentId, allowanceMicros) {
      if (!assignmentId || assignmentId.length > 128 || !Number.isSafeInteger(allowanceMicros) || allowanceMicros < 0 || allowanceMicros > MAX_SANE_IMAGE_CHARGE_MICROS) {
        return null;
      }
      return await mutate<GeneralImageSpendLedgerSnapshot | null>(
        () => null,
        state => {
          if (state.sharedLimits.has(assignmentId)) return { changed: false, result: null };
          state.assignments.set(assignmentId, allowanceMicros);
          return { changed: true, result: computeAssignmentSnapshot(state, assignmentId) };
        },
      );
    },

    async reserve(record) {
      if (!isValidSettlementMicros(record.reservedMicros) || record.reservedMicros === 0) return false;
      return await mutate(
        () => false,
        state => {
          if (state.records.has(record.reservationId)
            || remainingWorkerSpend(state, sessionStartedAt) < record.reservedMicros
            || reservationOutcome(state, record.assignmentId, 'image', record.reservedMicros) !== 'fits') {
            return { changed: false, result: false };
          }
          addHold(state, record);
          return { changed: true, result: true };
        },
      );
    },

    watchAssignmentDispatch(assignmentId, signal) {
      const blocked = new AbortController();
      const observe = () => {
        if (closed || healthState !== 'ready' || assignmentDispatchBlocked(cache, assignmentId)) blocked.abort();
      };
      dispatchObservers.add(observe);
      observe();
      return { signal: AbortSignal.any([signal, blocked.signal]), release: () => { dispatchObservers.delete(observe); } };
    },

    async reserveAssignmentCall(kind, record, signal) {
      const { assignmentId, reservationId, reservedMicros } = record;
      if (!isValidSettlementMicros(reservedMicros) || reservedMicros === 0) return false;
      while (!signal.aborted) {
        const changed = changes.signal;
        const outcome = await mutate<'fits' | 'wait' | 'refuse'>(() => 'refuse', state => {
          if (signal.aborted || !state.assignments.has(assignmentId) || kind === 'image' && !state.sharedLimits.has(assignmentId)
            || state.records.has(reservationId)
            || remainingWorkerSpend(state, sessionStartedAt) < reservedMicros) {
            return { changed: false, result: 'refuse' };
          }
          const outcome = kind === 'model' && !state.sharedLimits.has(assignmentId)
            ? 'fits'
            : reservationOutcome(state, assignmentId, kind, reservedMicros);
          if (outcome !== 'fits') return { changed: false, result: outcome };
          addHold(state, record);
          if (kind === 'model') state.modelReservations.add(reservationId);
          return { changed: true, result: outcome };
        });
        if (outcome !== 'wait') return outcome === 'fits';
        const wake = AbortSignal.any([signal, changed]);
        await new Promise<void>(resolve => {
          if (wake.aborted) resolve();
          else wake.addEventListener('abort', () => resolve(), { once: true });
        });
      }
      return false;
    },

    async reserveMany(assignmentId, taskId, items) {
      if (items.length === 0) return false;
      let total = 0;
      const seen = new Set<string>();
      for (const item of items) {
        if (!Number.isSafeInteger(item.reservedMicros) || item.reservedMicros <= 0 || item.reservedMicros > MAX_SANE_IMAGE_CHARGE_MICROS) return false;
        if (seen.has(item.reservationId)) return false;
        seen.add(item.reservationId);
        total += item.reservedMicros;
      }
      return await mutate(
        () => false,
        state => {
          for (const item of items) {
            if (state.records.has(item.reservationId)) return { changed: false, result: false };
          }
          if (remainingWorkerSpend(state, sessionStartedAt) < total
            || reservationOutcome(state, assignmentId, 'image', total) !== 'fits') {
            return { changed: false, result: false };
          }
          const now = Date.now();
          for (const item of items) {
            state.records.set(item.reservationId, serializeGeneralImageSpendCallEntry({
              reservationId: item.reservationId,
              assignmentId,
              taskId,
              reservedMicros: item.reservedMicros,
              heldAt: now,
              status: 'held',
            }));
          }
          return { changed: true, result: true };
        },
      );
    },

    async admitForDispatch(reservationId) {
      return await mutate(
        () => false,
        state => {
          const existing = state.records.get(reservationId);
          if (!existing || existing.status !== 'held' || existing.dispatched === true) {
            return { changed: false, result: false };
          }
          const spend = assignmentSpend(state, existing.assignmentId);
          const ordinaryModel = !spend.shared && state.modelReservations.has(reservationId);
          if (!ordinaryModel && (spend.blocked || spend.totalLeft < 0 || spend.imageLeft < 0 || spend.modelLeft < 0)
            || remainingWorkerSpend(state, sessionStartedAt) < 0) {
            state.records.set(reservationId, serializeGeneralImageSpendCallEntry({
              ...existing,
              status: 'released',
              settledAt: Date.now(),
            }));
            return { changed: true, result: false };
          }
          state.records.set(reservationId, serializeGeneralImageSpendCallEntry({
            ...existing,
            dispatched: true,
          }));
          return { changed: true, result: true };
        },
      );
    },

    async recordImageEscalation(disclosure, signal) {
      const checked = parseImageEscalationDisclosure(disclosure);
      if (!checked || checked.outcome !== undefined) return false;
      return await mutate(
        () => false,
        state => {
          const record = state.records.get(checked.reservationId);
          if (signal.aborted || !record?.dispatched || record.status !== 'held'
            || checked.quotedMicros > record.reservedMicros
            || state.modelReservations.has(record.reservationId) || state.imageEscalations.has(record.reservationId)
            || remainingWorkerSpend(state, sessionStartedAt) < 0) {
            return { changed: false, result: false };
          }
          const spend = assignmentSpend(state, record.assignmentId);
          if (spend.blocked || spend.totalLeft < 0 || spend.imageLeft < 0 || spend.modelLeft < 0) {
            return { changed: false, result: false };
          }
          state.imageEscalations.set(record.reservationId, checked);
          return { changed: true, result: true };
        },
      );
    },

    async admitBatchForDispatch(reservationIds) {
      if (reservationIds.length === 0) return false;
      return await mutate(
        () => false,
        state => {
          const entries: ImageReservationRecord[] = [];
          for (const id of reservationIds) {
            const existing = state.records.get(id);
            if (!existing || existing.status !== 'held' || existing.dispatched === true) {
              return { changed: false, result: false };
            }
            entries.push(existing);
          }
          const assignmentId = entries[0]!.assignmentId;
          if (entries.some(entry => entry.assignmentId !== assignmentId)) {
            return { changed: false, result: false };
          }
          const spend = assignmentSpend(state, assignmentId);
          if (spend.blocked || spend.totalLeft < 0 || spend.imageLeft < 0 || spend.modelLeft < 0
            || remainingWorkerSpend(state, sessionStartedAt) < 0) {
            const now = Date.now();
            for (const entry of entries) {
              state.records.set(entry.reservationId, serializeGeneralImageSpendCallEntry({
                ...entry,
                status: 'released',
                settledAt: now,
              }));
            }
            return { changed: true, result: false };
          }
          for (const entry of entries) {
            state.records.set(entry.reservationId, serializeGeneralImageSpendCallEntry({
              ...entry,
              dispatched: true,
            }));
          }
          return { changed: true, result: true };
        },
      );
    },

    async settle(reservationId, settlement, fallbackAssignmentId) {
      if (!isValidSettlementMicros(settlement.chargedMicros)) return null;
      return await mutate<ImageReservationRecord | null>(
        () => null,
        state => {
          const existing = state.records.get(reservationId);
          if (!existing) {
            const targetAssignment = fallbackAssignmentId && fallbackAssignmentId.length > 0 && fallbackAssignmentId.length <= 128
              ? fallbackAssignmentId
              : UNASSIGNED_UNMATCHED_ASSIGNMENT;
            const duplicate = state.unmatched.find(
              entry => entry.reservationId === reservationId && entry.assignmentId === targetAssignment && entry.chargedMicros === settlement.chargedMicros,
            );
            if (!duplicate) {
              state.unmatched.push(serializeGeneralImageSpendUnmatchedReceipt({
                reservationId,
                assignmentId: targetAssignment,
                chargedMicros: settlement.chargedMicros,
                costStatus: settlement.costStatus,
                estimated: settlement.estimated,
                ...(settlement.invalidUsageFlag === true ? { invalidUsageFlag: true } : {}),
                ...(settlement.usage ? { usage: settlement.usage } : {}),
                ...(settlement.usageStatus ? { usageStatus: settlement.usageStatus } : {}),
                ...(settlement.disclosure ? { disclosure: settlement.disclosure } : {}),
                ...(settlement.upstreamFailure ? { upstreamFailure: settlement.upstreamFailure } : {}),
                recordedAt: Date.now(),
              }));
              return { changed: true, result: null };
            }
            return { changed: false, result: null };
          }

          if (existing.status === 'settled') {
            if (sameSettlementAlreadyStored(existing, settlement)) {
              return { changed: false, result: existing };
            }
            const nextConflict = serializeGeneralImageSpendConflictReceipt({
              chargedMicros: settlement.chargedMicros,
              costStatus: settlement.costStatus,
              estimated: settlement.estimated,
              ...(settlement.invalidUsageFlag === true ? { invalidUsageFlag: true } : {}),
              ...(settlement.usage ? { usage: settlement.usage } : {}),
              ...(settlement.usageStatus ? { usageStatus: settlement.usageStatus } : {}),
              ...(settlement.disclosure ? { disclosure: settlement.disclosure } : {}),
              ...(settlement.upstreamFailure ? { upstreamFailure: settlement.upstreamFailure } : {}),
              recordedAt: Date.now(),
            });
            const nextConflicts = [...(existing.conflicts ?? []), nextConflict].slice(-32);
            // Store the first receipt completely unchanged forever; append distinct later receipts to conflicts.
            // The counting amount is the maximum across the first receipt and conflicts, derived on read.
            const updated = serializeGeneralImageSpendCallEntry({
              ...existing,
              conflictCount: (existing.conflictCount ?? existing.conflicts?.length ?? 0) + 1,
              conflictingMicros: nextConflicts.map(entry => entry.chargedMicros),
              conflicts: nextConflicts,
            });
            storeSpendRecord(state, updated);
            return { changed: true, result: updated };
          }

          const overageMicros = Math.max(0, settlement.chargedMicros - existing.reservedMicros);
          const escalation = state.imageEscalations.get(reservationId);
          if (escalation) {
            if (!settlement.escalationOutcome) return { changed: false, result: null };
            state.imageEscalations.set(reservationId, { ...escalation, outcome: settlement.escalationOutcome });
          }
          // A late receipt confirms dispatch. Preserve the shared assignment's block after the unconfirmed record is settled.
          if (existing.status === 'unconfirmed' && state.sharedLimits.has(existing.assignmentId)) {
            state.blockedAssignments.add(existing.assignmentId);
          }
          const settledAfterClear = existing.status === 'cleared' || existing.settledAfterClear === true;
          const updated = serializeGeneralImageSpendCallEntry({
            reservationId: existing.reservationId,
            assignmentId: existing.assignmentId,
            taskId: existing.taskId,
            reservedMicros: existing.reservedMicros,
            heldAt: existing.heldAt,
            status: 'settled',
            ...(existing.dispatched === true ? { dispatched: true } : {}),
            chargedMicros: settlement.chargedMicros,
            costStatus: settlement.costStatus,
            estimated: settlement.estimated,
            ...(settlement.invalidUsageFlag === true ? { invalidUsageFlag: true } : {}),
            ...(settlement.usage ? { usage: settlement.usage } : {}),
            ...(settlement.usageStatus ? { usageStatus: settlement.usageStatus } : {}),
            ...(settlement.disclosure ? { disclosure: settlement.disclosure } : {}),
            ...(settlement.upstreamFailure ? { upstreamFailure: settlement.upstreamFailure } : {}),
            ...(overageMicros > 0 ? { overageMicros } : {}),
            settledAt: Date.now(),
            ...(existing.clearedAt !== undefined ? { clearedAt: existing.clearedAt } : {}),
            ...(settledAfterClear ? { settledAfterClear: true } : {}),
          });
          storeSpendRecord(state, updated);
          return { changed: true, result: updated };
        },
      );
    },

    async release(reservationId, proof) {
      return await mutate(
        () => false,
        state => {
          const existing = state.records.get(reservationId);
          if (!existing || (existing.status !== 'held' && !(existing.status === 'unconfirmed' && proof === 'notSent'))) {
            return { changed: false, result: false };
          }
          state.records.set(reservationId, serializeGeneralImageSpendCallEntry({
            ...existing,
            status: 'released',
            settledAt: Date.now(),
          }));
          return { changed: true, result: true };
        },
      );
    },

    async markUnconfirmed(reservationId) {
      return await mutate(
        () => false,
        state => {
          const existing = state.records.get(reservationId);
          if (!existing || existing.status !== 'held') return { changed: false, result: false };
          storeSpendRecord(state, serializeGeneralImageSpendCallEntry({ ...existing, status: 'unconfirmed' }));
          return { changed: true, result: true };
        },
      );
    },

    async markAllHeldUnconfirmed() {
      return await mutate<readonly ImageReservationRecord[]>(
        () => Object.freeze([]),
        state => {
          const transitioned: ImageReservationRecord[] = [];
          for (const record of state.records.values()) {
            if (record.status === 'held') {
              const next = serializeGeneralImageSpendCallEntry({ ...record, status: 'unconfirmed' });
              storeSpendRecord(state, next);
              transitioned.push(next);
            }
          }
          return { changed: transitioned.length > 0, result: Object.freeze(transitioned) };
        },
      );
    },

    async clearUnconfirmed(assignmentId, reservationId) {
      if (!assignmentId || !reservationId) return false;
      return await mutate(
        () => false,
        state => {
          const existing = state.records.get(reservationId);
          if (!existing || existing.status !== 'unconfirmed' || existing.assignmentId !== assignmentId) {
            return { changed: false, result: false };
          }
          storeSpendRecord(state, serializeGeneralImageSpendCallEntry({
            ...existing,
            status: 'cleared',
            clearedAt: Date.now(),
          }));
          return { changed: true, result: true };
        },
      );
    },

    async resetUnreadable() {
      return await enqueue<ResetUnreadableResult>(async () => {
        if (closed || healthState !== 'unreadable') {
          return { ok: false, priorSpendUnknown: cache.priorSpendUnknown };
        }
        if (lockedFilePath) {
          const started = await startNewRecord(resolve(lockedFilePath), disk, cache.spendCaps, closeController.signal);
          if (!started) {
            // The next paid turn waits for the lock and opens whatever is there by then.
            if (disk) await releaseLoopbackLock(disk.lockServer);
            disk = null;
            healthState = 'locked';
            return { ok: false, priorSpendUnknown: cache.priorSpendUnknown };
          }
          disk = started.disk;
          cache = started.state;
          healthState = 'ready';
          return { ok: true, ...(started.archivedPath ? { archivedPath: started.archivedPath } : {}), priorSpendUnknown: true };
        }
        cache = { ...emptyState(true), spendCaps: capsAfterReset('', cache.spendCaps) };
        healthState = 'ready';
        return { ok: true, priorSpendUnknown: true };
      });
    },

    get: reservationId => cache.records.get(reservationId) ?? null,
    active: () => Object.freeze([...cache.records.values()].filter(record => record.status === 'held')),
    allUnconfirmed: () => Object.freeze([...cache.records.values()].filter(record => record.status === 'unconfirmed')),
    unconfirmedOnStartup: () => startupUnconfirmed,
    assignmentSnapshot: assignmentId => computeAssignmentSnapshot(cache, assignmentId),
    hasAssignment: assignmentId => cache.assignments.has(assignmentId),
    remainingMicros(assignmentId) {
      if (healthState !== 'ready') return 0;
      const spend = assignmentSpend(cache, assignmentId);
      return spend.blocked ? 0 : Math.max(0, Math.min(spend.totalLeft, spend.imageLeft));
    },
    taskCostMicros(taskId) {
      let total = 0;
      for (const record of cache.records.values()) {
        if (record.taskId !== taskId || cache.modelReservations.has(record.reservationId)) continue;
        if (record.status === 'settled') total += effectiveSpendCallChargedMicros(record);
        else if (record.status === 'held' || record.status === 'unconfirmed') total += record.reservedMicros;
      }
      return total;
    },
    retryLock(signal) {
      if (closed || closing || healthState !== 'locked' || !lockedFilePath) {
        return Promise.resolve(healthState);
      }
      if (signal?.aborted) {
        return Promise.resolve(healthState);
      }
      // Turns that arrive together share one wait instead of queueing one each; cancelling one caller never cancels the others.
      let entry = activeRetry;
      if (!entry || entry.controller.signal.aborted) {
        const controller = new AbortController();
        const combinedSignal = AbortSignal.any([closeController.signal, controller.signal]);
        const currentEntry: ActiveLockRetry = {
          controller,
          waiters: 0,
          promise: enqueue<GeneralImageSpendLedgerHealth>(async () => {
            if (closed || closing || combinedSignal.aborted || healthState !== 'locked' || !lockedFilePath) {
              return healthState;
            }
            const opened = await openDiskLedger(lockedFilePath, combinedSignal);
            if (closed || closing || combinedSignal.aborted) {
              if (opened.kind === 'opened') {
                await releaseLoopbackLock(opened.disk.lockServer);
              }
              return healthState;
            }
            if (opened.kind === 'locked') return 'locked';
            if (opened.kind === 'unreadable') {
              disk = null;
              cache = emptyState(false);
              startupUnconfirmed = Object.freeze([]);
              healthState = 'unreadable';
              return 'unreadable';
            }
            const { loaded } = opened;
            disk = opened.disk;
            cache = loaded.state;
            startupUnconfirmed = Object.freeze(
              [...loaded.state.records.values()].filter(record => record.status === 'unconfirmed'),
            );
            healthState = loaded.health;
            return healthState;
          }).finally(() => {
            if (activeRetry === currentEntry) activeRetry = null;
          }),
        };
        activeRetry = currentEntry;
        entry = currentEntry;
      }

      const shared = entry;
      shared.waiters += 1;
      if (!signal) {
        return shared.promise.finally(() => {
          shared.waiters -= 1;
        });
      }
      return new Promise<GeneralImageSpendLedgerHealth>((resolveWait, rejectWait) => {
        let settled = false;
        const finish = (outcome: () => void) => {
          if (settled) return;
          settled = true;
          signal.removeEventListener('abort', onAbort);
          shared.waiters -= 1;
          outcome();
        };
        const onAbort = () => {
          finish(() => {
            if (shared.waiters === 0) {
              shared.controller.abort();
              if (activeRetry === shared) activeRetry = null;
            }
            resolveWait('locked');
          });
        };
        signal.addEventListener('abort', onAbort, { once: true });
        shared.promise.then(
          result => finish(() => resolveWait(result)),
          error => finish(() => rejectWait(error)),
        );
      });
    },
    async close() {
      closing = true;
      closeController.abort();
      await enqueue(async () => {
        if (closed) return;
        closed = true;
        notify();
        if (disk) {
          await releaseLoopbackLock(disk.lockServer);
        }
      });
    },
  };
}

/**
 * Authoritative on-disk reservation ledger for every paid image call, keyed by assignment and call.
 * Guarded by a kernel-owned exclusive loopback listener for the worker's lifetime; fails closed on any
 * lock contention, unreadable, truncated, unknown-version, corrupt, or missing-but-expected ledger file
 * until explicitly reset by the person.
 */
export async function openImageReservationLedger(filePath: string): Promise<ImageReservationLedger> {
  const opened = await openDiskLedger(filePath);
  if (opened.kind === 'locked') return buildLedger('locked', emptyState(false), null, filePath);
  if (opened.kind === 'unreadable') return buildLedger('unreadable', emptyState(false), null, filePath);
  return buildLedger(opened.loaded.health, opened.loaded.state, opened.disk, filePath);
}

/** Must not reject: it only reports, and cannot change what the ledger admits. */
export type SpendRecordObserver = (record: ImageReservationRecord, previous: ImageReservationRecord | undefined) => Promise<void>;

/** Same state machine in memory for tests or workers without a disk path. Nothing is observed unless a caller asks. */
export function createInMemoryImageReservationLedger(observe?: SpendRecordObserver): ImageReservationLedger {
  return buildLedger('ready', emptyState(false), null, null, observe);
}
