import { describe, expect, it } from 'vitest';
import { CONTEXT_OUTCOME_KINDS } from './contextTypes';
import { buildProjectContext, type ProjectContextEvent } from './projectContext';
import { DENIED_ADJUSTMENT_REASONS, adjustmentFor, inferProjectAdjustments } from './projectInference';

describe('inference deny list', () => {
  it('lists exactly the reasons the brief forbids', () => {
    expect([...DENIED_ADJUSTMENT_REASONS].sort()).toEqual(
      ['logo-uncertain', 'mark-overlap', 'person-or-animal', 'product-print-changed', 'unknown']);
  });

  it('never adjusts a denied reason, whichever outcome fills 50 events across 5 runs', () => {
    for (const reason of DENIED_ADJUSTMENT_REASONS) {
      for (const outcome of CONTEXT_OUTCOME_KINDS) {
        const events: ProjectContextEvent[] = Array.from({ length: 50 }, (_, i) =>
          ({ jobId: `run-${i % 5}`, ordinal: i, reason, outcome, at: 100 + i }));
        const adjustments = inferProjectAdjustments(buildProjectContext(events, 10_000));
        if (adjustments.length) throw new Error(`denied reason ${reason} got an adjustment for ${outcome}`);
        expect(adjustmentFor({ version: 1, native: { width: 1, height: 1 }, holdReason: 'unknown' }, adjustments)).toBeNull();
      }
    }
  });

  it('adjustmentFor refuses a denied reason even when handed an adjustment for it', () => {
    const forged = [{ version: 1, reason: 'person-or-animal', kind: 'check-first',
      why: { sentence: 'x', evidence: { outcome: 'omit', reason: 'person-or-animal', photos: 9, runs: 9 } } }] as const;
    expect(adjustmentFor({ version: 1, native: { width: 1, height: 1 }, holdReason: 'person-or-animal' }, forged)).toBeNull();
  });

  it('allowed reasons with 50 matching outcomes still adjust (the guard is not blanket)', () => {
    const events: ProjectContextEvent[] = Array.from({ length: 50 }, (_, i) =>
      ({ jobId: `run-${i % 5}`, ordinal: i, reason: 'source-enlargement-required', outcome: 'keep-size', at: 100 + i }));
    expect(inferProjectAdjustments(buildProjectContext(events, 10_000))).toHaveLength(1);
  });
});
