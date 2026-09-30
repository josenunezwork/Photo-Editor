// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  AGENT_RUN_ROLLBACK_REFUSAL_COPY,
  AGENT_RUN_ROLLBACK_UNVERIFIED_COPY,
  type AgentRunRollbackOutcomeV1,
  type AgentRunRollbackPlanV1,
} from '@/lib/automation/agent/run/agentRunRollback';

import {
  RunRollbackControl,
  type AvailableRunRollbackPlan,
} from './RunRollbackControl';

afterEach(cleanup);

const availablePlan: AvailableRunRollbackPlan = Object.freeze({
  status: 'available',
  undoSteps: 3,
  fromRevision: 8,
  toRevision: 5,
  mutationCount: 3,
  actionIds: Object.freeze(['a-1', 'a-2', 'a-3']),
});

const unavailablePlan: AgentRunRollbackPlanV1 = Object.freeze({
  status: 'unavailable',
  reason: 'foreign-commands-after-run',
});

function rolledBack(): AgentRunRollbackOutcomeV1 {
  return Object.freeze({ status: 'rolled-back', undoSteps: 3, toRevision: 5 });
}

function expectConfirmationDescription(button: HTMLElement, paragraph: HTMLParagraphElement | null) {
  expect(paragraph).not.toBeNull();
  expect(paragraph?.id).toBeTruthy();
  const description = paragraph?.textContent?.trim() ?? '';
  expect(description).not.toBe('');
  expect(document.getElementById(button.getAttribute('aria-describedby') ?? '')).toBe(paragraph);
  expect(screen.getByRole('button', {
    name: button.textContent?.trim(),
    description,
  })).toBe(button);
}

