import type { Document } from '@/model/Document';
import { isExactDataRecord } from '@/lib/automation/guards';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import {
  classifyCreativePartnerExistingGraphV1,
  type CreativePartnerExistingGraphRefusalV1,
  type CreativePartnerExistingGraphTopologyV1,
} from './existingGraphAdmission';

/** Strings are detached structural values, not native source/resource or execution witnesses. */
export interface CreativePartnerExistingGraphSnapshotV1 {
  readonly code: 'snapshotted';
  readonly topology: CreativePartnerExistingGraphTopologyV1;
  readonly documentMetadata: string;
  readonly sourceRevision: number;
  readonly activeLayerId: string | null;
  readonly layers: readonly Readonly<{ id: string; metadata: string; effects: readonly string[] }>[];
}
export interface CreativePartnerExistingGraphAppendSlotsV1 {
  /** Exact fresh IDs appended after every unowned base effect, only for S2. */
  readonly baseEffectIds: readonly string[];
  /** Exact fresh layer IDs appended above all unchanged source layers. */
  readonly layerIds: readonly string[];
}

const budget = Object.freeze({ maxDepth: 20, maxNodes: 100_000, maxStringCodeUnits: 1_048_576, maxUtf8Bytes: 2_097_152 });
/** Only plain records and lists are rebuilt, so `canonicalStableJson` still refuses everything else. */
function withoutUnsetFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutUnsetFields);
  if (!isExactDataRecord(value)) return value;
  return Object.fromEntries(Object.entries(value).flatMap(([key, entry]) => entry === undefined ? [] : [[key, withoutUnsetFields(entry)]]));
}
/**
 * Canonical text of native document data. Adding a mask, rasterizing and opening a project file write `undefined` to
 * optional layer fields, which means the same as leaving them out. `canonicalStableJson` alone throws on that, and the
 * photo then reads as changed.
 */
export const canonicalNativeModelV1 = (value: unknown): string => canonicalStableJson(withoutUnsetFields(value), budget);
const canonical = canonicalNativeModelV1;

function documentMetadata(document: Document): string {
  const { layers: _layers, revision: _revision, activeLayerId: _activeLayerId, embeddedColorProfile, ...metadata } = document;
  if (embeddedColorProfile !== null && embeddedColorProfile.length > budget.maxNodes) throw new RangeError('Profile exceeds snapshot metadata budget.');
  return canonical({ ...metadata, embeddedColorProfile: embeddedColorProfile === null ? null : Array.from(embeddedColorProfile) });
}

/** Captures no pixels and makes no copy of native resources. Oversized metadata fails closed. */
export function snapshotCreativePartnerExistingGraphV1(
  document: Document,
): CreativePartnerExistingGraphSnapshotV1 | CreativePartnerExistingGraphRefusalV1 {
  const topology = classifyCreativePartnerExistingGraphV1(document);
  if (topology.code === 'refused') return topology;
  try {
    return Object.freeze({
      code: 'snapshotted', topology, documentMetadata: documentMetadata(document),
      sourceRevision: document.revision, activeLayerId: document.activeLayerId,
      layers: Object.freeze(document.layers.map(({ effects, ...metadata }) => Object.freeze({
        id: metadata.id, metadata: canonical(metadata), effects: Object.freeze(effects.map(canonical)),
      }))),
    });
  } catch { return Object.freeze({ code: 'refused', reason: 'invalid-source' }); }
}

/** Trailing top-level visible text layers that sit over the photo and may stay above regional photo adjustments. */
function trailingTextLayers(layers: Document['layers']): number {
  let count = 0;
  for (let i = layers.length - 1; i >= 1; i -= 1) {
    const layer = layers[i]!;
    if (layer.type === 'raster' && layer.text && layer.visible && layer.parentId === null && !layer.clipToBelow) count += 1;
    else break;
  }
  return count;
}

/**
 * Checks the immutable baseline, not the correctness or authority of appended CP work. CP06
 * checks that work against its canonical graph. CP02 separately checks exact native resources.
 * Revision/active-layer changes are permitted for a compiled candidate, but no other metadata is.
 */
export function preservesCreativePartnerExistingGraphV1(
  snapshot: CreativePartnerExistingGraphSnapshotV1,
  candidate: Document,
  appended: CreativePartnerExistingGraphAppendSlotsV1,
): boolean {
  try {
    if (documentMetadata(candidate) !== snapshot.documentMetadata
      || candidate.layers.length !== snapshot.layers.length + appended.layerIds.length
      || (snapshot.topology.tier === 'S3' && appended.baseEffectIds.length !== 0)) return false;
    const allIds = new Set<string>();
    for (const layer of candidate.layers) {
      if (!layer.id || allIds.has(layer.id)) return false;
      allIds.add(layer.id);
      for (const effect of layer.effects) {
        if (!effect.id || allIds.has(effect.id)) return false;
        allIds.add(effect.id);
      }
    }
    const baseCount = snapshot.layers.length, addedCount = appended.layerIds.length;
    const trailing = appended.baseEffectIds.length === 0 && addedCount > 0
      && candidate.layers[baseCount]?.id !== appended.layerIds[0]
      ? Math.min(baseCount - 1, trailingTextLayers(candidate.layers)) : 0;
    const split = baseCount - trailing;
    for (let index = 0; index < baseCount; index += 1) {
      const baseline = snapshot.layers[index]!;
      const at = index < split ? index : index + addedCount;
      const { effects, ...metadata } = candidate.layers[at]!;
      const extraIds = index === 0 ? appended.baseEffectIds : [];
      if (canonical(metadata) !== baseline.metadata || effects.length !== baseline.effects.length + extraIds.length) return false;
      if (!baseline.effects.every((effect, effectIndex) => canonical(effects[effectIndex]) === effect)) return false;
      if (!extraIds.every((id, offset) => effects[baseline.effects.length + offset]!.id === id)) return false;
    }
    return appended.layerIds.every((id, index) => candidate.layers[split + index]!.id === id);
  } catch { return false; }
}

/** Structural equality does not resurrect a source witness after Undo/Redo or resource changes. */
export function matchesCreativePartnerExistingGraphSourceV1(
  snapshot: CreativePartnerExistingGraphSnapshotV1,
  current: Document,
): boolean {
  return snapshot.sourceRevision === current.revision && snapshot.activeLayerId === current.activeLayerId
    && preservesCreativePartnerExistingGraphV1(snapshot, current, { baseEffectIds: [], layerIds: [] });
}
