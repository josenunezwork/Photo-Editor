import { describe, expect, it } from 'vitest';
import { AGENT_EDIT_CRITIC_CODES_V1 } from '@/lib/automation/agent/agentEditCritic';
import { AGENT_IMAGE_INSPECTION_V1, type AgentImageInspectionV1 } from '@/lib/automation/agent/agentImageInspection';
import type { CreativeCritiqueRequestV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { evaluateCreativePlannerCritiqueV1 } from './creativePlannerCritique';

const request: CreativeCritiqueRequestV1 = { version: 'creative-critique-request-v1', requestId: 'review-1', sessionId: 'session-1', source: { documentId: 'doc-1', revision: 0, generation: 1, resourceGeneration: 1, snapshotId: 'source-1' }, referenceCandidateId: 'reference-1', candidateId: 'candidate-1', intentRevision: 1, sequence: 1, admissionDigest: 'admission-1', clauses: [{ clauseId: 'food', text: 'Natural food colors' }], images: [{ partId: 'before', role: 'reference', candidateId: 'reference-1', digest: 'before-digest', width: 100, height: 100 }, { partId: 'after', role: 'candidate', candidateId: 'candidate-1', digest: 'after-digest', width: 100, height: 100 }] };
const reply = { version: 'creative-critique-v1', requestId: 'review-1', judgments: [{ clauseId: 'food', verdict: 'tradeoff', observation: 'The plate may now feel too warm' }] };

describe('comparative evidence channels', () => {
  it('never promotes a model observation into measured evidence', async () => {
    const report = await evaluateCreativePlannerCritiqueV1(request, reply, null, null, null, () => true);
    expect(report.judgmentStatus).toBe('advisory');
    expect(report.goalJudgments).toEqual(reply.judgments);
    expect(report.measurements.findings).toEqual([]);
    expect(report.measurements.unverifiable).toEqual(AGENT_EDIT_CRITIC_CODES_V1);
  });
  it('keeps measured evidence separate when the advisory response is invalid', async () => {
    expect(await evaluateCreativePlannerCritiqueV1(request, { ...reply, score: 100 }, null, null, null, () => true)).toMatchObject({ judgmentStatus: 'unavailable', goalJudgments: [] });
  });
  it('retires both evidence channels when the live candidate witness is stale', async () => {
    const report = await evaluateCreativePlannerCritiqueV1(request, reply, null, null, null, () => false);
    expect(report).toMatchObject({ judgmentStatus: 'unavailable', goalJudgments: [] });
    expect(report.measurements.unverifiable).toEqual(AGENT_EDIT_CRITIC_CODES_V1);
  });
  it('reports measured clipping independently from an optimistic model judgment', async () => {
    const before: AgentImageInspectionV1 = { version: AGENT_IMAGE_INSPECTION_V1, scope: 'document', sampleCount: 64, metrics: { clipping: { highlights: 0, shadows: 0 } }, digest: 'a'.repeat(64) };
    const after: AgentImageInspectionV1 = { ...before, metrics: { clipping: { highlights: 300, shadows: 0 } }, digest: 'b'.repeat(64) };
    const optimistic = { ...reply, judgments: [{ ...reply.judgments[0], verdict: 'supports' }] };
    const report = await evaluateCreativePlannerCritiqueV1(request, optimistic, before, after, null, () => true);
    expect(report.measurements.findings).toContainEqual({ code: 'highlight-clipping-introduced', severity: 'caution', magnitudeBp: 300 });
    expect(report.goalJudgments[0]?.verdict).toBe('supports');
  });
});
