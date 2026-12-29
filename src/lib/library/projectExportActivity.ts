/**
 * Local receipts of project export attempts, so the outcome stays reachable from
 * Recents after the person leaves the project. A receipt is scalar only: ids,
 * a time, the delivery kind, counts and the terminal outcome. It never holds a
 * photo, a file or folder name, a path, a handle, an error message or a project
 * name (the name is resolved from the library when the list is shown).
 *
 * The store is strictly local (kept rule 2): nothing here is synced, archived or
 * reported. The envelope is versioned; a record with any field outside the
 * schema is dropped rather than repaired. Retention: the newest
 * {@link PROJECT_EXPORT_ACTIVITY_LIMIT} attempts (see the pmreceipt ADR draft).
 * Each project's own last receipt also has a row (`projectRows.ts`), so other
 * projects' exports never take away what a project says about its last one.
 *
 * A running export also keeps one record in a second list ({@link PROJECT_EXPORTS_IN_FLIGHT_KEY}): the receipt it
 * would leave if its tab closed now. The tab holds a Web Lock for as long as the export runs, so whoever gets that
 * lock while the record is still there knows the tab is gone and files the record as an `interrupted` receipt.
 */

import { createLocalRecordList, isStoredTime, newestRecords } from './localRecordList';
import { createProjectRows, type ProjectRowKey } from './projectRows';

export const PROJECT_EXPORT_ACTIVITY_KEY = 'gimpshop.projectExportActivity.v1';
export const PROJECT_EXPORT_ACTIVITY_LIMIT = 50;
const MAX_COUNT = 1_000_000;
const RECEIPT_ID = /^[A-Za-z0-9-]{1,64}$/;
// Library ids are generated tokens; slashes, spaces and other path characters never appear.
const PROJECT_ID = /^[A-Za-z0-9._:-]{1,128}$/;

/** `downloads` is one browser download per photo; `zip` one ZIP download; `folder` verified writes to a chosen folder. */
export type ProjectExportActivityDelivery = 'downloads' | 'zip' | 'folder';
export const PROJECT_EXPORTS_IN_FLIGHT_KEY = 'gimpshop.projectExportsInFlight.v1';
const IN_FLIGHT_LOCK = 'gimpshop-project-export:';
/** Another tab may be granted the lock before it sees this tab's last writes, and would file a finished export as interrupted. */
const IN_FLIGHT_RELEASE_DELAY_MS = 1_000;
/**
 * The attempt's terminal state as the export returned it; `unconfirmed` means no outcome came back, `interrupted`
 * that the page ended first. Only {@link beginProjectExportInFlight}'s record becomes `interrupted`.
 */
export type ProjectExportActivityOutcome = 'completed' | 'stopped' | 'unconfirmed' | 'interrupted';
/** What a receipt may honestly be called. Only `complete` is a full success. */
export type ProjectExportReceiptStatus = 'complete' | 'partial' | 'failed' | 'stopped' | 'unconfirmed' | 'interrupted';

export interface ProjectExportReceipt {
  readonly id: string;
  readonly projectId: string;
  readonly projectCreatedAt: number;
  readonly at: number;
  readonly delivery: ProjectExportActivityDelivery;
  readonly total: number;
  readonly requested: number;
  /** Photos left alone by the person's own "Skip it" choice; absent when 0. */
  readonly skippedExisting?: number;
  readonly failed: number;
  readonly unrequested: number;
  readonly outcome: ProjectExportActivityOutcome;
}

const RECEIPT_KEYS = ['id', 'projectId', 'projectCreatedAt', 'at', 'delivery', 'total', 'requested', 'failed', 'unrequested', 'outcome'] as const;
const OPTIONAL_RECEIPT_KEYS = ['skippedExisting'] as const;
const DELIVERIES: readonly string[] = ['downloads', 'zip', 'folder'] satisfies ProjectExportActivityDelivery[];
const OUTCOMES: readonly string[] = ['completed', 'stopped', 'unconfirmed', 'interrupted'] satisfies ProjectExportActivityOutcome[];

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= MAX_COUNT;
}

