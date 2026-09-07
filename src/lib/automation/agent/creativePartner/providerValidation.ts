import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { readExactDataRecord } from '@/lib/automation/core/index';
import { CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1, parseCreativeAssignmentAttemptV1, parseCreativeAssignmentSourceV1, parseProjectContextManifestV1 } from './assignmentValidation';
import { CREATIVE_PARTNER_PROVIDER_LIMITS_V1 as LIMITS, type CreativePartnerProviderRequestV1, type CreativePartnerSharingScopeV1 } from './providerTypes';

export const canonicalCreativePartnerProviderV1 = (value: unknown): string => canonicalStableJson(value, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1);
const id = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(value);
const digest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const text = (value: unknown, maximum = 2000): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= maximum && !/[\p{Cc}\p{Cf}]/u.test(value.replace(/[\n\t]/g, ''));
const integer = (value: unknown, max: number): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= max;
const strings = (value: unknown, check: (value: unknown) => boolean, maximum: number): value is string[] => Array.isArray(value) && value.length <= maximum && value.every(item => check(item)) && new Set(value).size === value.length;
const operations = (value: unknown): boolean => strings(value, item => typeof item === 'string' && ['exposure', 'temperature', 'brightness-contrast', 'vibrance', 'clarity', 'gaussian-blur', 'sharpen'].includes(item), 7) && value.length > 0;
const context = (value: unknown): boolean => value === null || parseProjectContextManifestV1(value) !== null;
function freeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') { for (const child of Object.values(value)) freeze(child); Object.freeze(value); }
  return value;
}
function parsed<T>(value: unknown, check: (value: unknown) => boolean): T | null {
  try {
    const copy: unknown = JSON.parse(canonicalCreativePartnerProviderV1(value));
    return check(copy) ? freeze(copy as T) : null;
  } catch { return null; }
}
const recipient = (row: Record<string, unknown>) => (row.provider === 'openai' || row.provider === 'gemini') && text(row.model, 128);
export function parseCreativePartnerSharingScopeV1(input: unknown): CreativePartnerSharingScopeV1 | null {
  return parsed(input, value => {
    const row = readExactDataRecord(value, { required: ['version', 'agreementId', 'assignmentId', 'sessionId', 'provider', 'model', 'sources', 'referenceDigests', 'allowDerived', 'selectedText', 'context', 'operations', 'maxImageBytes', 'maxImageEdge'] });
    return !!row && row.version === 'creative-partner-sharing-scope-v1' && id(row.agreementId) && id(row.assignmentId) && id(row.sessionId) && recipient(row)
      && Array.isArray(row.sources) && row.sources.length >= 1 && row.sources.length <= 3 && row.sources.every(source => parseCreativeAssignmentSourceV1(source) !== null)
      && new Set(row.sources.map(source => canonicalCreativePartnerProviderV1(source))).size === row.sources.length
      && strings(row.referenceDigests, digest, 3) && typeof row.allowDerived === 'boolean'
      && strings(row.selectedText, text, 16) && row.selectedText.length >= 1 && context(row.context) && operations(row.operations)
      && integer(row.maxImageBytes, LIMITS.imageBytes) && integer(row.maxImageEdge, LIMITS.imageEdge);
  });
}
export function parseCreativePartnerProviderRequestV1(input: unknown): CreativePartnerProviderRequestV1 | null {
  return parsed(input, value => {
    const row = readExactDataRecord(value, { required: ['version', 'requestId', 'purpose', 'attempt', 'provider', 'model', 'scope', 'graphDigest', 'frameId', 'context', 'text', 'clauses', 'operations', 'images'] });
    if (!row || row.version !== 'creative-partner-provider-request-v1' || !id(row.requestId) || !recipient(row)
      || !['proposal', 'review', 'revision'].includes(String(row.purpose)) || !parseCreativeAssignmentAttemptV1(row.attempt)
      || !digest(row.graphDigest) || !(row.frameId === null || id(row.frameId)) || !context(row.context) || !text(row.text)
      || !operations(row.operations) || !Array.isArray(row.clauses) || row.clauses.length < 1 || row.clauses.length > 8
      || !Array.isArray(row.images) || row.images.length < 1 || row.images.length > 2) return false;
    const scope = readExactDataRecord(row.scope, { required: ['kind'], optional: ['regionId'] });
    if (!scope || !(scope.kind === 'whole-photo' && !Object.prototype.hasOwnProperty.call(scope, 'regionId') || scope.kind === 'region' && id(scope.regionId))) return false;
    const clauseIds = new Set<string>();
    for (const clause of row.clauses) {
      const entry = readExactDataRecord(clause, { required: ['clauseId', 'text'] });
      if (!entry || !id(entry.clauseId) || !text(entry.text) || clauseIds.has(entry.clauseId)) return false;
      clauseIds.add(entry.clauseId);
    }
    const partIds = new Set<string>();
    for (const image of row.images) {
      const part = readExactDataRecord(image, { required: ['partId', 'role', 'source', 'branchId', 'frameId', 'digest', 'width', 'height', 'bytes'] });
      if (!part || !id(part.partId) || partIds.has(part.partId) || !['original', 'reference', 'derived'].includes(String(part.role))
        || !parseCreativeAssignmentSourceV1(part.source) || !digest(part.digest) || !integer(part.width, LIMITS.imageEdge)
        || !integer(part.height, LIMITS.imageEdge) || !integer(part.bytes, LIMITS.imageBytes)
        || !(part.branchId === null || id(part.branchId)) || !(part.frameId === null || id(part.frameId))
        || (part.role === 'derived' && (part.branchId === null || part.frameId === null))) return false;
      partIds.add(part.partId);
    }
    const request = row as unknown as CreativePartnerProviderRequestV1;
    return request.purpose !== 'review' || request.frameId !== null && request.images.length === 2
      && request.images[0]?.role === 'reference' && request.images[1]?.role === 'derived'
      && request.images[1]?.frameId === request.frameId;
  });
}
