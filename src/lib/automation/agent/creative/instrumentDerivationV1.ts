import type { Document } from '@/model/Document';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { CreativeDocumentBuildResultV1, CreativeInstrumentDocumentInputV1, CreativeOwnedPairV1 } from './creativeSessionTypes';
import { buildCreativeCorrectionDocumentV1, creativeCorrectionCommitMatchesPreviewV1 } from './candidateCorrectionDocumentV1';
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

/** Permit only the exact owned IDs to change on first two-region publication. */
export function creativeInstrumentCommitMatchesPreviewV1(
  preview: Document,
  committed: Document,
  previewPair: CreativeOwnedPairV1,
  committedPair: CreativeOwnedPairV1,
  previewExposure: Pick<CreativeInstrumentDocumentInputV1, 'insideExposureEffectId' | 'outsideExposureEffectId'>,
  committedExposure: Pick<CreativeInstrumentDocumentInputV1, 'insideExposureEffectId' | 'outsideExposureEffectId'>,
): boolean {
  if (preview.layers.length !== 2 || committed.layers.length !== 2) return false;
  for (const [document, pair, slots] of [[preview, previewPair, previewExposure], [committed, committedPair, committedExposure]] as const) {
    if (new Set([pair.baseEffectId, pair.correctionEffectId, slots.insideExposureEffectId, slots.outsideExposureEffectId]).size !== 4
      || document.layers.some(layer => layer.effects.length !== 2)
      || !ownedExposure(document.layers[0]!.effects[1], slots.outsideExposureEffectId)
      || !ownedExposure(document.layers[1]!.effects[1], slots.insideExposureEffectId)) return false;
  }
  const previewTemperature = structuredClone(preview); const committedTemperature = structuredClone(committed);
  for (const document of [previewTemperature, committedTemperature]) for (const layer of document.layers) layer.effects = layer.effects.slice(0, 1);
  if (!creativeCorrectionCommitMatchesPreviewV1(previewTemperature, committedTemperature, previewPair, committedPair)) return false;
  return [0, 1].every(index => JSON.stringify({ ...preview.layers[index]!.effects[1]!, id: committed.layers[index]!.effects[1]!.id })
    === JSON.stringify(committed.layers[index]!.effects[1]));
}
