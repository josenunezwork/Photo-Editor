import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { parseGeneralImageMethodRegionPreparationSummary, parseStoredGeneralImageMethodRegionPreparationSummary, isIssuedGeneralImageMethodRegionPreparationSummary } from './methodRegionPreparationProtocol';
import { isIssuedGeneralImageMethodQualification, parseGeneralImageMethodQualification, parseStoredGeneralImageMethodQualification } from './methodQualification';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { GENERAL_IMAGE_METHOD_LIMITS, type GeneralImageMethodVersion, type GeneralImageSelectedMethodEvidence } from './methodTypes';

const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value);
const digest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

/** Structural admission binds local evidence to selected artifacts, not to a trusted source of evidence. */
function parseSelectedEvidence(value: unknown, selected: readonly (Pick<GeneralImageMethodVersion, 'methodId' | 'contentDigest'> & Partial<Pick<GeneralImageMethodVersion, 'definition'>>)[], preparedReferenceCapability?: unknown, storage = false): readonly GeneralImageSelectedMethodEvidence[] | null {
  const values = readDenseDataArray(value, GENERAL_IMAGE_METHOD_LIMITS.methods);
  if (!values || selected.length > GENERAL_IMAGE_METHOD_LIMITS.methods) return null;
  const entries = values.map(value => {
    const entry = readExactDataRecord(value, { required: ['methodId', 'contentDigest', 'sourceDigest'], optional: ['serviceContextDigest', 'qualification', 'preparation'] });
    const qualification = entry?.qualification === undefined ? undefined : (storage ? parseStoredGeneralImageMethodQualification(entry.qualification) : parseGeneralImageMethodQualification(entry.qualification, preparedReferenceCapability));
    const preparation = entry?.preparation === undefined ? undefined : (storage ? parseStoredGeneralImageMethodRegionPreparationSummary(entry.preparation) : parseGeneralImageMethodRegionPreparationSummary(entry.preparation, preparedReferenceCapability));
    const method = selected.find(method => method.methodId === entry?.methodId && method.contentDigest === entry?.contentDigest);
    if (method?.definition?.schema === 'general-image-method-v3' || method?.definition?.schema === 'general-image-method-v4') {
      if (!preparation || !qualification?.preparation) return null;
      if (method.definition.schema === 'general-image-method-v4' ? preparation.proofRevision !== 'sam-source-reference-v1' || qualification.preparation.proofRevision !== 'sam-source-reference-v1' || preparation.referenceWitness.slotName !== method.definition.referenceSlots[0]?.name || qualification.preparation.referenceWitnessDigest !== preparation.referenceWitnessDigest : preparation.proofRevision === 'sam-source-reference-v1' || qualification.preparation.proofRevision === 'sam-source-reference-v1') return null;
      const model = canonicalStableJson(method.definition.regionPreparation.model, { maxDepth: 4, maxNodes: 10, maxStringCodeUnits: 300, maxUtf8Bytes: 1200 });
      if (canonicalStableJson(preparation.model, { maxDepth: 4, maxNodes: 10, maxStringCodeUnits: 300, maxUtf8Bytes: 1200 }) !== model || canonicalStableJson(qualification.preparation.model, { maxDepth: 4, maxNodes: 10, maxStringCodeUnits: 300, maxUtf8Bytes: 1200 }) !== model) return null;
    } else if (method?.definition && (preparation || qualification?.preparation)) return null;
    return entry && qualification !== null && preparation !== null && id(entry.methodId) && digest(entry.contentDigest) && digest(entry.sourceDigest)
      && (entry.serviceContextDigest === undefined || digest(entry.serviceContextDigest))
      && (!qualification || qualification.methodContentDigest === entry.contentDigest && qualification.serviceContextDigest === (entry.serviceContextDigest ?? null))
      && (!preparation || preparation.methodContentDigest === entry.contentDigest && preparation.sourceDigest === entry.sourceDigest)
      && selected.some(method => method.methodId === entry.methodId && method.contentDigest === entry.contentDigest)
      ? { methodId: entry.methodId, contentDigest: entry.contentDigest, sourceDigest: entry.sourceDigest, ...(typeof entry.serviceContextDigest === 'string' ? { serviceContextDigest: entry.serviceContextDigest } : {}), ...(preparation ? { preparation: !storage && isIssuedGeneralImageMethodRegionPreparationSummary(entry.preparation) ? entry.preparation : preparation } : {}), ...(qualification ? { qualification: !storage && isIssuedGeneralImageMethodQualification(entry.qualification) ? entry.qualification : qualification } : {}) } : null;
  });
  if (entries.some(entry => entry === null)) return null;
  const parsed = entries as GeneralImageSelectedMethodEvidence[];
  return new Set(parsed.map(entry => `${entry.methodId}:${entry.contentDigest}`)).size === parsed.length ? parsed : null;
}

type SelectedVersions = readonly (Pick<GeneralImageMethodVersion, 'methodId' | 'contentDigest'> & Partial<Pick<GeneralImageMethodVersion, 'definition'>>)[];
export function parseGeneralImageSelectedMethodEvidence(value: unknown, selected: SelectedVersions, preparedReferenceCapability?: unknown): readonly GeneralImageSelectedMethodEvidence[] | null {
  return parseSelectedEvidence(value, selected, preparedReferenceCapability);
}
/** Storage evidence remains inert; this parser never recreates preparation or qualification issuance. */
export function parseStoredGeneralImageSelectedMethodEvidence(value: unknown, selected: SelectedVersions): readonly GeneralImageSelectedMethodEvidence[] | null {
  return parseSelectedEvidence(value, selected, undefined, true);
}
