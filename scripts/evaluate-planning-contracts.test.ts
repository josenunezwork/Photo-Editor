import { readFileSync } from 'node:fs';

import { describe, expect, it, vi } from 'vitest';

import { assertPlanningContractReportText, closedSchemaFingerprint, evaluatePlanningContracts, planningContractReportPath, planningContractReportText } from './evaluate-planning-contracts';

describe('planning contract matrix', () => {
  it('uses synthetic responders only, consumes no forbidden third repair, and preserves no rejected sentinel in correction prompts', async () => {
    const fetchSpy = vi.fn(() => { throw new Error('Network access is forbidden in the planning contract matrix.'); });
    vi.stubGlobal('fetch', fetchSpy);
    try {
      const matrix = await evaluatePlanningContracts();
      expect(matrix['ai-no-call-valid']).toMatchObject({ outcome: 'accepted', requests: 2, liveProviderCalls: 0 });
      expect(matrix['ai-no-call-invalid-third-not-consumed']).toMatchObject({ outcome: 'rejected', requests: 2, correctionCount: 1 });
      expect(matrix['project-no-call-invalid-third-not-consumed']).toMatchObject({ outcome: 'rejected', requests: 2, correctionCount: 1 });
      expect(matrix['project-describe-valid']).toMatchObject({ outcome: 'accepted', requests: 2, followUpCount: 1, correctionCount: 0 });
      expect(matrix['project-describe-invalid-valid']).toMatchObject({ outcome: 'accepted', requests: 3, followUpCount: 2, correctionCount: 1 });
      expect(matrix['ai-invalid-dto-valid']).toMatchObject({ outcome: 'accepted', requests: 2, correctionCount: 1 });
      expect(matrix['project-describe-invalid-valid']).toMatchObject({ outcome: 'accepted', requests: 3, terminalRound: 3 });
      expect(matrix['reject-multiple-calls']).toMatchObject({ outcome: 'rejected', requests: 1 });
      expect(matrix['reject-nested-prose-with-empty-top-level']).toMatchObject({ outcome: 'rejected', requests: 1 });
      expect(Object.values(matrix).every((entry) => entry.forbiddenSentinelLeak === false && entry.liveProviderCalls === 0)).toBe(true);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('generates deterministic bytes and detects stale text without rewriting the report', async () => {
    const expected = await planningContractReportText();
    expect(await planningContractReportText()).toBe(expected);
    const report = readFileSync(planningContractReportPath, 'utf8');
    expect(() => assertPlanningContractReportText(expected, expected)).not.toThrow();
    expect(() => assertPlanningContractReportText(report + 'stale', expected)).toThrow('Planning contract report is stale');
    expect(report).toContain('Configured output-token ceilings are limits');
    expect(report).not.toContain('data:image');
    expect(report).not.toContain('Synthetic AI Treatment contract matrix goal');
    expect(report).not.toContain('FORBIDDEN_MATRIX_SENTINEL');
  });

  it('fingerprints closed schema metadata, not names alone', () => {
    const base = [{ tool_choice: 'auto' as const, tools: [{ description: 'A', name: 'gimpshop_submit_project_intent', parameters: { type: 'object' }, strict: false as const, type: 'function' as const }] }];
    const drifted = [{ tool_choice: 'auto' as const, tools: [{ description: 'B', name: 'gimpshop_submit_project_intent', parameters: { type: 'object' }, strict: false as const, type: 'function' as const }] }];
    expect(JSON.stringify(base)).toHaveLength(JSON.stringify(drifted).length);
    expect(closedSchemaFingerprint(base)).not.toBe(closedSchemaFingerprint(drifted));
  });
});