describe('RunRollbackControl', () => {
  it('renders an unavailable plan as quiet enum copy with no button', () => {
    render(
      <RunRollbackControl onRollback={vi.fn()} plan={unavailablePlan} />,
    );
    expect(
      screen.getByText(
        AGENT_RUN_ROLLBACK_REFUSAL_COPY['foreign-commands-after-run'],
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('requires two explicit presses and names exactly what will happen', async () => {
    const user = userEvent.setup();
    const port = vi.fn(async () => rolledBack());
    render(<RunRollbackControl onRollback={port} plan={availablePlan} />);

    await user.click(
      screen.getByRole('button', { name: 'Undo This Entire Run…' }),
    );
    expect(port).not.toHaveBeenCalled();
    const confirmation = screen.getByText(
      /press native Undo 3 times to remove this run's 3 committed changes, returning the document from revision 8 to revision 5/,
    );
    expect(confirmation.textContent).toContain(
      'stays available to native Redo',
    );
    for (const name of ['Cancel', 'Confirm: Undo Entire Run']) {
      expectConfirmationDescription(screen.getByRole('button', { name }), confirmation.closest('p'));
    }

    await user.click(
      screen.getByRole('button', { name: 'Confirm: Undo Entire Run' }),
    );
    expect(port).toHaveBeenCalledTimes(1);
    expect(port).toHaveBeenCalledWith(availablePlan);
  });

  it('never auto-confirms: the confirmation waits indefinitely with no timer', () => {
    vi.useFakeTimers();
    try {
      const port = vi.fn(async () => rolledBack());
      render(<RunRollbackControl onRollback={port} plan={availablePlan} />);
      fireEvent.click(
        screen.getByRole('button', { name: 'Undo This Entire Run…' }),
      );
      vi.advanceTimersByTime(60_000);
      expect(port).not.toHaveBeenCalled();
      expect(
        screen.getByRole('button', { name: 'Confirm: Undo Entire Run' }),
      ).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('cancel returns to the initial affordance without calling the port', async () => {
    const user = userEvent.setup();
    const port = vi.fn(async () => rolledBack());
    render(<RunRollbackControl onRollback={port} plan={availablePlan} />);
    await user.click(
      screen.getByRole('button', { name: 'Undo This Entire Run…' }),
    );
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    expect(document.activeElement).toBe(cancel);
    await user.click(cancel);
    expect(port).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Undo This Entire Run…' }),
    );
  });

  it('withdraws an open confirmation when the plan flips unavailable', async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <RunRollbackControl onRollback={vi.fn()} plan={availablePlan} />,
    );
    await user.click(
      screen.getByRole('button', { name: 'Undo This Entire Run…' }),
    );
    rerender(<RunRollbackControl onRollback={vi.fn()} plan={unavailablePlan} />);
    await waitFor(() => {
      expect(
        screen.queryByRole('button', { name: 'Confirm: Undo Entire Run' }),
      ).toBeNull();
    });
    expect(
      screen.getByText(
        AGENT_RUN_ROLLBACK_REFUSAL_COPY['foreign-commands-after-run'],
      ),
    ).toBeTruthy();
  });

  it.each(['Confirm: Undo Entire Run', 'Cancel'])(
    'moves focus from the withdrawn %s control to its refusal', async (buttonName) => {
      const user = userEvent.setup();
      const { rerender } = render(
        <RunRollbackControl onRollback={vi.fn()} plan={availablePlan} />,
      );
      await user.click(screen.getByRole('button', { name: 'Undo This Entire Run…' }));
      const ownedButton = screen.getByRole('button', { name: buttonName });
      ownedButton.focus();
      rerender(<RunRollbackControl onRollback={vi.fn()} plan={unavailablePlan} />);
      const refusal = screen.getByText(
        AGENT_RUN_ROLLBACK_REFUSAL_COPY['foreign-commands-after-run'],
      ).closest('p');
      expect(refusal).not.toBeNull();
      expect(document.activeElement).toBe(refusal);
    },
  );

  it('does not take external focus when withdrawing confirmation', async () => {
    const user = userEvent.setup();
    const port = vi.fn();
    const { rerender } = render(<>
      <button type="button">Other editor control</button>
      <RunRollbackControl onRollback={port} plan={availablePlan} />
    </>);
    await user.click(screen.getByRole('button', { name: 'Undo This Entire Run…' }));
    const outside = screen.getByRole('button', { name: 'Other editor control' });
    outside.focus();
    rerender(<>
      <button type="button">Other editor control</button>
      <RunRollbackControl onRollback={port} plan={unavailablePlan} />
    </>);
    expect(document.activeElement).toBe(outside);
    expect(port).not.toHaveBeenCalled();
  });

  it('disables while in flight and calls the port exactly once', async () => {
    const user = userEvent.setup();
    let settle: ((outcome: AgentRunRollbackOutcomeV1) => void) | null = null;
    const port = vi.fn(
      () =>
        new Promise<AgentRunRollbackOutcomeV1>((resolve) => {
          settle = resolve;
        }),
    );
    render(<>
      <button type="button">Other editor control</button>
      <RunRollbackControl onRollback={port} plan={availablePlan} />
    </>);
    await user.click(
      screen.getByRole('button', { name: 'Undo This Entire Run…' }),
    );
    await user.click(
      screen.getByRole('button', { name: 'Confirm: Undo Entire Run' }),
    );
    const busy = screen.getByRole('button', {
      name: 'Rolling Back Entire Run…',
    }) as HTMLButtonElement;
    expect(busy.disabled).toBe(true);
    await user.click(busy);
    expect(port).toHaveBeenCalledTimes(1);
    const outside = screen.getByRole('button', { name: 'Other editor control' });
    await user.click(outside);
    expect(document.activeElement).toBe(outside);
    settle!(rolledBack());
    await waitFor(() => {
      expect(screen.getByRole('status')).toBeTruthy();
    });
    expect(document.activeElement).toBe(outside);
  });

  it('announces a verified rollback via role=status and moves focus to it', async () => {
    const user = userEvent.setup();
    const port = vi.fn(async () => rolledBack());
    render(<RunRollbackControl onRollback={port} plan={availablePlan} />);
    await user.click(
      screen.getByRole('button', { name: 'Undo This Entire Run…' }),
    );
    await user.click(
      screen.getByRole('button', { name: 'Confirm: Undo Entire Run' }),
    );
    const status = await screen.findByRole('status');
    expect(status.textContent).toContain(
      'Rolled back this entire run: 3 changes undone',
    );
    expect(status.textContent).toContain('revision 5');
    expect(status.textContent).toContain('Redo remains available');
    await waitFor(() => {
      expect(document.activeElement).toBe(status);
    });
  });

  it('renders an unverified rollback as a distinct needs-attention alert', async () => {
    const user = userEvent.setup();
    const port = vi.fn(
      async (): Promise<AgentRunRollbackOutcomeV1> =>
        Object.freeze({
          status: 'rollback-unverified',
          code: 'revision-not-restored',
          undoStepsTaken: 3,
          observedRevision: 7,
        }),
    );
    render(<RunRollbackControl onRollback={port} plan={availablePlan} />);
    await user.click(
      screen.getByRole('button', { name: 'Undo This Entire Run…' }),
    );
    await user.click(
      screen.getByRole('button', { name: 'Confirm: Undo Entire Run' }),
    );
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Rollback needs attention:');
    expect(alert.textContent).toContain(
      AGENT_RUN_ROLLBACK_UNVERIFIED_COPY['revision-not-restored'],
    );
    expect(alert.textContent).not.toContain('Rolled back this entire run');
    await waitFor(() => {
      expect(document.activeElement).toBe(alert);
    });
    // The result is final: no retry affordance appears.
    expect(screen.queryByRole('button')).toBeNull();
    expect(port).toHaveBeenCalledTimes(1);
  });

  it('renders a click-time refusal as a settled, quiet status', async () => {
    const user = userEvent.setup();
    const port = vi.fn(
      async (): Promise<AgentRunRollbackOutcomeV1> =>
        Object.freeze({
          status: 'refused',
          reason: 'execution-owner-active',
        }),
    );
    render(<RunRollbackControl onRollback={port} plan={availablePlan} />);
    await user.click(
      screen.getByRole('button', { name: 'Undo This Entire Run…' }),
    );
    await user.click(
      screen.getByRole('button', { name: 'Confirm: Undo Entire Run' }),
    );
    const status = await screen.findByRole('status');
    expect(status.textContent).toContain('Rollback did not run.');
    expect(status.textContent).toContain(
      'Another run or procedure currently owns execution.',
    );
  });

  it('classifies a rejected port conservatively as needs attention, never retried', async () => {
    const user = userEvent.setup();
    const port = vi.fn(async (): Promise<AgentRunRollbackOutcomeV1> => {
      throw new Error('port failed');
    });
    render(<RunRollbackControl onRollback={port} plan={availablePlan} />);
    await user.click(
      screen.getByRole('button', { name: 'Undo This Entire Run…' }),
    );
    await user.click(
      screen.getByRole('button', { name: 'Confirm: Undo Entire Run' }),
    );
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(
      AGENT_RUN_ROLLBACK_UNVERIFIED_COPY['undo-interrupted'],
    );
    expect(port).toHaveBeenCalledTimes(1);
  });

  it.each(['{Enter}', ' '])('is fully keyboard operable end to end from %s', async (revealKey) => {
    const user = userEvent.setup();
    const port = vi.fn(async () => rolledBack());
    render(<RunRollbackControl onRollback={port} plan={availablePlan} />);
    await user.tab();
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Undo This Entire Run…' }),
    );
    await user.keyboard(revealKey);
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    expect(document.activeElement).toBe(cancel);
    expectConfirmationDescription(cancel, cancel.closest('section')?.querySelector('p') ?? null);
    expect(port).not.toHaveBeenCalled();
    await user.keyboard(' ');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Undo This Entire Run…' }));
    expect(port).not.toHaveBeenCalled();
    await user.keyboard(revealKey);
    await user.tab({ shift: true });
    const confirm = screen.getByRole('button', { name: 'Confirm: Undo Entire Run' });
    expect(document.activeElement).toBe(confirm);
    expectConfirmationDescription(confirm, confirm.closest('section')?.querySelector('p') ?? null);
    await user.keyboard('{Enter}');
    expect(port).toHaveBeenCalledTimes(1);
    const status = await screen.findByRole('status');
    await waitFor(() => {
      expect(document.activeElement).toBe(status);
    });
  });

  it('pluralizes honestly for a single-change run', async () => {
    const user = userEvent.setup();
    const singleChange: AvailableRunRollbackPlan = Object.freeze({
      status: 'available',
      undoSteps: 1,
      fromRevision: 6,
      toRevision: 5,
      mutationCount: 1,
      actionIds: Object.freeze(['a-1']),
    });
    render(<RunRollbackControl onRollback={vi.fn()} plan={singleChange} />);
    expect(
      screen.getByText(/the state before this run's 1 committed change\./),
    ).toBeTruthy();
    await user.click(
      screen.getByRole('button', { name: 'Undo This Entire Run…' }),
    );
    expect(
      screen.getByText(/press native Undo 1 time to remove this run's 1 committed change,/),
    ).toBeTruthy();
  });
});
