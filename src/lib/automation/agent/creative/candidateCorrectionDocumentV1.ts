import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import type { Layer } from '@/model/Layer';
import type { Document } from '@/model/Document';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { CreativeCorrectionDocumentInputV1, CreativeDocumentBuildResultV1, CreativeOwnedPairV1 } from './creativeSessionTypes';
import { creativePlainRasterSourceV1 } from './candidateInitialDocumentV1';
import { mapCreativeTemperatureV1 } from './instrumentCorrectionMappingV1';
import { creativeLightBalanceExposurePairMatchesCatalogV1, mapCreativeTypedCandidateV1 } from './instrumentCatalogV1';
import { parseCreativeProvisionalInstrumentV1 } from './creativeProvisionalInstrument';

function sameEffects(left: readonly AdjustmentNode[], right: readonly AdjustmentNode[]): boolean {
  try {
    const budget = { maxDepth: 8, maxNodes: 128, maxStringCodeUnits: 8192, maxUtf8Bytes: 16384 };
    return canonicalStableJson(left, budget) === canonicalStableJson(right, budget);
  } catch { return false; }
}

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
  if (input.provisionalInstrumentOutputEffects && !input.provisionalInstrument) return { ok: false, code: 'invalid-input' };
  if (input.provisionalInstrument) {
    if (input.retainedInstrument) return { ok: false, code: 'invalid-input' };
    const parent = parseCreativeProvisionalInstrumentV1(input.provisionalInstrument);
    if (!parent) return { ok: false, code: 'invalid-input' };
    if (current.layers.length !== 1 && current.layers.length !== 2) return { ok: false, code: 'unsupported-target' };
    if (parent.parentCandidate.candidateId !== intent.parentCandidateId
      || parent.parentCandidate.referenceCandidateId !== intent.referenceCandidateId
      || parent.parentCandidate.source.documentId !== current.id || parent.parentCandidate.source.revision !== current.revision
      || parent.intent.referenceCandidateId !== intent.referenceCandidateId
      || parent.intent.regionAcceptanceId !== intent.regionAcceptanceId || parent.intent.semanticEditId !== intent.semanticEditId) {
      return { ok: false, code: 'stale-document' };
    }
    if (parent.ownership.baseLayerId !== ownership.baseLayerId || parent.ownership.baseEffectId !== ownership.baseEffectId
      || parent.inheritedEffectIds.length !== (input.correctionInheritedEffectIds?.length ?? 0)) return { ok: false, code: 'ownership-changed' };
    const output = input.provisionalInstrumentOutputEffects ?? parent;
    if (output.outsideExposureEffectId !== parent.outsideExposureEffectId) return { ok: false, code: 'ownership-changed' };
    const exposures = mapCreativeTypedCandidateV1({ templateId: 'light-balance-v1',
      balanceMillistops: parent.intent.balanceMillistops, liftMillistops: parent.intent.liftMillistops },
    [output.insideExposureEffectId, output.outsideExposureEffectId]);
    if (!exposures) return { ok: false, code: 'invalid-input' };
    let actualBase = current;
    if (current.layers.length === 2) {
      // Existing resources retain their IDs. The host/kernel separately fence
      // this exact actual head; a model shape alone is never current authority.
      if (ownership.baseLayerId !== parent.ownership.baseLayerId || ownership.baseEffectId !== parent.ownership.baseEffectId
        || ownership.correctionLayerId !== parent.ownership.correctionLayerId || ownership.correctionEffectId !== parent.ownership.correctionEffectId
        || JSON.stringify(input.correctionInheritedEffectIds ?? []) !== JSON.stringify(parent.inheritedEffectIds)
        || output.insideExposureEffectId !== parent.insideExposureEffectId) return { ok: false, code: 'ownership-changed' };
      const baseCount = reference.layers[0]?.effects.length ?? 0;
      const topCount = parent.inheritedEffectIds.length + 1;
      const [base, top] = current.layers;
      const hasExposures = base!.effects.length !== baseCount || top!.effects.length !== topCount;
      if (hasExposures) {
        if (base!.effects.length !== baseCount + 1 || top!.effects.length !== topCount + 1
          || !creativeLightBalanceExposurePairMatchesCatalogV1(top!.effects[topCount], base!.effects[baseCount],
            parent.insideExposureEffectId, parent.outsideExposureEffectId)) return { ok: false, code: 'ownership-changed' };
        actualBase = structuredClone(current);
        actualBase.layers[0]!.effects = actualBase.layers[0]!.effects.slice(0, baseCount);
        actualBase.layers[1]!.effects = actualBase.layers[1]!.effects.slice(0, topCount);
      }
    }
    // Reconstruct parent B from the real owned head A and the closed attested
    // descriptor. Only known A exposure nodes were stripped, never raster data.
    const virtual = buildCreativeCorrectionDocumentV1({ ...input, currentDocument: actualBase, provisionalInstrument: undefined, provisionalInstrumentOutputEffects: undefined,
      intent: { ...intent, temperaturePermille: parent.temperaturePermille } });
    if (!virtual.ok) return virtual;
    if (exposures.some(effect => virtual.affectedEffectNodeIds.includes(effect.id))) return { ok: false, code: 'ownership-changed' };
    virtual.document.layers[0]!.effects.push(exposures[1]!); virtual.document.layers[1]!.effects.push(exposures[0]!);
    return buildCreativeCorrectionDocumentV1({ ...input, currentDocument: virtual.document,
      provisionalInstrument: undefined, provisionalInstrumentOutputEffects: undefined,
      retainedInstrument: { intent: parent.intent, insideExposureEffectId: output.insideExposureEffectId, outsideExposureEffectId: output.outsideExposureEffectId } });
  }
  if (input.retainedInstrument) {
    const retained = input.retainedInstrument;
    if (retained.intent.kind !== 'light-balance' || retained.intent.target !== 'both-regions'
      || retained.intent.referenceCandidateId !== intent.referenceCandidateId
      || retained.intent.regionAcceptanceId !== intent.regionAcceptanceId || retained.intent.semanticEditId !== intent.semanticEditId
      || current.layers.length !== 2) return { ok: false, code: 'ownership-changed' };
    const exposures = mapCreativeTypedCandidateV1({ templateId: 'light-balance-v1',
      balanceMillistops: retained.intent.balanceMillistops, liftMillistops: retained.intent.liftMillistops },
    [retained.insideExposureEffectId, retained.outsideExposureEffectId]);
    if (!exposures) return { ok: false, code: 'invalid-input' };
    const [liveBase, liveTop] = current.layers;
    if (!sameEffects(liveBase!.effects.slice(-1), [exposures[1]!]) || !sameEffects(liveTop!.effects.slice(-1), [exposures[0]!])) {
      return { ok: false, code: 'ownership-changed' };
    }
    const stripped = structuredClone(current);
    for (const layer of stripped.layers) layer.effects = layer.effects.slice(0, -1);
    const result = buildCreativeCorrectionDocumentV1({ ...input, currentDocument: stripped, retainedInstrument: undefined });
    if (!result.ok) return result;
    if (exposures.some(effect => result.affectedEffectNodeIds.includes(effect.id))) return { ok: false, code: 'ownership-changed' };
    result.document.layers[0]!.effects.push(exposures[1]!); result.document.layers[1]!.effects.push(exposures[0]!);
    return { ...result, affectedEffectNodeIds: Object.freeze([...result.affectedEffectNodeIds, retained.outsideExposureEffectId, retained.insideExposureEffectId]) };
  }
  if (region.acceptanceId !== intent.regionAcceptanceId || region.referenceCandidateId !== intent.referenceCandidateId
    || region.width !== reference.width || region.height !== reference.height
    || region.source.documentId !== reference.id || region.source.revision !== reference.revision
    || region.sourceGridMapping !== 'identity-v1') return { ok: false, code: 'stale-region' };
  if (current.id !== reference.id || current.width !== reference.width || current.height !== reference.height
    || current.selection !== null || current.revision < reference.revision) return { ok: false, code: 'stale-document' };
  const { baseLayerId, baseEffectId, correctionLayerId, correctionEffectId } = ownership;
  if (![baseLayerId, baseEffectId, correctionLayerId, correctionEffectId].every(id => typeof id === 'string' && id.length > 0)
    || baseLayerId === correctionLayerId || baseEffectId === correctionEffectId) return { ok: false, code: 'ownership-changed' };
  const extended = input.referenceTreatment !== undefined || input.referenceOwnedEffectIds !== undefined || input.correctionInheritedEffectIds !== undefined;
  if (extended && (!input.referenceTreatment || !input.referenceOwnedEffectIds || !input.correctionInheritedEffectIds)) return { ok: false, code: 'invalid-input' };
  const referenceEffects = mapCreativeTypedCandidateV1(input.referenceTreatment ?? { templateId: 'warm-color' }, input.referenceOwnedEffectIds ?? [baseEffectId]);
  if (!referenceEffects || referenceEffects[0]?.id !== baseEffectId) return { ok: false, code: 'stale-reference' };
  const referenceTemperature = referenceEffects.find(effect => effect.type === 'color-temperature')?.params.temperature ?? 0;
  if (input.referenceTemperaturePermille !== undefined
    && mapCreativeTemperatureV1(input.referenceTemperaturePermille)?.temperature !== referenceTemperature) return { ok: false, code: 'stale-reference' };
  const inheritedIds = input.correctionInheritedEffectIds ?? [];
  const inherited = referenceEffects.filter(effect => effect.type !== 'color-temperature');
  if (inheritedIds.length !== inherited.length || inheritedIds.some(id => typeof id !== 'string' || !id.length)
    || new Set([...referenceEffects.map(effect => effect.id), ...inheritedIds, correctionEffectId]).size !== referenceEffects.length + inheritedIds.length + 1) {
    return { ok: false, code: 'ownership-changed' };
  }
  const topEffects: AdjustmentNode[] = inherited.map((effect, index) => ({ ...structuredClone(effect), id: inheritedIds[index]! }));
  topEffects.push({ id: correctionEffectId, type: 'color-temperature', params: { ...params }, enabled: true, opacity: 1 });
  const base = reference.layers[0];
  if (reference.layers.length !== 1 || !base || base.id !== baseLayerId
    || !creativePlainRasterSourceV1(reference, base)
    || !sameEffects(base.effects, referenceEffects)) return { ok: false, code: 'stale-reference' };

  // Parent revisions advance, but neither the reference nor inherited effects rebase.
  const sameBaseEffects = (layer: Layer) => sameEffects(layer.effects, referenceEffects);
  if (current.layers.length === 1) {
    const live = current.layers[0]!;
    if (!sameSourceModel(live, base, baseLayerId, false)
      || !(live.effects.length === 0 || sameBaseEffects(live))) return { ok: false, code: 'ownership-changed' };
  } else if (current.layers.length === 2) {
    const [liveBase, liveTop] = current.layers;
    if (!sameSourceModel(liveBase!, base, baseLayerId, false) || !sameBaseEffects(liveBase!)
      || !sameSourceModel(liveTop!, base, correctionLayerId, true) || liveTop!.effects.length !== topEffects.length
      || !isOwnedTemperature(liveTop!.effects[liveTop!.effects.length - 1], correctionEffectId)
      || !sameEffects(liveTop!.effects.slice(0, -1), topEffects.slice(0, -1))) return { ok: false, code: 'ownership-changed' };
  } else return { ok: false, code: 'ownership-changed' };

  const document = structuredClone(current);
  const lower = structuredClone(base);
  const upper = structuredClone(base);
  upper.id = correctionLayerId;
  upper.hasMask = true;
  upper.maskEnabled = true;
  upper.maskLinked = true;
  upper.effects = topEffects;
  document.layers = [lower, upper];
  document.activeLayerId = correctionLayerId;
  return { ok: true, document, sourceLayerId: baseLayerId, correctionLayerId,
    affectedEffectNodeIds: Object.freeze([...referenceEffects.map(effect => effect.id), ...topEffects.map(effect => effect.id)]) };
}

