// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import type { AgentRunContinuationSeedV1 } from '@/lib/automation/agent/agentRunContinuation';
import { RunContinuationCard } from './RunContinuationCard';

const seed: AgentRunContinuationSeedV1 = Object.freeze({
  version: 'agent-run-continuation-v2',
  goal: 'Continue improving the photo.',
  outcomeCode: 'budget-exhausted',
  summaryCodes: Object.freeze([Object.freeze({ code: 'observed', count: 2 })]),
  errorCodes: Object.freeze([Object.freeze({ code: 'budget-exhausted', count: 1 })]),
  mutationCount: 1,
  finalRevision: 4,
  mutationDigest: Object.freeze([Object.freeze({ tool: 'gimpshop.manage_selection', summaryCode: 'executed', outcome: 'ok' })]),
});

describe('RunContinuationCard', () => {
  it('offers one explicit new-run action and bounded local code summary', async () => {
    const onContinue = vi.fn();
    render(<RunContinuationCard onContinue={onContinue} seed={seed} />);
    expect(screen.getByText(/new run with a fresh budget/i)).toBeTruthy();
    expect(screen.getByTestId('agent-run-continuation-summary').textContent).toContain('2 observations');
    expect(screen.getByTestId('agent-run-continuation-digest').textContent).toBe('Previous segment: 1 edit — selection.');
    await userEvent.click(screen.getByRole('button', { name: 'Continue in a New Run' }));
    expect(onContinue).toHaveBeenCalledOnce();
    expect(screen.queryByText(/resumes|remembers|picks up/i)).toBeNull();
  });
});
