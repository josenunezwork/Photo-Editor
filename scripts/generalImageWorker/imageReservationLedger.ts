import { execFileSync } from 'node:child_process';
import { access, mkdir, open, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomBytes } from 'node:crypto';
import { isRecord } from '@/lib/guards';
import {
  MAX_SANE_IMAGE_CHARGE_MICROS,
  SPEND_LEDGER_LOCKED_MESSAGE,
  SPEND_LEDGER_UNREADABLE_MESSAGE,
  effectiveSpendCallChargedMicros,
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
} from '@/lib/automation/generalImage/spendLedgerProtocol';
import type { GeneralImageImageUsage } from '@/lib/automation/generalImage/types';

export type ImageReservationRecord = GeneralImageSpendCallEntry;

export interface ImageSpendSettlement {
  readonly chargedMicros: number;
  readonly costStatus: 'actual' | 'reported' | 'upper-bound';
  readonly estimated: boolean;
  readonly invalidUsageFlag?: boolean;
  readonly usage?: GeneralImageImageUsage;
  readonly usageStatus?: 'unavailable';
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

export interface ImageReservationLedger {
  health(): GeneralImageSpendLedgerHealth;
  healthMessage(): string | null;
  priorSpendUnknown(): boolean;
  checkOrCreateAssignment(assignmentId: string, allowanceMicros: number): Promise<AssignmentAllowanceCheckResult>;
  ensureAssignment(assignmentId: string, allowanceMicros: number): Promise<boolean>;
  setAllowance(assignmentId: string, allowanceMicros: number): Promise<GeneralImageSpendLedgerSnapshot | null>;
  reserve(record: Readonly<{ reservationId: string; assignmentId: string; taskId: string; reservedMicros: number }>): Promise<boolean>;
  reserveMany(
    assignmentId: string,
    taskId: string,
    items: readonly Readonly<{ reservationId: string; reservedMicros: number }>[],
  ): Promise<boolean>;
  admitForDispatch(reservationId: string): Promise<boolean>;
  admitBatchForDispatch(reservationIds: readonly string[]): Promise<boolean>;
  settle(reservationId: string, settlement: ImageSpendSettlement, fallbackAssignmentId?: string): Promise<ImageReservationRecord | null>;
  release(reservationId: string): Promise<boolean>;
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
  close(): Promise<void>;
}

const LEDGER_VERSION = 2;
const UNASSIGNED_UNMATCHED_ASSIGNMENT = '__unassigned__';

interface LedgerDiskState {
  assignments: Map<string, number>;
  records: Map<string, ImageReservationRecord>;
  unmatched: GeneralImageSpendUnmatchedReceipt[];
  priorSpendUnknown: boolean;
}

interface LockPayload {
  readonly pid: number;
  readonly processStartTime: string;
  readonly instanceId: string;
  readonly acquiredAt: number;
}

/** Tracks live exclusive locks held within this Node process so two in-process workers cannot share a ledger path. */
const activeLocalLocks = new Map<string, string>();

let cachedCurrentProcessStartTime: string | null = null;

function queryOsProcessStartTime(pid: number): string | null {
  try {
    const out = execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 2_000,
    }).trim();
    return out.length > 0 ? out : null;
  } catch {
    return null;
  }
}

function currentProcessStartTime(): string {
  if (cachedCurrentProcessStartTime !== null) return cachedCurrentProcessStartTime;
  cachedCurrentProcessStartTime = queryOsProcessStartTime(process.pid)
    ?? `uptime:${String(Math.floor(Date.now() - process.uptime() * 1000))}`;
  return cachedCurrentProcessStartTime;
}

function isPidAlive(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ESRCH') {
      return false;
    }
    // EPERM or other error means the process exists (or cannot be proven gone); fail closed as alive.
    return true;
  }
}

function parseLockPayload(raw: string): LockPayload | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return null;
    if (
      typeof parsed.pid !== 'number' || !Number.isSafeInteger(parsed.pid) || parsed.pid <= 0
      || typeof parsed.processStartTime !== 'string' || parsed.processStartTime.length === 0
      || typeof parsed.instanceId !== 'string' || parsed.instanceId.length === 0
      || typeof parsed.acquiredAt !== 'number' || !Number.isSafeInteger(parsed.acquiredAt) || parsed.acquiredAt < 0
    ) {
      return null;
    }
    return {
      pid: parsed.pid,
      processStartTime: parsed.processStartTime,
      instanceId: parsed.instanceId,
      acquiredAt: parsed.acquiredAt,
    };
  } catch {
    return null;
  }
}

