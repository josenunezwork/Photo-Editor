import { describe, expect, it } from 'vitest';

import type { AgentRepairFailureContextEntryV1 } from '@/lib/automation/agent/review/agentRepairLoop';
import { repairOutlookV1 } from './repairOutlook';

const UNDERSHOOT: AgentRepairFailureContextEntryV1 = Object.freeze({
  metric: 'alpha-nontransparent-coverage',
  comparator: 'decrease',
  targetBp: [200, 900] as const,
  observedBp: 50,
  deltaBp: -50,
  shortfallBp: 150,
});

const OVERSHOOT: AgentRepairFailureContextEntryV1 = Object.freeze({
  metric: 'luminance-p50',
  comparator: 'increase',
  targetBp: [100, 500] as const,
  observedBp: 1000,
  deltaBp: 1000,
  shortfallBp: -500,
});

const base = {
  attemptsUsed: 1,
  maxAttempts: 3,
  distanceBp: 150,
  previousDistanceBp: null,
  shortfall: [UNDERSHOOT],
} as const;

describe('repairOutlookV1', () => {
  it("gives 'first-attempt' for a null previous distance — null is never read as 0", () => {
    // Reading the null as zero would compare 150 < 0 and render every first
    // miss as "no closer".
    expect(repairOutlookV1({ ...base }).trend).toBe('first-attempt');
  });

  it("gives 'unmeasured' with a null distance when the aggregate is null, never a 0 figure", () => {
    const outlook = repairOutlookV1({
      ...base,
      distanceBp: null,
      previousDistanceBp: 400,
    });
    expect(outlook.trend).toBe('unmeasured');
    expect(outlook.distanceBp).toBe(null);
  });

  it("gives 'closer' exactly when the distance shrank strictly", () => {
    expect(
      repairOutlookV1({ ...base, distanceBp: 150, previousDistanceBp: 400 })
        .trend,
    ).toBe('closer');
  });

  it("gives 'no-closer' when the distance held or grew", () => {
    expect(
      repairOutlookV1({ ...base, distanceBp: 400, previousDistanceBp: 400 })
        .trend,
    ).toBe('no-closer');
    expect(
      repairOutlookV1({ ...base, distanceBp: 500, previousDistanceBp: 400 })
        .trend,
    ).toBe('no-closer');
  });

  it('counts the attempts remaining and never goes negative', () => {
    expect(repairOutlookV1({ ...base, attemptsUsed: 1 }).attemptsRemaining).toBe(
      2,
    );
    expect(
      repairOutlookV1({ ...base, attemptsUsed: 5 }).attemptsRemaining,
    ).toBe(0);
  });

  it('maps each signed shortfall to its instruction direction: positive raises, negative lowers', () => {
    const outlook = repairOutlookV1({
      ...base,
      shortfall: [UNDERSHOOT, OVERSHOOT],
    });
    expect(outlook.corrections).toEqual([
      { metric: 'alpha-nontransparent-coverage', direction: 'raise' },
      { metric: 'luminance-p50', direction: 'lower' },
    ]);
  });
});
