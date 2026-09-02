// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AgentRunContinuationSeedV1 } from '@/lib/automation/agent/run/agentRunContinuation';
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
  afterEach(cleanup);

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

  it('renders nothing about a remainder when none is handed over', () => {
    render(<RunContinuationCard onContinue={vi.fn()} seed={seed} />);
    expect(screen.queryByTestId('agent-run-continuation-unserved')).toBeNull();
  });

  it('renders the bounded unserved-clause remainder without memory claims', () => {
    render(
      <RunContinuationCard
        onContinue={vi.fn()}
        seed={seed}
        unservedClauses={[
          { text: 'blur the background', reason: 'No matching local capability.' },
          { text: 'sharpen the subject', reason: 'Budget ended before this clause.' },
        ]}
      />,
    );
    const remainder = screen.getByTestId('agent-run-continuation-unserved');
    expect(remainder.textContent).toContain('Not done in the last segment');
    expect(remainder.textContent).toContain('blur the background');
    expect(remainder.textContent).toContain('sharpen the subject');
    expect(remainder.textContent).toContain('Budget ended before this clause.');
    // The two shipped consent-copy pins hold with the remainder mounted.
    expect(screen.getByText(/new run with a fresh budget/i)).toBeTruthy();
    expect(screen.queryByText(/resumes|remembers|picks up/i)).toBeNull();
  });

  it('caps the rendered remainder at the handoff bound', () => {
    render(
      <RunContinuationCard
        onContinue={vi.fn()}
        seed={seed}
        unservedClauses={Array.from({ length: 12 }, (_, index) => ({
          text: `clause ${String(index)}`,
          reason: 'unserved',
        }))}
      />,
    );
    const remainder = screen.getByTestId('agent-run-continuation-unserved');
    expect(remainder.querySelectorAll('li')).toHaveLength(8);
  });
});
