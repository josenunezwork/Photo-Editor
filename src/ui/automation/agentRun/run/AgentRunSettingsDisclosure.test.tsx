// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AGENT_RUN_OPERATIONAL_BUDGET } from '@/lib/automation/agent/agentRunBudget';

import { AgentRunSettingsDisclosure } from './AgentRunSettingsDisclosure';
import { presentAgentRunSourceV1 } from './agentRunSourcePresentation';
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
    sourcePresentation: presentAgentRunSourceV1({
      providerVariant: null,
      runSource: 'local-planner',
    }),
    recheckDisabled: false,
    runId: 'run-1',
    spatialGoal: false,
    turns: 0,
    visuals: 0,
  };
}

/*
 * OAS M6 (root's review, finding 4) — the footer renders the rung's truth.
 * Under the reviewed positions it is the profile and the turn counter it has
 * always been; under "Don't stop" it names the seat and what that seat does.
 */
describe('the Run Settings & Privacy footer follows the intake entry', () => {
  it('reads the reviewed profile and counter by default', () => {
    render(<AgentRunSettingsDisclosure {...settingsProps()} />);
    const summary = screen.getByTestId('agent-run-settings').querySelector('summary');
    expect(summary?.textContent).toContain('Interactive S · On-device · bounded local authority');
    expect(summary?.textContent).toContain('0/20 turns');
    expect(summary?.textContent).not.toContain('Make It');
  });

  it('reads the task rung\'s copy and 24-turn ceiling under the task entry', () => {
    render(<AgentRunSettingsDisclosure {...settingsProps()} intakeEntry="autopilot-task" sourcePresentation={presentAgentRunSourceV1({ providerVariant: 'companion', runSource: 'gemini' })} />);
    const summary = screen.getByTestId('agent-run-settings').querySelector('summary');
    expect(summary?.textContent).toContain('Make It · Gemini companion · a new editable copy');
    expect(summary?.textContent).toContain('up to 24 turns');
    expect(summary?.textContent).not.toContain('Interactive S');
    expect(summary?.textContent).not.toContain('0/20');
  });

  it('reads Instant\'s open document and four edits under the instant entry', () => {
    render(<AgentRunSettingsDisclosure {...settingsProps()} intakeEntry="instant-run" />);
    const summary = screen.getByTestId('agent-run-settings').querySelector('summary');
    expect(summary?.textContent).toContain('Make It · On-device · the open document, restore point first');
    expect(summary?.textContent).toContain('up to 4 edits');
    expect(summary?.textContent).not.toContain('bounded local authority');
  });
});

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

describe('AgentRunSettingsDisclosure source locality', () => {
  it.each([
    ['openai-browser', 'OpenAI (your API key)', 'OpenAI'],
    ['gemini-browser', 'Gemini (your API key)', 'Google Gemini'],
  ] as const)('shows %s as a direct-key source without local copy', async (runSource, sourceLabel, recipient) => {
    render(
      <AgentRunSettingsDisclosure
        {...settingsProps()}
        sourcePresentation={presentAgentRunSourceV1({ providerVariant: null, runSource })}
      />,
    );
    const settings = screen.getByTestId('agent-run-settings');
    expect(settings.querySelector('summary')?.textContent).toContain(sourceLabel);
    expect(settings.textContent).not.toContain('Local planner is deterministic and on-device');
    await openSettings();
    expect(settings.textContent).toContain(`${sourceLabel} Transfer Details`);
    expect(settings.textContent).toContain(`sends ${recipient} this exact preview`);
    expect(settings.textContent).not.toContain('Connection Help');
    expect(settings.textContent).not.toContain('Recheck Connection');
  });

  it('keeps an unavailable Gemini source provider-labelled', () => {
    render(
      <AgentRunSettingsDisclosure
        {...settingsProps()}
        sourcePresentation={presentAgentRunSourceV1({ providerVariant: null, runSource: 'gemini' })}
      />,
    );
    const settings = screen.getByTestId('agent-run-settings');
    expect(settings.querySelector('summary')?.textContent).toContain('Gemini unavailable');
    expect(settings.textContent).not.toContain('Local planner is deterministic and on-device');
  });
});