/** Returns the receipt only when it has exactly the schema's fields with valid values. */
export function parseProjectExportReceipt(value: unknown): ProjectExportReceipt | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  const hasSkipped = 'skippedExisting' in record && record.skippedExisting !== undefined;
  const allowedKeys: readonly string[] = hasSkipped ? [...RECEIPT_KEYS, ...OPTIONAL_RECEIPT_KEYS] : RECEIPT_KEYS;
  if (keys.length !== allowedKeys.length || !keys.every(key => allowedKeys.includes(key))) return null;
  const { id, projectId, projectCreatedAt, at, delivery, total, requested, skippedExisting, failed, unrequested, outcome } = record;
  if (typeof id !== 'string' || !RECEIPT_ID.test(id)) return null;
  if (typeof projectId !== 'string' || !PROJECT_ID.test(projectId)) return null;
  if (!isStoredTime(projectCreatedAt) || !isStoredTime(at)) return null;
  if (typeof delivery !== 'string' || !DELIVERIES.includes(delivery)) return null;
  if (typeof outcome !== 'string' || !OUTCOMES.includes(outcome)) return null;
  if (!isCount(total) || !isCount(requested) || !isCount(failed) || !isCount(unrequested)) return null;
  if (hasSkipped && (!isCount(skippedExisting) || skippedExisting === 0)) return null;
  const skipped = hasSkipped ? (skippedExisting as number) : 0;
  if (total === 0 || requested + skipped + failed + unrequested !== total) return null;
  return {
    id, projectId, projectCreatedAt, at, total, requested, ...(skipped > 0 ? { skippedExisting: skipped } : {}), failed, unrequested,
    delivery: delivery as ProjectExportActivityDelivery, outcome: outcome as ProjectExportActivityOutcome,
  };
}

/** Full success needs a completed attempt with every photo saved or skipped by choice and nothing failed or left out. */
export function projectExportReceiptStatus(receipt: ProjectExportReceipt): ProjectExportReceiptStatus {
  if (receipt.outcome !== 'completed') return receipt.outcome;
  const skipped = receipt.skippedExisting ?? 0;
  if (receipt.requested + skipped === receipt.total && receipt.failed === 0 && receipt.unrequested === 0) return 'complete';
  return receipt.requested === 0 && skipped === 0 ? 'failed' : 'partial';
}

const activity = createLocalRecordList({
  key: PROJECT_EXPORT_ACTIVITY_KEY, field: 'receipts', limit: PROJECT_EXPORT_ACTIVITY_LIMIT,
  parse: parseProjectExportReceipt, identity: receipt => receipt.id,
});

const lastExports = createProjectRows<ProjectExportReceipt>({ kind: 'last-export', parse: parseProjectExportReceipt });
function keepAsLast(receipt: ProjectExportReceipt): void {
  void lastExports.change({ projectId: receipt.projectId, projectCreatedAt: receipt.projectCreatedAt },
    stored => stored && (stored.id === receipt.id || stored.at > receipt.at) ? stored : receipt);
}

const inFlight = createLocalRecordList({
  key: PROJECT_EXPORTS_IN_FLIGHT_KEY, field: 'exports', limit: PROJECT_EXPORT_ACTIVITY_LIMIT,
  parse: value => {
    const receipt = parseProjectExportReceipt(value);
    return receipt?.outcome === 'interrupted' ? receipt : null;
  },
  identity: receipt => receipt.id,
});

/** Newest first. Read failures and corrupt or legacy-absent data read as an empty list. */
export function readProjectExportActivity(): readonly ProjectExportReceipt[] {
  return activity.read();
}

/** The project's newest receipt, or null when it was never exported here. Undefined while its row is being read. */
export function readLastProjectExport({ projectId, projectCreatedAt }: ProjectRowKey): ProjectExportReceipt | null | undefined {
  return readProjectExportActivity().find(entry => entry.projectId === projectId && entry.projectCreatedAt === projectCreatedAt)
    ?? lastExports.read({ projectId, projectCreatedAt });
}
/** The same, once read. Undefined only when it cannot be read. */
export async function loadLastProjectExport(project: ProjectRowKey): Promise<ProjectExportReceipt | null | undefined> {
  return readLastProjectExport(project) ?? lastExports.load(project);
}

/**
 * Adds one attempt's receipt, keeping the newest 50. A receipt id already stored
 * is ignored, so replaying an attempt's outcome cannot duplicate it. Returns
 * whether the receipt is stored; a refused write never throws into the export.
 */
export function recordProjectExportReceipt(input: ProjectExportReceipt): boolean {
  const receipt = parseProjectExportReceipt(input);
  if (!receipt) return false;
  const existing = readProjectExportActivity();
  if (existing.some(entry => entry.id === receipt.id)) return true;
  const receipts = newestRecords([receipt, ...existing], PROJECT_EXPORT_ACTIVITY_LIMIT);
  // Those the list has no room for go to their projects' rows first; an earlier build kept them only here.
  for (const entry of [...existing.filter(kept => !receipts.includes(kept)).reverse(), receipt]) keepAsLast(entry);
  if (!receipts.includes(receipt)) return false;
  return activity.write(receipts);
}