function isLockProvablyStale(payload: LockPayload): boolean {
  if (payload.pid === process.pid) {
    if (activeLocalLocks.has(payload.instanceId)) return false;
    // Same PID as this running process: stale only if OS start time proves PID reuse.
    const ours = currentProcessStartTime();
    return !ours.startsWith('uptime:') && !payload.processStartTime.startsWith('uptime:') && payload.processStartTime !== ours;
  }
  if (!isPidAlive(payload.pid)) return true;
  // PID is alive: stale only if OS lstart proves the PID was reused by a different process.
  if (payload.processStartTime.startsWith('uptime:')) return false;
  const liveStart = queryOsProcessStartTime(payload.pid);
  if (liveStart === null) return false;
  return liveStart !== payload.processStartTime;
}

export interface OpenImageReservationLedgerOptions {
  /** Optional hook invoked right before stale-lock recovery begins (for deterministic race tests). */
  readonly beforeStaleRecovery?: () => Promise<void>;
  /** Optional hook invoked while this starter holds the exclusive recovery lock (for deterministic race tests). */
  readonly insideStaleRecovery?: () => Promise<void>;
}

async function acquireRecoveryLock(
  recoveryLockPath: string,
  payload: LockPayload,
): Promise<boolean> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const handle = await open(recoveryLockPath, 'wx', 0o600);
      try {
        await handle.writeFile(JSON.stringify(payload), 'utf8');
      } finally {
        await handle.close();
      }
      return true;
    } catch (error) {
      if (!(error && typeof error === 'object' && 'code' in error && error.code === 'EEXIST')) {
        return false;
      }
      if (attempt === 1) return false;
      let existingRaw: string;
      try {
        existingRaw = await readFile(recoveryLockPath, 'utf8');
      } catch {
        return false;
      }
      const existing = parseLockPayload(existingRaw);
      if (!existing || !isLockProvablyStale(existing)) {
        // Another live starter currently holds the recovery lock; lose the race cleanly.
        return false;
      }
      try {
        await unlink(recoveryLockPath);
      } catch {
        return false;
      }
    }
  }
  return false;
}

async function acquireExclusiveLock(
  lockPath: string,
  options?: OpenImageReservationLedgerOptions,
): Promise<{ ok: true; instanceId: string } | { ok: false }> {
  await mkdir(dirname(lockPath), { recursive: true });
  const instanceId = `lock-${process.pid}-${randomBytes(8).toString('hex')}`;
  const payload: LockPayload = {
    pid: process.pid,
    processStartTime: currentProcessStartTime(),
    instanceId,
    acquiredAt: Date.now(),
  };

  try {
    const handle = await open(lockPath, 'wx', 0o600);
    try {
      await handle.writeFile(JSON.stringify(payload), 'utf8');
    } finally {
      await handle.close();
    }
    activeLocalLocks.set(instanceId, lockPath);
    return { ok: true, instanceId };
  } catch (error) {
    if (!(error && typeof error === 'object' && 'code' in error && error.code === 'EEXIST')) {
      return { ok: false };
    }
  }

  if (options?.beforeStaleRecovery) {
    await options.beforeStaleRecovery();
  }

  // Serialize stale-lock recovery across processes with a dedicated O_EXCL recovery lock
  // so no starter can unlink or replace a lock that another live starter just installed.
  const recoveryLockPath = `${lockPath}.recover`;
  const gotRecovery = await acquireRecoveryLock(recoveryLockPath, payload);
  if (!gotRecovery) {
    return { ok: false };
  }

  try {
    if (options?.insideStaleRecovery) {
      await options.insideStaleRecovery();
    }
    // Re-read the main lock inside the recovery exclusion boundary before judging its owner dead.
    let existingRaw: string | null = null;
    try {
      existingRaw = await readFile(lockPath, 'utf8');
    } catch (error) {
      if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) {
        return { ok: false };
      }
    }

    if (existingRaw !== null) {
      const existing = parseLockPayload(existingRaw);
      if (!existing || !isLockProvablyStale(existing)) {
        // Another live starter won the race and owns the lock.
        return { ok: false };
      }
    }

    // Replace the stale lock atomically via rename (never unlink-then-reopen).
    const tempLockPath = `${lockPath}.${randomBytes(6).toString('hex')}.tmp`;
    await writeFile(tempLockPath, JSON.stringify(payload), { encoding: 'utf8', mode: 0o600 });
    await rename(tempLockPath, lockPath);
    activeLocalLocks.set(instanceId, lockPath);
    return { ok: true, instanceId };
  } finally {
    await unlink(recoveryLockPath).catch(() => undefined);
  }
}

