// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import type { AgentRunHistoryEntryV1 } from '@/lib/automation/agent/run/agentRunHistoryStore';
import { AGENT_RUN_PROFILE } from '@/lib/automation/agent/agentRunProtocol';

import { AgentRunInsightsDisclosure } from './AgentRunInsightsDisclosure';

function entry(): AgentRunHistoryEntryV1 {
  return {
    schemaVersion: 1,
    id: 'run-1',
    endedAt: 1_000,
    terminalStatus: 'agent-completed',
    receipt: {
      version: 'agent-run-receipt-v1',
      model: 'gemini-3.6-flash',
      profile: AGENT_RUN_PROFILE,
      budget: { maxTurns: 8, maxMutations: 4, maxVisualObservations: 5 },
      counts: {
        turns: 2,
        provenMutations: 1,
        mutationAuthorityConsumed: 1,
        visualObservations: 0,
      },
      terminal: { stage: 'finished', status: 'agent-completed' },
      journal: [],
      inspections: [],
    },
    goalText: 'brighten the sky',
    telemetry: {
      version: 'agent-run-telemetry-summary-v1',
      elapsedMs: 5_000,
      provider: {
        requestCount: 2,
        totalLatencyMs: 600,
        maxLatencyMs: 400,
        lastLatencyMs: 200,
        recentLatenciesMs: [400, 200],
      },
      turns: { used: 2, cap: 8 },
      mutationAuthority: { used: 1, cap: 4 },
      provenMutations: 1,
      visualObservations: { used: 0, cap: 5 },
    },
  } as unknown as AgentRunHistoryEntryV1;
}

afterEach(cleanup);

describe('AgentRunInsightsDisclosure', () => {
  it('stays collapsed and keeps the chart panel unmounted until it is expanded', async () => {
    render(<AgentRunInsightsDisclosure entries={[entry()]} />);

    const details = screen.getByTestId('agent-run-insights');
    expect(details.hasAttribute('open')).toBe(false);
    expect(screen.queryByLabelText('Agent Run Insights')).toBeNull();

    await userEvent.click(screen.getByText('Insights'));

    expect(await screen.findByLabelText('Agent Run Insights')).toBeTruthy();
    expect(details.hasAttribute('open')).toBe(true);
  });

  it('exposes a keyboard-focusable summary with a stable accessible name', () => {
    render(<AgentRunInsightsDisclosure entries={[entry()]} />);

    const summary = screen
      .getByTestId('agent-run-insights')
      .querySelector('summary');
    expect(summary).toBeTruthy();
    /*
      Measured against the rendered tree rather than an attribute. The
      `aria-label="Insights"` this used to assert REPLACED the computed name,
      dropping the detail line — and with it the "this device only" claim —
      from what assistive technology announces. The guard's stated intent, a
      stable accessible name, survives: it is now read off the name the
      browser actually computes.
    */
    expect(summary?.textContent).toContain('Insights');
    expect(summary?.textContent).toContain('this device only');
    expect(summary?.hasAttribute('aria-label')).toBe(false);
    // And the claim is not clipped out of the visible half either.
    const detail = summary?.querySelector('span > span:last-child');
    expect(detail?.textContent).toContain('this device only');
    expect(detail?.className).not.toContain('truncate');
    summary?.focus();
    expect(document.activeElement).toBe(summary);
  });

  it('renders no interactive control that could act on a run', async () => {
    render(<AgentRunInsightsDisclosure entries={[entry()]} />);
    await userEvent.click(screen.getByText('Insights'));
    await screen.findByLabelText('Agent Run Insights');

    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.queryAllByRole('link')).toHaveLength(0);
    expect(screen.queryAllByRole('textbox')).toHaveLength(0);
  });
});