/** Full regional treatment R for CC2's independent C + m(R-C) pixel oracle. */
export function buildCreativeCorrectionOracleDocumentV1(input: CreativeCorrectionDocumentInputV1, side: 'inside' | 'outside' = 'inside'): CreativeDocumentBuildResultV1 {
  if (side !== 'inside' && side !== 'outside') return { ok: false, code: 'invalid-input' };
  const corrected = buildCreativeCorrectionDocumentV1(input);
  if (!corrected.ok) return corrected;
  const full = corrected.document.layers[side === 'inside' ? 1 : 0]!;
  full.id = input.ownership.baseLayerId;
  full.hasMask = false;
  full.maskEnabled = input.referenceDocument.layers[0]!.maskEnabled;
  full.maskLinked = input.referenceDocument.layers[0]!.maskLinked;
  corrected.document.layers = [full];
  corrected.document.activeLayerId = full.id;
  return { ok: true, document: corrected.document, sourceLayerId: full.id, correctionLayerId: null,
    affectedEffectNodeIds: Object.freeze(full.effects.map(effect => effect.id)) };
}

/** Only the fresh correction resource/node IDs may differ at first publication. */
export function creativeCorrectionCommitMatchesPreviewV1(
  preview: Document,
  committed: Document,
  previewPair: CreativeOwnedPairV1,
  committedPair: CreativeOwnedPairV1,
  previewInheritedEffectIds: readonly string[] = [],
  committedInheritedEffectIds: readonly string[] = [],
): boolean {
  if (previewPair.baseLayerId !== committedPair.baseLayerId || previewPair.baseEffectId !== committedPair.baseEffectId
    || preview.layers.length !== 2 || committed.layers.length !== 2
    || previewPair.correctionLayerId === previewPair.baseLayerId
    || committedPair.correctionLayerId === committedPair.baseLayerId
    || previewPair.correctionEffectId === previewPair.baseEffectId
    || committedPair.correctionEffectId === committedPair.baseEffectId) return false;
  const top = preview.layers[1]!;
  if (preview.layers[0]!.id !== previewPair.baseLayerId || preview.layers[0]!.effects[0]?.id !== previewPair.baseEffectId || top.id !== previewPair.correctionLayerId
    || top.effects.length !== previewInheritedEffectIds.length + 1
    || previewInheritedEffectIds.length !== committedInheritedEffectIds.length
    || !isOwnedTemperature(top.effects[top.effects.length - 1], previewPair.correctionEffectId)
    || top.effects.slice(0, -1).some((effect, index) => effect.id !== previewInheritedEffectIds[index])
    || preview.activeLayerId !== previewPair.correctionLayerId) return false;
  const normalized = structuredClone(preview);
  normalized.layers[1]!.id = committedPair.correctionLayerId;
  normalized.layers[1]!.effects[top.effects.length - 1]!.id = committedPair.correctionEffectId;
  for (let index = 0; index < committedInheritedEffectIds.length; index++) normalized.layers[1]!.effects[index]!.id = committedInheritedEffectIds[index]!;
  const ids = normalized.layers.flatMap(layer => layer.effects.map(effect => effect.id));
  if (ids.some(id => typeof id !== 'string' || !id.length) || new Set(ids).size !== ids.length) return false;
  normalized.activeLayerId = committedPair.correctionLayerId;
  return JSON.stringify(normalized) === JSON.stringify(committed);
}
