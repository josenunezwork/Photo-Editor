import { describe, expect, it } from 'vitest';

import {
  parseAgentOutcomeExpectationV1,
} from '@/lib/automation/agent/agentOutcomeAssertion';
import type { AgentProposalV1 } from '@/lib/automation/agent/agentRunProtocol';
import {
  deriveProposalConfidenceV1,
  PROPOSAL_CONFIDENCE_BAND_COPY_V1,
  PROPOSAL_CONFIDENCE_EXACT_LOCAL_VISIBILITY_OUTCOME_COPY_V1,
  PROPOSAL_CONFIDENCE_REASON_COPY_V1,
  PROPOSAL_CONFIDENCE_REASONS_V1,
  proposalConfidenceOutcomeCopyContextV1,
  proposalConfidenceReasonCopyV1,
  type ProposalConfidenceInputV1,
} from './proposalConfidence';

const visibilityProposal = (visible: boolean): AgentProposalV1 => ({
  kind: 'tool-call',
  tool: 'gimpshop.set_layer_properties',
  args: { layer: 'layer-1', visible },
});

function input(
  overrides: Partial<ProposalConfidenceInputV1> = {},
): ProposalConfidenceInputV1 {
  return {
    planRelation: 'none',
    expectationOk: false,
    shortfallEntries: 0,
    deferredVerdicts: [],
    keptThisKindBefore: false,
    preflightScore: null,
    repeatedPolicyRejections: null,
    ...overrides,
  };
}

describe('deriveProposalConfidenceV1 banding', () => {
  it('bands well-supported when several signals support and none undermine', () => {
    const confidence = deriveProposalConfidenceV1(
      input({
        planRelation: 'matched',
        expectationOk: true,
        deferredVerdicts: ['pass', 'pass'],
        keptThisKindBefore: true,
      }),
    );
    expect(confidence.band).toBe('well-supported');
    expect(confidence.reasons).toEqual([
      'plan-proven',
      'outcome-asserted',
      'run-verdicts-passed',
      'kept-this-kind-before',
    ]);
    expect(confidence.advisoryOnly).toBe(true);
  });

  it('bands thin when several signals undermine and none support', () => {
    const confidence = deriveProposalConfidenceV1(
      input({
        planRelation: 'departed',
        expectationOk: false,
        shortfallEntries: 2,
        deferredVerdicts: ['fail'],
      }),
    );
    expect(confidence.band).toBe('thin');
    expect(confidence.reasons).toEqual([
      'plan-departed',
      'outcome-unasserted',
      'run-shortfall-observed',
      'run-verdict-failed',
    ]);
  });

  it('bands mixed when support and doubt coexist', () => {
    const confidence = deriveProposalConfidenceV1(
      input({
        planRelation: 'matched',
        expectationOk: true,
        deferredVerdicts: ['fail'],
      }),
    );
    expect(confidence.band).toBe('mixed');
  });

  it('bands from the five live signals alone when both handoffs are null', () => {
    const confidence = deriveProposalConfidenceV1(input());
    expect(confidence.reasons).toEqual(['no-plan', 'outcome-unasserted']);
    expect(confidence.reasons).not.toContain('preflight-strong');
    expect(confidence.reasons).not.toContain('preflight-weak');
    expect(confidence.reasons).not.toContain('policy-rejections-repeated');
  });
});

describe('deriveProposalConfidenceV1 null vs zero', () => {
  it('reads a null preflight score as absent and a zero score as weak', () => {
    const absent = deriveProposalConfidenceV1(input({ preflightScore: null }));
    const zero = deriveProposalConfidenceV1(input({ preflightScore: 0 }));
    expect(absent.reasons).not.toContain('preflight-weak');
    expect(absent.reasons).not.toContain('preflight-strong');
    expect(zero.reasons).toContain('preflight-weak');
    expect(absent.reasons).not.toEqual(zero.reasons);
  });

  it('reads a strong preflight score as supporting', () => {
    const strong = deriveProposalConfidenceV1(input({ preflightScore: 3 }));
    expect(strong.reasons).toContain('preflight-strong');
  });

  it('counts repeated policy rejections only when supplied and repeated', () => {
    expect(
      deriveProposalConfidenceV1(input({ repeatedPolicyRejections: null }))
        .reasons,
    ).not.toContain('policy-rejections-repeated');
    expect(
      deriveProposalConfidenceV1(input({ repeatedPolicyRejections: 1 }))
        .reasons,
    ).not.toContain('policy-rejections-repeated');
    expect(
      deriveProposalConfidenceV1(input({ repeatedPolicyRejections: 2 }))
        .reasons,
    ).toContain('policy-rejections-repeated');
  });
});

