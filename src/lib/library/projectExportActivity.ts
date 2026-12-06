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
 */

export const PROJECT_EXPORT_ACTIVITY_KEY = 'gimpshop.projectExportActivity.v1';
export const PROJECT_EXPORT_ACTIVITY_LIMIT = 50;
const ENVELOPE_VERSION = 1;
const MAX_COUNT = 1_000_000;
const RECEIPT_ID = /^[A-Za-z0-9-]{1,64}$/;
// Library ids are generated tokens; slashes, spaces and other path characters never appear.
const PROJECT_ID = /^[A-Za-z0-9._:-]{1,128}$/;

/** `downloads` is one browser download per photo; `zip` one ZIP download; `folder` verified writes to a chosen folder. */
export type ProjectExportActivityDelivery = 'downloads' | 'zip' | 'folder';
/** The attempt's terminal state as the export returned it; `unconfirmed` means no outcome came back. */
export type ProjectExportActivityOutcome = 'completed' | 'stopped' | 'unconfirmed';
/** What a receipt may honestly be called. Only `complete` is a full success. */
export type ProjectExportReceiptStatus = 'complete' | 'partial' | 'failed' | 'stopped' | 'unconfirmed';

export interface ProjectExportReceipt {
  readonly id: string;
  readonly projectId: string;
  readonly projectCreatedAt: number;
  readonly at: number;
  readonly delivery: ProjectExportActivityDelivery;
  readonly total: number;
  readonly requested: number;
  readonly failed: number;
  readonly unrequested: number;
  readonly outcome: ProjectExportActivityOutcome;
}

const RECEIPT_KEYS = ['id', 'projectId', 'projectCreatedAt', 'at', 'delivery', 'total', 'requested', 'failed', 'unrequested', 'outcome'] as const;
const DELIVERIES: readonly string[] = ['downloads', 'zip', 'folder'] satisfies ProjectExportActivityDelivery[];
const OUTCOMES: readonly string[] = ['completed', 'stopped', 'unconfirmed'] satisfies ProjectExportActivityOutcome[];

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= MAX_COUNT;
}
function isTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/** Returns the receipt only when it has exactly the schema's fields with valid values. */
export function parseProjectExportReceipt(value: unknown): ProjectExportReceipt | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length !== RECEIPT_KEYS.length || !keys.every(key => (RECEIPT_KEYS as readonly string[]).includes(key))) return null;
  const { id, projectId, projectCreatedAt, at, delivery, total, requested, failed, unrequested, outcome } = record;
  if (typeof id !== 'string' || !RECEIPT_ID.test(id)) return null;
  if (typeof projectId !== 'string' || !PROJECT_ID.test(projectId)) return null;
  if (!isTime(projectCreatedAt) || !isTime(at)) return null;
  if (typeof delivery !== 'string' || !DELIVERIES.includes(delivery)) return null;
  if (typeof outcome !== 'string' || !OUTCOMES.includes(outcome)) return null;
  if (!isCount(total) || !isCount(requested) || !isCount(failed) || !isCount(unrequested)) return null;
  if (total === 0 || requested + failed + unrequested !== total) return null;
  return {
    id, projectId, projectCreatedAt, at, total, requested, failed, unrequested,
    delivery: delivery as ProjectExportActivityDelivery, outcome: outcome as ProjectExportActivityOutcome,
  };
}

/** Full success needs a completed attempt with every photo requested and nothing failed or left out. */
export function projectExportReceiptStatus(receipt: ProjectExportReceipt): ProjectExportReceiptStatus {
  if (receipt.outcome === 'unconfirmed') return 'unconfirmed';
  if (receipt.outcome === 'stopped') return 'stopped';
  if (receipt.requested === receipt.total && receipt.failed === 0 && receipt.unrequested === 0) return 'complete';
  return receipt.requested === 0 ? 'failed' : 'partial';
}

function storage(): Storage | null {
  try {
    return typeof globalThis.localStorage === 'undefined' ? null : globalThis.localStorage;
  } catch {
    return null;
  }
}

function decode(raw: string | null): readonly ProjectExportReceipt[] {
  if (!raw) return EMPTY;
  try {
    const envelope = JSON.parse(raw) as unknown;
    if (typeof envelope !== 'object' || envelope === null || Array.isArray(envelope)) return EMPTY;
    const { version, receipts } = envelope as { version?: unknown; receipts?: unknown };
    if (version !== ENVELOPE_VERSION || !Array.isArray(receipts)) return EMPTY;
    const seen = new Set<string>();
    const valid: ProjectExportReceipt[] = [];
    for (const entry of receipts) {
      const receipt = parseProjectExportReceipt(entry);
      if (!receipt || seen.has(receipt.id)) continue;
      seen.add(receipt.id);
      valid.push(receipt);
    }
    return valid.sort((a, b) => b.at - a.at).slice(0, PROJECT_EXPORT_ACTIVITY_LIMIT);
  } catch {
    return EMPTY;
  }
}

const EMPTY: readonly ProjectExportReceipt[] = Object.freeze([]);
let cache: { raw: string | null; receipts: readonly ProjectExportReceipt[] } = { raw: null, receipts: EMPTY };
const listeners = new Set<() => void>();

/** Newest first. Read failures and corrupt or legacy-absent data read as an empty list. */
export function readProjectExportActivity(): readonly ProjectExportReceipt[] {
  let raw: string | null = null;
  try { raw = storage()?.getItem(PROJECT_EXPORT_ACTIVITY_KEY) ?? null; }
  catch { raw = null; }
  if (raw !== cache.raw) cache = { raw, receipts: decode(raw) };
  return cache.receipts;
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
  const receipts = [receipt, ...existing].sort((a, b) => b.at - a.at).slice(0, PROJECT_EXPORT_ACTIVITY_LIMIT);
  if (!receipts.includes(receipt)) return false;
  try {
    const target = storage();
    if (!target) return false;
    target.setItem(PROJECT_EXPORT_ACTIVITY_KEY, JSON.stringify({ version: ENVELOPE_VERSION, receipts }));
  } catch {
    return false;
  }
  for (const listener of [...listeners]) listener();
  return true;
}

/** Same-tab changes notify directly; other tabs arrive through the storage event. */
export function subscribeProjectExportActivity(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === PROJECT_EXPORT_ACTIVITY_KEY) listener();
  };
  const target = typeof window === 'undefined' ? null : window;
  target?.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    target?.removeEventListener('storage', onStorage);
  };
}

export function newProjectExportReceiptId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  } catch { /* fall through to the time-based id */ }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
