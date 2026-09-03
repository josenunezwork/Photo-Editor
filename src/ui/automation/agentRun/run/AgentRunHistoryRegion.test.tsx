// @vitest-environment jsdom
/*
 * AX5 — the history region's "Use as New Goal" queueing seam.
 *
 * The disclosure is mocked to a single button so these cases exercise only
 * what this lane changed: the region's callback. While a run is live the goal
 * queues as a brief instead of bouncing; queueing starts nothing (the pump
 * module is mocked, so the only observable effects here are the status line
 * and the untouched `updateGoal`), and a refused enqueue falls back to the
 * original locked refusal.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AgentRunHistoryRegion } from './AgentRunHistoryRegion';
import { AGENT_BRIEF_QUEUE_COPY } from '@/lib/automation/agent/brief/agentBriefCopy';
import { queueAgentBriefV1 } from '@/lib/automation/agent/brief/agentBriefPump';
import { CHECKPOINT_STATUS_COPY } from '@/ui/automation/agentRun/workspace/copy';

vi.mock('./RunHistoryDisclosure', () => ({
  RunHistoryDisclosure: ({ onUseAsGoal }: { onUseAsGoal: (goalText: string) => void }) => (
    <button onClick={() => onUseAsGoal('Goal from history')} type="button">
      use-as-goal
    </button>
  ),
}));

vi.mock('@/lib/automation/agent/brief/agentBriefPump', () => ({
  queueAgentBriefV1: vi.fn(() => ({
    ok: true,
    brief: { id: 'brief-1' },
    position: 1,
  })),
}));

const queue = vi.mocked(queueAgentBriefV1);

function renderRegion(goalLocked: boolean) {
  const setCheckpointStatus = vi.fn();
  const updateGoal = vi.fn();
  const afterFrame = vi.fn();
  render(
    <AgentRunHistoryRegion
      focus={{ afterFrame } as never}
      goalLocked={goalLocked}
      historyStore={{} as never}
      now={() => 0}
      setCheckpointStatus={setCheckpointStatus}
      updateGoal={updateGoal}
    />,
  );
  return { setCheckpointStatus, updateGoal, afterFrame };
}

afterEach(() => {
  cleanup();
  queue.mockClear();
  queue.mockImplementation(() => ({ ok: true, brief: { id: 'brief-1' } as never, position: 1 }));
});

describe('AgentRunHistoryRegion use-as-goal', () => {
  it('drafts directly into the composer while no run is live', async () => {
    const user = userEvent.setup();
    const { setCheckpointStatus, updateGoal, afterFrame } = renderRegion(false);
    await user.click(screen.getByRole('button', { name: 'use-as-goal' }));
    expect(updateGoal).toHaveBeenCalledExactlyOnceWith('Goal from history');
    expect(afterFrame).toHaveBeenCalledExactlyOnceWith({ preventScroll: true, target: 'goalInput' });
    expect(queue).not.toHaveBeenCalled();
    expect(setCheckpointStatus).not.toHaveBeenCalled();
  });

  it('queues a run-history brief while a run is live, and never replaces the locked goal', async () => {
    const user = userEvent.setup();
    const { setCheckpointStatus, updateGoal } = renderRegion(true);
    await user.click(screen.getByRole('button', { name: 'use-as-goal' }));
    await waitFor(() =>
      expect(setCheckpointStatus).toHaveBeenCalledExactlyOnceWith(
        AGENT_BRIEF_QUEUE_COPY['goal-queued-while-run-live'],
      ),
    );
    expect(queue).toHaveBeenCalledExactlyOnceWith({
      origin: 'run-history',
      goalText: 'Goal from history',
    });
    expect(updateGoal).not.toHaveBeenCalled();
  });

  it('falls back to the locked refusal when the inbox cannot accept', async () => {
    const user = userEvent.setup();
    queue.mockImplementation(() => ({ ok: false, code: 'inbox-full' }));
    const { setCheckpointStatus, updateGoal } = renderRegion(true);
    await user.click(screen.getByRole('button', { name: 'use-as-goal' }));
    await waitFor(() =>
      expect(setCheckpointStatus).toHaveBeenCalledExactlyOnceWith(
        CHECKPOINT_STATUS_COPY['goal-locked-by-live-run'],
      ),
    );
    expect(updateGoal).not.toHaveBeenCalled();
  });
});
