import type { LibraryDocumentRef, LibraryProject } from './types';
import { PROCESS_RESOURCE_NAMES, scopedResourceName } from '@/lib/platform/resourceScope';

/**
 * Maintenance records deliberately share the v2 `projects` object store. Their
 * reserved ids make them invisible to old clients, whose project codec rejects
 * the tagged shape, without requiring an IndexedDB version upgrade.
 */
export const TILE_MAINTENANCE_ID_PREFIX = '__gimpshop_tile_maintenance_v1__:';
export const TILE_INTEGRITY_LOCK_NAME = PROCESS_RESOURCE_NAMES.tileIntegrity;

export const TILE_PROVISIONING_GRACE_MS = 24 * 60 * 60 * 1000;
export const TILE_REPAIR_ORPHAN_GRACE_MS = 24 * 60 * 60 * 1000;
export const TILE_EXPLICIT_DELETE_GRACE_MS = 60 * 1000;
/** Photos taken out by Undo: their pixels go when Redo does (`takenOut.letGo`), and after a day at the latest. */
export const TILE_UNDO_GRACE_MS = 24 * 60 * 60 * 1000;
export const TILE_DELETE_LEASE_MS = 2 * 60 * 1000;
export const TILE_RETRY_BASE_MS = 60 * 1000;
export const TILE_RETRY_MAX_MS = 60 * 60 * 1000;

export type TileMaintenancePhase = 'provisioning' | 'candidate' | 'deleting';
export type TileMaintenanceReason =
  | 'snapshot-provision'
  | 'project-delete'
  | 'document-remove'
  | 'version-eviction'
  | 'project-replace'
  | 'repair-orphan';

export interface TileMaintenanceRecord {
  id: string;
  recordType: 'tile-maintenance';
  version: 1;
  tileDocumentId: string;
  phase: TileMaintenancePhase;
  reason: TileMaintenanceReason;
  firstObservedAt: number;
  updatedAt: number;
  notBefore: number;
  attemptCount: number;
  fence: number;
  leaseOwner?: string;
  expiresAt?: number;
}

/** A photo or project a person took away: no project holds these pixels, and only a Redo still open could ask for them. */
export const isRemovedByPerson = ({ phase, reason }: TileMaintenanceRecord): boolean =>
  phase !== 'provisioning' && (reason === 'document-remove' || reason === 'project-delete');

export function tileMaintenanceId(tileDocumentId: string): string {
  if (typeof tileDocumentId !== 'string' || tileDocumentId.length === 0) {
    throw new Error('A tile maintenance record requires a non-empty tile document id.');
  }
  return `${TILE_MAINTENANCE_ID_PREFIX}${tileDocumentId}`;
}

export function isReservedLibraryProjectId(id: string): boolean {
  return id.startsWith(TILE_MAINTENANCE_ID_PREFIX);
}

function isFiniteTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

const PHASES: ReadonlySet<unknown> = new Set<TileMaintenancePhase>([
  'provisioning',
  'candidate',
  'deleting',
]);
const REASONS: ReadonlySet<unknown> = new Set<TileMaintenanceReason>([
  'snapshot-provision',
  'project-delete',
  'document-remove',
  'version-eviction',
  'project-replace',
  'repair-orphan',
]);
const RECORD_KEYS: ReadonlySet<string> = new Set([
  'id',
  'recordType',
  'version',
  'tileDocumentId',
  'phase',
  'reason',
  'firstObservedAt',
  'updatedAt',
  'notBefore',
  'attemptCount',
  'fence',
  'leaseOwner',
  'expiresAt',
]);

/** Strict decoder for tagged logical-v1 maintenance rows. */
export function decodeTileMaintenanceRecord(value: unknown): TileMaintenanceRecord | null {
  if (!value || typeof value !== 'object') return null;
  if (Object.keys(value).some((key) => !RECORD_KEYS.has(key))) return null;
  const row = value as Partial<TileMaintenanceRecord>;
  if (
    row.recordType !== 'tile-maintenance'
    || row.version !== 1
    || typeof row.tileDocumentId !== 'string'
    || row.tileDocumentId.length === 0
    || row.id !== tileMaintenanceId(row.tileDocumentId)
    || !PHASES.has(row.phase)
    || !REASONS.has(row.reason)
    || !isFiniteTimestamp(row.firstObservedAt)
    || !isFiniteTimestamp(row.updatedAt)
    || !isFiniteTimestamp(row.notBefore)
    || !isNonNegativeInteger(row.attemptCount)
    || !isNonNegativeInteger(row.fence)
  ) {
    return null;
  }

  if (row.phase === 'deleting') {
    if (typeof row.leaseOwner !== 'string' || row.leaseOwner.length === 0 || !isFiniteTimestamp(row.expiresAt)) {
      return null;
    }
  } else if (row.leaseOwner !== undefined || row.expiresAt !== undefined) {
    return null;
  }
  return row as TileMaintenanceRecord;
}

export function createTileMaintenanceRecord(
  tileDocumentId: string,
  phase: Exclude<TileMaintenancePhase, 'deleting'>,
  reason: TileMaintenanceReason,
  now: number,
  notBefore: number,
): TileMaintenanceRecord {
  return {
    id: tileMaintenanceId(tileDocumentId),
    recordType: 'tile-maintenance',
    version: 1,
    tileDocumentId,
    phase,
    reason,
    firstObservedAt: now,
    updatedAt: now,
    notBefore,
    attemptCount: 0,
    fence: 0,
  };
}

/** Collects snapshot heads and every retained version, without allocating per ref. */
export function collectDocumentTileIds(documents: readonly LibraryDocumentRef[]): Set<string> {
  const ids = new Set<string>();
  for (const document of documents) {
    if (document.source.kind === 'snapshot') ids.add(document.source.tileDocumentId);
    for (const version of document.versions ?? []) ids.add(version.tileDocumentId);
  }
  return ids;
}

export function collectProjectTileIds(project: LibraryProject): Set<string> {
  return collectDocumentTileIds(project.documents);
}

export function collectProjectsTileIds(projects: readonly LibraryProject[], retained?: ReadonlySet<string>): Set<string> {
  const ids = new Set(retained);
  for (const project of projects) {
    for (const id of collectProjectTileIds(project)) ids.add(id);
  }
  return ids;
}

export function sameTileIdSet(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  if (left.size !== right.size) return false;
  for (const id of left) if (!right.has(id)) return false;
  return true;
}

export function tileRetryDelayMs(attemptCount: number): number {
  return Math.min(TILE_RETRY_MAX_MS, TILE_RETRY_BASE_MS * (2 ** Math.min(attemptCount, 16)));
}

type NavigatorWithLocks = Navigator & {
  locks?: { request<T>(name: string, callback: () => Promise<T>): Promise<T> };
};

let fallbackQueue: Promise<void> = Promise.resolve();

/**
 * Cross-tab Web Locks optimization with a process-local FIFO fallback. Safety
 * never depends on this lock: projects-store transactions and fences do.
 */
export async function withTileIntegrityLock<T>(work: () => Promise<T>): Promise<T> {
  const locks = typeof navigator === 'undefined'
    ? undefined
    : (navigator as NavigatorWithLocks).locks;
  if (locks?.request) return locks.request(scopedResourceName(TILE_INTEGRITY_LOCK_NAME), work);

  const pending = fallbackQueue.then(work, work);
  fallbackQueue = pending.then(() => undefined, () => undefined);
  return pending;
}
