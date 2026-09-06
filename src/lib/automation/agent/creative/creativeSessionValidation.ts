import { parseCreativeTypedCandidateV1 } from './creativeCandidateTemplate';
import { isExactDataRecord } from '@/lib/automation/guards';
import {
  CREATIVE_INITIAL_TEMPLATE_V1,
  CREATIVE_TEMPERATURE_MAX_PERMILLE_V1,
  CREATIVE_TEMPERATURE_MIN_PERMILLE_V1,
  type CreativeCandidateIdentityV1,
  type CreativeCorrectionBindingV1,
  type CreativeCorrectionIntentV1,
  type CreativeInitialIntentV1,
  type CreativeIntentV1,
  type CreativeSourceStampV1,
} from './creativeSessionTypes';

export function creativeIdentifierIsValidV1(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/u.test(value);
}
export function creativeCounterIsValidV1(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value < Number.MAX_SAFE_INTEGER;
}
export function creativeTemperatureIsValidV1(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value)
    && value >= CREATIVE_TEMPERATURE_MIN_PERMILLE_V1 && value <= CREATIVE_TEMPERATURE_MAX_PERMILLE_V1;
}

/** Exact-key input validation never calls accessors or returns foreign objects. */
export function parseCreativeSourceStampV1(value: unknown): CreativeSourceStampV1 | null {
  try {
    if (!isExactDataRecord(value) || !exactKeys(value, ['documentId', 'revision', 'generation', 'resourceGeneration', 'snapshotId'])) return null;
    const { documentId, revision, generation, resourceGeneration, snapshotId } = value;
    if (!creativeIdentifierIsValidV1(documentId) || !creativeIdentifierIsValidV1(snapshotId)
      || !creativeCounterIsValidV1(revision) || !creativeCounterIsValidV1(generation) || !creativeCounterIsValidV1(resourceGeneration)) return null;
    return Object.freeze({ documentId, revision, generation, resourceGeneration, snapshotId });
  } catch { return null; }
}

export function creativeSourceStampsMatchV1(a: CreativeSourceStampV1, b: CreativeSourceStampV1): boolean {
  return a.documentId === b.documentId && a.revision === b.revision && a.generation === b.generation
    && a.resourceGeneration === b.resourceGeneration && a.snapshotId === b.snapshotId;
}
export function creativeCandidateIdentitiesMatchV1(a: CreativeCandidateIdentityV1, b: CreativeCandidateIdentityV1): boolean {
  return a.sessionId === b.sessionId && a.candidateId === b.candidateId && a.parentCandidateId === b.parentCandidateId
    && a.referenceCandidateId === b.referenceCandidateId && a.intentRevision === b.intentRevision && a.sequence === b.sequence
    && creativeSourceStampsMatchV1(a.source, b.source);
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).length === keys.length && keys.every((key) => Object.prototype.hasOwnProperty.call(value, key));
}

export function parseCreativeCorrectionBindingV1(value: unknown): CreativeCorrectionBindingV1 | null {
  try {
    if (!isExactDataRecord(value) || !exactKeys(value, ['semanticEditId', 'regionAcceptanceId', 'parentCandidateId', 'referenceCandidateId'])) return null;
    const { semanticEditId, regionAcceptanceId, parentCandidateId, referenceCandidateId } = value;
    if (!creativeIdentifierIsValidV1(semanticEditId) || !creativeIdentifierIsValidV1(regionAcceptanceId)
      || !creativeIdentifierIsValidV1(parentCandidateId) || !creativeIdentifierIsValidV1(referenceCandidateId)) return null;
    return Object.freeze({ semanticEditId, regionAcceptanceId, parentCandidateId, referenceCandidateId });
  } catch { return null; }
}

export function parseCreativeIntentV1(value: unknown): CreativeIntentV1 | null {
  try {
    if (!isExactDataRecord(value)) return null;
    if (value.kind === 'initial') {
      if (!exactKeys(value, ['kind', 'templateId']) || value.templateId !== CREATIVE_INITIAL_TEMPLATE_V1) return null;
      return Object.freeze({ kind: 'initial', templateId: CREATIVE_INITIAL_TEMPLATE_V1 }) satisfies CreativeInitialIntentV1;
    }
    if (value.kind === 'whole-photo') {
      if (!exactKeys(value, ['kind', 'treatment'])) return null;
      const treatment = parseCreativeTypedCandidateV1(value.treatment);
      return treatment && treatment.templateId !== 'light-balance-v1' ? Object.freeze({ kind: 'whole-photo', treatment }) : null;
    }
    if (value.kind === 'light-balance') {
      if (!exactKeys(value, ['kind', 'semanticEditId', 'regionAcceptanceId', 'parentCandidateId', 'referenceCandidateId', 'target', 'balanceMillistops', 'liftMillistops'])
        || value.target !== 'both-regions') return null;
      const treatment = parseCreativeTypedCandidateV1({ templateId: 'light-balance-v1', balanceMillistops: value.balanceMillistops, liftMillistops: value.liftMillistops });
      const binding = parseCreativeCorrectionBindingV1({ semanticEditId: value.semanticEditId, regionAcceptanceId: value.regionAcceptanceId, parentCandidateId: value.parentCandidateId, referenceCandidateId: value.referenceCandidateId });
      return treatment?.templateId === 'light-balance-v1' && binding ? Object.freeze({ ...binding, kind: 'light-balance', target: 'both-regions', balanceMillistops: treatment.balanceMillistops, liftMillistops: treatment.liftMillistops }) : null;
    }
    if (value.kind !== 'correction'
      || !exactKeys(value, ['kind', 'semanticEditId', 'regionAcceptanceId', 'parentCandidateId', 'referenceCandidateId', 'target', 'temperaturePermille', 'tint', 'preservation'])
      || value.target !== 'region' || value.tint !== 0 || value.preservation !== 'keep-complement'
      || !creativeTemperatureIsValidV1(value.temperaturePermille)) return null;
    const binding = parseCreativeCorrectionBindingV1({
      semanticEditId: value.semanticEditId, regionAcceptanceId: value.regionAcceptanceId,
      parentCandidateId: value.parentCandidateId, referenceCandidateId: value.referenceCandidateId,
    });
    if (!binding) return null;
    return Object.freeze({ ...binding, kind: 'correction', target: 'region', temperaturePermille: value.temperaturePermille, tint: 0, preservation: 'keep-complement' }) satisfies CreativeCorrectionIntentV1;
  } catch { return null; }
}
