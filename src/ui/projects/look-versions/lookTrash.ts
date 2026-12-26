import { isListableProjectMethodRow, listProjectMethods, unreadableProjectLooks } from '@/lib/automation/generalImage/methodLibrary';
import { GENERAL_IMAGE_METHOD_LIMITS, type GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import { isRecord } from '@/lib/guards';
import { runImageMethodTransaction } from '@/lib/library/imageMethodRows';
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
  /** The versions this deletion holds could not be read when it was made; `name` is empty when no version names it. */
  readonly unreadable: boolean;
}

export type DeleteLookResult =
  | { readonly status: 'deleted'; readonly deletionId: string }
  /** `gone`: another tab deleted it first. `changed`: it holds a version the person was not asked about. */
  | { readonly status: 'gone' | 'changed' | 'full' | 'failed' };
/** `conflict`: a look with this id is saved now. `unreadable`: this build cannot list one of the rows. */
export type RestoreLookResult = 'restored' | 'missing' | 'conflict' | 'full' | 'unreadable' | 'failed';

interface DeletedLookRow extends DeletedLook {
  readonly id: string;
  readonly rows: readonly Record<string, unknown>[];
  /** Set by `deleteUnreadableLook`: the digests of the look's versions that stayed saved. */
  readonly left: readonly string[] | null;
}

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
  const left = Array.isArray(value.unreadableBeside) ? value.unreadableBeside.filter((digest): digest is string => typeof digest === 'string') : null;
  return { id: value.id as string, deletionId, methodId, name, versions: rows.length, deletedAt: value.deletedAt, unreadable: left !== null, rows, left };
}

const fenceId = (projectId: string) => JSON.stringify(['image-method-fence', projectId]);

/** A save prepared before the look moved holds the old epoch, so it is refused instead of writing beside the change. */
function renewFence(store: IDBObjectStore, projectId: string): void {
  store.put({ id: fenceId(projectId), epoch: crypto.randomUUID() });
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

/**
 * Moves only the versions of a look this build cannot read to Recently deleted, their rows untouched. Versions it reads
 * stay saved. The library is checked again first, so a look that reads now, or that this device failed to check, stays.
 */
export async function deleteUnreadableLook(projectId: string, methodId: string): Promise<DeleteLookResult> {
  try {
    const list = await listProjectMethods(projectId);
    if (list.status !== 'ready') return { status: 'failed' };
    const look = unreadableProjectLooks(list).find(item => item.methodId === methodId);
    if (!look) return { status: 'gone' };
    const ids = new Set(look.rowIds);
    const result = await runImageMethodTransaction(projectId, 'readwrite', (incarnation, rows, store): DeleteLookResult => {
      if (incarnation !== list.fence.incarnation) return { status: 'failed' };
      const fence = rows.find(row => isRecord(row) && row.id === fenceId(projectId));
      if (!isRecord(fence) || fence.epoch !== list.fence.epoch) return { status: 'changed' };
      const saved = rows.filter(row => savedKey(row, projectId)?.[0] === methodId) as Record<string, unknown>[];
      const moved = saved.filter(row => ids.has(row.id as string));
      if (moved.length !== ids.size) return { status: 'changed' };
      if (rows.filter(row => isRecord(row) && keyParts(row.id, DELETED_FAMILY, projectId)).length >= MAX_DELETED_LOOKS) return { status: 'full' };
      const deletionId = crypto.randomUUID();
      const unreadableBeside = saved.filter(row => !ids.has(row.id as string)).map(row => savedKey(row, projectId)![1]).sort();
      store.add({ id: deletedKey(projectId, methodId, deletionId), projectId, deletedAt: Date.now(), rows: moved, unreadableBeside });
      for (const id of ids) store.delete(id);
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
      return row ? [{ deletionId: row.deletionId, methodId: row.methodId, name: row.name, versions: row.versions, deletedAt: row.deletedAt, unreadable: row.unreadable }] : [];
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
      if (!deleted) return 'unreadable';
      const savedIds = new Set(values.flatMap(value => savedKey(value, projectId)?.[0] ?? []));
      if (deleted.left) {
        // Unreadable versions go back only beside the versions they left, so none returns over one saved since.
        const beside = values.flatMap(value => { const parts = savedKey(value, projectId); return parts?.[0] === look.methodId ? [parts[1]] : []; }).sort();
        if (JSON.stringify(beside) !== JSON.stringify(deleted.left)) return 'conflict';
      } else {
        if (!deleted.rows.every(row => isListableProjectMethodRow(row, projectId))) return 'unreadable';
        if (savedIds.has(look.methodId)) return 'conflict';
      }
      if (!savedIds.has(look.methodId) && savedIds.size >= GENERAL_IMAGE_METHOD_LIMITS.projectMethods) return 'full';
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
