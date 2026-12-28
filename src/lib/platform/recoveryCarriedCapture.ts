import type { RecoveryLayerTileReferences, RecoveryTileReference } from './sessionRecovery';
import type { StoredRecoveryResourceRecord } from './tileStore';

/** One layer that a capture had read and compressed. */
export interface CarriedLayer {
  readonly refs: RecoveryLayerTileReferences;
  /** Whether the capture also stored 16-bit values. */
  readonly deep: boolean;
  readonly sourceRevision: string | null;
  readonly maskRevision: string | null;
}

interface CarriedCapture {
  readonly tabId: string;
  readonly layers: ReadonlyMap<string, CarriedLayer>;
  readonly writes: ReadonlyMap<string, StoredRecoveryResourceRecord>;
}

/**
 * What a capture had ready when it had to stop. The next capture of the same tab takes the layers whose pixels did not
 * change, so a large photo gets its copy however often a person interrupts it. One tab at a time, in memory only.
 */
let carried: CarriedCapture | null = null;

export function carryCapture(capture: CarriedCapture): void {
  carried = capture;
}

export function dropCarriedCapture(tabId: string): void {
  if (carried?.tabId === tabId) carried = null;
}

function hashesOf(references: readonly RecoveryTileReference[]): Set<string> {
  return new Set(references.flatMap(({ contentHash, tiles }) => [...(contentHash ? [contentHash] : []), ...(tiles ?? []).map((tile) => tile.contentHash)]));
}

/** The tab's carried layer when it is this very state of `layer`, with the pixels that are not stored yet. */
export function carriedLayer(
  tabId: string,
  layer: { readonly id: string; readonly type: string; readonly hasMask: boolean },
  now: Omit<CarriedLayer, 'refs'>,
  knownHashes: ReadonlySet<string>,
): { readonly refs: RecoveryLayerTileReferences; readonly references: readonly RecoveryTileReference[]; readonly writes: ReadonlyMap<string, StoredRecoveryResourceRecord> } | null {
  const capture = carried?.tabId === tabId ? carried : null;
  const kept = capture?.layers.get(layer.id);
  if (!capture || !kept || kept.deep !== now.deep || layer.hasMask !== (kept.refs.mask !== null)
    || (layer.type === 'raster' && (now.sourceRevision === null || kept.sourceRevision !== now.sourceRevision))
    || (layer.hasMask && (now.maskRevision === null || kept.maskRevision !== now.maskRevision))) return null;
  const references = [kept.refs.source, kept.refs.deepSource, kept.refs.mask].filter((reference) => !!reference);
  const writes = new Map<string, StoredRecoveryResourceRecord>();
  for (const hash of hashesOf(references)) {
    if (knownHashes.has(hash)) continue;
    const write = capture.writes.get(hash);
    if (!write) return null;
    writes.set(hash, write);
  }
  return references.length > 0 ? { refs: kept.refs, references, writes } : null;
}