async function verifyLockOwnership(lockPath: string, instanceId: string): Promise<boolean> {
  if (!activeLocalLocks.has(instanceId)) return false;
  try {
    const parsed = parseLockPayload(await readFile(lockPath, 'utf8'));
    return parsed !== null && parsed.instanceId === instanceId && parsed.pid === process.pid;
  } catch {
    return false;
  }
}

async function releaseExclusiveLock(lockPath: string, instanceId: string): Promise<void> {
  const owned = await verifyLockOwnership(lockPath, instanceId);
  activeLocalLocks.delete(instanceId);
  if (owned) {
    await unlink(lockPath).catch(() => undefined);
  }
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

function markerPathFor(filePath: string): string {
  return `${filePath}.initialized`;
}

function lockPathFor(filePath: string): string {
  return `${filePath}.lock`;
}

function emptyState(priorSpendUnknown = false): LedgerDiskState {
  return {
    assignments: new Map(),
    records: new Map(),
    unmatched: [],
    priorSpendUnknown,
  };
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

  if (parsed.version !== LEDGER_VERSION || !Array.isArray(parsed.records) || !Array.isArray(parsed.assignments)) {
    return { ok: false };
  }
  if (parsed.priorSpendUnknown !== undefined && typeof parsed.priorSpendUnknown !== 'boolean') {
    return { ok: false };
  }
  if (parsed.unmatched !== undefined && !Array.isArray(parsed.unmatched)) {
    return { ok: false };
  }

  const state = emptyState(parsed.priorSpendUnknown === true);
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
  const body = JSON.stringify({
    version: LEDGER_VERSION,
    ...(state.priorSpendUnknown ? { priorSpendUnknown: true } : {}),
    assignments: [...state.assignments.entries()].map(([assignmentId, allowanceMicros]) => ({ assignmentId, allowanceMicros })),
    records: [...state.records.values()].map(serializeGeneralImageSpendCallEntry),
    ...(state.unmatched.length > 0 ? { unmatched: state.unmatched.map(serializeGeneralImageSpendUnmatchedReceipt) } : {}),
  });
  await writeFile(tempPath, body, { encoding: 'utf8', mode: 0o600 });
  await rename(tempPath, filePath);
}

async function ensureMarkerFile(filePath: string): Promise<void> {
  const marker = markerPathFor(filePath);
  if (await fileExists(marker)) return;
  await mkdir(dirname(marker), { recursive: true });
  const tempPath = `${marker}.${randomBytes(6).toString('hex')}.tmp`;
  await writeFile(tempPath, JSON.stringify({ version: 1, createdAt: Date.now() }), { encoding: 'utf8', mode: 0o600 });
  await rename(tempPath, marker);
}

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
    usageStatus?: 'unavailable';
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

function computeAssignmentSnapshot(state: LedgerDiskState, assignmentId: string): GeneralImageSpendLedgerSnapshot {
  const allowanceMicros = state.assignments.get(assignmentId) ?? 0;
  let settledMicros = 0;
  let heldMicros = 0;
  let unconfirmedMicros = 0;
  const calls: ImageReservationRecord[] = [];
  for (const record of state.records.values()) {
    if (record.assignmentId !== assignmentId) continue;
    calls.push(record);
    if (record.status === 'settled') settledMicros += effectiveSpendCallChargedMicros(record);
    else if (record.status === 'held') heldMicros += record.reservedMicros;
    else if (record.status === 'unconfirmed') unconfirmedMicros += record.reservedMicros;
  }
  calls.sort((a, b) => a.heldAt - b.heldAt);

  const matchingUnmatched = state.unmatched.filter(
    entry => entry.assignmentId === assignmentId || entry.assignmentId === UNASSIGNED_UNMATCHED_ASSIGNMENT,
  );
  const unmatchedMicros = matchingUnmatched.reduce((sum, entry) => sum + entry.chargedMicros, 0);
  const remainingMicros = Math.max(0, allowanceMicros - settledMicros - heldMicros - unconfirmedMicros - unmatchedMicros);

  return serializeGeneralImageSpendLedgerSnapshot({
    assignmentId,
    allowanceMicros,
    settledMicros,
    heldMicros,
    unconfirmedMicros,
    unmatchedMicros,
    remainingMicros,
    ...(state.priorSpendUnknown ? { priorSpendUnknown: true } : {}),
    calls,
    unmatched: matchingUnmatched,
  });
}

function totalCommittedForAssignment(state: LedgerDiskState, assignmentId: string): number {
  const snap = computeAssignmentSnapshot(state, assignmentId);
  return snap.settledMicros + snap.heldMicros + snap.unconfirmedMicros + (snap.unmatchedMicros ?? 0);
}

interface DiskBacking {
  readonly filePath: string;
  readonly lockPath: string;
  readonly instanceId: string;
}

function buildLedger(
  initialHealth: GeneralImageSpendLedgerHealth,
  initialState: LedgerDiskState,
  disk: DiskBacking | null,
): ImageReservationLedger {
  let healthState: GeneralImageSpendLedgerHealth = initialHealth;
  let cache: LedgerDiskState = initialState;
  const startupUnconfirmed = Object.freeze(
    [...initialState.records.values()].filter(record => record.status === 'unconfirmed'),
  );
  let closed = false;
  let opChain: Promise<unknown> = Promise.resolve();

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
   * Executes a state mutation serialized under our lock.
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
        if (!(await verifyLockOwnership(disk.lockPath, disk.instanceId))) {
          healthState = 'locked';
          return onUnhealthy();
        }
        let raw: string;
        try {
          raw = await readFile(disk.filePath, 'utf8');
        } catch {
          healthState = 'unreadable';
          return onUnhealthy();
        }
        const parsed = parseLedgerDiskRaw(raw, false);
        if (!parsed.ok) {
          healthState = 'unreadable';
          return onUnhealthy();
        }
        const { changed, result } = apply(parsed.state);
        if (changed) {
          await atomicWriteState(disk.filePath, parsed.state);
        }
        cache = parsed.state;
        return result;
      }
      const { result } = apply(cache);
      return result;
    });

  return {
    health: () => healthState,
    healthMessage,
    priorSpendUnknown: () => cache.priorSpendUnknown,

    async checkOrCreateAssignment(assignmentId, allowanceMicros) {
      if (!assignmentId || assignmentId.length > 128 || !Number.isSafeInteger(allowanceMicros) || allowanceMicros < 0 || allowanceMicros > MAX_SANE_IMAGE_CHARGE_MICROS) {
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
            if (existing !== allowanceMicros) {
              return { changed: false, result: { ok: false, reason: 'allowance-mismatch', snapshot } };
            }
            return { changed: false, result: { ok: true, snapshot } };
          }
          state.assignments.set(assignmentId, allowanceMicros);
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
          state.assignments.set(assignmentId, allowanceMicros);
          return { changed: true, result: computeAssignmentSnapshot(state, assignmentId) };
        },
      );
    },

    async reserve({ reservationId, assignmentId, taskId, reservedMicros }) {
      if (!Number.isSafeInteger(reservedMicros) || reservedMicros <= 0 || reservedMicros > MAX_SANE_IMAGE_CHARGE_MICROS) return false;
      return await mutate(
        () => false,
        state => {
          if (state.records.has(reservationId)) return { changed: false, result: false };
          if (computeAssignmentSnapshot(state, assignmentId).remainingMicros < reservedMicros) {
            return { changed: false, result: false };
          }
          state.records.set(reservationId, serializeGeneralImageSpendCallEntry({
            reservationId,
            assignmentId,
            taskId,
            reservedMicros,
            heldAt: Date.now(),
            status: 'held',
          }));
          return { changed: true, result: true };
        },
      );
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
          if (computeAssignmentSnapshot(state, assignmentId).remainingMicros < total) {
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
          const allowance = state.assignments.get(existing.assignmentId) ?? 0;
          const totalCommitted = totalCommittedForAssignment(state, existing.assignmentId);
          if (totalCommitted > allowance) {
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
          const allowance = state.assignments.get(assignmentId) ?? 0;
          const totalCommitted = totalCommittedForAssignment(state, assignmentId);
          if (totalCommitted > allowance) {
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
            state.records.set(reservationId, updated);
            return { changed: true, result: updated };
          }

          const overageMicros = Math.max(0, settlement.chargedMicros - existing.reservedMicros);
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
            ...(overageMicros > 0 ? { overageMicros } : {}),
            settledAt: Date.now(),
            ...(existing.clearedAt !== undefined ? { clearedAt: existing.clearedAt } : {}),
            ...(settledAfterClear ? { settledAfterClear: true } : {}),
          });
          state.records.set(reservationId, updated);
          return { changed: true, result: updated };
        },
      );
    },

    async release(reservationId) {
      return await mutate(
        () => false,
        state => {
          const existing = state.records.get(reservationId);
          if (!existing || existing.status !== 'held') return { changed: false, result: false };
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
          state.records.set(reservationId, serializeGeneralImageSpendCallEntry({
            ...existing,
            status: 'unconfirmed',
          }));
          return { changed: true, result: true };
        },
      );
    },

    async markAllHeldUnconfirmed() {
      return await mutate<readonly ImageReservationRecord[]>(
        () => Object.freeze([]),
        state => {
          const transitioned: ImageReservationRecord[] = [];
          for (const [key, record] of state.records) {
            if (record.status === 'held') {
              const next = serializeGeneralImageSpendCallEntry({ ...record, status: 'unconfirmed' });
              state.records.set(key, next);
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
          state.records.set(reservationId, serializeGeneralImageSpendCallEntry({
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
        let archivedPath: string | undefined;
        if (disk) {
          if (!(await verifyLockOwnership(disk.lockPath, disk.instanceId))) {
            healthState = 'locked';
            return { ok: false, priorSpendUnknown: cache.priorSpendUnknown };
          }
          if (await fileExists(disk.filePath)) {
            archivedPath = `${disk.filePath}.unreadable-${String(Date.now())}-${randomBytes(4).toString('hex')}.bak`;
            await rename(disk.filePath, archivedPath);
          }
          const fresh = emptyState(true);
          await atomicWriteState(disk.filePath, fresh);
          await ensureMarkerFile(disk.filePath);
          cache = fresh;
          healthState = 'ready';
          return { ok: true, ...(archivedPath ? { archivedPath } : {}), priorSpendUnknown: true };
        }
        cache = emptyState(true);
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
    remainingMicros: assignmentId => healthState === 'ready' ? computeAssignmentSnapshot(cache, assignmentId).remainingMicros : 0,
    taskCostMicros(taskId) {
      let total = 0;
      for (const record of cache.records.values()) {
        if (record.taskId !== taskId) continue;
        if (record.status === 'settled') total += effectiveSpendCallChargedMicros(record);
        else if (record.status === 'held' || record.status === 'unconfirmed') total += record.reservedMicros;
      }
      return total;
    },
    async close() {
      await enqueue(async () => {
        if (closed) return;
        closed = true;
        if (disk) {
          await releaseExclusiveLock(disk.lockPath, disk.instanceId);
        }
      });
    },
  };
}

/**
 * Authoritative on-disk reservation ledger for every paid image call, keyed by assignment and call.
 * Guarded by an exclusive lock file for the worker's lifetime; fails closed on any unreadable, truncated,
 * unknown-version, corrupt, or missing-but-expected ledger file until explicitly reset by the person.
 */
export async function openImageReservationLedger(
  filePath: string,
  options?: OpenImageReservationLedgerOptions,
): Promise<ImageReservationLedger> {
  const lockPath = lockPathFor(filePath);
  const lock = await acquireExclusiveLock(lockPath, options);
  if (!lock.ok) {
    return buildLedger('locked', emptyState(false), null);
  }
  const disk: DiskBacking = { filePath, lockPath, instanceId: lock.instanceId };
  const markerExists = await fileExists(markerPathFor(filePath));

  let raw: string | null = null;
  let readErrorNonEnoent = false;
  try {
    raw = await readFile(filePath, 'utf8');
  } catch (error) {
    if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) {
      readErrorNonEnoent = true;
    }
  }

  if (readErrorNonEnoent) {
    return buildLedger('unreadable', emptyState(false), disk);
  }

  if (raw === null) {
    if (markerExists) {
      // Ledger file is missing-but-expected: fail closed and never treat as zero spent.
      return buildLedger('unreadable', emptyState(false), disk);
    }
    // First-ever run with no ledger file and no marker: initialize at zero and write marker beside the ledger.
    const initial = emptyState(false);
    await atomicWriteState(filePath, initial);
    await ensureMarkerFile(filePath);
    return buildLedger('ready', initial, disk);
  }

  const parsed = parseLedgerDiskRaw(raw, true);
  if (!parsed.ok) {
    // Unreadable, truncated, unknown version, or corrupt record: leave the file untouched and fail closed.
    return buildLedger('unreadable', emptyState(false), disk);
  }

  if (parsed.migrated) {
    await atomicWriteState(filePath, parsed.state);
  }
  await ensureMarkerFile(filePath);
  return buildLedger('ready', parsed.state, disk);
}

/** Same state machine in memory for tests or workers without a disk path. */
export function createInMemoryImageReservationLedger(): ImageReservationLedger {
  return buildLedger('ready', emptyState(false), null);
}
