import { describe, expect, it } from 'vitest';
import type { GeneralImageCollectionRepairModelRequest } from '@/lib/automation/generalImage/collection/collectionRepairTypes';
import { collectionRepairUsageOverage, prepareGeneralImageCollectionRepairModelContract, validateGeneralImageCollectionRepairModelDecision } from './collectionRepairModelContract';

function repairRequest(): GeneralImageCollectionRepairModelRequest {
  const preview = { assetId: 'source', role: 'source' as const, dataUrl: 'data:image/png;base64,AAAA', width: 1, height: 1 };
  return { taskId: 'task', intentEpoch: 0, routingPolicyId: 'a'.repeat(64), model: 'model', modelCeilingMicros: 210000, goal: 'Brighten the chair', visualRequirements: [{ id: 'r1', text: 'Brighten the chair' }], method: { name: 'Light', purpose: 'Brighten', appliesWhen: 'Dark chair', excludes: '' }, parameters: [{ name: 'amount', min: 0, max: 1, current: 0.2 }, { name: 'radius', min: 1, max: 10, current: 3 }], negative: { verdict: 'revise', summary: 'Still dark', issues: ['Chair remains dark'] }, previews: { source: preview, rejectedResult: { ...preview, assetId: 'candidate', role: 'candidate' } } };
}
describe('closed numeric collection repair model contract', () => {
  it('projects only permitted metadata and current previews', () => {
    const request = repairRequest();
    const contract = prepareGeneralImageCollectionRepairModelContract({ ...request, program: 'secret', journal: ['secret'], method: { ...request.method, artifact: 'secret', learning: 'secret' }, negative: { ...request.negative, rawError: 'secret' } } as GeneralImageCollectionRepairModelRequest);
    expect(contract.metadata).not.toContain('secret');
    expect(contract.metadata).not.toContain(request.taskId);
    expect(contract.previews).toHaveLength(2);
  });
  it('refuses invalid finite definitions and accepts only changed policy-ordered numeric subsets', () => {
    const request = repairRequest();
    expect(() => prepareGeneralImageCollectionRepairModelContract({ ...request, parameters: [{ name: 'amount', min: 0, max: Infinity, current: 0.2 }] })).toThrow();
    const proposal = { kind: 'adjust', changes: [{ name: 'amount', value: 0.5 }], reason: null };
    expect(validateGeneralImageCollectionRepairModelDecision(proposal, request)).toEqual(proposal);
    for (const changes of [[{ name: 'amount', value: 0.2 }], [{ name: 'amount', value: 2 }], [{ name: 'other', value: 0.5 }], [{ name: 'radius', value: 4 }, { name: 'amount', value: 0.5 }], [{ name: 'amount', value: NaN }]]) expect(validateGeneralImageCollectionRepairModelDecision({ ...proposal, changes }, request)).toBeNull();
    expect(validateGeneralImageCollectionRepairModelDecision({ kind: 'decline', changes: [], reason: 'no-useful-adjustment' }, request)?.kind).toBe('decline');
    expect(validateGeneralImageCollectionRepairModelDecision({ ...proposal, tools: [] }, request)).toBeNull();
  });
  it('accounts known overages without truncating token counts', () => {
    const usage = collectionRepairUsageOverage({ input_tokens: 100000, output_tokens: 10000 }, 'openai', (input, output) => input * 2.5 + output * 5);
    expect(usage).toMatchObject({ inputTokens: 100000, outputTokens: 10000, estimatedCostMicros: 300000 });
    expect(collectionRepairUsageOverage({ serviceTier: 'standard', promptTokenCount: 100000, candidatesTokenCount: 10000, thoughtsTokenCount: 1000, totalTokenCount: 111000 }, 'gemini', (input, output) => input * 0.75 + output * 3.75)).toMatchObject({ estimatedCostMicros: 116250 });
  });
  it('accounts Gemini usage that omits thinking only when the total proves it was zero', () => {
    const truck = { promptTokenCount: 5836, candidatesTokenCount: 54, totalTokenCount: 5890, promptTokensDetails: [{ modality: 'TEXT', tokenCount: 436 }, { modality: 'IMAGE', tokenCount: 5400 }], serviceTier: 'standard' };
    const price = (input: number, output: number) => input * 0.75 + output * 3.75;
    expect(collectionRepairUsageOverage(truck, 'gemini', price)).toEqual({ inputTokens: 5836, outputTokens: 54, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: Math.ceil(5836 * 0.75 + 54 * 3.75) });
    expect(collectionRepairUsageOverage({ ...truck, totalTokenCount: 5891 }, 'gemini', price)).toBeNull();
    expect(collectionRepairUsageOverage({ ...truck, thoughtsTokenCount: null }, 'gemini', price)).toBeNull();
    expect(collectionRepairUsageOverage({ ...truck, unknownCount: 1 }, 'gemini', price)).toBeNull();
  });
});
