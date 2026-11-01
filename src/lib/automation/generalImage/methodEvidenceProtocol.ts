import { isIssuedGeneralImageMethodQualification, parseGeneralImageMethodQualification } from './methodQualification';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { GENERAL_IMAGE_METHOD_LIMITS, type GeneralImageMethodVersion, type GeneralImageSelectedMethodEvidence } from './methodTypes';

const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value);
const digest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

/** Structural admission binds local evidence to selected artifacts, not to a trusted source of evidence. */
export function parseGeneralImageSelectedMethodEvidence(value: unknown, selected: readonly Pick<GeneralImageMethodVersion, 'methodId' | 'contentDigest'>[]): readonly GeneralImageSelectedMethodEvidence[] | null {
  const values = readDenseDataArray(value, GENERAL_IMAGE_METHOD_LIMITS.methods);
  if (!values || selected.length > GENERAL_IMAGE_METHOD_LIMITS.methods) return null;
  const entries = values.map(value => {
    const entry = readExactDataRecord(value, { required: ['methodId', 'contentDigest', 'sourceDigest'], optional: ['serviceContextDigest', 'qualification'] });
    const qualification = entry?.qualification === undefined ? undefined : parseGeneralImageMethodQualification(entry.qualification);
    return entry && qualification !== null && id(entry.methodId) && digest(entry.contentDigest) && digest(entry.sourceDigest)
      && (entry.serviceContextDigest === undefined || digest(entry.serviceContextDigest))
      && (!qualification || qualification.methodContentDigest === entry.contentDigest && qualification.serviceContextDigest === (entry.serviceContextDigest ?? null))
      && selected.some(method => method.methodId === entry.methodId && method.contentDigest === entry.contentDigest)
      ? { methodId: entry.methodId, contentDigest: entry.contentDigest, sourceDigest: entry.sourceDigest, ...(typeof entry.serviceContextDigest === 'string' ? { serviceContextDigest: entry.serviceContextDigest } : {}), ...(qualification ? { qualification: isIssuedGeneralImageMethodQualification(entry.qualification) ? entry.qualification : qualification } : {}) } : null;
  });
  if (entries.some(entry => entry === null)) return null;
  const parsed = entries as GeneralImageSelectedMethodEvidence[];
  return new Set(parsed.map(entry => `${entry.methodId}:${entry.contentDigest}`)).size === parsed.length ? parsed : null;
}
