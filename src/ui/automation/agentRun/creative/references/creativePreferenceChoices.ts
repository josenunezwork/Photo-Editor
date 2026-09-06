import type { CreativeCandidateRecordV1, CreativeMemoryEventV1, CreativeProjectExampleV1, CreativePublicationOutcomeV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { parseCreativeMemoryEventV1, parseCreativeProjectExampleV1 } from '@/lib/automation/agent/creative/memoryEvents';
import { creativeIdentifierIsValidV1 } from '@/lib/automation/agent/creative/creativeSessionValidation';
import { getCreativeCandidateTemperaturePermilleV1 } from '@/lib/automation/agent/creative/instrumentCorrectionMappingV1';

export const CREATIVE_PREFERENCE_CHOICES_COPY = Object.freeze({
  support: 'Prefer This Temperature',
  contradiction: 'Prefer Different Temperature',
});

/**
 * Presentation derivation, not a witness parser. The private canvas host must
 * supply the actually inspected owned example and its actual kept candidate /
 * command outcome while that command remains applied. Nothing here creates an
 * Assignment, observes history, writes memory, or makes a preview executable.
 */
export function createCreativePreferenceChoicesV1(input: {
  readonly example: CreativeProjectExampleV1;
  readonly assignmentId: string;
  readonly candidate: CreativeCandidateRecordV1;
  readonly outcome: Extract<CreativePublicationOutcomeV1, { code: 'committed' }>;
  readonly sourceDigest: string;
  readonly createdAt: number;
}) {
  const example = parseCreativeProjectExampleV1(input.example);
  const { candidate, outcome } = input;
  if (!example || !creativeIdentifierIsValidV1(input.assignmentId)
    || !creativeIdentifierIsValidV1(outcome.commandId)
    || (example.treatment.templateId !== 'temperature-v1' && example.treatment.templateId !== 'exposure-temperature-v1')
    || getCreativeCandidateTemperaturePermilleV1(candidate) === null
    || outcome.source.documentId !== candidate.identity.source.documentId
    || outcome.ownership.semanticEditId !== candidate.ownership.semanticEditId
    || outcome.ownership.referenceCandidateId !== candidate.identity.referenceCandidateId
    || outcome.ownership.operation !== candidate.ownership.operation
    || outcome.ownership.regionAcceptanceId !== candidate.ownership.regionAcceptanceId) return null;
  const event = (verdict: CreativeMemoryEventV1['verdict']) => parseCreativeMemoryEventV1({
    version: 'creative-memory-event-v1', eventId: outcome.commandId,
    exampleId: example.id, settlementId: outcome.commandId,
    comparedProperty: 'temperature', verdict,
    sourceDigest: input.sourceDigest, createdAt: input.createdAt,
  });
  const support = event('support');
  const contradiction = event('contradiction');
  if (!support || !contradiction) return null;
  return Object.freeze({
    choices: Object.freeze([
      Object.freeze({ label: CREATIVE_PREFERENCE_CHOICES_COPY.support, event: support }),
      Object.freeze({ label: CREATIVE_PREFERENCE_CHOICES_COPY.contradiction, event: contradiction }),
    ]),
    binding: Object.freeze({ projectId: example.projectId, assignmentId: input.assignmentId }),
    settlementId: outcome.commandId,
    keptCandidateId: candidate.identity.candidateId,
  });
}
