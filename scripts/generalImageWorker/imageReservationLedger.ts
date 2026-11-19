import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomBytes } from 'node:crypto';
import { isRecord } from '@/lib/guards';

export interface ImageReservationRecord {
  readonly reservationId: string;
  readonly taskId: string;
  readonly reservedMicros: number;
  readonly heldAt: number;
}

export interface ImageReservationLedger {
  hold(record: Omit<ImageReservationRecord, 'heldAt'>): Promise<void>;
  settle(reservationId: string): Promise<void>;
  active(): readonly ImageReservationRecord[];
  releasedOnStartup(): readonly ImageReservationRecord[];
  releaseAll(): Promise<readonly ImageReservationRecord[]>;
}

const LEDGER_VERSION = 1;

function parseRecord(value: unknown): ImageReservationRecord | null {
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
    taskId: value.taskId,
    reservedMicros: value.reservedMicros,
    heldAt: value.heldAt,
  });
}

function parseLedgerFile(raw: string): readonly ImageReservationRecord[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || parsed.version !== LEDGER_VERSION || !Array.isArray(parsed.active)) return [];
    const records: ImageReservationRecord[] = [];
    for (const item of parsed.active) {
      const record = parseRecord(item);
      if (record) records.push(record);
    }
    return records;
  } catch {
    return [];
  }
}

async function atomicWrite(filePath: string, active: readonly ImageReservationRecord[]): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${randomBytes(6).toString('hex')}.tmp`;
  const body = JSON.stringify({ version: LEDGER_VERSION, active });
  await writeFile(tempPath, body, { encoding: 'utf8', mode: 0o600 });
  await rename(tempPath, filePath);
}

/**
 * Tracks in-flight paid image reservations on disk so a worker crash or restart
 * cannot strand an unreleased hold across process lifetimes.
 */
export async function openImageReservationLedger(filePath: string): Promise<ImageReservationLedger> {
  let stranded: readonly ImageReservationRecord[] = [];
  try {
    stranded = parseLedgerFile(await readFile(filePath, 'utf8'));
  } catch (error) {
    if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) {
      stranded = [];
    }
  }
  const activeMap = new Map<string, ImageReservationRecord>();
  const releasedAtStartup = Object.freeze([...stranded]);
  // Always clear stranded active holds on startup before accepting requests.
  if (releasedAtStartup.length > 0) {
    await atomicWrite(filePath, []);
  }
  let writeChain = Promise.resolve();
  const persist = (): Promise<void> => {
    const snapshot = [...activeMap.values()];
    const next = writeChain.then(() => atomicWrite(filePath, snapshot), () => atomicWrite(filePath, snapshot));
    writeChain = next.catch(() => undefined);
    return next;
  };
  return {
    async hold(record) {
      activeMap.set(record.reservationId, Object.freeze({ ...record, heldAt: Date.now() }));
      await persist();
    },
    async settle(reservationId) {
      if (!activeMap.delete(reservationId)) return;
      await persist();
    },
    active: () => Object.freeze([...activeMap.values()]),
    releasedOnStartup: () => releasedAtStartup,
    async releaseAll() {
      const released = Object.freeze([...activeMap.values()]);
      if (released.length === 0) return released;
      activeMap.clear();
      await persist();
      return released;
    },
  };
}
