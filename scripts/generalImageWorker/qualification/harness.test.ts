import { describe, expect, it } from 'vitest';

import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { resolveRoutingPolicy } from '../providerRouting';
import { validateGeneralImageModelProposal } from '../modelContract';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';

import { GENERAL_IMAGE_COMPOUND_QUALIFICATION_FIXTURE, GENERAL_IMAGE_QUALIFICATION_FIXTURES, generalImageQualificationFixtureDigest } from './fixtures';
import { GENERAL_IMAGE_QUALIFICATION_MODEL_IDS, qualificationCritiqueProposal, createQualificationCanvasStub, expectedCompoundFixtureProgram, expectedFixtureProgram, fixtureReceipt, qualificationFixtureAssets, qualificationProviderResponse } from './harness';

describe('general image qualification harness helpers', () => {
  it('advertises every model family required by current provider routing without network access', async () => {
    const fetcher = (async () => new Response(JSON.stringify({ data: GENERAL_IMAGE_QUALIFICATION_MODEL_IDS.map(id => ({ id })) }))) as typeof fetch;
    const policy = await resolveRoutingPolicy(fetcher, 'fixture-key', new AbortController().signal);
    expect(policy.routine.model).toBe('gpt-6.1-terra');
    expect(policy.repair.model).toBe('gpt-6.1-sol');
    expect(policy.critic.model).toBe('gpt-6-luna');
    expect(policy['expert-critic'].model).toBe('gpt-6.1-sol');
  });

  it('admits request-bound mock comparisons while retaining an open compound requirement until the second step', () => {
    const requirements = [{ id: 'req-1', text: 'Place the artwork.' }, { id: 'req-2', text: 'Recolour its marked band.' }];
    const request: GeneralImageModelRequest = {
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'qualification-test', intentEpoch: 0, role: 'critic', routingPolicyId: 'a'.repeat(64), routing: { route: 'critic', reason: 'critic' }, maxModelCostMicros: 5_000_000, planAllowed: false, goal: 'Place and recolour the artwork.',
      assets: [], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: true, remainingExperiments: 8, remainingInspections: 0, observations: [], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0, requirements, step: 1,
    };
    const first = { kind: 'critique' as const, verdict: 'accept' as const, summary: 'Placement is complete; recolour remains.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: ['req-2'] };
    const proposal = qualificationCritiqueProposal(requirements, first);
    expect(proposal.sourceComparison.requirements.map(row => [row.requirementId, row.result])).toEqual([['req-1', 'met'], ['req-2', 'unmet']]);
    expect(validateGeneralImageModelProposal({ proposal }, request)).toEqual(first);
    const second = { ...first, summary: 'Both requirements are complete.', metRequirementIds: ['req-1', 'req-2'], unmetRequirementIds: [] };
    expect(validateGeneralImageModelProposal({ proposal: qualificationCritiqueProposal(requirements, second) }, { ...request, step: 2 })).toEqual(second);
    const revise = { ...first, verdict: 'revise' as const, summary: 'Use the frozen target bytes.', issues: ['A deterministic revision is required.'], metRequirementIds: [], unmetRequirementIds: ['req-1', 'req-2'] };
    expect(validateGeneralImageModelProposal({ proposal: qualificationCritiqueProposal(requirements, revise) }, request)).toEqual(revise);
    expect(() => validateGeneralImageModelProposal({ proposal }, { ...request, requirements: [{ id: 'replacement-id', text: 'A changed requirement.' }, requirements[1]!] })).toThrow();
    expect(() => qualificationCritiqueProposal(requirements, { ...first, unmetRequirementIds: [] })).toThrow();
    expect(() => qualificationCritiqueProposal(requirements, { ...first, unmetRequirementIds: ['req-1'] })).toThrow();
  });

  it('turns each frozen fixture into bounded admitted assets and an independent receipt', () => {
    for (const fixture of GENERAL_IMAGE_QUALIFICATION_FIXTURES) {
      expect(qualificationFixtureAssets(fixture).map(asset => asset.id)).toEqual(expect.arrayContaining(['source']));
      expect(expectedFixtureProgram(fixture)).toContain('def edit(images, context):');
      expect(fixtureReceipt(fixture, fixture.expected).oracle.passed).toBe(true);
    }
  });

  it('records bounded HTTP diagnostics without raw provider fields', () => {
    expect(qualificationProviderResponse(401, { error: { code: 'invalid_api_key', message: 'secret input', param: 'secret key' } })).toEqual({ status: 401, errorCode: 'invalid_api_key' });
    expect(qualificationProviderResponse(400, { error: { code: 'private-code-sentinel', message: 'private-message-sentinel' } })).toEqual({ status: 400, errorCode: 'other' });
    expect(qualificationProviderResponse(200, { output: 'private-output-sentinel' })).toEqual({ status: 200, errorCode: null });
  });

  it('records only one explicit publication under the fixed native-binding witness', async () => {
    const canvas = createQualificationCanvasStub(); const fixture = GENERAL_IMAGE_QUALIFICATION_FIXTURES[0];
    const pixels = qualificationFixtureAssets(fixture)[0]!;
    const binding = { documentId: 'qualification-document', revision: 1, generation: 1 };
    await expect(canvas.port.publish({ binding, pixels, name: 'candidate', form: 'replacement', signal: new AbortController().signal })).resolves.toMatchObject({ status: 'published' });
    await expect(canvas.port.publish({ binding, pixels, name: 'candidate', form: 'replacement', signal: new AbortController().signal })).resolves.toEqual({ status: 'invalid' });
  });

  it('keeps the six-fixture manifest frozen while exposing a separately digested two-step fixture', () => {
    const fixture = GENERAL_IMAGE_COMPOUND_QUALIFICATION_FIXTURE;
    expect(generalImageQualificationFixtureDigest()).toBe('9461464f08efc0bd44c285920d6794b33e27cf8b209f97c1f3a7f82acbc6b332');
    expect(fixture.digest).toBe('5f075d22d2d172a2f83692f9f725430f9dfd0b9b12c5de2e9c249822507be23a');
    expect(fixtureReceipt(fixture.stepOne, fixture.stepOne.expected).oracle.passed).toBe(true);
    expect(fixtureReceipt(fixture.stepTwo, fixture.stepTwo.expected).oracle.passed).toBe(true);
  });

  it('constructs compound programs from admitted source, reference, and mask data rather than frozen output bytes', () => {
    const fixture = GENERAL_IMAGE_COMPOUND_QUALIFICATION_FIXTURE;
    const first = expectedCompoundFixtureProgram(fixture, 1);
    const second = expectedCompoundFixtureProgram(fixture, 2);
    expect(first).toContain('images["source"].copy()');
    expect(first).toContain('images["reference"]');
    expect(second).toContain('images["source"].copy()');
    expect(second).toContain('images["mask"][:, :, 3] > 0');
    expect(second).toContain('selected = mask & (ys < 6)');
    expect(`${first}\n${second}`).not.toContain('np.array([');
    expect(`${first}\n${second}`).not.toContain(fixture.stepOne.expected.rgba.slice(0, 8).join(','));
  });

  it('captures the first composite after an opaque overlay and permits the next source revision once', async () => {
    const fixture = GENERAL_IMAGE_COMPOUND_QUALIFICATION_FIXTURE;
    const assets = qualificationFixtureAssets(fixture.stepOne);
    const canvas = createQualificationCanvasStub(assets.find(asset => asset.role === 'source')!);
    const first = await canvas.port.publish({ binding: { documentId: 'qualification-document', revision: 1, generation: 1 }, pixels: encodeGeneralImagePixels(fixture.stepOne.expected.width, fixture.stepOne.expected.height, fixture.stepOne.expected.rgba)!, name: 'opaque', form: 'overlay', signal: new AbortController().signal });
    expect(first).toMatchObject({ status: 'published', form: 'overlay', sourceKey: 'qualification-source-2' });
    const captured = await canvas.port.capture(new AbortController().signal);
    expect(captured).toMatchObject({ binding: { revision: 2 }, sourceKey: 'qualification-source-2' });
    expect(decodeGeneralImagePixels(captured!.asset)).toEqual(fixture.stepOne.expected.rgba);
    const second = await canvas.port.publish({ binding: captured!.binding, pixels: encodeGeneralImagePixels(fixture.stepTwo.expected.width, fixture.stepTwo.expected.height, fixture.stepTwo.expected.rgba)!, name: 'alpha', form: 'replacement', signal: new AbortController().signal });
    expect(second).toMatchObject({ status: 'published', form: 'replacement', sourceKey: 'qualification-source-3' });
    const afterMixedKeeps = await canvas.port.capture(new AbortController().signal);
    expect(afterMixedKeeps).toMatchObject({ binding: { revision: 3 }, sourceKey: 'qualification-source-3' });
    expect(decodeGeneralImagePixels(afterMixedKeeps!.asset)).toEqual(fixture.stepTwo.expected.rgba);
    await expect(canvas.port.publish({ binding: captured!.binding, pixels: assets[0]!, name: 'duplicate', form: 'replacement', signal: new AbortController().signal })).resolves.toEqual({ status: 'invalid' });
  });
});
