import { isExactDataRecord } from '@/lib/automation/guards';
import type { CreativeCandidateIdentityV1, CreativeProvisionalInstrumentV1 } from './creativeSessionTypes';
import { creativeCounterIsValidV1, creativeIdentifierIsValidV1, creativeTemperatureIsValidV1, parseCreativeIntentV1, parseCreativeSourceStampV1 } from './creativeSessionValidation';

function keys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  return Object.keys(value).length === expected.length && expected.every((key) => Object.prototype.hasOwnProperty.call(value, key));
}
function identity(value: unknown): CreativeCandidateIdentityV1 | null {
  if (!isExactDataRecord(value) || !keys(value, ['sessionId', 'candidateId', 'parentCandidateId', 'referenceCandidateId', 'source', 'intentRevision', 'sequence'])) return null;
  const { sessionId, candidateId, parentCandidateId, referenceCandidateId, intentRevision, sequence } = value;
  const source = parseCreativeSourceStampV1(value.source);
  if (!source || !creativeIdentifierIsValidV1(sessionId) || !creativeIdentifierIsValidV1(candidateId)
    || !creativeIdentifierIsValidV1(parentCandidateId) || !creativeIdentifierIsValidV1(referenceCandidateId)
    || candidateId === parentCandidateId || candidateId === referenceCandidateId
    || !creativeCounterIsValidV1(intentRevision) || intentRevision < 2 || !creativeCounterIsValidV1(sequence) || sequence < 2) return null;
  return Object.freeze({ sessionId, candidateId, parentCandidateId, referenceCandidateId, source, intentRevision, sequence });
}
/** Validation and detachment only; no shape, digest, or parser result mints a parent witness. */
export function parseCreativeProvisionalInstrumentV1(value: unknown): CreativeProvisionalInstrumentV1 | null {
  try {
    if (!isExactDataRecord(value) || !keys(value, ['parentCandidate', 'parentRecipeDigest', 'intent', 'temperaturePermille', 'ownership', 'insideExposureEffectId', 'outsideExposureEffectId', 'inheritedEffectIds'])) return null;
    const parentCandidate = identity(value.parentCandidate), intent = parseCreativeIntentV1(value.intent);
    const { ownership, temperaturePermille, parentRecipeDigest, insideExposureEffectId, outsideExposureEffectId, inheritedEffectIds } = value;
    if (!parentCandidate || intent?.kind !== 'light-balance' || intent.referenceCandidateId !== parentCandidate.referenceCandidateId
      || !creativeTemperatureIsValidV1(temperaturePermille) || !creativeIdentifierIsValidV1(parentRecipeDigest)
      || !creativeIdentifierIsValidV1(insideExposureEffectId) || !creativeIdentifierIsValidV1(outsideExposureEffectId)
      || !isExactDataRecord(ownership) || !keys(ownership, ['baseLayerId', 'baseEffectId', 'correctionLayerId', 'correctionEffectId'])) return null;
    const { baseLayerId, baseEffectId, correctionLayerId, correctionEffectId } = ownership;
    if (!creativeIdentifierIsValidV1(baseLayerId) || !creativeIdentifierIsValidV1(baseEffectId)
      || !creativeIdentifierIsValidV1(correctionLayerId) || !creativeIdentifierIsValidV1(correctionEffectId)) return null;
    if (!Array.isArray(inheritedEffectIds) || Object.getPrototypeOf(inheritedEffectIds) !== Array.prototype || inheritedEffectIds.length > 2
      || Reflect.ownKeys(inheritedEffectIds).length !== inheritedEffectIds.length + 1) return null;
    const inherited: string[] = [];
    for (let index = 0; index < inheritedEffectIds.length; index++) {
      const descriptor = Object.getOwnPropertyDescriptor(inheritedEffectIds, String(index));
      if (!descriptor || !('value' in descriptor) || !creativeIdentifierIsValidV1(descriptor.value)) return null;
      inherited.push(descriptor.value);
    }
    const identifiers = [baseLayerId, baseEffectId, correctionLayerId, correctionEffectId, insideExposureEffectId, outsideExposureEffectId, ...inherited];
    if (new Set(identifiers).size !== identifiers.length) return null;
    return Object.freeze({ parentCandidate, parentRecipeDigest, intent, temperaturePermille,
      ownership: Object.freeze({ baseLayerId, baseEffectId, correctionLayerId, correctionEffectId }),
      insideExposureEffectId, outsideExposureEffectId, inheritedEffectIds: Object.freeze(inherited) });
  } catch { return null; }
}
