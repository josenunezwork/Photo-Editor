/**
 * What a stored recovery copy holds that this version cannot bring back. Such a copy is named to the person and kept:
 * only their own Delete removes it, because a newer version may still read all of it.
 */
import { recoveryTileDocumentId, TILED_PAYLOAD_KIND } from './recoverySessionOffer';
import type { RecoveryCheckpointWitness, StoredTiledSession } from './sessionRecovery';
import type { TileDocumentRecord } from './tileStore';

/** A stored copy that cannot be listed as work: it has no content, or none that this version can read. */
export interface UnreadableRecoveryCopy {
  readonly reason: 'empty' | 'newer' | 'unknown';
  readonly name: string;
  readonly savedAt: number;
  readonly witness: RecoveryCheckpointWitness;
}

const RECORD_VERSION = 1;
const KNOWN_LAYER_TYPES: Readonly<Record<StoredTiledSession['document']['layers'][number]['type'], true>> = { raster: true, group: true, adjustment: true };

export const isNewerRecoveryRecord = (record: TileDocumentRecord<unknown>): boolean => Number(record.version) > RECORD_VERSION;

/** What a reviewed Delete compares: the checkpoint's own id, or for a record without one the moment it was stored. */
export function storedCheckpointId(record: TileDocumentRecord<unknown>): string {
  const id = (record.payload as Partial<StoredTiledSession> | null | undefined)?.checkpointId;
  return typeof id === 'string' && id.length > 0 ? id : 'stored-at-' + String(record.savedAt);
}

/** Null for a record that is not a recovery copy at all. */
export function unreadableRecoveryCopy(record: TileDocumentRecord<unknown>): UnreadableRecoveryCopy | null {
  let tabId: string;
  try {
    // The key the record is stored under is all a damaged record is sure to have.
    tabId = decodeURIComponent(record.documentId.slice(recoveryTileDocumentId('').length));
    if (!tabId || recoveryTileDocumentId(tabId) !== record.documentId) return null;
  } catch {
    return null;
  }
  const payload = record.payload as { kind?: unknown; name?: unknown } | null | undefined;
  return {
    reason: isNewerRecoveryRecord(record) || (typeof payload?.kind === 'string' && payload.kind !== TILED_PAYLOAD_KIND) ? 'newer'
      : payload === undefined || payload === null ? 'empty' : 'unknown',
    name: typeof payload?.name === 'string' ? payload.name : '',
    savedAt: Number(record.savedAt),
    witness: { tabId, checkpointId: storedCheckpointId(record), tileDocumentId: record.documentId },
  };
}

/**
 * The copy as far as this version knows it: layers of an unknown kind are left out and counted, and what was inside one
 * moves up to its parent. The same object when every layer is known. Never store the result: the left-out layers live
 * only in the record it came from.
 */
export function withoutUnknownLayers(session: StoredTiledSession): StoredTiledSession {
  const { layers, activeLayerId } = session.document;
  const parentOfUnknown = new Map(layers.filter((layer) => !Object.hasOwn(KNOWN_LAYER_TYPES, layer.type)).map((layer) => [layer.id, layer.parentId]));
  if (parentOfUnknown.size === 0) return session;
  if (parentOfUnknown.size === layers.length) return { ...session, needsNewerVersion: true };
  const knownParent = (parentId: string | null): string | null => {
    let id = parentId;
    // Bounded, because a damaged record can name layers as each other's parents.
    for (let step = 0; id !== null && parentOfUnknown.has(id); step += 1) id = step < parentOfUnknown.size ? parentOfUnknown.get(id) ?? null : null;
    return id;
  };
  const known = layers.filter((layer) => !parentOfUnknown.has(layer.id)).map((layer) => ({ ...layer, parentId: knownParent(layer.parentId) }));
  return {
    ...session,
    layerCount: session.layerCount - parentOfUnknown.size,
    layersLeftOut: parentOfUnknown.size,
    layerResources: session.layerResources.filter(({ layerId }) => !parentOfUnknown.has(layerId)),
    document: { ...session.document, layers: known, activeLayerId: activeLayerId && parentOfUnknown.has(activeLayerId) ? known.at(-1)!.id : activeLayerId },
  };
}

/**
 * `withoutUnknownLayers` for the read of a copy's pixels, which must cover exactly what `record` lists: what only the
 * left-out layers use goes from the lists of this record, which is the read's own copy. The stored one is untouched.
 */
export function readOnlyKnownLayers(record: TileDocumentRecord<unknown>, session: StoredTiledSession): StoredTiledSession {
  const known = withoutUnknownLayers(session);
  if (known === session) return session;
  const references = [...known.layerResources.flatMap(({ source, mask }) => [source, mask]), known.selectionResource].filter((reference) => reference !== null);
  const ids = new Set(references.map(({ resourceId }) => resourceId));
  const hashes = new Set(references.flatMap(({ contentHash, tiles }) => tiles?.map((tile) => tile.contentHash) ?? contentHash ?? []));
  record.resourceIds = record.resourceIds.filter((id) => ids.has(id));
  if (record.resourceHashes) record.resourceHashes = record.resourceHashes.filter((hash) => hashes.has(hash));
  return known;
}
