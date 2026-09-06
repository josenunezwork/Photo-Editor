import { expect, it } from 'vitest';
import { correctionCandidateFixture } from '@/lib/automation/agent/creative/creativeSessionTestFixtures';
import type { CreativeProjectExampleV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { createCreativePreferenceChoicesV1, CREATIVE_PREFERENCE_CHOICES_COPY as copy } from './creativePreferenceChoices';

function fixture() {
  const candidate = correctionCandidateFixture();
  const example: CreativeProjectExampleV1 = { version: 'creative-project-example-v1', id: 'example', projectId: 'project', assignmentId: null,
    sourceDigest: 'a'.repeat(64), sourceGeneration: 1, candidateId: 'saved-candidate', treatment: { templateId: 'temperature-v1', temperaturePermille: 180 }, previewDigest: 'b'.repeat(64), createdAt: 1 };
  return { example, assignmentId: 'live-ephemeral-assignment', candidate,
    outcome: { code: 'committed' as const, source: { ...candidate.identity.source, revision: candidate.identity.source.revision + 1 }, ownership: candidate.ownership, commandId: 'exact-kept-command' },
    sourceDigest: 'c'.repeat(64), createdAt: 100 };
}

it('offers explicit opposing choices with one exact command settlement and captured live Assignment binding', () => {
  const input = fixture();
  const result = createCreativePreferenceChoicesV1(input)!;
  expect(result.binding).toEqual({ projectId: 'project', assignmentId: 'live-ephemeral-assignment' });
  expect(result.settlementId).toBe(input.outcome.commandId);
  expect(result.choices.map((choice) => choice.label)).toEqual([copy.support, copy.contradiction]);
  expect(result.choices.map((choice) => choice.event.verdict)).toEqual(['support', 'contradiction']);
  for (const { event } of result.choices) expect(event).toMatchObject({ eventId: input.outcome.commandId, settlementId: input.outcome.commandId, exampleId: input.example.id, sourceDigest: input.sourceDigest, createdAt: input.createdAt });
  expect(createCreativePreferenceChoicesV1(input)).toEqual(result);
  expect(input.example.assignmentId).toBeNull();
});

it('refuses mismatched publication lineage and unsupported or malformed evidence', () => {
  const input = fixture();
  expect(createCreativePreferenceChoicesV1({ ...input, assignmentId: '' })).toBeNull();
  expect(createCreativePreferenceChoicesV1({ ...input, sourceDigest: 'not-a-digest' })).toBeNull();
  expect(createCreativePreferenceChoicesV1({ ...input, createdAt: -1 })).toBeNull();
  expect(createCreativePreferenceChoicesV1({ ...input, example: { ...input.example, treatment: { templateId: 'exposure-v1', exposureMilliEv: 100 } } })).toBeNull();
  expect(createCreativePreferenceChoicesV1({ ...input, outcome: { ...input.outcome, source: { ...input.outcome.source, documentId: 'foreign' } } })).toBeNull();
  expect(createCreativePreferenceChoicesV1({ ...input, outcome: { ...input.outcome, ownership: { ...input.outcome.ownership, semanticEditId: 'foreign' } } })).toBeNull();
  expect(createCreativePreferenceChoicesV1({ ...input, outcome: { ...input.outcome, ownership: { ...input.outcome.ownership, regionAcceptanceId: 'foreign' } } })).toBeNull();
});
