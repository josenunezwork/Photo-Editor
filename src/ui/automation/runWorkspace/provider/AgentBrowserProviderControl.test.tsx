// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MAX_AGENT_PROVIDER_REQUESTS_PER_TURN_V1 } from '@/lib/automation/agent/agentProviderTurn';

import { AgentBrowserProviderControl } from './AgentBrowserProviderControl';

afterEach(cleanup);

function renderControl(
  overrides: Partial<Parameters<typeof AgentBrowserProviderControl>[0]> = {},
) {
  return render(
    <AgentBrowserProviderControl
      armed={false}
      disabled={false}
      effectiveSource="openai-browser"
      maxTurns={8}
      onArmedChange={vi.fn()}
      onForgetKey={vi.fn()}
      onSaveKey={vi.fn()}
      storedSources={['openai-browser']}
      {...overrides}
    />,
  );
}

describe('the arming card spend disclosure (AX8)', () => {
  it('states the request ceiling derived from the per-turn cap, never a literal', () => {
    renderControl({ maxTurns: 8 });
    const spend = screen.getByTestId('agent-browser-provider-spend');
    const ceiling = 8 * MAX_AGENT_PROVIDER_REQUESTS_PER_TURN_V1;
    expect(spend.textContent).toContain(
      `at most ${String(ceiling)} requests`,
    );
    expect(spend.textContent).toContain('up to 8 turns');
    expect(spend.textContent).toContain(
      `up to ${String(MAX_AGENT_PROVIDER_REQUESTS_PER_TURN_V1)} requests in a turn`,
    );
  });

  it('names the recipient that actually receives the bytes, per source', () => {
    renderControl({ effectiveSource: 'openai-browser' });
    const spend = screen.getByTestId('agent-browser-provider-spend');
    expect(within(spend).getByText(/OpenAI/)).toBeTruthy();
    expect(spend.textContent).not.toMatch(/Gemini/);
    cleanup();
    renderControl({ effectiveSource: 'gemini-browser' });
    expect(
      screen.getByTestId('agent-browser-provider-spend').textContent,
    ).toContain('Google Gemini');
  });

  it('renders no spend statement and no arming control without a BYO-key source', () => {
    renderControl({ effectiveSource: null });
    expect(screen.queryByTestId('agent-browser-provider-spend')).toBeNull();
    expect(screen.queryByTestId('agent-browser-provider-arm')).toBeNull();
  });

  /**
   * Guard B (`AgentRunCompareDialog.test.tsx` "shows no currency figures, and
   * says plainly that timings are not costs") extended, not weakened, to the
   * arming card: the identical currency pin over the new surface, plus the
   * same one-vocabulary claim (`agentRunComparison.ts`'s "never a cost or a
   * price", verbatim).
   */
  it('shows no currency figures, and says plainly that its counts are not costs', () => {
    renderControl();
    expect(document.body.textContent).not.toMatch(/[$€£]|billing/i);
    expect(document.body.textContent).toContain('never a cost or a price');
  });

  it('keeps the arming gesture beside, not behind, the spend statement', () => {
    renderControl();
    expect(screen.getByTestId('agent-browser-provider-arm-input')).toBeTruthy();
    expect(screen.getByTestId('agent-browser-provider-spend')).toBeTruthy();
  });

  /**
   * ADR 0046 recipient-label pin, made mechanical: the spend sentence must
   * derive its recipient from the shared `agentRunProviderRecipientLabelV1`,
   * never from the file-local picker map. The two maps agree today, so a
   * rendered-output assertion cannot tell them apart — this source scan is
   * what makes bypassing the shared label a red test rather than a silent
   * re-creation of the wrong-recipient consent bug
   * (`providerRecipientCopy.test.ts:11-23`).
   */
  it('derives the spend recipient through the shared ADR 0046 label', () => {
    const source = readFileSync(
      join(import.meta.dirname, 'AgentBrowserProviderControl.tsx'),
      'utf8',
    );
    const start = source.indexOf('projectAgentRunSpendDisclosureV1({ maxTurns })');
    expect(start).toBeGreaterThan(0);
    const spendBlock = source.slice(start, source.indexOf('</p>', start));
    expect(spendBlock).toContain('agentRunProviderRecipientLabelV1(');
    expect(spendBlock).not.toContain('PROVIDER_LABELS');
  });
});
