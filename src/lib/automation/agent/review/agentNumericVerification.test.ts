import { describe, expect, it } from 'vitest';

import {
  AGENT_NUMERIC_VERIFICATION_MAX_CHANNEL_DELTA,
  AGENT_NUMERIC_VERIFICATION_NEAR_BAND_BP,
  AGENT_NUMERIC_VERIFICATION_REASON_CODES,
  AGENT_NUMERIC_VERIFICATION_V1,
  AGENT_NUMERIC_VERIFICATION_VERDICTS,
  agentNumericVerificationDischargesFenceV1,
  agentOutcomeEvaluationBoundaryMarginBpV1,
  buildAgentNumericVerificationV1,
  type AgentNumericVerificationInputV1,
  type AgentNumericVerificationV1,
} from './agentNumericVerification';
import {
  AGENT_OUTCOME_EVALUATION_V1,
  evaluateAgentOutcomeExpectationV1,
  parseAgentOutcomeExpectationV1,
  type AgentOutcomeEvaluationV1,
  type AgentOutcomeExpectationV1,
} from '@/lib/automation/agent/agentOutcomeAssertion';
import { AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1 } from '@/lib/automation/agent/operation/agentOperationAllowlist';
import type { AgentImageInspectionV1 } from '@/lib/automation/agent/agentImageInspection';
import type { AgentJournalEntryV1 } from '@/lib/automation/agent/agentRunProtocol';

const digest64 = (character: string) => character.repeat(64);

function parseOk(text: string): AgentOutcomeExpectationV1 {
  const parsed = parseAgentOutcomeExpectationV1(text);
  if (!parsed.ok) throw new Error(`expected ok parse, got ${parsed.reasonCode}`);
  return parsed.expectation;
}

const EXPECTATION = parseOk(JSON.stringify({
  version: 'agent-outcome-expectation-v1',
  scope: 'whole-image',
  assertions: [{ metric: 'luminance-p50', comparator: 'increase', rangeBp: [300, 1200] }],
}));

/** Mirrors what agentImageInspection emits for the referenced metric group. */
function inspection(p50: number): AgentImageInspectionV1 {
  return {
    version: 'agent-image-inspection-v1',
    scope: 'document',
    sampleCount: 4096,
    metrics: { 'luminance-percentiles': { p01: 100, p50, p99: 9900 } },
    digest: digest64('a'),
  };
}

/** delta = afterP50 - 4000 against the [300, 1200] increase band. */
function evaluationWithDelta(deltaBp: number): AgentOutcomeEvaluationV1 {
  return evaluateAgentOutcomeExpectationV1(inspection(4000), inspection(4000 + deltaBp), null, EXPECTATION);
}

const ALLOWLISTABLE_CLASS = AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1[0];

/**
 * The shared 'verified' fixture: model-authored, decisively passing (delta
 * 700 against [300, 1200] leaves a 400 bp margin), sane collateral, an
 * allowlistable class, and a well-formed binding. Every negative case below
 * flips exactly one input.
 */
function verifiedInput(overrides: Partial<AgentNumericVerificationInputV1> = {}): AgentNumericVerificationInputV1 {
  return {
    authored: 'model',
    evaluation: evaluationWithDelta(700),
    operationClass: ALLOWLISTABLE_CLASS,
    collateral: { changedPixelCoverageBp: 1200, maxChannelDelta: 96 },
    turn: 3,
    actionId: 'action-3',
    revisionAfter: 7,
    ...overrides,
  };
}

function journalEntry(overrides: Partial<AgentJournalEntryV1> = {}): AgentJournalEntryV1 {
  return {
    turn: 3,
    actionId: 'action-3',
    kind: 'execution',
    tool: 'gimpshop.add_adjustment',
    outcome: 'ok',
    sideEffect: 'mutation',
    revisionBefore: 6,
    revisionAfter: 7,
    summaryCode: 'executed',
    errorCode: null,
    ...overrides,
  };
}

const VERIFIED_JOURNAL: readonly AgentJournalEntryV1[] = [
  journalEntry({ turn: 1, actionId: 'action-1', kind: 'observation', tool: 'none', sideEffect: 'none', revisionBefore: 6, revisionAfter: 6, summaryCode: 'observed' }),
  journalEntry(),
];

