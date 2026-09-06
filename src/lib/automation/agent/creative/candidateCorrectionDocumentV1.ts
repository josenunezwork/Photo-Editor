import type { Layer } from '@/model/Layer';
import type { Document } from '@/model/Document';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { CreativeCorrectionDocumentInputV1, CreativeDocumentBuildResultV1, CreativeOwnedPairV1 } from './creativeSessionTypes';
import { creativePlainRasterSourceV1 } from './candidateInitialDocumentV1';
import { mapCreativeTemperatureV1 } from './instrumentCorrectionMappingV1';

function isOwnedTemperature(effect: AdjustmentNode | undefined, id: string, temperature?: number): boolean {
  return !!effect && effect.id === id && effect.type === 'color-temperature'
    && effect.enabled && effect.opacity === 1 && !effect.disabledReason
    && Object.keys(effect.params).length === 2 && effect.params.tint === 0
    && typeof effect.params.temperature === 'number'
    && Number.isFinite(effect.params.temperature) && effect.params.temperature >= -1 && effect.params.temperature <= 1
    && (temperature === undefined || effect.params.temperature === temperature);
}

/** Identity and every unrelated model field must match the frozen source. */
function sameSourceModel(layer: Layer, reference: Layer, id: string, masked: boolean): boolean {
  const normalized = { ...layer, id: reference.id, hasMask: reference.hasMask,
    maskEnabled: reference.maskEnabled, maskLinked: reference.maskLinked, effects: reference.effects };
  return layer.id === id && layer.hasMask === masked
    && (!masked || (layer.maskEnabled && layer.maskLinked))
    && JSON.stringify(normalized) === JSON.stringify(reference);
}

/**
 * Build from the ORIGINAL whole-photo audition on every call. Parent lineage
 * never becomes a raster input. The host must also prove source/region resources.
 */
export function buildCreativeCorrectionDocumentV1(input: CreativeCorrectionDocumentInputV1): CreativeDocumentBuildResultV1 {
  const { referenceDocument: reference, currentDocument: current, ownership, intent, region } = input;
  const params = mapCreativeTemperatureV1(intent.temperaturePermille);
  if (!params || intent.kind !== 'correction' || intent.target !== 'region'
    || intent.preservation !== 'keep-complement' || intent.tint !== 0) return { ok: false, code: 'invalid-input' };
  if (region.acceptanceId !== intent.regionAcceptanceId || region.referenceCandidateId !== intent.referenceCandidateId
    || region.width !== reference.width || region.height !== reference.height
    || region.source.documentId !== reference.id || region.source.revision !== reference.revision
    || region.sourceGridMapping !== 'identity-v1') return { ok: false, code: 'stale-region' };
  if (current.id !== reference.id || current.width !== reference.width || current.height !== reference.height
    || current.selection !== null || current.revision < reference.revision) return { ok: false, code: 'stale-document' };
  const { baseLayerId, baseEffectId, correctionLayerId, correctionEffectId } = ownership;
  if (![baseLayerId, baseEffectId, correctionLayerId, correctionEffectId].every(id => typeof id === 'string' && id.length > 0)
    || baseLayerId === correctionLayerId || baseEffectId === correctionEffectId) return { ok: false, code: 'ownership-changed' };
  const base = reference.layers[0];
  if (reference.layers.length !== 1 || !base || base.id !== baseLayerId
    || !creativePlainRasterSourceV1(reference, base) || base.effects.length !== 1
    || !isOwnedTemperature(base.effects[0], baseEffectId, 0.18)) return { ok: false, code: 'stale-reference' };

  // The first correction may precede a Keep of the initial audition. Thereafter
  // accept only the exact owned pair; arbitrary two-layer documents never qualify.
  if (current.layers.length === 1) {
    const live = current.layers[0]!;
    if (!sameSourceModel(live, base, baseLayerId, false)
      || !(live.effects.length === 0 || (live.effects.length === 1 && isOwnedTemperature(live.effects[0], baseEffectId, 0.18)))) {
      return { ok: false, code: 'ownership-changed' };
    }
  } else if (current.layers.length === 2) {
    const [liveBase, liveTop] = current.layers;
    if (!sameSourceModel(liveBase!, base, baseLayerId, false) || liveBase!.effects.length !== 1
      || !isOwnedTemperature(liveBase!.effects[0], baseEffectId, 0.18)
      || !sameSourceModel(liveTop!, base, correctionLayerId, true) || liveTop!.effects.length !== 1
      || !isOwnedTemperature(liveTop!.effects[0], correctionEffectId)) return { ok: false, code: 'ownership-changed' };
  } else return { ok: false, code: 'ownership-changed' };

  const document = structuredClone(current);
  const lower = structuredClone(base);
  const upper = structuredClone(base);
  upper.id = correctionLayerId;
  upper.hasMask = true;
  upper.maskEnabled = true;
  upper.maskLinked = true;
  upper.effects = [{ ...upper.effects[0]!, id: correctionEffectId, params: { ...params } }];
  document.layers = [lower, upper];
  document.activeLayerId = correctionLayerId;
  return { ok: true, document, sourceLayerId: baseLayerId, correctionLayerId,
    affectedEffectNodeIds: Object.freeze([baseEffectId, correctionEffectId]) };
}

/** Full regional treatment R for CC2's independent C + m(R-C) pixel oracle. */
export function buildCreativeCorrectionOracleDocumentV1(input: CreativeCorrectionDocumentInputV1): CreativeDocumentBuildResultV1 {
  const corrected = buildCreativeCorrectionDocumentV1(input);
  if (!corrected.ok) return corrected;
  const full = corrected.document.layers[1]!;
  full.id = input.ownership.baseLayerId;
  full.hasMask = false;
  full.maskEnabled = input.referenceDocument.layers[0]!.maskEnabled;
  full.maskLinked = input.referenceDocument.layers[0]!.maskLinked;
  corrected.document.layers = [full];
  corrected.document.activeLayerId = full.id;
  return { ok: true, document: corrected.document, sourceLayerId: full.id, correctionLayerId: null,
    affectedEffectNodeIds: Object.freeze([input.ownership.correctionEffectId]) };
}

/** Only the fresh correction resource/node IDs may differ at first publication. */
export function creativeCorrectionCommitMatchesPreviewV1(
  preview: Document,
  committed: Document,
  previewPair: CreativeOwnedPairV1,
  committedPair: CreativeOwnedPairV1,
): boolean {
  if (previewPair.baseLayerId !== committedPair.baseLayerId || previewPair.baseEffectId !== committedPair.baseEffectId
    || preview.layers.length !== 2 || committed.layers.length !== 2
    || previewPair.correctionLayerId === previewPair.baseLayerId
    || committedPair.correctionLayerId === committedPair.baseLayerId
    || previewPair.correctionEffectId === previewPair.baseEffectId
    || committedPair.correctionEffectId === committedPair.baseEffectId) return false;
  const top = preview.layers[1]!;
  if (preview.layers[0]!.id !== previewPair.baseLayerId || top.id !== previewPair.correctionLayerId
    || top.effects.length !== 1 || !isOwnedTemperature(top.effects[0], previewPair.correctionEffectId)
    || preview.activeLayerId !== previewPair.correctionLayerId) return false;
  const normalized = structuredClone(preview);
  normalized.layers[1]!.id = committedPair.correctionLayerId;
  normalized.layers[1]!.effects[0]!.id = committedPair.correctionEffectId;
  normalized.activeLayerId = committedPair.correctionLayerId;
  return JSON.stringify(normalized) === JSON.stringify(committed);
}
