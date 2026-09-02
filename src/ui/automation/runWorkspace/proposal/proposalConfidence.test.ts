import { describe, expect, it } from 'vitest';

import {
  deriveProposalConfidenceV1,
  PROPOSAL_CONFIDENCE_BAND_COPY_V1,
  PROPOSAL_CONFIDENCE_REASON_COPY_V1,
  PROPOSAL_CONFIDENCE_REASONS_V1,
  type ProposalConfidenceInputV1,
} from './proposalConfidence';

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
  });
});