describe('buildAgentNumericVerificationV1', () => {
  it('sanity: the allowlistable class vocabulary is non-empty', () => {
    expect(AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1.length).toBeGreaterThan(0);
  });

  it('returns a frozen verified record with a null reason for the shared fixture', () => {
    const record = buildAgentNumericVerificationV1(verifiedInput());
    expect(record).toEqual({
      version: AGENT_NUMERIC_VERIFICATION_V1,
      verdict: 'verified',
      authored: 'model',
      turn: 3,
      actionId: 'action-3',
      revisionAfter: 7,
      reasonCode: null,
    });
    expect(Object.isFrozen(record)).toBe(true);
  });

  it('rejects a malformed binding triple as binding-invalid', () => {
    for (const overrides of [
      { turn: -1 },
      { turn: 1.5 },
      { actionId: '' },
      { revisionAfter: -2 },
      { revisionAfter: Number.NaN },
    ] satisfies Partial<AgentNumericVerificationInputV1>[]) {
      const record = buildAgentNumericVerificationV1(verifiedInput(overrides));
      expect(record.verdict).toBe('unverifiable');
      expect(record.reasonCode).toBe('binding-invalid');
    }
  });

  it('never verifies a harness-authored expectation, even with ideal measurements', () => {
    const record = buildAgentNumericVerificationV1(verifiedInput({ authored: 'harness' }));
    expect(record.verdict).not.toBe('verified');
    expect(record.verdict).toBe('unverifiable');
    expect(record.reasonCode).toBe('harness-authored');
    expect(record.authored).toBe('harness');
  });

  it('requires an evaluation of the declared version', () => {
    expect(buildAgentNumericVerificationV1(verifiedInput({ evaluation: null })).reasonCode).toBe('evaluation-missing');
    const wrongVersion = { ...evaluationWithDelta(700), version: 'agent-outcome-evaluation-v2' } as unknown as AgentOutcomeEvaluationV1;
    expect(buildAgentNumericVerificationV1(verifiedInput({ evaluation: wrongVersion })).reasonCode).toBe('evaluation-missing');
  });

  it('rejects any unverifiable assertion, re-derived rather than trusting the verdict', () => {
    // The real evaluator: a missing after-inspection makes the assertion
    // unverifiable and the verdict 'unverifiable'.
    const real = evaluateAgentOutcomeExpectationV1(inspection(4000), null, null, EXPECTATION);
    const fromReal = buildAgentNumericVerificationV1(verifiedInput({ evaluation: real }));
    expect(fromReal.verdict).toBe('unverifiable');
    expect(fromReal.reasonCode).toBe('assertion-unverifiable');
    // A forged evaluation whose verdict claims 'pass' over an unverifiable
    // assertion must still fail closed on the per-assertion re-check. Two
    // variants so no sibling guard can cover for the unverifiable check:
    // one with no observation at all, one with a plausible observed value.
    const forge = (afterBp: number | null): AgentOutcomeEvaluationV1 => ({
      version: AGENT_OUTCOME_EVALUATION_V1,
      verdict: 'pass',
      copyCode: 'outcome-pass',
      perAssertion: [{
        metric: 'luminance-p50',
        expected: { comparator: 'increase', rangeBp: [300, 1200] },
        observed: { beforeBp: null, afterBp },
        deltaBp: null,
        ok: true,
        unverifiable: true,
      }],
    });
    for (const forged of [forge(null), forge(5000)]) {
      const record = buildAgentNumericVerificationV1(verifiedInput({ evaluation: forged }));
      expect(record.verdict).toBe('unverifiable');
      expect(record.reasonCode).toBe('assertion-unverifiable');
    }
    // An empty per-assertion list is equally unverifiable.
    const empty: AgentOutcomeEvaluationV1 = {
      version: AGENT_OUTCOME_EVALUATION_V1,
      verdict: 'pass',
      copyCode: 'outcome-pass',
      perAssertion: [],
    };
    expect(buildAgentNumericVerificationV1(verifiedInput({ evaluation: empty })).reasonCode).toBe('assertion-unverifiable');
  });

  it('rejects a measured miss as verdict-not-pass', () => {
    const record = buildAgentNumericVerificationV1(verifiedInput({ evaluation: evaluationWithDelta(200) }));
    expect(record.verdict).toBe('unverifiable');
    expect(record.reasonCode).toBe('verdict-not-pass');
  });

  it('requires sane collateral numbers', () => {
    for (const collateral of [
      null,
      { changedPixelCoverageBp: 1.5, maxChannelDelta: 96 },
      { changedPixelCoverageBp: -1, maxChannelDelta: 96 },
      { changedPixelCoverageBp: 10_001, maxChannelDelta: 96 },
      { changedPixelCoverageBp: 1200, maxChannelDelta: 256 },
      { changedPixelCoverageBp: 1200, maxChannelDelta: -1 },
    ]) {
      const record = buildAgentNumericVerificationV1(verifiedInput({ collateral }));
      expect(record.verdict).toBe('unverifiable');
      expect(record.reasonCode).toBe('collateral-missing');
    }
  });

  it('never verifies a zero-coverage edit: a no-op wearing a pass is not evidence', () => {
    const record = buildAgentNumericVerificationV1(verifiedInput({
      collateral: { changedPixelCoverageBp: 0, maxChannelDelta: 96 },
    }));
    expect(record.verdict).toBe('unverifiable');
    expect(record.reasonCode).toBe('zero-coverage');
  });

  it('never verifies a saturated channel delta, with the ceiling pinned from both sides', () => {
    const saturated = buildAgentNumericVerificationV1(verifiedInput({
      collateral: { changedPixelCoverageBp: 1200, maxChannelDelta: 255 },
    }));
    expect(saturated.verdict).toBe('unverifiable');
    expect(saturated.reasonCode).toBe('saturated-channel-delta');
    expect(buildAgentNumericVerificationV1(verifiedInput({
      collateral: { changedPixelCoverageBp: 1200, maxChannelDelta: AGENT_NUMERIC_VERIFICATION_MAX_CHANNEL_DELTA + 1 },
    })).reasonCode).toBe('saturated-channel-delta');
    expect(buildAgentNumericVerificationV1(verifiedInput({
      collateral: { changedPixelCoverageBp: 1200, maxChannelDelta: AGENT_NUMERIC_VERIFICATION_MAX_CHANNEL_DELTA },
    })).verdict).toBe('verified');
  });

  it('routes destructive and unknown operation classes to the visual path', () => {
    for (const operationClass of ['crop-and-pixel-transform', 'healing-and-clone', 'reviewed-bounded-export', 'not-a-class', null, undefined]) {
      const record = buildAgentNumericVerificationV1(verifiedInput({ operationClass }));
      expect(record.verdict).toBe('unverifiable');
      expect(record.reasonCode).toBe('destructive-class');
    }
  });

  it('grades a marginal pass near-band, pinned exactly at the margin boundary', () => {
    // delta 350 leaves only 50 bp above the low bound: near-band.
    const marginal = buildAgentNumericVerificationV1(verifiedInput({ evaluation: evaluationWithDelta(350) }));
    expect(marginal.verdict).toBe('near-band');
    expect(marginal.reasonCode).toBe('near-band-margin');
    // Margin of exactly the constant verifies; one bp inside it does not.
    expect(buildAgentNumericVerificationV1(verifiedInput({
      evaluation: evaluationWithDelta(300 + AGENT_NUMERIC_VERIFICATION_NEAR_BAND_BP),
    })).verdict).toBe('verified');
    expect(buildAgentNumericVerificationV1(verifiedInput({
      evaluation: evaluationWithDelta(300 + AGENT_NUMERIC_VERIFICATION_NEAR_BAND_BP - 1),
    })).verdict).toBe('near-band');
  });

  it('pins both named constants: a margin is a decision, not a magic literal', () => {
    expect(AGENT_NUMERIC_VERIFICATION_NEAR_BAND_BP).toBe(250);
    expect(AGENT_NUMERIC_VERIFICATION_MAX_CHANNEL_DELTA).toBe(250);
  });

  it('keeps the verdict and reason vocabularies closed and frozen', () => {
    expect(AGENT_NUMERIC_VERIFICATION_VERDICTS).toEqual(['verified', 'near-band', 'unverifiable']);
    expect(AGENT_NUMERIC_VERIFICATION_REASON_CODES).toEqual([
      'binding-invalid',
      'harness-authored',
      'evaluation-missing',
      'assertion-unverifiable',
      'verdict-not-pass',
      'collateral-missing',
      'zero-coverage',
      'saturated-channel-delta',
      'destructive-class',
      'near-band-margin',
    ]);
    expect(Object.isFrozen(AGENT_NUMERIC_VERIFICATION_VERDICTS)).toBe(true);
    expect(Object.isFrozen(AGENT_NUMERIC_VERIFICATION_REASON_CODES)).toBe(true);
  });
});

