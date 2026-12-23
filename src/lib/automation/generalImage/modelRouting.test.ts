import { GENERAL_IMAGE_PROTOCOL } from './types';
import { describe, expect, it } from 'vitest';
import { isRepairableGeneralImageModelTurnFailure } from './errors';
import { generalImageRouteAdapterRevision, generalImageRouteProvider, isModelUsageWithinPolicy, parseGeneralImageModelReceipt, parseGeneralImageModelRoutingPolicy, parseGeneralImageRouting, receiptMatchesRouteProvider } from './modelRouting';
import { parseGeneralImageWorkerStatus, parseGeneralImageModelTurnResult } from './protocol';

const policy = { policyId: 'a'.repeat(64), plannerProvider: 'openai' as const, plannerAdapterRevision: 'openai-responses-v1' as const, routine: { model: 'gpt-6-luna', maxCostMicrosPerCall: 21000 }, repair: { model: 'gpt-6.1-terra', maxCostMicrosPerCall: 210000 }, critic: { model: 'critic', maxCostMicrosPerCall: 21000 }, 'expert-critic': { model: 'expert', maxCostMicrosPerCall: 210000 }, maxRepairCallsPerTask: 8, maxConcurrentModelCalls: 4, maxInputTokens: 64000, maxOutputTokens: 8192 };
const receipt = { taskId: 'task-1', intentEpoch: 0, policyId: policy.policyId, route: 'repair', model: 'gpt-6.1-terra', reservedMicros: 41210, usage: { inputTokens: 100, outputTokens: 20, cachedInputTokens: 10, cacheWriteTokens: 80, estimatedCostMicros: 350 } };