describe('proposal confidence copy is figure-free', () => {
  // The chip surface family is pinned figure-free (the burndown/compare guard
  // tests); the band and every reason must therefore carry no digit.
  it('contains no digit in any band or reason copy', () => {
    for (const copy of Object.values(PROPOSAL_CONFIDENCE_BAND_COPY_V1)) {
      expect(copy).not.toMatch(/[0-9]/);
    }
    for (const reason of PROPOSAL_CONFIDENCE_REASONS_V1) {
      expect(PROPOSAL_CONFIDENCE_REASON_COPY_V1[reason]).not.toMatch(/[0-9]/);
    }
    expect(PROPOSAL_CONFIDENCE_EXACT_LOCAL_VISIBILITY_OUTCOME_COPY_V1)
      .not.toMatch(/[0-9]/);
  });
});

describe('exact local visibility outcome copy', () => {
  it.each([false, true])(
    'classifies a local visibility value of %s with no expectation',
    (visible) => {
      expect(
        proposalConfidenceOutcomeCopyContextV1({
          activeRunSource: 'local-planner',
          expectation: null,
          proposal: visibilityProposal(visible),
        }),
      ).toBe('exact-local-visibility');
    },
  );

  it.each([
    ['Gemini source', 'gemini', null, visibilityProposal(false)],
    ['OpenAI browser source', 'openai-browser', null, visibilityProposal(false)],
    ['Gemini browser source', 'gemini-browser', null, visibilityProposal(false)],
    ['parsed expectation', 'local-planner', { ok: false, reasonCode: 'invalid-json' }, visibilityProposal(false)],
    ['opacity only', 'local-planner', null, { kind: 'tool-call', tool: 'gimpshop.set_layer_properties', args: { layer: 'layer-1', opacityBps: 5_000 } }],
    ['blend only', 'local-planner', null, { kind: 'tool-call', tool: 'gimpshop.set_layer_properties', args: { layer: 'layer-1', blendMode: 'multiply' } }],
    ['opacity mixture', 'local-planner', null, { kind: 'tool-call', tool: 'gimpshop.set_layer_properties', args: { layer: 'layer-1', visible: false, opacityBps: 5_000 } }],
    ['blend mixture', 'local-planner', null, { kind: 'tool-call', tool: 'gimpshop.set_layer_properties', args: { layer: 'layer-1', visible: false, blendMode: 'multiply' } }],
    ['extra argument', 'local-planner', null, { kind: 'tool-call', tool: 'gimpshop.set_layer_properties', args: { layer: 'layer-1', visible: false, extra: true } }],
    ['malformed arguments', 'local-planner', null, { kind: 'tool-call', tool: 'gimpshop.set_layer_properties', args: { layer: 'layer-1', visible: 'false' } }],
    ['different tool', 'local-planner', null, { kind: 'tool-call', tool: 'gimpshop.inspect_image', args: {} }],
  ] as const)('keeps the default context for %s', (_name, activeRunSource, expectation, proposal) => {
    expect(
      proposalConfidenceOutcomeCopyContextV1({
        activeRunSource,
        expectation,
        proposal,
      }),
    ).toBeNull();
  });

  it('keeps the default context when a real numeric expectation is present', () => {
    const expectation = parseAgentOutcomeExpectationV1(JSON.stringify({
      version: 'agent-outcome-expectation-v1',
      scope: 'whole-image',
      assertions: [{ metric: 'luminance-p50', comparator: 'increase', rangeBp: [100, 1_000] }],
    }));
    expect(expectation.ok).toBe(true);
    expect(
      proposalConfidenceOutcomeCopyContextV1({
        activeRunSource: 'local-planner',
        expectation,
        proposal: visibilityProposal(false),
      }),
    ).toBeNull();
  });

  it('changes only the unasserted outcome fragment without changing confidence evidence', () => {
    const confidence = deriveProposalConfidenceV1(
      input({ planRelation: 'matched', expectationOk: false, keptThisKindBefore: true }),
    );
    expect(confidence).toEqual({
      advisoryOnly: true,
      band: 'mixed',
      reasons: ['plan-proven', 'outcome-unasserted', 'kept-this-kind-before'],
    });
    expect(
      proposalConfidenceReasonCopyV1('outcome-unasserted', 'exact-local-visibility'),
    ).toBe(PROPOSAL_CONFIDENCE_EXACT_LOCAL_VISIBILITY_OUTCOME_COPY_V1);
    expect(proposalConfidenceReasonCopyV1('plan-proven', 'exact-local-visibility'))
      .toBe(PROPOSAL_CONFIDENCE_REASON_COPY_V1['plan-proven']);
    expect(proposalConfidenceReasonCopyV1('outcome-unasserted'))
      .toBe(PROPOSAL_CONFIDENCE_REASON_COPY_V1['outcome-unasserted']);
  });
});
