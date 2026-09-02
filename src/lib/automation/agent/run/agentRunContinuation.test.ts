import { describe, expect, it } from 'vitest';

import {
  agentRunContinuationOutcomeFromStatusV1,
  buildAgentRunContinuationSeedV1,
  isAgentRunContinuationEligibleV1,
  parseAgentRunContinuationSeedV1,
} from './agentRunContinuation';
import { AGENT_RUN_PROTOCOL_VERSION, MAX_AGENT_MUTATIONS, parseAgentTurnRequestV1 } from '@/lib/automation/agent/agentRunProtocol';

const journal = [
  { actionId: 'observe-1', errorCode: null, kind: 'observation', outcome: 'ok', revisionAfter: 4, revisionBefore: 4, sideEffect: 'visual-observation', summaryCode: 'observed', tool: 'none', turn: 1 },
  { actionId: 'effect-1', errorCode: null, kind: 'execution', outcome: 'ok', revisionAfter: 5, revisionBefore: 4, sideEffect: 'mutation', summaryCode: 'executed', tool: 'gimpshop.manage_effect', turn: 1 },
  { actionId: 'stop-1', errorCode: 'budget-exhausted', kind: 'validation', outcome: 'rejected', revisionAfter: 5, revisionBefore: 5, sideEffect: 'none', summaryCode: 'validated', tool: 'none', turn: 1 },
] as const;

const parsedJournal = parseAgentTurnRequestV1({
  allowRemoteContent: true,
  budget: { maxMutations: 4, maxTurns: 8, maxVisualObservations: 5 },
  goal: 'Continue improving the photo.',
  journal,
  observation: {
    commandCatalogGeneration: 'b'.repeat(64),
    localBinding: { documentId: 'local-doc', height: 4, revision: 5, width: 4 },
    observationDigest: 'a'.repeat(64),
    summary: { activeLayer: null, document: { height: 4, revision: 5, width: 4 }, selection: null, structure: { groupCount: 0, layerCount: 1, visibleLayerCount: 1 } },
  },
  runId: 'run-1',
  turn: 2,
  version: AGENT_RUN_PROTOCOL_VERSION,
})?.journal;

describe('Agent Run continuation seed', () => {
  it.each(['budget-exhausted', 'needs-user-input'])('offers a seed for %s', (outcomeCode) => {
    expect(isAgentRunContinuationEligibleV1(outcomeCode)).toBe(true);
    expect(parsedJournal).toBeDefined();
    expect(buildAgentRunContinuationSeedV1({ goal: 'Continue improving the photo.', journal: parsedJournal!, outcomeCode })).toMatchObject({ outcomeCode, mutationCount: 1, finalRevision: 5, mutationDigest: [{ tool: 'gimpshop.manage_effect', summaryCode: 'executed', outcome: 'ok' }] });
  });

  it.each(['completed', 'no-safe-action'])('refuses %s', (outcomeCode) => {
    expect(isAgentRunContinuationEligibleV1(outcomeCode)).toBe(false);
    expect(buildAgentRunContinuationSeedV1({ goal: 'Continue improving the photo.', journal, outcomeCode })).toBeNull();
  });

  it('rejects identity, narration, free text, and over-cap additions', () => {
    const valid = buildAgentRunContinuationSeedV1({ goal: 'Continue improving the photo.', journal, outcomeCode: 'budget-exhausted' });
    expect(valid).not.toBeNull();
    for (const forbidden of ['handle', 'coordinate', 'intent', 'expectation']) {
      expect(parseAgentRunContinuationSeedV1({ ...valid!, [forbidden]: forbidden === 'intent' ? 'Provider narration' : 1 })).toBeNull();
    }
    expect(parseAgentRunContinuationSeedV1({ ...valid!, summaryCodes: Array.from({ length: 12 }, () => ({ code: 'observed', count: 1 })) })).toBeNull();
    expect(parseAgentRunContinuationSeedV1({ ...valid!, version: 'agent-run-continuation-v1' })).toBeNull();
    expect(parseAgentRunContinuationSeedV1({ ...valid!, mutationDigest: [{ tool: 'gimpshop.unknown', summaryCode: 'executed', outcome: 'ok' }] })).toBeNull();
    expect(parseAgentRunContinuationSeedV1({ ...valid!, mutationDigest: [{ tool: 'gimpshop.manage_effect', summaryCode: 'unknown', outcome: 'ok' }] })).toBeNull();
    expect(parseAgentRunContinuationSeedV1({ ...valid!, mutationDigest: [{ tool: 'gimpshop.manage_effect', summaryCode: 'executed', outcome: 'rejected' }] })).toBeNull();
    expect(parseAgentRunContinuationSeedV1({ ...valid!, mutationDigest: Array.from({ length: MAX_AGENT_MUTATIONS + 1 }, () => ({ tool: 'gimpshop.manage_effect', summaryCode: 'executed', outcome: 'ok' })), mutationCount: MAX_AGENT_MUTATIONS + 1 })).toBeNull();
  });

  it('refuses a terminal journal whose successful mutation digest exceeds the fixed budget cap', () => {
    const overCapJournal = Array.from({ length: MAX_AGENT_MUTATIONS + 1 }, (_, index) => ({
      errorCode: null,
      outcome: 'ok' as const,
      revisionAfter: index + 1,
      sideEffect: 'mutation' as const,
      summaryCode: 'executed',
      tool: 'gimpshop.manage_effect',
    }));
    expect(buildAgentRunContinuationSeedV1({ goal: 'Continue improving the photo.', journal: overCapJournal, outcomeCode: 'budget-exhausted' })).toBeNull();
  });

  it('builds only the prior goal plus closed codes, counts, and protocol literals', () => {
    const seed = buildAgentRunContinuationSeedV1({ goal: 'Continue improving the photo.', journal, outcomeCode: 'budget-exhausted' });
    expect(seed).not.toBeNull();
    const allowedStrings = new Set(['agent-run-continuation-v2', 'Continue improving the photo.', 'budget-exhausted', 'observed', 'executed', 'validated', 'gimpshop.manage_effect', 'ok']);
    const visit = (value: unknown): void => {
      if (typeof value === 'string') expect(allowedStrings.has(value)).toBe(true);
      else if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === 'object') Object.values(value).forEach(visit);
    };
    visit(seed);
  });

  it('maps only the terminal workspace statuses that can continue', () => {
    expect(agentRunContinuationOutcomeFromStatusV1('agent-needs-user-input')).toBe('needs-user-input');
    expect(agentRunContinuationOutcomeFromStatusV1('turn-budget-exhausted')).toBe('budget-exhausted');
    expect(agentRunContinuationOutcomeFromStatusV1('agent-completed')).toBeNull();
    expect(agentRunContinuationOutcomeFromStatusV1('agent-no-safe-action')).toBeNull();
  });
});
