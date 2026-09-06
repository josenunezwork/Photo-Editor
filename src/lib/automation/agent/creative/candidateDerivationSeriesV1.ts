import { createAdjustmentLayer } from '@/model/Layer';
import type { CreativeDocumentBuildResultV1, CreativeSeriesDocumentInputV1 } from './creativeSessionTypes';
import { buildCreativeTypedCandidateDocumentV1 } from './candidateDerivationDirectionsV1';

/** ADR 0079 uses native document-scope adjustment layers, never raster effects. */
export function buildCreativeSeriesDocumentV1(input: CreativeSeriesDocumentInputV1): CreativeDocumentBuildResultV1 {
  const treatment = input.treatment;
  if (treatment.templateId !== 'exposure-temperature-v1'
    || !Number.isSafeInteger(treatment.exposureMilliEv) || Math.abs(treatment.exposureMilliEv) > 750 || treatment.exposureMilliEv % 50 !== 0
    || !Number.isSafeInteger(treatment.temperaturePermille) || Math.abs(treatment.temperaturePermille) > 100 || treatment.temperaturePermille % 10 !== 0) {
    return { ok: false, code: 'invalid-input' };
  }
  const ids = input.ownedAdjustmentLayerIds;
  if (ids.length !== 2 || ids.some(id => typeof id !== 'string' || !id.length || input.sourceDocument.layers.some(layer => layer.id === id))
    || new Set(ids).size !== 2) return { ok: false, code: 'ownership-changed' };
  const mapped = buildCreativeTypedCandidateDocumentV1(input);
  if (!mapped.ok) return mapped;
  const effects = mapped.document.layers[0]!.effects;
  const document = structuredClone(input.sourceDocument);
  // These factory arguments match agentAdjustmentAfterDocumentV1 exactly. Only
  // caller-owned IDs differ from the native executor's freshly minted IDs.
  for (let index = 0; index < effects.length; index++) {
    const effect = effects[index]!;
    document.layers.push(createAdjustmentLayer({ id: ids[index]!, name: 'Agent ' + effect.type,
      width: document.width, height: document.height, effects: [effect] }));
  }
  return { ...mapped, document };
}
