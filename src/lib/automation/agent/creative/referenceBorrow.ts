import {
  CREATIVE_TEMPERATURE_MAX_PERMILLE_V1,
  CREATIVE_TEMPERATURE_MIN_PERMILLE_V1,
  type CreativeCandidateRecordV1,
  type CreativeCompileResultV1,
  type CreativeCorrectionCompileContextV1,
  type CreativeSourceStampV1,
} from './creativeSessionTypes';

function sameSource(left: CreativeSourceStampV1, right: CreativeSourceStampV1): boolean {
  return left.documentId === right.documentId
    && left.revision === right.revision
    && left.generation === right.generation
    && left.resourceGeneration === right.resourceGeneration
    && left.snapshotId === right.snapshotId;
}

/**
 * Borrow only the selected candidate's temperature. CC4 supplies its catalog
 * reader; this module never maps a template or copies a Document/effect node.
 * The selected ID must still resolve in the caller's current candidate list.
 * The returned request remains inert and retains the current frozen reference.
 */
export function borrowCreativeReferenceTemperatureV1(
  selectedCandidateId: string,
  candidates: readonly CreativeCandidateRecordV1[],
  context: CreativeCorrectionCompileContextV1,
  readTemperature: (candidate: CreativeCandidateRecordV1) => number | null,
): CreativeCompileResultV1 {
  const matches = candidates.filter((candidate) => candidate.identity.candidateId === selectedCandidateId);
  if (matches.length !== 1) return { code: 'refused', reason: 'stale-reference' };
  const selected = matches[0]!;
  const parent = context.parent;
  if (!sameSource(parent.identity.source, context.source)
    || !sameSource(selected.identity.source, context.source)
    || selected.identity.sessionId !== parent.identity.sessionId
    || selected.identity.referenceCandidateId !== parent.identity.referenceCandidateId) {
    return { code: 'refused', reason: 'stale-reference' };
  }
  if (!sameSource(context.region.source, context.source)
    || context.region.referenceCandidateId !== parent.identity.referenceCandidateId
    || context.region.acceptanceId !== context.ownership.regionAcceptanceId) {
    return { code: 'refused', reason: 'stale-region' };
  }
  if (context.ownership.operation !== 'color-temperature'
    || context.ownership.semanticEditId !== parent.ownership.semanticEditId
    || selected.ownership.semanticEditId !== context.ownership.semanticEditId
    || context.ownership.referenceCandidateId !== parent.identity.referenceCandidateId) {
    return { code: 'refused', reason: 'ownership-changed' };
  }
  let temperature: number | null;
  try {
    temperature = readTemperature(selected);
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
