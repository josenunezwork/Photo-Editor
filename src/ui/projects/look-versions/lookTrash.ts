import { isListableProjectMethodRow } from '@/lib/automation/generalImage/methodLibrary';
import { GENERAL_IMAGE_METHOD_LIMITS, type GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import { isRecord } from '@/lib/guards';
import { runImageMethodTransaction } from '@/lib/library/libraryDb';
import { publishLibraryChange } from '@/lib/library/libraryNotifications';

/**
 * A project's looks in Recently deleted.
 *
 * Deleting a look moves its version rows, untouched, into one row of the same object store under its own key family, so
 * every reader of saved looks (the list, runs, schedules, watched folders, Hub labels) stops seeing it and Restore can
 * put the same rows back. Like a deleted project it stays until the person removes it: nothing here expires.
 *
 * Bound: `MAX_DELETED_LOOKS` looks per project, each at most `projectVersions` versions, so Recently deleted never holds
 * more than a full list of saved looks does. At the bound Delete refuses; an older look is never dropped to make room.
 */
export const MAX_DELETED_LOOKS = GENERAL_IMAGE_METHOD_LIMITS.projectMethods;

export interface DeletedLook {
  /** Names this deletion: one look can be deleted, saved again under the same id and deleted again. */
  readonly deletionId: string;
  readonly methodId: string;
  readonly name: string;
  readonly versions: number;
  readonly deletedAt: number;
}

export type DeleteLookResult =
  | { readonly status: 'deleted'; readonly deletionId: string }
  /** `gone`: another tab deleted it first. `changed`: it holds a version the person was not asked about. */
  | { readonly status: 'gone' | 'changed' | 'full' | 'failed' };
/** `conflict`: a look with this id is saved now. `unreadable`: this build cannot list one of the rows. */
export type RestoreLookResult = 'restored' | 'missing' | 'conflict' | 'full' | 'unreadable' | 'failed';

interface DeletedLookRow extends DeletedLook { readonly id: string; readonly rows: readonly Record<string, unknown>[] }

const DELETED_FAMILY = 'image-method-deleted';
const deletedKey = (projectId: string, methodId: string, deletionId: string) => JSON.stringify([DELETED_FAMILY, projectId, methodId, deletionId]);

function keyParts(id: unknown, family: string, projectId: string): readonly [methodId: string, last: string] | null {
  if (typeof id !== 'string') return null;
  try {
    const parts: unknown = JSON.parse(id);
    return Array.isArray(parts) && parts.length === 4 && parts[0] === family && parts[1] === projectId
      && typeof parts[2] === 'string' && typeof parts[3] === 'string' ? [parts[2], parts[3]] : null;
  } catch { return null; }
}

/** The look a saved version row belongs to, from its key: that also covers a row this build cannot parse. */
const savedKey = (row: unknown, projectId: string) => isRecord(row) ? keyParts(row.id, 'image-method', projectId) : null;

function readDeletedRow(value: unknown, projectId: string): DeletedLookRow | null {
  const parts = isRecord(value) ? keyParts(value.id, DELETED_FAMILY, projectId) : null;
  if (!parts || !isRecord(value) || typeof value.deletedAt !== 'number' || !Array.isArray(value.rows) || !value.rows.length) return null;
  const [methodId, deletionId] = parts;
  const rows = value.rows as readonly unknown[];
  if (!rows.every((row): row is Record<string, unknown> => savedKey(row, projectId)?.[0] === methodId)) return null;
  let name = '';
  let newest = 0;
  for (const { version } of rows) {
    if (!isRecord(version) || typeof version.version !== 'number' || version.version <= newest || !isRecord(version.definition)) continue;
    newest = version.version;
    if (typeof version.definition.name === 'string') name = version.definition.name;
  }
  return { id: value.id as string, deletionId, methodId, name, versions: rows.length, deletedAt: value.deletedAt, rows };
}

/** A save prepared before the look moved holds the old epoch, so it is refused instead of writing beside the change. */
function renewFence(store: IDBObjectStore, projectId: string): void {
  store.put({ id: JSON.stringify(['image-method-fence', projectId]), epoch: crypto.randomUUID() });
}

/**
 * Moves a whole look to Recently deleted in one transaction: all of its versions go, or none. `versions` are the ones the
 * person was asked about. A version missing now was deleted elsewhere and is ignored; one more than those refuses.
 */
export async function deleteSavedLook(projectId: string, versions: readonly GeneralImageMethodVersion[]): Promise<DeleteLookResult> {
  const methodId = versions[0]?.methodId;
  if (!methodId) return { status: 'failed' };
  const asked = new Set(versions.map(version => version.contentDigest));
  try {
    const result = await runImageMethodTransaction(projectId, 'readwrite', (incarnation, rows, store): DeleteLookResult => {
      if (!incarnation) return { status: 'failed' };
      const saved = rows.filter(row => savedKey(row, projectId)?.[0] === methodId) as Record<string, unknown>[];
      if (!saved.length) return { status: 'gone' };
      if (saved.some(row => !asked.has(savedKey(row, projectId)![1]))) return { status: 'changed' };
      if (rows.filter(row => isRecord(row) && keyParts(row.id, DELETED_FAMILY, projectId)).length >= MAX_DELETED_LOOKS) return { status: 'full' };
      const deletionId = crypto.randomUUID();
      store.add({ id: deletedKey(projectId, methodId, deletionId), projectId, deletedAt: Date.now(), rows: saved });
      for (const row of saved) store.delete(row.id as string);
      renewFence(store, projectId);
      return { status: 'deleted', deletionId };
    }, 'recipe', 'deleted');
    if (result.status === 'deleted') publishLibraryChange({ kind: 'looks-changed', projectId });
    return result;
  } catch { return { status: 'failed' }; }
}

/** Newest deletion first; null when the library cannot be read. */
export async function readDeletedLooks(projectId: string): Promise<readonly DeletedLook[] | null> {
  try {
    const rows = await runImageMethodTransaction(projectId, 'readonly', (_incarnation, values) => values, 'deleted');
    return rows.flatMap(value => {
      const row = readDeletedRow(value, projectId);
      return row ? [{ deletionId: row.deletionId, methodId: row.methodId, name: row.name, versions: row.versions, deletedAt: row.deletedAt }] : [];
    }).sort((a, b) => b.deletedAt - a.deletedAt);
  } catch { return null; }
}

/** Puts every version row back exactly as it was. Any refusal writes nothing, so both looks stay where they are. */
export async function restoreDeletedLook(projectId: string, look: Pick<DeletedLook, 'methodId' | 'deletionId'>): Promise<RestoreLookResult> {
  try {
    const result = await runImageMethodTransaction(projectId, 'readwrite', (incarnation, values, store): RestoreLookResult => {
      if (!incarnation) return 'failed';
      const id = deletedKey(projectId, look.methodId, look.deletionId);
      const stored = values.find(value => isRecord(value) && value.id === id);
      if (!stored) return 'missing';
      const deleted = readDeletedRow(stored, projectId);
      if (!deleted || !deleted.rows.every(row => isListableProjectMethodRow(row, projectId))) return 'unreadable';
      const savedIds = new Set(values.flatMap(value => savedKey(value, projectId)?.[0] ?? []));
      if (savedIds.has(look.methodId)) return 'conflict';
      if (savedIds.size >= GENERAL_IMAGE_METHOD_LIMITS.projectMethods) return 'full';
      for (const row of deleted.rows) store.add(row);
      store.delete(id);
      renewFence(store, projectId);
      return 'restored';
    }, 'recipe', 'deleted');
    if (result === 'restored') publishLibraryChange({ kind: 'looks-changed', projectId });
    return result;
  } catch { return 'failed'; }
}

/** Removes one deleted look for good. True when it is no longer stored, also when another tab removed or restored it. */
export async function deleteLookPermanently(projectId: string, look: Pick<DeletedLook, 'methodId' | 'deletionId'>): Promise<boolean> {
  try {
    const removed = await runImageMethodTransaction(projectId, 'readwrite', (_incarnation, values, store) => {
      const id = deletedKey(projectId, look.methodId, look.deletionId);
      if (!values.some(value => isRecord(value) && value.id === id)) return false;
      store.delete(id);
      return true;
    }, 'deleted');
    if (removed) publishLibraryChange({ kind: 'looks-changed', projectId });
    return true;
  } catch { return false; }
}
