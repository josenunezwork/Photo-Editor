// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AGENT_RUN_OPERATIONAL_BUDGET } from '@/lib/automation/agent/agentRunBudget';

import { AgentRunSettingsDisclosure } from './AgentRunSettingsDisclosure';
import {
  AGENT_TRUST_DIAL_TIGHTENED_POLICY_GUARD_COPY,
  agentOperationPolicyDegradedSentenceV1,
} from '@/ui/automation/agentRun/workspace/copy';

afterEach(cleanup);

function settingsProps() {
  return {
    authorityLocked: false,
    authorityProfile: 'interactive-s' as const,
    authorityProfileLabel: 'Interactive S',
    bindProjectLProfile: vi.fn(),
    budget: AGENT_RUN_OPERATIONAL_BUDGET,
    checkpointDisabled: false,
    documentId: 'doc-1',
    hasActiveLease: false,
    mutations: 0,
    onAllowlistChange: vi.fn(),
    onOpenProcedureSetup: vi.fn(),
    onRecheckCompanion: vi.fn(),
    onSaveCheckpoint: vi.fn(),
    onSelectAuthorityProfile: vi.fn(),
    onTrustPolicyChange: vi.fn(),
    operationPolicySummary: {
      askCount: 0,
      blockCount: 0,
      tightenedCount: 0,
      totalCount: 23,
    },
    providerConnected: false,
    providerVariant: null,
    recheckDisabled: false,
    runId: 'run-1',
    spatialGoal: false,
    turns: 0,
    visuals: 0,
  };
}

async function openSettings() {
  const user = userEvent.setup();
  await user.click(
    screen.getByText('Run Settings & Privacy').closest('summary')!,
  );
}

function expectEveryGrantDisabled() {
  const grantButtons = screen.getAllByRole('button', {
    name: /Allow .* until milestone review/i,
  }) as HTMLButtonElement[];
  expect(grantButtons.length).toBeGreaterThan(0);
  expect(grantButtons.every((button) => button.disabled)).toBe(true);
}

describe('AgentRunSettingsDisclosure operation-policy trust guard', () => {
  it('threads an aggregate saved-policy tightening into a fail-closed dial', async () => {
    const props = settingsProps();
    render(
      <AgentRunSettingsDisclosure
        {...props}
        operationPolicySummary={{
          askCount: 1,
          blockCount: 0,
          tightenedCount: 1,
          totalCount: 23,
        }}
      />,
    );
    await openSettings();

    expect(
      screen.getByText(AGENT_TRUST_DIAL_TIGHTENED_POLICY_GUARD_COPY),
    ).toBeTruthy();
    await waitFor(expectEveryGrantDisabled);
  });

  it('keeps every grant disabled while the saved policy is unreadable', async () => {
    const props = settingsProps();
    render(
      <AgentRunSettingsDisclosure
        {...props}
        operationPolicyDegradedCode="policy-storage-unavailable"
      />,
    );
    await openSettings();

    expect(
      screen.getAllByText(
        agentOperationPolicyDegradedSentenceV1('policy-storage-unavailable'),
      ).length,
    ).toBeGreaterThan(0);
    await waitFor(expectEveryGrantDisabled);
  });
});
