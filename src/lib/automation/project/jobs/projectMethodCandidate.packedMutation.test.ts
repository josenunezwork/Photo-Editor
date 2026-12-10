import { describe, expect, it } from 'vitest';
import { createMethodCandidateRecord, validateMethodCandidate } from './projectMethodCandidate';
import { projectMethodTargetHead } from './projectMethodPlan';
import { prepareProjectMethodItem } from './projectMethodPrepareItem';
import { methodJobTestSetup } from './projectMethodTestFixtures';
import { projectMethodSource } from './projectMethodTypes';

describe('a candidate record is checked against its current bytes', () => {
  it('a pixel flipped after the record was created is refused', async () => {
    const s = await methodJobTestSetup();
    const plan = s.submission.plan;
    const target = plan.projectMethod!.targets[0]!;
    const prepared = await prepareProjectMethodItem({ source: s.sources[0]!, expected: projectMethodSource(target),
      definition: s.version.definition, parameters: s.proof.parameters, markSet: null, assertActive: () => undefined,
      reviewDraft: plan.projectMethod!.reviewDrafts });
    if (prepared.kind !== 'passed') throw new Error('Expected a candidate.');
    const head = projectMethodTargetHead(target);
    const record = await createMethodCandidateRecord('method-job', 0, structuredClone(prepared.result), undefined, head, true);
    expect(await validateMethodCandidate(plan, record)).toBe(true);
    record.candidate.source.rgba[0] ^= 1;
    expect(await validateMethodCandidate(plan, record)).toBe(false);
  });
});
