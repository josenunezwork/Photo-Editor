import { isExactDataRecord } from '@/lib/automation/guards';
import {
  type CreativeCandidateProposalV1, type CreativeCandidateTemplateIdV1,
  type CreativeCritiqueJudgmentV1, type CreativeCritiqueReplyV1, type CreativeCritiqueRequestV1,
  type CreativePlanningImagePartV1, type CreativePlanningRequestV1, type CreativeTypedCandidateV1,
} from './creativeSessionTypes';
import { creativeCounterIsValidV1, creativeIdentifierIsValidV1, creativeTemperatureIsValidV1, parseCreativeSourceStampV1 } from './creativeSessionValidation';

const TEMPLATES: readonly CreativeCandidateTemplateIdV1[] = ['temperature-v1', 'exposure-v1', 'exposure-temperature-v1', 'light-balance-v1', 'warm-color', 'tonal-contrast', 'soft-detail'];
function keys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  return Object.keys(value).length === expected.length && expected.every((key) => Object.prototype.hasOwnProperty.call(value, key));
}
function integer(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
}
function text(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max && value.trim() === value
    && !/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f]/u.test(value);
}
function array(value: unknown, min: number, max: number): readonly unknown[] | null {
  if (!Array.isArray(value) || value.length < min || value.length > max || Object.getOwnPropertySymbols(value).length) return null;
  if (Object.keys(value).length !== value.length) return null;
  for (let i = 0; i < value.length; i++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(i));
    if (!descriptor || !('value' in descriptor) || !descriptor.enumerable) return null;
  }
  return value;
}
function nullableId(value: unknown): value is string | null { return value === null || creativeIdentifierIsValidV1(value); }

export function parseCreativeTypedCandidateV1(input: unknown): CreativeTypedCandidateV1 | null {
  try {
    if (!isExactDataRecord(input)) return null;
    switch (input.templateId) {
      case 'temperature-v1':
        return keys(input, ['templateId', 'temperaturePermille']) && creativeTemperatureIsValidV1(input.temperaturePermille)
          ? Object.freeze({ templateId: input.templateId, temperaturePermille: input.temperaturePermille }) : null;
      case 'exposure-v1':
        return keys(input, ['templateId', 'exposureMilliEv']) && integer(input.exposureMilliEv, -2000, 2000)
          ? Object.freeze({ templateId: input.templateId, exposureMilliEv: input.exposureMilliEv }) : null;
      case 'exposure-temperature-v1':
        return keys(input, ['templateId', 'exposureMilliEv', 'temperaturePermille']) && integer(input.exposureMilliEv, -2000, 2000) && creativeTemperatureIsValidV1(input.temperaturePermille)
          ? Object.freeze({ templateId: input.templateId, exposureMilliEv: input.exposureMilliEv, temperaturePermille: input.temperaturePermille }) : null;
      case 'light-balance-v1':
        return keys(input, ['templateId', 'balanceMillistops', 'liftMillistops']) && integer(input.balanceMillistops, -1000, 1000) && integer(input.liftMillistops, -1000, 1000)
          ? Object.freeze({ templateId: input.templateId, balanceMillistops: input.balanceMillistops, liftMillistops: input.liftMillistops }) : null;
      case 'warm-color': case 'tonal-contrast': case 'soft-detail':
        return keys(input, ['templateId']) ? Object.freeze({ templateId: input.templateId }) : null;
      default: return null;
    }
  } catch { return null; }
}

function images(input: unknown): readonly CreativePlanningImagePartV1[] | null {
  const entries = array(input, 1, 4);
  if (!entries) return null;
  const seen = new Set<string>();
  const output: CreativePlanningImagePartV1[] = [];
  for (const item of entries) {
    if (!isExactDataRecord(item) || !keys(item, ['partId', 'role', 'candidateId', 'digest', 'width', 'height'])) return null;
    const { partId, role, candidateId, digest, width, height } = item;
    if (!creativeIdentifierIsValidV1(partId) || seen.has(partId) || !creativeIdentifierIsValidV1(digest)
      || (typeof role !== 'string' || !['current', 'reference', 'candidate'].includes(role)) || !nullableId(candidateId)
      || !integer(width, 1, 24_000_000) || !integer(height, 1, 24_000_000) || width * height > 24_000_000
      || (role !== 'current' && candidateId === null)) return null;
    seen.add(partId);
    output.push(Object.freeze({ partId, role: role as CreativePlanningImagePartV1['role'], candidateId, digest, width, height }));
  }
  return Object.freeze(output);
}

