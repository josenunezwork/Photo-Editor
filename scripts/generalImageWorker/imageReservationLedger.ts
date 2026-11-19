import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomBytes } from 'node:crypto';
import { isRecord } from '@/lib/guards';
import type {
  GeneralImageImageUsage,
  GeneralImageSpendCallEntry,
  GeneralImageSpendCallStatus,
  GeneralImageSpendLedgerSnapshot,
} from '@/lib/automation/generalImage/types';

export type ImageReservationRecord = GeneralImageSpendCallEntry;

export interface ImageSpendSettlement {
  readonly chargedMicros: number;
  readonly costStatus: 'actual' | 'reported' | 'upper-bound';
  readonly estimated: boolean;
  readonly usage?: GeneralImageImageUsage;
  readonly usageStatus?: 'unavailable';
}

export interface ImageReservationLedger {
  ensureAssignment(assignmentId: string, allowanceMicros: number): Promise<void>;
  reserve(record: Readonly<{ reservationId: string; assignmentId: string; taskId: string; reservedMicros: number }>): Promise<boolean>;
  reserveMany(
    assignmentId: string,
    taskId: string,
    items: readonly Readonly<{ reservationId: string; reservedMicros: number }>[],
  ): Promise<boolean>;
  settle(reservationId: string, settlement: ImageSpendSettlement): Promise<ImageReservationRecord | null>;
  release(reservationId: string): Promise<boolean>;
  markUnconfirmed(reservationId: string): Promise<boolean>;
  markAllHeldUnconfirmed(): Promise<readonly ImageReservationRecord[]>;
  clearUnconfirmed(reservationId: string): Promise<boolean>;
  get(reservationId: string): ImageReservationRecord | null;
  active(): readonly ImageReservationRecord[];
  allUnconfirmed(): readonly ImageReservationRecord[];
  unconfirmedOnStartup(): readonly ImageReservationRecord[];
  assignmentSnapshot(assignmentId: string): GeneralImageSpendLedgerSnapshot;
  remainingMicros(assignmentId: string): number;
  taskCostMicros(taskId: string): number;
}

const LEDGER_VERSION = 2;
const VALID_STATUSES: readonly GeneralImageSpendCallStatus[] = ['held', 'settled', 'unconfirmed', 'released', 'cleared'];

function parseUsage(value: unknown): GeneralImageImageUsage | undefined {
  if (!isRecord(value)) return undefined;
  const fields = ['textInputTokens', 'imageInputTokens', 'cachedTextInputTokens', 'cachedImageInputTokens', 'imageOutputTokens'] as const;
  for (const field of fields) {
    const n = value[field];
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) return undefined;
  }
  return Object.freeze({
    textInputTokens: value.textInputTokens as number,
    imageInputTokens: value.imageInputTokens as number,
    cachedTextInputTokens: value.cachedTextInputTokens as number,
    cachedImageInputTokens: value.cachedImageInputTokens as number,
    imageOutputTokens: value.imageOutputTokens as number,
  });
}

