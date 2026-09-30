// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  AGENT_RUN_ROLLBACK_REFUSAL_COPY,
  AGENT_RUN_ROLLBACK_UNVERIFIED_COPY,
  type AgentRunRollbackOutcomeV1,
} from '@/lib/automation/agent/run/agentRunRollback';

import {
  RunCheckpointList,
  type RunCheckpointOfferV1,
} from './RunCheckpointList';
import type { AvailableRunRollbackPlan } from './RunRollbackControl';
import { runCheckpointCancelAccessibleName } from './runCheckpointCopy';

afterEach(cleanup);

function plan(undoSteps: number, toRevision: number): AvailableRunRollbackPlan {
  return Object.freeze({
    status: 'available',
    undoSteps,
    fromRevision: 9,
    toRevision,
    mutationCount: undoSteps,
    actionIds: Object.freeze(
      Array.from({ length: undoSteps }, (_value, index) => `a-${index}`),
    ),
  });
}

/** A four-mutation run: checkpoints 1…3, newest first. */
function offers(): readonly RunCheckpointOfferV1[] {
  return Object.freeze([
    Object.freeze({ index: 3, plan: plan(1, 8) }),
    Object.freeze({ index: 2, plan: plan(2, 7) }),
    Object.freeze({ index: 1, plan: plan(3, 6) }),
  ]);
}

function expectCheckpointDescription(
  button: HTMLElement,
  accessibleName: string,
): HTMLParagraphElement {
  const paragraph = button.closest('li')?.querySelector('p');
  expect(paragraph).toBeTruthy();
  if (!paragraph) throw new Error('Missing checkpoint confirmation paragraph');
  expect(paragraph.id).not.toBe('');
  const description = paragraph.textContent?.trim() ?? '';
  expect(description).not.toBe('');
  expect(description).toContain('Rewinding will press native Undo');
  expect(
    document.getElementById(button.getAttribute('aria-describedby') ?? ''),
  ).toBe(paragraph);
  expect(screen.getByRole('button', {
    name: accessibleName,
    description,
  })).toBe(button);
  return paragraph;
}