describe('model routing wire contracts', () => {
  it('admits only typed reasons consistent with the selected route', () => {
    expect(parseGeneralImageRouting({ route: 'routine', reason: 'routine' })).toEqual({ route: 'routine', reason: 'routine' });
    expect(parseGeneralImageRouting({ route: 'repair', reason: 'candidate-revision' })).toEqual({ route: 'repair', reason: 'candidate-revision' });
    expect(parseGeneralImageRouting({ route: 'critic', reason: 'critic' })).toEqual({ route: 'critic', reason: 'critic' });
    expect(parseGeneralImageRouting({ route: 'expert-critic', reason: 'uncertain-review' })).toEqual({ route: 'expert-critic', reason: 'uncertain-review' });
    expect(parseGeneralImageRouting({ route: 'expert-critic', reason: 'candidate-revision' })).toBeNull();
    expect(parseGeneralImageRouting({ route: 'routine', reason: 'no-progress' })).toBeNull();
    expect(parseGeneralImageRouting({ route: 'repair', reason: 'routine' })).toBeNull();
    expect(parseGeneralImageRouting({ route: 'repair', reason: { toString: null } })).toBeNull();
    expect(parseGeneralImageRouting({ route: 'repair', reason: 'execution-failure', model: 'other' })).toBeNull();
  });
  it('admits direct generative review only on the existing expert critic route', () => {
    expect(parseGeneralImageRouting({ route: 'expert-critic', reason: 'generative-review' })).toEqual({ route: 'expert-critic', reason: 'generative-review' });
    for (const route of ['routine', 'repair', 'critic']) expect(parseGeneralImageRouting({ route, reason: 'generative-review' })).toBeNull();
    expect(parseGeneralImageRouting({ route: 'expert-critic', reason: 'generative-review', model: 'model-choice' })).toBeNull();
  });
  it('requires a bounded, complete fixed policy', () => {
    expect(parseGeneralImageModelRoutingPolicy(policy)).toEqual(policy);
    expect(parseGeneralImageModelRoutingPolicy({ ...policy, maxConcurrentModelCalls: 9 })).toBeNull();
    expect(parseGeneralImageModelRoutingPolicy({ ...policy, maxInputTokens: 64001 })).toBeNull();
    expect(parseGeneralImageModelRoutingPolicy({ ...policy, policyId: 'arbitrary' })).toBeNull();
    expect(parseGeneralImageModelRoutingPolicy({ ...policy, repair: { ...policy.repair, extra: true } })).toBeNull();
  });
  it('rejects missing recipients and unreviewed or mismatched adapter revisions', () => {
    const { plannerProvider: _provider, ...missing } = policy;
    expect(parseGeneralImageModelRoutingPolicy(missing)).toBeNull();
    expect(parseGeneralImageModelRoutingPolicy({ ...policy, plannerProvider: 'other' })).toBeNull();
    expect(parseGeneralImageModelRoutingPolicy({ ...policy, plannerAdapterRevision: 'openai-responses-v2' })).toBeNull();
    expect(parseGeneralImageModelRoutingPolicy({ ...policy, plannerProvider: 'gemini' })).toBeNull();
    const status = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: policy.routine.model, providerReady: true, modelRouting: policy, imageService: null };
    expect(parseGeneralImageWorkerStatus(status)?.provider).toBe('openai');
    expect(parseGeneralImageWorkerStatus({ ...status, provider: 'gemini' })).toBeNull();
  });
  it('admits only the matched Codex CLI adapter pair', () => {
    const codex = { ...policy, plannerProvider: 'codex-cli', plannerAdapterRevision: 'codex-cli-exec-json-v1' };
    expect(parseGeneralImageModelRoutingPolicy(codex)).toEqual(codex);
    expect(parseGeneralImageModelRoutingPolicy({ ...codex, plannerAdapterRevision: 'claude-cli-stream-json-v1' })).toBeNull();
    expect(parseGeneralImageModelRoutingPolicy({ ...codex, plannerProvider: 'claude-cli' })).toBeNull();
  });
  it('admits only the matched Antigravity CLI adapter pair and real subscription token bounds while keeping metered caps strict', () => {
    const agy = { ...policy, plannerProvider: 'agy-cli' as const, plannerAdapterRevision: 'agy-cli-acp-v1' as const, maxInputTokens: 1_048_576, maxOutputTokens: 65_536 };
    expect(parseGeneralImageModelRoutingPolicy(agy)).toEqual(agy);
    expect(parseGeneralImageModelRoutingPolicy({ ...agy, plannerAdapterRevision: 'codex-cli-exec-json-v1' })).toBeNull();
    expect(parseGeneralImageModelRoutingPolicy({ ...agy, plannerProvider: 'codex-cli' })).toBeNull();
    // Metered providers keep strict 64,000 / 8,192 caps on policies, receipts, and usage admission.
    expect(parseGeneralImageModelRoutingPolicy({ ...policy, maxInputTokens: 64_001 })).toBeNull();
    expect(parseGeneralImageModelRoutingPolicy({ ...policy, maxOutputTokens: 8_193 })).toBeNull();
    expect(parseGeneralImageModelReceipt({ ...receipt, usage: { ...receipt.usage, inputTokens: 64_001, estimatedCostMicros: 350 } })).toBeNull();
    expect(parseGeneralImageModelReceipt({ ...receipt, usage: { ...receipt.usage, outputTokens: 8_193, estimatedCostMicros: 350 } })).toBeNull();
    expect(isModelUsageWithinPolicy({ inputTokens: 64_001, outputTokens: 20, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 0 }, policy)).toBe(false);
    // Subscription ($0) receipts admit real counts for long turns without refusing them, while preserving cache invariants.
    const longSubscriptionUsage = { inputTokens: 145_000, outputTokens: 24_500, cachedInputTokens: 62_000, cacheWriteTokens: 0, estimatedCostMicros: 0 };
    const longSubscriptionReceipt = { ...receipt, reservedMicros: 1000, usage: longSubscriptionUsage };
    expect(parseGeneralImageModelReceipt(longSubscriptionReceipt)).toEqual(longSubscriptionReceipt);
    expect(isModelUsageWithinPolicy(longSubscriptionUsage, agy)).toBe(true);
    expect(isModelUsageWithinPolicy({ inputTokens: 1_200_000, outputTokens: 90_000, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 0 }, agy)).toBe(true);
    expect(parseGeneralImageModelReceipt({ ...longSubscriptionReceipt, usage: { ...longSubscriptionUsage, cachedInputTokens: 145_001 } })).toBeNull();
  });
  it('admits per-route provider and adapter pairs for hybrid planner/critic policies and validates receipts per route provider', () => {
    const hybrid = {
      policyId: 'b'.repeat(64),
      plannerProvider: 'codex-cli' as const,
      plannerAdapterRevision: 'codex-cli-exec-json-v1' as const,
      routine: { model: 'gpt-6.2-sol', maxCostMicrosPerCall: 1000, provider: 'codex-cli' as const, adapterRevision: 'codex-cli-exec-json-v1' as const },
      repair: { model: 'gpt-6.2-sol', maxCostMicrosPerCall: 1000, provider: 'codex-cli' as const, adapterRevision: 'codex-cli-exec-json-v1' as const },
      critic: { model: 'gemini-4-carbon-low', maxCostMicrosPerCall: 1000, provider: 'agy-cli' as const, adapterRevision: 'agy-cli-acp-v1' as const },
      'expert-critic': { model: 'gemini-4-carbon-medium', maxCostMicrosPerCall: 1000, provider: 'agy-cli' as const, adapterRevision: 'agy-cli-acp-v1' as const },
      maxRepairCallsPerTask: 24,
      maxConcurrentModelCalls: 2,
      maxInputTokens: 1_048_576,
      maxOutputTokens: 65_536,
    };
    const parsed = parseGeneralImageModelRoutingPolicy(hybrid);
    expect(parsed).toEqual(hybrid);
    expect(generalImageRouteProvider(parsed!, 'routine')).toBe('codex-cli');
    expect(generalImageRouteProvider(parsed!, 'repair')).toBe('codex-cli');
    expect(generalImageRouteProvider(parsed!, 'critic')).toBe('agy-cli');
    expect(generalImageRouteProvider(parsed!, 'expert-critic')).toBe('agy-cli');
    expect(generalImageRouteAdapterRevision(parsed!, 'critic')).toBe('agy-cli-acp-v1');

    // Reject partial or mismatched per-route provider/adapter pairs.
    expect(parseGeneralImageModelRoutingPolicy({ ...hybrid, critic: { model: 'gemini-4-carbon-low', maxCostMicrosPerCall: 1000, provider: 'agy-cli' } })).toBeNull();
    expect(parseGeneralImageModelRoutingPolicy({ ...hybrid, critic: { model: 'gemini-4-carbon-low', maxCostMicrosPerCall: 1000, provider: 'agy-cli', adapterRevision: 'codex-cli-exec-json-v1' } })).toBeNull();
    expect(parseGeneralImageModelRoutingPolicy({ ...hybrid, routine: { ...hybrid.routine, provider: 'agy-cli', adapterRevision: 'agy-cli-acp-v1' } })).toBeNull();

    // Hybrid metered + subscription policy keeps metered token caps on policy and metered routes while admitting $0 long subscription critic turns.
    const meteredPlannerHybrid = {
      policyId: 'c'.repeat(64),
      plannerProvider: 'openai' as const,
      plannerAdapterRevision: 'openai-responses-v1' as const,
      routine: { model: 'gpt-6.2-sol', maxCostMicrosPerCall: 250_000, reasoningEffort: 'low' as const, provider: 'openai' as const, adapterRevision: 'openai-responses-v1' as const },
      repair: { model: 'gpt-6.2-sol', maxCostMicrosPerCall: 250_000, provider: 'openai' as const, adapterRevision: 'openai-responses-v1' as const },
      critic: { model: 'gemini-4-carbon-low', maxCostMicrosPerCall: 1000, provider: 'agy-cli' as const, adapterRevision: 'agy-cli-acp-v1' as const },
      'expert-critic': { model: 'gemini-4-carbon-medium', maxCostMicrosPerCall: 1000, provider: 'agy-cli' as const, adapterRevision: 'agy-cli-acp-v1' as const },
      maxRepairCallsPerTask: 24,
      maxConcurrentModelCalls: 2,
      maxInputTokens: 64_000,
      maxOutputTokens: 8192,
    };
    expect(parseGeneralImageModelRoutingPolicy(meteredPlannerHybrid)).toEqual(meteredPlannerHybrid);
    expect(parseGeneralImageModelRoutingPolicy({ ...meteredPlannerHybrid, maxInputTokens: 64_001 })).toBeNull();
    expect(parseGeneralImageModelRoutingPolicy({ ...meteredPlannerHybrid, critic: { ...meteredPlannerHybrid.critic, reasoningEffort: 'low' } })).toBeNull();
    const longZeroUsage = { inputTokens: 120_000, outputTokens: 12_000, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 0 };
    expect(isModelUsageWithinPolicy(longZeroUsage, meteredPlannerHybrid, 'routine')).toBe(false);
    expect(isModelUsageWithinPolicy(longZeroUsage, meteredPlannerHybrid, 'critic')).toBe(true);

    // Receipt provider field parses and binds strictly to the route's provider.
    const criticReceipt = { taskId: 'task-1', intentEpoch: 0, policyId: hybrid.policyId, route: 'critic' as const, provider: 'agy-cli' as const, model: 'gemini-4-carbon-low', reservedMicros: 1000, usage: longZeroUsage };
    expect(parseGeneralImageModelReceipt(criticReceipt)).toEqual(criticReceipt);
    expect(parseGeneralImageModelReceipt({ ...criticReceipt, provider: 'other' })).toBeNull();
    expect(receiptMatchesRouteProvider(criticReceipt, parsed!, 'critic')).toBe(true);
    expect(receiptMatchesRouteProvider({ ...criticReceipt, provider: 'codex-cli' }, parsed!, 'critic')).toBe(false);
    expect(receiptMatchesRouteProvider({ provider: undefined }, parsed!, 'critic')).toBe(false);
    // Single-provider policies without per-route provider keep backwards compatibility.
    expect(receiptMatchesRouteProvider({ provider: undefined }, policy, 'routine')).toBe(true);
    expect(receiptMatchesRouteProvider({ provider: 'openai' }, policy, 'routine')).toBe(true);
    expect(receiptMatchesRouteProvider({ provider: 'gemini' }, policy, 'routine')).toBe(false);
  });
  it('retains only bounded contract diagnostics on model receipts', () => {
    const proposalDiagnostics = [{ path: 'proposal.reframe.expand', reason: 'invalid-value' }];
    expect(parseGeneralImageModelReceipt({ ...receipt, proposalDiagnostics })).toEqual({ ...receipt, proposalDiagnostics });
    for (const invalid of [[], Array(3).fill(proposalDiagnostics[0]), [{ path: 'proposal.secretKey', reason: 'invalid-value' }], [{ path: 'proposal', reason: 'PRIVATE' }]]) {
      expect(parseGeneralImageModelReceipt({ ...receipt, proposalDiagnostics: invalid })).toBeNull();
    }
    expect(parseGeneralImageModelReceipt({ ...receipt, proposalDiagnostics, reservedMicros: -1 })).toBeNull();
    expect(parseGeneralImageModelReceipt({ ...receipt, proposalDiagnostics, usage: { ...receipt.usage, estimatedCostMicros: 50000 } })).toBeNull();
  });

  it('rejects malformed receipts and extra authority in a model turn', () => {
    expect(parseGeneralImageModelReceipt(receipt)).toEqual(receipt);
    expect(parseGeneralImageModelReceipt({ ...receipt, usage: { ...receipt.usage, cachedInputTokens: 40 } })).toBeNull();
    expect(parseGeneralImageModelReceipt({ ...receipt, usage: { ...receipt.usage, estimatedCostMicros: 50000 } })).toBeNull();
    expect(parseGeneralImageModelReceipt({ ...receipt, intentEpoch: -1 })).toBeNull();
    expect(parseGeneralImageModelReceipt({ ...receipt, intentEpoch: 100 })?.intentEpoch).toBe(100);
    const proposal = { kind: 'finish', outcome: 'partial', summary: 'Review.', unmet: [] };
    expect(parseGeneralImageModelTurnResult({ proposal, receipt })).toEqual({ proposal, receipt });
    expect(parseGeneralImageModelTurnResult({ proposal, receipt, commands: ['publish'] })).toBeNull();
  });
  it('never retries exhaustion, a changed policy, or provider failure as malformed output', () => {
    expect(isRepairableGeneralImageModelTurnFailure('invalid-json')).toBe(true);
    for (const reason of ['provider-refused', 'model-budget-exhausted', 'model-allowance-unconfirmed', 'model-repair-limit-reached', 'routing-policy-changed', 'model-provider-unavailable', 'invalid-model-receipt'] as const) expect(isRepairableGeneralImageModelTurnFailure(reason)).toBe(false);
  });
});