function parseV2Record(value: unknown): ImageReservationRecord | null {
  if (!isRecord(value)) return null;
  if (
    typeof value.reservationId !== 'string' || value.reservationId.length === 0 || value.reservationId.length > 128
    || typeof value.assignmentId !== 'string' || value.assignmentId.length === 0 || value.assignmentId.length > 128
    || typeof value.taskId !== 'string' || value.taskId.length === 0 || value.taskId.length > 128
    || typeof value.reservedMicros !== 'number' || !Number.isSafeInteger(value.reservedMicros) || value.reservedMicros <= 0
    || typeof value.heldAt !== 'number' || !Number.isSafeInteger(value.heldAt) || value.heldAt < 0
    || typeof value.status !== 'string' || !(VALID_STATUSES as readonly string[]).includes(value.status)
  ) {
    return null;
  }
  const usage = parseUsage(value.usage);
  const costStatus = value.costStatus === 'actual' || value.costStatus === 'reported' || value.costStatus === 'upper-bound'
    ? value.costStatus
    : undefined;
  const chargedMicros = typeof value.chargedMicros === 'number' && Number.isSafeInteger(value.chargedMicros) && value.chargedMicros >= 0
    ? value.chargedMicros
    : undefined;
  const overageMicros = typeof value.overageMicros === 'number' && Number.isSafeInteger(value.overageMicros) && value.overageMicros > 0
    ? value.overageMicros
    : undefined;
  const settledAt = typeof value.settledAt === 'number' && Number.isSafeInteger(value.settledAt) && value.settledAt >= 0
    ? value.settledAt
    : undefined;
  const clearedAt = typeof value.clearedAt === 'number' && Number.isSafeInteger(value.clearedAt) && value.clearedAt >= 0
    ? value.clearedAt
    : undefined;
  return Object.freeze({
    reservationId: value.reservationId,
    assignmentId: value.assignmentId,
    taskId: value.taskId,
    reservedMicros: value.reservedMicros,
    heldAt: value.heldAt,
    status: value.status as GeneralImageSpendCallStatus,
    ...(chargedMicros !== undefined ? { chargedMicros } : {}),
    ...(costStatus !== undefined ? { costStatus } : {}),
    ...(typeof value.estimated === 'boolean' ? { estimated: value.estimated } : {}),
    ...(usage !== undefined ? { usage } : {}),
    ...(value.usageStatus === 'unavailable' ? { usageStatus: 'unavailable' as const } : {}),
    ...(overageMicros !== undefined ? { overageMicros } : {}),
    ...(settledAt !== undefined ? { settledAt } : {}),
    ...(clearedAt !== undefined ? { clearedAt } : {}),
  });
}

function parseV1Record(value: unknown): ImageReservationRecord | null {
  if (!isRecord(value)) return null;
  if (
    typeof value.reservationId !== 'string' || value.reservationId.length === 0 || value.reservationId.length > 128
    || typeof value.taskId !== 'string' || value.taskId.length === 0 || value.taskId.length > 128
    || typeof value.reservedMicros !== 'number' || !Number.isSafeInteger(value.reservedMicros) || value.reservedMicros <= 0
    || typeof value.heldAt !== 'number' || !Number.isSafeInteger(value.heldAt) || value.heldAt < 0
  ) {
    return null;
  }
  return Object.freeze({
    reservationId: value.reservationId,
    assignmentId: value.taskId,
    taskId: value.taskId,
    reservedMicros: value.reservedMicros,
    heldAt: value.heldAt,
    status: 'unconfirmed' as const,
  });
}

interface ParsedLedgerDisk {
  readonly assignments: readonly Readonly<{ assignmentId: string; allowanceMicros: number }>[];
  readonly records: readonly ImageReservationRecord[];
  readonly migrated: boolean;
}

function parseLedgerFile(raw: string): ParsedLedgerDisk {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return { assignments: [], records: [], migrated: false };
    if (parsed.version === 1 && Array.isArray(parsed.active)) {
      const records: ImageReservationRecord[] = [];
      for (const item of parsed.active) {
        const record = parseV1Record(item);
        if (record) records.push(record);
      }
      return { assignments: [], records, migrated: records.length > 0 };
    }
    if (parsed.version !== LEDGER_VERSION || !Array.isArray(parsed.records)) {
      return { assignments: [], records: [], migrated: false };
    }
    const assignments: { assignmentId: string; allowanceMicros: number }[] = [];
    if (Array.isArray(parsed.assignments)) {
      for (const item of parsed.assignments) {
        if (
          isRecord(item)
          && typeof item.assignmentId === 'string' && item.assignmentId.length > 0 && item.assignmentId.length <= 128
          && typeof item.allowanceMicros === 'number' && Number.isSafeInteger(item.allowanceMicros) && item.allowanceMicros >= 0
        ) {
          assignments.push({ assignmentId: item.assignmentId, allowanceMicros: item.allowanceMicros });
        }
      }
    }
    const records: ImageReservationRecord[] = [];
    let migrated = false;
    for (const item of parsed.records) {
      const record = parseV2Record(item);
      if (!record) continue;
      // A process restart cannot assume an open hold was never billed: keep it counted as unconfirmed.
      if (record.status === 'held') {
        records.push(Object.freeze({ ...record, status: 'unconfirmed' as const }));
        migrated = true;
      } else {
        records.push(record);
      }
    }
    return { assignments, records, migrated };
  } catch {
    return { assignments: [], records: [], migrated: false };
  }
}

