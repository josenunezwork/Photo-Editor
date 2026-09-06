import {
  CREATIVE_TEMPERATURE_MAX_PERMILLE_V1,
  CREATIVE_TEMPERATURE_MIN_PERMILLE_V1,
  type CreativeCandidateRecordV1,
  type CreativeCompileResultV1,
  type CreativeCorrectionCompileContextV1,
  type CreativeReferenceBorrowPortV1,
} from './creativeSessionTypes';

/**
 * Borrow only the selected candidate's temperature. CC4 supplies its catalog
 * reader; this module never maps a template or copies a Document/effect node.
 * CC9 resolves the selected ID only after attesting current owned-pair lineage.
 * A retained candidate and region keep their original source after Keep, while
 * the live source advances. Comparing their stamps cannot prove continuity.
 * The returned request remains inert and retains the current frozen reference.
 */
export function borrowCreativeReferenceTemperatureV1(
  selectedCandidateId: string,
  context: CreativeCorrectionCompileContextV1,
  port: CreativeReferenceBorrowPortV1,
): CreativeCompileResultV1 {
  let selected: CreativeCandidateRecordV1 | null;
  try { selected = port.resolveBorrowSource(selectedCandidateId, context); }
  catch { return { code: 'refused', reason: 'stale-reference' }; }
  if (!selected || selected.identity.candidateId !== selectedCandidateId) return { code: 'refused', reason: 'stale-reference' };
  const parent = context.parent;
  if (parent.identity.source.documentId !== context.source.documentId
    || selected.identity.source.documentId !== context.source.documentId
    || selected.identity.sessionId !== parent.identity.sessionId
    || selected.identity.referenceCandidateId !== parent.identity.referenceCandidateId) {
    return { code: 'refused', reason: 'stale-reference' };
  }
  if (context.region.source.documentId !== context.source.documentId
    || context.region.referenceCandidateId !== parent.identity.referenceCandidateId
    || context.region.acceptanceId !== context.ownership.regionAcceptanceId) {
    return { code: 'refused', reason: 'stale-region' };
  }
  if ((context.ownership.operation !== 'color-temperature' && context.ownership.operation !== 'light-balance')
    || context.ownership.semanticEditId !== parent.ownership.semanticEditId
    || selected.ownership.semanticEditId !== context.ownership.semanticEditId
    || context.ownership.referenceCandidateId !== parent.identity.referenceCandidateId) {
    return { code: 'refused', reason: 'ownership-changed' };
  }
  let temperature: number | null;
  try {
    temperature = port.readTemperature(selected);
  } catch {
    return { code: 'refused', reason: 'unsupported-intent' };
  }
  if (temperature === null || !Number.isInteger(temperature)
    || temperature < CREATIVE_TEMPERATURE_MIN_PERMILLE_V1
    || temperature > CREATIVE_TEMPERATURE_MAX_PERMILLE_V1) {
    return { code: 'refused', reason: 'unsupported-intent' };
  }
  return Object.freeze({
    code: 'compiled',
    request: Object.freeze({
      kind: 'correction',
      target: 'region',
      temperaturePermille: temperature,
      tint: 0,
      preservation: 'keep-complement',
      semanticEditId: context.ownership.semanticEditId,
      regionAcceptanceId: context.region.acceptanceId,
      parentCandidateId: parent.identity.candidateId,
      referenceCandidateId: parent.identity.referenceCandidateId,
    }),
  });
}