export function parseCreativePlanningRequestV1(input: unknown): CreativePlanningRequestV1 | null {
  try {
    if (!isExactDataRecord(input) || !keys(input, ['version', 'mode', 'requestId', 'sessionId', 'source', 'referenceCandidateId', 'parentCandidateId', 'regionAcceptanceId', 'intentRevision', 'sequence', 'admissionDigest', 'goal', 'allowedTemplates', 'maxCandidates', 'scope', 'images'])) return null;
    const source = parseCreativeSourceStampV1(input.source), parts = images(input.images), rawTemplates = array(input.allowedTemplates, 1, TEMPLATES.length);
    const { mode, requestId, sessionId, referenceCandidateId, parentCandidateId, regionAcceptanceId, intentRevision, sequence, admissionDigest, goal, maxCandidates, scope } = input;
    if (input.version !== 'creative-planning-request-v1' || (mode !== 'initial' && mode !== 'correction')
      || !source || !parts || !rawTemplates || !creativeIdentifierIsValidV1(requestId) || !creativeIdentifierIsValidV1(sessionId)
      || !nullableId(referenceCandidateId) || !nullableId(parentCandidateId) || !nullableId(regionAcceptanceId)
      || !creativeCounterIsValidV1(intentRevision) || !creativeCounterIsValidV1(sequence) || !creativeIdentifierIsValidV1(admissionDigest)
      || !text(goal, 2000) || !integer(maxCandidates, 1, 3) || (scope !== 'whole-photo' && scope !== 'region' && scope !== 'both-regions')) return null;
    if (mode === 'initial' && (scope !== 'whole-photo' || referenceCandidateId !== null || parentCandidateId !== null || regionAcceptanceId !== null)) return null;
    if (mode === 'correction' && (referenceCandidateId === null || parentCandidateId === null)) return null;
    if (scope !== 'whole-photo' && regionAcceptanceId === null) return null;
    const allowedTemplates: CreativeCandidateTemplateIdV1[] = [];
    for (const template of rawTemplates) {
      if (typeof template !== 'string' || !TEMPLATES.includes(template as CreativeCandidateTemplateIdV1)
        || allowedTemplates.includes(template as CreativeCandidateTemplateIdV1) || (template === 'light-balance-v1' && scope !== 'both-regions')) return null;
      allowedTemplates.push(template as CreativeCandidateTemplateIdV1);
    }
    for (const part of parts) {
      if (part.role === 'reference' && part.candidateId !== referenceCandidateId) return null;
      if (part.role === 'candidate' && part.candidateId !== parentCandidateId) return null;
    }
    return Object.freeze({ version: 'creative-planning-request-v1', mode, requestId, sessionId, source, referenceCandidateId, parentCandidateId, regionAcceptanceId, intentRevision, sequence, admissionDigest, goal, allowedTemplates: Object.freeze(allowedTemplates), maxCandidates: maxCandidates as 1 | 2 | 3, scope, images: parts });
  } catch { return null; }
}

export function parseCreativeCandidateProposalV1(input: unknown, requestInput: CreativePlanningRequestV1): CreativeCandidateProposalV1 | null {
  try {
    const request = parseCreativePlanningRequestV1(requestInput);
    if (!request || !isExactDataRecord(input) || !keys(input, ['version', 'requestId', 'candidates'])
      || input.version !== 'creative-candidates-v1' || input.requestId !== request.requestId) return null;
    const entries = array(input.candidates, 1, request.maxCandidates);
    if (!entries) return null;
    const candidates: CreativeTypedCandidateV1[] = [], seen = new Set<string>();
    for (const entry of entries) {
      const candidate = parseCreativeTypedCandidateV1(entry);
      if (!candidate || !request.allowedTemplates.includes(candidate.templateId)) return null;
      const digest = JSON.stringify(candidate);
      if (seen.has(digest)) return null;
      seen.add(digest); candidates.push(candidate);
    }
    return Object.freeze({ version: 'creative-candidates-v1', requestId: request.requestId, candidates: Object.freeze(candidates) });
  } catch { return null; }
}