type ExportLocks = { request: (name: string, callback: () => Promise<void> | void) => Promise<unknown> };

function exportLocks(): ExportLocks | null {
  try {
    const locks = typeof navigator === 'undefined' ? undefined : navigator.locks as unknown as ExportLocks | undefined;
    return typeof locks?.request === 'function' ? locks : null;
  } catch {
    return null;
  }
}

const ownInFlight = new Set<string>();
const watchedInFlight = new Set<string>();

function removeInFlight(id: string): void {
  const records = inFlight.read();
  if (records.some(entry => entry.id === id)) inFlight.write(records.filter(entry => entry.id !== id));
}

export interface ProjectExportInFlight {
  /** Counts proven so far; call it on every step. */
  update: (counts: { readonly requested: number; readonly failed: number; readonly skippedExisting?: number }) => void;
  /** Call once the attempt's own receipt is written, or when it leaves none. */
  end: () => void;
}

/**
 * Records that an export is running, so one whose tab closes or reloads still reaches Activity. The record is first
 * written only once the lock is held: a record nobody holds the lock for reads as interrupted. Without Web Locks
 * nothing is written, because another tab's running export could not be told from a dead one.
 */
export function beginProjectExportInFlight(start: Pick<ProjectExportReceipt, 'id' | 'projectId' | 'projectCreatedAt' | 'delivery' | 'total'>): ProjectExportInFlight {
  const { id, total } = start;
  let counts = { requested: 0, failed: 0, skippedExisting: 0 };
  let held = false, ended = false;
  let release = () => {};
  const store = () => {
    const receipt = parseProjectExportReceipt({
      ...start,
      requested: counts.requested,
      ...(counts.skippedExisting > 0 ? { skippedExisting: counts.skippedExisting } : {}),
      failed: counts.failed,
      unrequested: total - counts.requested - counts.skippedExisting - counts.failed,
      at: Date.now(),
      outcome: 'interrupted',
    });
    if (receipt) inFlight.write(newestRecords([receipt, ...inFlight.read().filter(entry => entry.id !== id)], PROJECT_EXPORT_ACTIVITY_LIMIT));
  };
  const locks = exportLocks();
  if (locks) {
    ownInFlight.add(id);
    void Promise.resolve(locks.request(IN_FLIGHT_LOCK + id, () => {
      if (ended) return undefined;
      held = true;
      store();
      return new Promise<void>(resolve => { release = resolve; });
    })).catch(() => undefined);
  }
  return {
    update({ requested, failed, skippedExisting = 0 }) {
      if (ended || (requested === counts.requested && failed === counts.failed && skippedExisting === counts.skippedExisting)) return;
      counts = { requested, failed, skippedExisting };
      if (held) store();
    },
    end() {
      if (ended) return;
      ended = true;
      removeInFlight(id);
      ownInFlight.delete(id);
      setTimeout(() => release(), IN_FLIGHT_RELEASE_DELAY_MS);
    },
  };
}

/** Waits on every other tab's running export; its lock comes free when the export ends or its tab does. */
function fileInterruptedExports(): void {
  const locks = exportLocks();
  if (!locks) return;
  for (const { id } of inFlight.read()) {
    if (ownInFlight.has(id) || watchedInFlight.has(id)) continue;
    watchedInFlight.add(id);
    void Promise.resolve(locks.request(IN_FLIGHT_LOCK + id, () => {
      // An export that ended by itself took its record away first.
      const receipt = inFlight.read().find(entry => entry.id === id);
      if (!receipt) return;
      recordProjectExportReceipt(receipt);
      removeInFlight(id);
    })).catch(() => undefined).finally(() => watchedInFlight.delete(id));
  }
}

/**
 * Same-tab changes notify directly; other tabs arrive through the storage event. Subscribing also files exports whose
 * tab ended, which then arrive as ordinary changes.
 */
export function subscribeProjectExportActivity(listener: () => void): () => void {
  const offActivity = activity.subscribe(listener);
  const offLast = lastExports.subscribe(listener);
  const offInFlight = inFlight.subscribe(fileInterruptedExports);
  fileInterruptedExports();
  return () => { offActivity(); offLast(); offInFlight(); };
}

export function newProjectExportReceiptId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  } catch { /* fall through to the time-based id */ }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