describe('agentOutcomeEvaluationBoundaryMarginBpV1', () => {
  it('measures the distance to the nearest violable bound', () => {
    expect(agentOutcomeEvaluationBoundaryMarginBpV1(evaluationWithDelta(700))).toBe(400);
    expect(agentOutcomeEvaluationBoundaryMarginBpV1(evaluationWithDelta(1100))).toBe(100);
  });

  it('ignores unviolable bounds: an unconstrained pass has no margin to be near', () => {
    // `unchanged` cannot violate its zero low bound; only the tolerance
    // ceiling is a real boundary.
    const unchanged = parseOk(JSON.stringify({
      version: 'agent-outcome-expectation-v1',
      scope: 'whole-image',
      assertions: [{ metric: 'luminance-p50', comparator: 'unchanged', rangeBp: [0, 50] }],
    }));
    const evaluation = evaluateAgentOutcomeExpectationV1(inspection(4000), inspection(4010), null, unchanged);
    expect(agentOutcomeEvaluationBoundaryMarginBpV1(evaluation)).toBe(40);
    // A full-domain `within` band has no violable bound at all.
    const unbounded = parseOk(JSON.stringify({
      version: 'agent-outcome-expectation-v1',
      scope: 'whole-image',
      assertions: [{ metric: 'luminance-p50', comparator: 'within', rangeBp: [0, 10_000] }],
    }));
    const unboundedEvaluation = evaluateAgentOutcomeExpectationV1(inspection(4000), inspection(4700), null, unbounded);
    expect(agentOutcomeEvaluationBoundaryMarginBpV1(unboundedEvaluation)).toBeNull();
    expect(buildAgentNumericVerificationV1(verifiedInput({ evaluation: unboundedEvaluation })).verdict).toBe('verified');
  });
});