async function atomicWrite(
  filePath: string,
  assignments: readonly Readonly<{ assignmentId: string; allowanceMicros: number }>[],
  records: readonly ImageReservationRecord[],
): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${randomBytes(6).toString('hex')}.tmp`;
  const body = JSON.stringify({ version: LEDGER_VERSION, assignments, records });
  await writeFile(tempPath, body, { encoding: 'utf8', mode: 0o600 });
  await rename(tempPath, filePath);
}

function buildLedger(
  initialAssignments: readonly Readonly<{ assignmentId: string; allowanceMicros: number }>[],
  initialRecords: readonly ImageReservationRecord[],
  persistSnapshot: (
    assignments: readonly Readonly<{ assignmentId: string; allowanceMicros: number }>[],
    records: readonly ImageReservationRecord[],
  ) => Promise<void>,
): ImageReservationLedger {
  const assignments = new Map<string, number>();
  for (const item of initialAssignments) {
    assignments.set(item.assignmentId, item.allowanceMicros);
  }
  const records = new Map<string, ImageReservationRecord>();
  for (const item of initialRecords) {
    records.set(item.reservationId, item);
  }
  const startupUnconfirmed = Object.freeze(
    [...records.values()].filter(record => record.status === 'unconfirmed'),
  );

  let writeChain = Promise.resolve();
  const persist = (): Promise<void> => {
    const assignmentList = [...assignments.entries()].map(([assignmentId, allowanceMicros]) => ({ assignmentId, allowanceMicros }));
    const recordList = [...records.values()];
    const next = writeChain.then(
      () => persistSnapshot(assignmentList, recordList),
      () => persistSnapshot(assignmentList, recordList),
    );
    writeChain = next.catch(() => undefined);
    return next;
  };

  const assignmentSnapshot = (assignmentId: string): GeneralImageSpendLedgerSnapshot => {
    const allowanceMicros = assignments.get(assignmentId) ?? 0;
    let settledMicros = 0;
    let heldMicros = 0;
    let unconfirmedMicros = 0;
    const calls: ImageReservationRecord[] = [];
    for (const record of records.values()) {
      if (record.assignmentId !== assignmentId) continue;
      calls.push(record);
      if (record.status === 'settled') settledMicros += record.chargedMicros ?? record.reservedMicros;
      else if (record.status === 'held') heldMicros += record.reservedMicros;
      else if (record.status === 'unconfirmed') unconfirmedMicros += record.reservedMicros;
    }
    calls.sort((a, b) => a.heldAt - b.heldAt);
    const remainingMicros = Math.max(0, allowanceMicros - settledMicros - heldMicros - unconfirmedMicros);
    return Object.freeze({
      assignmentId,
      allowanceMicros,
      settledMicros,
      heldMicros,
      unconfirmedMicros,
      remainingMicros,
      calls: Object.freeze(calls),
    });
  };

  const remainingMicros = (assignmentId: string): number => assignmentSnapshot(assignmentId).remainingMicros;

  return {
    async ensureAssignment(assignmentId, allowanceMicros) {
      if (!Number.isSafeInteger(allowanceMicros) || allowanceMicros < 0) return;
      if (assignments.has(assignmentId)) return;
      assignments.set(assignmentId, allowanceMicros);
      await persist();
    },
    async reserve({ reservationId, assignmentId, taskId, reservedMicros }) {
      if (!Number.isSafeInteger(reservedMicros) || reservedMicros <= 0) return false;
      if (records.has(reservationId)) return false;
      if (remainingMicros(assignmentId) < reservedMicros) return false;
      records.set(reservationId, Object.freeze({
        reservationId,
        assignmentId,
        taskId,
        reservedMicros,
        heldAt: Date.now(),
        status: 'held' as const,
      }));
      await persist();
      return true;
    },
    async reserveMany(assignmentId, taskId, items) {
      if (items.length === 0) return false;
      let total = 0;
      const seen = new Set<string>();
      for (const item of items) {
        if (!Number.isSafeInteger(item.reservedMicros) || item.reservedMicros <= 0) return false;
        if (records.has(item.reservationId) || seen.has(item.reservationId)) return false;
        seen.add(item.reservationId);
        total += item.reservedMicros;
      }
      if (remainingMicros(assignmentId) < total) return false;
      const now = Date.now();
      for (const item of items) {
        records.set(item.reservationId, Object.freeze({
          reservationId: item.reservationId,
          assignmentId,
          taskId,
          reservedMicros: item.reservedMicros,
          heldAt: now,
          status: 'held' as const,
        }));
      }
      await persist();
      return true;
    },
    async settle(reservationId, settlement) {
      const existing = records.get(reservationId);
      if (!existing || existing.status === 'released' || existing.status === 'cleared') return null;
      const overageMicros = Math.max(0, settlement.chargedMicros - existing.reservedMicros);
      const updated: ImageReservationRecord = Object.freeze({
        reservationId: existing.reservationId,
        assignmentId: existing.assignmentId,
        taskId: existing.taskId,
        reservedMicros: existing.reservedMicros,
        heldAt: existing.heldAt,
        status: 'settled' as const,
        chargedMicros: settlement.chargedMicros,
        costStatus: settlement.costStatus,
        estimated: settlement.estimated,
        ...(settlement.usage ? { usage: settlement.usage } : {}),
        ...(settlement.usageStatus ? { usageStatus: settlement.usageStatus } : {}),
        ...(overageMicros > 0 ? { overageMicros } : {}),
        settledAt: Date.now(),
      });
      records.set(reservationId, updated);
      await persist();
      return updated;
    },
    async release(reservationId) {
      const existing = records.get(reservationId);
      if (!existing || existing.status !== 'held') return false;
      records.set(reservationId, Object.freeze({
        ...existing,
        status: 'released' as const,
        settledAt: Date.now(),
      }));
      await persist();
      return true;
    },
    async markUnconfirmed(reservationId) {
      const existing = records.get(reservationId);
      if (!existing || existing.status !== 'held') return false;
      records.set(reservationId, Object.freeze({
        ...existing,
        status: 'unconfirmed' as const,
      }));
      await persist();
      return true;
    },
    async markAllHeldUnconfirmed() {
      const transitioned: ImageReservationRecord[] = [];
      for (const [key, record] of records) {
        if (record.status === 'held') {
          const next = Object.freeze({ ...record, status: 'unconfirmed' as const });
          records.set(key, next);
          transitioned.push(next);
        }
      }
      if (transitioned.length > 0) await persist();
      else await writeChain;
      return Object.freeze(transitioned);
    },
    async clearUnconfirmed(reservationId) {
      const existing = records.get(reservationId);
      if (!existing || existing.status !== 'unconfirmed') return false;
      records.set(reservationId, Object.freeze({
        ...existing,
        status: 'cleared' as const,
        clearedAt: Date.now(),
      }));
      await persist();
      return true;
    },
    get: reservationId => records.get(reservationId) ?? null,
    active: () => Object.freeze([...records.values()].filter(record => record.status === 'held')),
    allUnconfirmed: () => Object.freeze([...records.values()].filter(record => record.status === 'unconfirmed')),
    unconfirmedOnStartup: () => startupUnconfirmed,
    assignmentSnapshot,
    remainingMicros,
    taskCostMicros(taskId) {
      let total = 0;
      for (const record of records.values()) {
        if (record.taskId !== taskId) continue;
        if (record.status === 'settled') total += record.chargedMicros ?? record.reservedMicros;
        else if (record.status === 'held' || record.status === 'unconfirmed') total += record.reservedMicros;
      }
      return total;
    },
  };
}

/**
 * Authoritative on-disk reservation ledger for every paid image call, keyed by assignment and call.
 * A worker restart transitions open holds to 'unconfirmed' and keeps them counted against the allowance
 * until a receipt arrives or the person explicitly clears them.
 */
export async function openImageReservationLedger(filePath: string): Promise<ImageReservationLedger> {
  let disk: ParsedLedgerDisk = { assignments: [], records: [], migrated: false };
  try {
    disk = parseLedgerFile(await readFile(filePath, 'utf8'));
  } catch (error) {
    if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) {
      disk = { assignments: [], records: [], migrated: false };
    }
  }
  const ledger = buildLedger(
    disk.assignments,
    disk.records,
    (assignments, records) => atomicWrite(filePath, assignments, records),
  );
  if (disk.migrated) {
    await atomicWrite(filePath, disk.assignments, [...disk.records]);
  }
  return ledger;
}

/** Same state machine in memory for tests or workers without a disk path. */
export function createInMemoryImageReservationLedger(): ImageReservationLedger {
  return buildLedger([], [], async () => undefined);
}
