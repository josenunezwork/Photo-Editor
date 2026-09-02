import { describe, expect, it } from 'vitest';

import {
  AGENT_OUTCOME_EXPECTATION_V1,
  type AgentOutcomeExpectationV1,
} from '@/lib/automation/agent/agentOutcomeAssertion';
import {
  MAX_AGENT_REPAIR_LEDGER_TARGETS,
  agentRepairTargetKeyV1,
  createAgentRepairLedgerV1,
} from './agentRepairLedger';
import {
  MAX_AGENT_REFUNDED_ATTEMPTS,
  MAX_AGENT_REPAIR_ATTEMPTS_PER_TARGET,
  agentRepairDecisionV1,
} from './agentRepairLoop';

const expectation = (
  metric: 'luminance-p50' | 'contrast-p01-to-p99',
): AgentOutcomeExpectationV1 => ({
  version: AGENT_OUTCOME_EXPECTATION_V1,
  scope: 'whole-image',
  assertions: [{ metric, comparator: 'increase', rangeBp: [200, 600] }],
});

describe('Agent repair ledger (ADR 0026)', () => {
  it('counts attempts per target, so one target never spends another’s', () => {
    const ledger = createAgentRepairLedgerV1();
    expect(ledger.noteAttempt('a')).toBe(1);
    expect(ledger.noteAttempt('a')).toBe(2);
    expect(ledger.noteAttempt('a')).toBe(3);
    // The whole point: 'b' is untouched by three attempts at 'a'.
    expect(ledger.noteAttempt('b')).toBe(1);
  });

  it('keeps distance history per target, so a fresh target reads as first-attempt', () => {
    const ledger = createAgentRepairLedgerV1();
    ledger.noteDistance('a', 400);
    expect(ledger.previousDistanceBp('a')).toBe(400);
    // A run-scoped distance would hand 'b' the value 400 here, and 'b' would be
    // terminated as non-converging on its first attempt for failing to beat a
    // measurement it never took.
    expect(ledger.previousDistanceBp('b')).toBeNull();
  });

  it('records an unmeasurable distance as null rather than dropping the write', () => {
    const ledger = createAgentRepairLedgerV1();
    ledger.noteDistance('a', 400);
    ledger.noteDistance('a', null);
    expect(ledger.previousDistanceBp('a')).toBeNull();
  });

  it('counts refunds across the whole run', () => {
    const ledger = createAgentRepairLedgerV1();
    expect(ledger.refundedThisRun()).toBe(0);
    ledger.noteRefund();
    ledger.noteRefund();
    expect(ledger.refundedThisRun()).toBe(2);
  });

  it('keeps refunds when a target is forgotten, because a refund is already spent', () => {
    const ledger = createAgentRepairLedgerV1();
    ledger.noteAttempt('a');
    ledger.noteRefund();
    ledger.forgetTarget('a');
    expect(ledger.noteAttempt('a')).toBe(1);
    expect(ledger.refundedThisRun()).toBe(1);
  });

  it('clears both scopes on reset', () => {
    const ledger = createAgentRepairLedgerV1();
    ledger.noteAttempt('a');
    ledger.noteRefund();
    ledger.reset();
    expect(ledger.noteAttempt('a')).toBe(1);
    expect(ledger.refundedThisRun()).toBe(0);
  });

  it('evicts the oldest target past the cap instead of growing without limit', () => {
    const ledger = createAgentRepairLedgerV1();
    ledger.noteAttempt('oldest');
    for (let index = 0; index < MAX_AGENT_REPAIR_LEDGER_TARGETS; index += 1)
      ledger.noteAttempt(`target-${index}`);
    // Evicted, so it restarts — conservative, and never unbounded.
    expect(ledger.noteAttempt('oldest')).toBe(1);
  });

  it('derives a stable target key from the expectation, and distinct keys from distinct expectations', () => {
    const key = agentRepairTargetKeyV1(expectation('luminance-p50'));
    expect(agentRepairTargetKeyV1(expectation('luminance-p50'))).toBe(key);
    expect(agentRepairTargetKeyV1(expectation('contrast-p01-to-p99'))).not.toBe(key);
  });

  it('makes refund-cap-reached reachable, which a run-scoped attempt count does not', () => {
    // The regression this module exists for. Spread MAX_AGENT_REFUNDED_ATTEMPTS
    // refunds across enough targets that no single target reaches its attempt
    // limit, then take one more failure. With attempts counted per run, the
    // decision would have returned 'retry-budget-exhausted' after the third
    // attempt of the run and the refund cap could never be observed at all.
    const ledger = createAgentRepairLedgerV1();
    const perTarget = MAX_AGENT_REPAIR_ATTEMPTS_PER_TARGET - 1;
    const targetCount = Math.ceil(MAX_AGENT_REFUNDED_ATTEMPTS / perTarget);

    let attemptsUsed = 0;
    for (let target = 0; target < targetCount; target += 1)
      for (let attempt = 0; attempt < perTarget; attempt += 1) {
        if (ledger.refundedThisRun() >= MAX_AGENT_REFUNDED_ATTEMPTS) break;
        attemptsUsed = ledger.noteAttempt(`target-${target}`);
        expect(attemptsUsed).toBeLessThan(MAX_AGENT_REPAIR_ATTEMPTS_PER_TARGET);
        ledger.noteRefund();
      }

    expect(ledger.refundedThisRun()).toBe(MAX_AGENT_REFUNDED_ATTEMPTS);
    const decision = agentRepairDecisionV1({
      verdict: 'fail',
      distanceBp: 10,
      previousDistanceBp: 400,
      attemptsUsed: ledger.noteAttempt('one-more-target'),
      refundedThisRun: ledger.refundedThisRun(),
      retryEligible: true,
      revert: 'proven',
    });
    expect(decision).toEqual({ kind: 'terminal', outcome: 'refund-cap-reached' });
  });
});