describe('agentNumericVerificationDischargesFenceV1', () => {
  const verifiedRecord = buildAgentNumericVerificationV1(verifiedInput());

  it('discharges only for a verified record bound to the latest successful mutation', () => {
    expect(agentNumericVerificationDischargesFenceV1(verifiedRecord, VERIFIED_JOURNAL)).toBe(true);
  });

  it('is false for a null record and for an empty journal', () => {
    expect(agentNumericVerificationDischargesFenceV1(null, VERIFIED_JOURNAL)).toBe(false);
    expect(agentNumericVerificationDischargesFenceV1(verifiedRecord, [])).toBe(false);
  });

  it('is false for a record bound to an earlier mutation', () => {
    const journal = [
      ...VERIFIED_JOURNAL,
      journalEntry({ turn: 4, actionId: 'action-4', revisionBefore: 7, revisionAfter: 8 }),
    ];
    expect(agentNumericVerificationDischargesFenceV1(verifiedRecord, journal)).toBe(false);
  });

  it('is false on each single-field binding mismatch independently', () => {
    expect(agentNumericVerificationDischargesFenceV1(
      verifiedRecord,
      [journalEntry({ turn: 2 })],
    )).toBe(false);
    expect(agentNumericVerificationDischargesFenceV1(
      verifiedRecord,
      [journalEntry({ actionId: 'action-2' })],
    )).toBe(false);
    expect(agentNumericVerificationDischargesFenceV1(
      verifiedRecord,
      [journalEntry({ revisionAfter: 6 })],
    )).toBe(false);
  });

  it('is false for a non-verified record and for a forged harness-authored verified record', () => {
    const nearBand = buildAgentNumericVerificationV1(verifiedInput({ evaluation: evaluationWithDelta(350) }));
    expect(nearBand.verdict).toBe('near-band');
    expect(agentNumericVerificationDischargesFenceV1(nearBand, VERIFIED_JOURNAL)).toBe(false);
    // The builder can never emit this shape; the fence must still refuse it.
    const forged: AgentNumericVerificationV1 = {
      version: AGENT_NUMERIC_VERIFICATION_V1,
      verdict: 'verified',
      authored: 'harness',
      turn: 3,
      actionId: 'action-3',
      revisionAfter: 7,
      reasonCode: null,
    };
    expect(agentNumericVerificationDischargesFenceV1(forged, VERIFIED_JOURNAL)).toBe(false);
  });

  it('ignores skipped rows and refuses a failed final mutation', () => {
    const skippedAfter = [
      ...VERIFIED_JOURNAL,
      journalEntry({ turn: 4, actionId: 'action-4', outcome: 'skipped', revisionBefore: 7, revisionAfter: 7 }),
    ];
    expect(agentNumericVerificationDischargesFenceV1(verifiedRecord, skippedAfter)).toBe(true);
    const failedLast = [
      ...VERIFIED_JOURNAL,
      journalEntry({ turn: 4, actionId: 'action-4', outcome: 'failed', revisionBefore: 7, revisionAfter: 7, summaryCode: 'no-safe-action', errorCode: 'execution-failed' }),
    ];
    expect(agentNumericVerificationDischargesFenceV1(verifiedRecord, failedLast)).toBe(false);
    const failedMatching = [journalEntry({ outcome: 'failed', summaryCode: 'no-safe-action', errorCode: 'execution-failed' })];
    expect(agentNumericVerificationDischargesFenceV1(verifiedRecord, failedMatching)).toBe(false);
  });
});
