// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

import { emptyAgentPlanScorecardV1, type AgentPlanScorecardV1 } from '@/lib/automation/agent/plan/agentPlanScorecard';
import { AGENT_PLAN_STANDING_APPROVAL_REVOKED_COPY } from '@/ui/automation/agentRun/workspace/copy';
import { PlanScorecardChip } from './PlanScorecardChip';

afterEach(cleanup);

function scorecard(overrides: Partial<AgentPlanScorecardV1> = {}): AgentPlanScorecardV1 {
  return {
    version: 'agent-plan-scorecard-v1',
    rows: [
      {
        stepIndex: 0,
        metric: 'luminance-p50',
        predicted: 'increase',
        result: 'held',
        deltaBp: 500,
      },
    ],
    heldCount: 3,
    missedCount: 1,
    unmeasuredCount: 1,
    ...overrides,
  };
}

describe('PlanScorecardChip', () => {
  it('renders nothing when the scorecard has no rows — every hosted-provider run', () => {
    const { container } = render(
      <PlanScorecardChip revoked={false} scorecard={emptyAgentPlanScorecardV1()} />,
    );
    expect(container.innerHTML).toBe('');
  });

  it('reports the three counts in words, with no percentage or score', () => {
    render(<PlanScorecardChip revoked={false} scorecard={scorecard()} />);
    const chip = screen.getByTestId('agent-run-plan-scorecard');
    expect(chip.textContent).toContain('Plan predictions: 3 held · 1 missed · 1 not measured');
    expect(chip.textContent).not.toContain('%');
    expect(screen.queryByTestId('agent-run-plan-scorecard-revocation')).toBeNull();
  });

  it('announces a revocation in words when one fired', () => {
    render(<PlanScorecardChip revoked scorecard={scorecard()} />);
    expect(screen.getByTestId('agent-run-plan-scorecard-revocation').textContent).toBe(
      AGENT_PLAN_STANDING_APPROVAL_REVOKED_COPY,
    );
  });

  it('says nothing about revocation when none fired, even with a miss on the board', () => {
    render(<PlanScorecardChip revoked={false} scorecard={scorecard({ missedCount: 1 })} />);
    expect(screen.queryByTestId('agent-run-plan-scorecard-revocation')).toBeNull();
  });

  // Criterion 6.10 guard, exercised directly rather than only by the shared
  // repo-wide grep: no cost-shaped word ever appears in this chip's copy.
  it('never uses cost-shaped words: price, token, quota, usd, or a dollar sign', () => {
    render(<PlanScorecardChip revoked scorecard={scorecard()} />);
    const text = screen.getByTestId('agent-run-plan-scorecard').textContent ?? '';
    expect(/price|token|quota|usd|\$/iu.test(text)).toBe(false);
  });
});