export function parseCreativeCritiqueRequestV1(input: unknown): CreativeCritiqueRequestV1 | null {
  try {
    if (!isExactDataRecord(input) || !keys(input, ['version', 'requestId', 'sessionId', 'source', 'referenceCandidateId', 'candidateId', 'intentRevision', 'sequence', 'admissionDigest', 'clauses', 'images'])) return null;
    const { requestId, sessionId, referenceCandidateId, candidateId, intentRevision, sequence, admissionDigest } = input;
    const source = parseCreativeSourceStampV1(input.source), parts = images(input.images), raw = array(input.clauses, 1, 4);
    if (input.version !== 'creative-critique-request-v1' || !source || !parts || !raw
      || !creativeIdentifierIsValidV1(requestId) || !creativeIdentifierIsValidV1(sessionId) || !creativeIdentifierIsValidV1(referenceCandidateId)
      || !creativeIdentifierIsValidV1(candidateId) || !creativeIdentifierIsValidV1(admissionDigest)
      || !creativeCounterIsValidV1(intentRevision) || !creativeCounterIsValidV1(sequence)) return null;
    const clauses: { readonly clauseId: string; readonly text: string }[] = [], seen = new Set<string>();
    for (const item of raw) {
      if (!isExactDataRecord(item) || !keys(item, ['clauseId', 'text']) || !creativeIdentifierIsValidV1(item.clauseId) || seen.has(item.clauseId) || !text(item.text, 500)) return null;
      seen.add(item.clauseId); clauses.push(Object.freeze({ clauseId: item.clauseId, text: item.text }));
    }
    if (!parts.some((p) => p.role === 'reference' && p.candidateId === referenceCandidateId) || !parts.some((p) => p.role === 'candidate' && p.candidateId === candidateId)) return null;
    if (parts.some((p) => p.role === 'reference' && p.candidateId !== referenceCandidateId || p.role === 'candidate' && p.candidateId !== candidateId)) return null;
    return Object.freeze({ version: 'creative-critique-request-v1', requestId, sessionId, source, referenceCandidateId, candidateId, intentRevision, sequence, admissionDigest, clauses: Object.freeze(clauses), images: parts });
  } catch { return null; }
}

export function parseCreativeCritiqueReplyV1(input: unknown, requestInput: CreativeCritiqueRequestV1): CreativeCritiqueReplyV1 | null {
  try {
    const request = parseCreativeCritiqueRequestV1(requestInput);
    if (!request || !isExactDataRecord(input) || !keys(input, ['version', 'requestId', 'judgments']) || input.version !== 'creative-critique-v1' || input.requestId !== request.requestId) return null;
    const entries = array(input.judgments, 1, 4);
    if (!entries) return null;
    const judgments: CreativeCritiqueJudgmentV1[] = [], seen = new Set<string>();
    for (const item of entries) {
      if (!isExactDataRecord(item) || !keys(item, ['clauseId', 'verdict', 'observation']) || !creativeIdentifierIsValidV1(item.clauseId)
        || seen.has(item.clauseId) || !request.clauses.some((c) => c.clauseId === item.clauseId) || !text(item.observation, 500)
        || (item.verdict !== 'supports' && item.verdict !== 'tradeoff' && item.verdict !== 'uncertain')) return null;
      seen.add(item.clauseId); judgments.push(Object.freeze({ clauseId: item.clauseId, verdict: item.verdict, observation: item.observation }));
    }
    return Object.freeze({ version: 'creative-critique-v1', requestId: request.requestId, judgments: Object.freeze(judgments) });
  } catch { return null; }
}