describe('RunCheckpointList', () => {
  it('renders nothing when there is no offer', () => {
    const { container } = render(
      <RunCheckpointList offers={[]} onRewind={vi.fn()} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('renders one row per strictly partial checkpoint, newest first, at most three', () => {
    render(<RunCheckpointList offers={offers()} onRewind={vi.fn()} />);
    const buttons = screen.getAllByRole('button');
    // Checkpoint 0 is the whole run (owned by RunRollbackControl) and
    // checkpoint N is the current state, so a four-mutation run offers three.
    expect(buttons).toHaveLength(3);
    expect(buttons.map((button) => button.textContent)).toEqual([
      'Rewind to Checkpoint 3…',
      'Rewind to Checkpoint 2…',
      'Rewind to Checkpoint 1…',
    ]);
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
  });

  it('takes two presses per rewind, and passes the reviewed plan with its index', async () => {
    const onRewind = vi.fn(
      async (): Promise<AgentRunRollbackOutcomeV1> =>
        Object.freeze({ status: 'rolled-back', undoSteps: 2, toRevision: 7 }),
    );
    const user = userEvent.setup();
    const rows = offers();
    render(<RunCheckpointList offers={rows} onRewind={onRewind} />);
    await user.click(screen.getByRole('button', { name: 'Rewind to Checkpoint 2…' }));
    // The reveal alone must never execute.
    expect(onRewind).not.toHaveBeenCalled();
    const confirm = screen.getByRole('button', {
      name: 'Confirm: Rewind to Checkpoint 2',
    });
    const cancel = screen.getByRole('button', {
      name: runCheckpointCancelAccessibleName(2),
    });
    const paragraph = expectCheckpointDescription(confirm, 'Confirm: Rewind to Checkpoint 2');
    expect(expectCheckpointDescription(cancel, runCheckpointCancelAccessibleName(2)))
      .toBe(paragraph);
    await user.click(confirm);
    expect(paragraph.isConnected).toBe(false);
    expect(onRewind).toHaveBeenCalledTimes(1);
    expect(onRewind).toHaveBeenCalledWith(rows[1]!.plan, 2);
  });

  it("agrees the confirmation's noun with the run's total, not the removal count", async () => {
    const user = userEvent.setup();
    // A three-mutation run rewound to checkpoint 2 removes exactly one change,
    // but the run itself has three; "of this run's change" would be wrong.
    render(
      <RunCheckpointList
        offers={[Object.freeze({ index: 2, plan: plan(1, 7) })]}
        onRewind={vi.fn()}
      />,
    );
    await user.click(
      screen.getByRole('button', { name: 'Rewind to Checkpoint 2…' }),
    );
    const confirmation = screen.getByText(/Rewinding will press native Undo/);
    expect(confirmation.textContent).toContain(
      "to remove the last 1 of this run's changes, keeping the first 2",
    );
    expect(confirmation.textContent).not.toContain("this run's change,");
  });

  it('never auto-confirms: the confirmation waits indefinitely with no timer', () => {
    vi.useFakeTimers();
    try {
      const onRewind = vi.fn();
      render(<RunCheckpointList offers={offers()} onRewind={onRewind} />);
      fireEvent.click(
        screen.getByRole('button', { name: 'Rewind to Checkpoint 2…' }),
      );
      vi.advanceTimersByTime(60_000);
      expect(onRewind).not.toHaveBeenCalled();
      expect(
        screen.getByRole('button', { name: 'Confirm: Rewind to Checkpoint 2' }),
      ).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('cancels back to idle without executing', async () => {
    const onRewind = vi.fn();
    const user = userEvent.setup();
    render(<RunCheckpointList offers={offers()} onRewind={onRewind} />);
    const reveal3 = screen.getByRole('button', { name: 'Rewind to Checkpoint 3…' });
    const reveal1 = screen.getByRole('button', { name: 'Rewind to Checkpoint 1…' });
    await user.click(reveal3);
    const cancel3 = screen.getByRole('button', {
      name: runCheckpointCancelAccessibleName(3),
    });
    const confirm3 = screen.getByRole('button', {
      name: 'Confirm: Rewind to Checkpoint 3',
    });
    const description3 = expectCheckpointDescription(confirm3, 'Confirm: Rewind to Checkpoint 3');
    expect(expectCheckpointDescription(cancel3, runCheckpointCancelAccessibleName(3)))
      .toBe(description3);
    expect(description3.textContent).toContain('native Undo 1 time to remove the last 1');
    expect(description3.textContent).toContain('keeping the first 3');
    expect(description3.textContent).toContain('from revision 9 to revision 8');
    expect(description3.textContent).toContain('native Redo in History');
    expect(cancel3.textContent).toBe('Cancel');
    expect(document.activeElement).toBe(cancel3);
    await user.click(reveal1);
    const cancel1 = screen.getByRole('button', {
      name: runCheckpointCancelAccessibleName(1),
    });
    expect(cancel1.textContent).toBe('Cancel');
    expect(document.activeElement).toBe(cancel1);
    const confirm1 = screen.getByRole('button', {
      name: 'Confirm: Rewind to Checkpoint 1',
    });
    const description1 = expectCheckpointDescription(confirm1, 'Confirm: Rewind to Checkpoint 1');
    expect(expectCheckpointDescription(cancel1, runCheckpointCancelAccessibleName(1)))
      .toBe(description1);
    expect(description1.id).not.toBe(description3.id);
    expect(description1.textContent).toContain('native Undo 3 times to remove the last 3');
    expect(description1.textContent).toContain('keeping the first 1');
    expect(description1.textContent).toContain('from revision 9 to revision 6');
    expect(description1.textContent).toContain('native Redo in History');
    expect(onRewind).not.toHaveBeenCalled();
    await user.click(cancel1);
    expect(screen.queryByRole('button', {
      name: 'Confirm: Rewind to Checkpoint 1',
    })).toBeNull();
    expect(screen.queryByRole('button', {
      name: runCheckpointCancelAccessibleName(1),
    })).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Rewind to Checkpoint 1…' }),
    );
    expect(description1.isConnected).toBe(false);
    expect(description3.isConnected).toBe(true);
    expect(expectCheckpointDescription(confirm3, 'Confirm: Rewind to Checkpoint 3'))
      .toBe(description3);
    expect(expectCheckpointDescription(cancel3, runCheckpointCancelAccessibleName(3)))
      .toBe(description3);
    expect(screen.getByRole('button', {
      name: runCheckpointCancelAccessibleName(3),
    })).toBe(cancel3);
    expect(screen.getByRole('button', {
      name: 'Confirm: Rewind to Checkpoint 3',
    })).toBe(confirm3);
    expect(cancel3.isConnected).toBe(true);
    expect(confirm3.isConnected).toBe(true);
    expect(cancel3).toHaveProperty('disabled', false);
    expect(confirm3).toHaveProperty('disabled', false);
    expect(onRewind).not.toHaveBeenCalled();
    await user.click(cancel3);
    expect(screen.queryByRole('button', {
      name: 'Confirm: Rewind to Checkpoint 3',
    })).toBeNull();
    expect(screen.queryByRole('button', {
      name: runCheckpointCancelAccessibleName(3),
    })).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Rewind to Checkpoint 3…' }),
    );
    expect(description3.isConnected).toBe(false);
    expect(onRewind).not.toHaveBeenCalled();
  });

  it('withdraws an open confirmation when its plan flips to unavailable', async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <RunCheckpointList offers={offers()} onRewind={vi.fn()} />,
    );
    await user.click(screen.getByRole('button', { name: 'Rewind to Checkpoint 2…' }));
    expect(
      screen.getByRole('button', { name: 'Confirm: Rewind to Checkpoint 2' }),
    ).toBeTruthy();
    rerender(
      <RunCheckpointList
        offers={[
          { index: 3, plan: plan(1, 8) },
          {
            index: 2,
            plan: Object.freeze({
              status: 'unavailable' as const,
              reason: 'foreign-commands-after-run' as const,
            }),
          },
          { index: 1, plan: plan(3, 6) },
        ]}
        onRewind={vi.fn()}
      />,
    );
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Confirm: Rewind to Checkpoint 2' }),
      ).toBeNull(),
    );
  });

  it.each(['Confirm: Rewind to Checkpoint 2', runCheckpointCancelAccessibleName(2)])(
    'moves focus from the withdrawn %s control to its refusal', async (buttonName) => {
      const user = userEvent.setup();
      const port = vi.fn();
      const { rerender } = render(<RunCheckpointList offers={offers()} onRewind={port} />);
      await user.click(screen.getByRole('button', { name: 'Rewind to Checkpoint 2…' }));
      screen.getByRole('button', { name: buttonName }).focus();
      rerender(<RunCheckpointList
        offers={[
          { index: 3, plan: plan(1, 8) },
          { index: 2, plan: { status: 'unavailable', reason: 'foreign-commands-after-run' } },
          { index: 1, plan: plan(3, 6) },
        ]}
        onRewind={port}
      />);
      const refusal = screen.getByText(
        AGENT_RUN_ROLLBACK_REFUSAL_COPY['foreign-commands-after-run'],
        { exact: false },
      ).closest('p');
      expect(refusal).not.toBeNull();
      expect(document.activeElement).toBe(refusal);
      expect(port).not.toHaveBeenCalled();
    },
  );

  it('keeps external focus when a checkpoint confirmation is withdrawn', async () => {
    const user = userEvent.setup();
    const port = vi.fn();
    const { rerender } = render(<>
      <button type="button">Other editor control</button>
      <RunCheckpointList offers={offers()} onRewind={port} />
    </>);
    await user.click(screen.getByRole('button', { name: 'Rewind to Checkpoint 2…' }));
    const outside = screen.getByRole('button', { name: 'Other editor control' });
    outside.focus();
    rerender(<>
      <button type="button">Other editor control</button>
      <RunCheckpointList
        offers={[
          { index: 3, plan: plan(1, 8) },
          { index: 2, plan: { status: 'unavailable', reason: 'foreign-commands-after-run' } },
          { index: 1, plan: plan(3, 6) },
        ]}
        onRewind={port}
      />
    </>);
    expect(document.activeElement).toBe(outside);
    expect(port).not.toHaveBeenCalled();
  });

  it('renders an unavailable plan as quiet coded copy, never a disabled mystery button', () => {
    render(
      <RunCheckpointList
        offers={[
          {
            index: 2,
            plan: Object.freeze({
              status: 'unavailable' as const,
              reason: 'history-shallower-than-run' as const,
            }),
          },
        ]}
        onRewind={vi.fn()}
      />,
    );
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(
      screen.getByText(
        AGENT_RUN_ROLLBACK_REFUSAL_COPY['history-shallower-than-run'],
        { exact: false },
      ),
    ).toBeTruthy();
  });

  it('reports an unverified outcome as needs-attention, never as success, and never retries', async () => {
    let settle: ((outcome: AgentRunRollbackOutcomeV1) => void) | null = null;
    const onRewind = vi.fn(
      () =>
        new Promise<AgentRunRollbackOutcomeV1>((resolve) => {
          settle = resolve;
        }),
    );
    const user = userEvent.setup();
    render(
      <>
        <button type="button">Other editor control</button>
        <RunCheckpointList
          offers={[{ index: 2, plan: plan(2, 7) }]}
          onRewind={onRewind}
        />
      </>,
    );
    await user.click(screen.getByRole('button', { name: 'Rewind to Checkpoint 2…' }));
    await user.click(
      screen.getByRole('button', { name: 'Confirm: Rewind to Checkpoint 2' }),
    );
    const outside = screen.getByRole('button', { name: 'Other editor control' });
    await user.click(outside);
    expect(document.activeElement).toBe(outside);
    settle!(Object.freeze({
      status: 'rollback-unverified',
      code: 'revision-not-restored',
      undoStepsTaken: 1,
      observedRevision: 8,
    }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(
      AGENT_RUN_ROLLBACK_UNVERIFIED_COPY['revision-not-restored'],
    );
    expect(onRewind).toHaveBeenCalledTimes(1);
    expect(screen.queryAllByRole('button')).toEqual([outside]);
    expect(document.activeElement).toBe(outside);
  });

  it('classifies a rejected port conservatively instead of claiming success', async () => {
    const onRewind = vi.fn(async () => {
      throw new Error('port exploded');
    });
    const user = userEvent.setup();
    render(
      <RunCheckpointList
        offers={[{ index: 1, plan: plan(3, 6) }]}
        onRewind={onRewind}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Rewind to Checkpoint 1…' }));
    await user.click(
      screen.getByRole('button', { name: 'Confirm: Rewind to Checkpoint 1' }),
    );
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(
      AGENT_RUN_ROLLBACK_UNVERIFIED_COPY['undo-interrupted'],
    );
  });

  it('announces a proven rewind with its exact step count and revision', async () => {
    const user = userEvent.setup();
    render(
      <RunCheckpointList
        offers={[{ index: 2, plan: plan(2, 7) }]}
        onRewind={vi.fn(
          async (): Promise<AgentRunRollbackOutcomeV1> =>
            Object.freeze({ status: 'rolled-back', undoSteps: 2, toRevision: 7 }),
        )}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Rewind to Checkpoint 2…' }));
    await user.click(
      screen.getByRole('button', { name: 'Confirm: Rewind to Checkpoint 2' }),
    );
    const status = await screen.findByRole('status');
    expect(status.textContent).toContain('Rewound this run to checkpoint 2');
    expect(status.textContent).toContain('2 changes undone with native Undo');
    expect(status.textContent).toContain('returned to revision 7');
  });
});
