import {
  MAX_SAVED_SELECTIONS_PER_DOCUMENT,
  validateSavedSelection,
  type SavedSelection,
} from '@/model/SavedSelection';

import type { PreparedProjectDocumentSnapshot } from './projectDocuments';

/** Reserved per-layer resource id for 16-bit half-float pixels inside an editable project snapshot. */
export function projectSnapshotLayerDeepResourceId(layerId: string): string {
  return `layer:${layerId}:deep`;
}

/** The same version without its 16-bit copies: the photo in 8 bits. */
export function withoutDeepCopies({ storedDepth: _storedDepth, ...snapshot }: PreparedProjectDocumentSnapshot): PreparedProjectDocumentSnapshot {
  const deepIds = new Set(snapshot.document.layers.map(({ id }) => projectSnapshotLayerDeepResourceId(id)));
  const resourceRefs = Object.fromEntries(Object.entries(snapshot.resourceRefs).filter(([id]) => !deepIds.has(id)));
  const hashes = new Set(Object.values(resourceRefs).map(({ contentHash }) => contentHash));
  return {
    ...snapshot,
    resourceRefs,
    orderedResourceIds: snapshot.orderedResourceIds.filter((id) => !deepIds.has(id)),
    casWrites: snapshot.casWrites.filter(({ contentHash }) => hashes.has(contentHash)),
  };
}

/** Validates and defensively clones saved selections persisted alongside a project snapshot. */
export function normalizeSnapshotSavedSelections(value: unknown): SavedSelection[] {
  if (!Array.isArray(value) || value.length === 0) return [];
  const decoded: SavedSelection[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue;
    const raw = entry as Record<string, unknown>;
    if (!(raw.data instanceof Uint8Array)) continue;
    const record = validateSavedSelection({
      id: raw.id,
      name: raw.name,
      width: raw.width,
      height: raw.height,
      feather: raw.feather,
      encoding: raw.encoding,
      bounds: (raw.bounds ?? null) as SavedSelection['bounds'] | null,
      data: raw.data,
    });
    if (!record || seen.has(record.id) || decoded.length >= MAX_SAVED_SELECTIONS_PER_DOCUMENT) continue;
    seen.add(record.id);
    decoded.push(record);
  }
  return decoded;
}

/** Byte estimate for saved selections stored in a project snapshot payload. */
export function snapshotSavedSelectionsBytes(selections: readonly SavedSelection[] | undefined): number {
  if (!selections?.length) return 0;
  let total = 0;
  for (const entry of selections) total += entry.data.byteLength + 128;
  return total;
}
