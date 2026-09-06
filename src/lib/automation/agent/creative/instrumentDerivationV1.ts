import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { CreativeDocumentBuildResultV1, CreativeInstrumentDocumentInputV1 } from './creativeSessionTypes';
import { buildCreativeCorrectionDocumentV1 } from './candidateCorrectionDocumentV1';
import { mapCreativeTypedCandidateV1 } from './instrumentCatalogV1';

function ownedExposure(effect: AdjustmentNode | undefined, id: string): boolean {
  return !!effect && effect.id === id && effect.type === 'exposure' && effect.enabled && effect.opacity === 1
    && !effect.disabledReason && Object.keys(effect.params).length === 2 && effect.params.blackLevel === 0
    && typeof effect.params.exposure === 'number' && Number.isFinite(effect.params.exposure)
    && effect.params.exposure >= -2 && effect.params.exposure <= 2;
}

/** Two exposure treatments over the fixed source; no pixel or history mutation. */
export function buildCreativeInstrumentDocumentV1(input: CreativeInstrumentDocumentInputV1): CreativeDocumentBuildResultV1 {
  const { intent, insideExposureEffectId, outsideExposureEffectId } = input;
  if (intent.kind !== 'light-balance' || intent.target !== 'both-regions') return { ok: false, code: 'unsupported-intent' };
  const effects = mapCreativeTypedCandidateV1({ templateId: 'light-balance-v1',
    balanceMillistops: intent.balanceMillistops, liftMillistops: intent.liftMillistops },
  [insideExposureEffectId, outsideExposureEffectId]);
  if (!effects) return { ok: false, code: 'invalid-input' };
  const reserved = [input.ownership.baseEffectId, input.ownership.correctionEffectId];
  if (reserved.includes(insideExposureEffectId) || reserved.includes(outsideExposureEffectId)) return { ok: false, code: 'ownership-changed' };
  const current = structuredClone(input.currentDocument);
  if (current.layers.length === 2) {
    const [base, top] = current.layers;
    const hasExposure = base!.effects.length > 1 || top!.effects.length > 1;
    if (hasExposure) {
      if (base!.effects.length !== 2 || top!.effects.length !== 2
        || !ownedExposure(base!.effects[1], outsideExposureEffectId)
        || !ownedExposure(top!.effects[1], insideExposureEffectId)) return { ok: false, code: 'ownership-changed' };
      base!.effects = base!.effects.slice(0, 1); top!.effects = top!.effects.slice(0, 1);
    }
  }
  const result = buildCreativeCorrectionDocumentV1({
    referenceDocument: input.referenceDocument, currentDocument: current, ownership: input.ownership, region: input.region,
    intent: { kind: 'correction', target: 'region', preservation: 'keep-complement', tint: 0,
      temperaturePermille: input.temperaturePermille, semanticEditId: intent.semanticEditId,
      regionAcceptanceId: intent.regionAcceptanceId, parentCandidateId: intent.parentCandidateId,
      referenceCandidateId: intent.referenceCandidateId },
  });
  if (!result.ok) return result;
  // Full opaque outside treatment below the masked inside treatment implements
  // complementary coverage without introducing alpha holes at feathered edges.
  result.document.layers[0]!.effects.push(effects[1]!);
  result.document.layers[1]!.effects.push(effects[0]!);
  return { ...result, affectedEffectNodeIds: Object.freeze([...result.affectedEffectNodeIds, outsideExposureEffectId, insideExposureEffectId]) };
}
