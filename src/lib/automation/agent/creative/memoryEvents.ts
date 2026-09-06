import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { parseCreativeTypedCandidateV1 } from './creativeCandidateProposal';
import { creativeIdentifierIsValidV1 as validId, creativeCounterIsValidV1 as validCounter } from './creativeSessionValidation';
import type { CreativeMemoryEventV1, CreativeProjectExampleV1 } from './creativeSessionTypes';

function validDigest(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}

/** Strict synchronous projection for CC9's atomic store boundary. */
export function parseCreativeProjectExampleV1(value: unknown): CreativeProjectExampleV1 | null {
  const record = readExactDataRecord(value, { required: [
    'version', 'id', 'projectId', 'assignmentId', 'sourceDigest', 'sourceGeneration',
    'candidateId', 'treatment', 'previewDigest', 'createdAt',
  ] });
  if (!record || record.version !== 'creative-project-example-v1'
    || !validId(record.id) || !validId(record.projectId)
    || !(record.assignmentId === null || validId(record.assignmentId))
    || !validDigest(record.sourceDigest) || !validCounter(record.sourceGeneration)
    || !validId(record.candidateId) || !validDigest(record.previewDigest)
    || !validCounter(record.createdAt)) return null;
  const treatment = parseCreativeTypedCandidateV1(record.treatment);
  if (!treatment) return null;
  return Object.freeze({
    version: 'creative-project-example-v1', id: record.id, projectId: record.projectId,
    assignmentId: record.assignmentId, sourceDigest: record.sourceDigest,
    sourceGeneration: record.sourceGeneration, candidateId: record.candidateId,
    treatment, previewDigest: record.previewDigest, createdAt: record.createdAt,
  });
}

export function parseCreativeMemoryEventV1(value: unknown): CreativeMemoryEventV1 | null {
  const record = readExactDataRecord(value, { required: [
    'version', 'eventId', 'exampleId', 'settlementId', 'comparedProperty', 'verdict', 'sourceDigest', 'createdAt',
  ] });
  if (!record || record.version !== 'creative-memory-event-v1'
    || !validId(record.eventId) || !validId(record.exampleId) || !validId(record.settlementId)
    || record.comparedProperty !== 'temperature'
    || (record.verdict !== 'support' && record.verdict !== 'contradiction' && record.verdict !== 'revoked')
    || !validDigest(record.sourceDigest) || !validCounter(record.createdAt)) return null;
  return Object.freeze({
    version: 'creative-memory-event-v1', eventId: record.eventId, exampleId: record.exampleId,
    settlementId: record.settlementId, comparedProperty: record.comparedProperty,
    verdict: record.verdict, sourceDigest: record.sourceDigest, createdAt: record.createdAt,
  });
}

/** An existing settlement can be repeated or revoked, never silently retaught. */
export function transitionCreativeMemoryEventV1(
  previous: CreativeMemoryEventV1,
  next: CreativeMemoryEventV1,
): CreativeMemoryEventV1 | null {
  const before = parseCreativeMemoryEventV1(previous);
  const after = parseCreativeMemoryEventV1(next);
  if (!before || !after || before.eventId !== after.eventId
    || before.exampleId !== after.exampleId || before.settlementId !== after.settlementId
    || before.comparedProperty !== after.comparedProperty || before.sourceDigest !== after.sourceDigest
    || before.createdAt !== after.createdAt) return null;
  if (before.verdict === after.verdict) return before;
  return after.verdict === 'revoked' ? after : null;
}
