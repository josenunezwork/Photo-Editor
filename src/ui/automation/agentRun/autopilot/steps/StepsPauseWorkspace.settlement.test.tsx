// @vitest-environment jsdom
import { render, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import type { AgentProcedureTerminalOutcomeProofV3 } from '@/lib/automation/procedure/procedureTerminalOutcomeProofV3';
import { STEPS_PAUSE_COPY } from './stepsPauseCopy';

/**
 * OAS M3 (ADR 0088) — the host adds no control that can settle a run.
 *
 * A run ends as a success on ONE thing: the V3 runner's own terminal-outcome
 * proof, emitted once after its final exact local review and withheld for
 * every non-terminal, reverted or uncertain outcome. ADR 0087 gives a run
 * seven terminal outcomes and none of them is dressable as success, so a
 * person pressing a button in the pause must never be able to record one.
 *
 * The admission shell is stubbed here deliberately: the claim under test is
 * about the buttons THIS HOST renders around the shell, and the stub makes the
 * enumeration exhaustive rather than approximate. The shell's own controls are
 * covered by its own suite; `StepsPauseWorkspace.identity.test.ts` proves this
 * host renders the real shell and not a fork of it.
 */
const shellProps = vi.fn();

vi.mock('./ReviewedProcedureWorkspace', () => ({
  ReviewedProcedureWorkspace: (props: Record<string, unknown>) => {
    shellProps(props);
    return <div data-testid="stub-admission-shell" />;
  },
}));

const { StepsPauseWorkspace } = await import('./StepsPauseWorkspace');

const PROOF = {
  version: 'agent-procedure-terminal-outcome-proof-v3',
  completion: 'complete',
  settlement: 'proven',
  humanReview: 'accepted',
  operationClassCounts: { inspection: 0, branch: 0, mutation: 1, assertion: 0 },
  closedActionClassCounts: { 'set-layer-opacity': 1, 'set-layer-visibility': 0 },
  assertionOutcomeCounts: { passed: 0, failed: 0 },
} as AgentProcedureTerminalOutcomeProofV3;

describe('the steps pause host (ADR 0088)', () => {
  it('renders no control that can settle the run, and settles only on the proof', async () => {
    shellProps.mockClear();
    const onPauseCancelled = vi.fn();
    const onTerminalOutcomeProof = vi.fn();
    const { container: host } = render(
      <StepsPauseWorkspace
        acquireExecutionLease={() => null}
        executionAvailable
        onPauseCancelled={onPauseCancelled}
        onTerminalOutcomeProof={onTerminalOutcomeProof}
        phase="paused"
      />,
    );

    // Every button the host renders in the pause, pressed. None reaches the
    // settlement: the only one there puts the run back where it was.
    const buttons = within(host).getAllByRole('button');
    expect(buttons.map((button) => button.textContent)).toEqual([STEPS_PAUSE_COPY.closeSteps]);
    for (const button of buttons) await userEvent.click(button);
    expect(onTerminalOutcomeProof).not.toHaveBeenCalled();
    expect(onPauseCancelled).toHaveBeenCalledTimes(1);

    // The one path that does settle is the runner's, through the shell.
    const forwarded = shellProps.mock.calls.at(-1)![0] as {
      onTerminalOutcomeProof?: (proof: AgentProcedureTerminalOutcomeProofV3) => void;
    };
    forwarded.onTerminalOutcomeProof?.(PROOF);
    expect(onTerminalOutcomeProof).toHaveBeenCalledTimes(1);
    expect(onTerminalOutcomeProof).toHaveBeenCalledWith(PROOF);
  });

  it('returns from intake through its optional presentation callback without changing admission or settlement', async () => {
    shellProps.mockClear();
    const onAdmissionChange = vi.fn();
    const onCloseIntake = vi.fn();
    const onTerminalOutcomeProof = vi.fn();
    const { container: host } = render(
      <StepsPauseWorkspace
        acquireExecutionLease={() => null}
        executionAvailable
        onAdmissionChange={onAdmissionChange}
        onCloseIntake={onCloseIntake}
        onTerminalOutcomeProof={onTerminalOutcomeProof}
        phase="intake"
      />,
    );

    await userEvent.click(
      within(host).getByRole('button', { name: STEPS_PAUSE_COPY.backToRequest }),
    );
    expect(onCloseIntake).toHaveBeenCalledTimes(1);
    expect(onAdmissionChange).not.toHaveBeenCalled();
    expect(onTerminalOutcomeProof).not.toHaveBeenCalled();
    expect(shellProps).toHaveBeenCalledTimes(1);
    const forwarded = shellProps.mock.calls.at(-1)![0] as Record<string, unknown>;
    expect(forwarded.onTerminalOutcomeProof).toBeUndefined();
  });

  it('keeps intake compatible when its host has no return callback', () => {
    shellProps.mockClear();
    const { container: host } = render(
      <StepsPauseWorkspace
        acquireExecutionLease={() => null}
        executionAvailable
        phase="intake"
      />,
    );
    expect(within(host).queryAllByRole('button')).toEqual([]);
  });
});
