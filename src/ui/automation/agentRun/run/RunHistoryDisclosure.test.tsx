// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AgentRunHistoryEntryV1 } from '@/lib/automation/agent/run/agentRunHistoryStore';
import { currentSixReceiptCorpus } from '@/lib/automation/agent/run/persistedAgentRunReceipt.testFixtures';
import { createAgentRunTelemetry } from '@/lib/automation/agent/run/agentRunTelemetry';
import type { AgentRunHistoryPanelStore } from '@/ui/automation/agentRun/AgentRunHistoryPanel';
import {
  AGENT_RUN_HISTORY_GOAL_ACTION_COPY,
  AGENT_RUN_HISTORY_GOAL_COPY,
  type AgentRunHistoryGoalOutcome,
} from '@/ui/automation/agentRun/agentRunHistoryGoalCopy';
import { RECEIPT_FEEDBACK_COPY } from '@/ui/automation/agentRun/workspace/copy';

import { RunHistoryDisclosure } from './RunHistoryDisclosure';

const download = vi.hoisted(() => vi.fn());
vi.mock('@/lib/export/encode', () => ({ downloadBlob: download }));

const NOW = Date.UTC(2026, 8, 30, 9);

function makeEntry(id: string, goalText: string, endedAt: number): AgentRunHistoryEntryV1 {
  const ordinary = currentSixReceiptCorpus().find((candidate) => candidate.name === 'ordinary');
  if (!ordinary) throw new Error('expected the typed ordinary receipt fixture');
  return {
    schemaVersion: 1,
    id,
    endedAt,
    terminalStatus: 'agent-completed',
    receipt: ordinary.receipt,
    goalText,
    telemetry: createAgentRunTelemetry({ now: () => NOW }).summary(),
  };
}

function makeStore() {
  const first = makeEntry('run-owner-a', 'Warm the first portrait', NOW - 60_000);
  const second = makeEntry('run-owner-b', 'Cool the second portrait', NOW - 120_000);
  const list = vi.fn(async () => ({
    status: 'listed' as const,
    entries: [first, second],
    corruptCount: 0,
  }));
  const deleteEntry = vi.fn(async () => ({ status: 'missing' as const }));
  const clearAll = vi.fn(async () => ({ status: 'cleared' as const, deleted: 0 }));
  const store: AgentRunHistoryPanelStore = { list, deleteEntry, clearAll };
  return { first, second, list, deleteEntry, clearAll, store };
}

function holdGoal() {
  let resolve!: (outcome: AgentRunHistoryGoalOutcome) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<AgentRunHistoryGoalOutcome>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function summary() {
  const element = screen.getByTestId('agent-run-history').querySelector('summary');
  if (!(element instanceof HTMLElement)) throw new Error('expected native History summary');
  return element;
}

async function openHistory(user: ReturnType<typeof userEvent.setup>) {
  await user.click(summary());
  return screen.findByRole('list', { name: 'Stored Agent Runs' });
}

async function collapseHistory(user: ReturnType<typeof userEvent.setup>) {
  await user.click(summary());
  await waitFor(() => expect(screen.queryByLabelText('Agent Run History')).toBeNull());
}

afterEach(() => {
  cleanup();
  download.mockReset();
});

describe('RunHistoryDisclosure goal handoff ownership', () => {
  it.each(['resolve', 'reject'] as const)(
    'retains admission and exact pending identity after collapse/reopen on %s',
    async (settlement) => {
      const user = userEvent.setup();
      const history = makeStore();
      const held = holdGoal();
      const onUseAsGoal = vi.fn(async (_goalText: string): Promise<AgentRunHistoryGoalOutcome> => 'drafted');
      onUseAsGoal.mockImplementationOnce(() => held.promise);
      render(<RunHistoryDisclosure now={() => NOW} onUseAsGoal={onUseAsGoal} store={history.store} />);
      expect(history.list).not.toHaveBeenCalled();
      await user.click(within(await openHistory(user)).getAllByRole('button')[0]);
      expect(history.list).toHaveBeenCalledOnce();
      await user.click(screen.getByRole('button', { name: AGENT_RUN_HISTORY_GOAL_ACTION_COPY.idle }));
      expect(onUseAsGoal).toHaveBeenCalledExactlyOnceWith(history.first.goalText);
      expect((screen.getByRole('button', { name: AGENT_RUN_HISTORY_GOAL_ACTION_COPY.adding }) as HTMLButtonElement).disabled).toBe(true);

      await collapseHistory(user);
      await user.click(within(await openHistory(user)).getAllByRole('button')[1]);
      expect(history.list).toHaveBeenCalledTimes(2);
      const another = screen.getByRole('button', { name: AGENT_RUN_HISTORY_GOAL_ACTION_COPY.addingAnother });
      expect((another as HTMLButtonElement).disabled).toBe(true);
      await user.click(another);
      expect(onUseAsGoal).toHaveBeenCalledOnce();

      await user.click(screen.getByRole('button', { name: 'Back to Stored Runs' }));
      await user.click(within(screen.getByRole('list', { name: 'Stored Agent Runs' })).getAllByRole('button')[0]);
      const own = screen.getByRole('button', { name: AGENT_RUN_HISTORY_GOAL_ACTION_COPY.adding });
      expect((own as HTMLButtonElement).disabled).toBe(true);
      await user.click(own);
      expect(onUseAsGoal).toHaveBeenCalledOnce();

      await user.click(screen.getByRole('button', { name: 'Back to Stored Runs' }));
      await user.click(within(screen.getByRole('list', { name: 'Stored Agent Runs' })).getAllByRole('button')[1]);
      await user.click(screen.getByRole('button', { name: 'Download Run Receipt' }));
      expect(download).toHaveBeenCalledOnce();
      expect(download.mock.calls[0]?.[1]).toBe('gimpshop-agent-run-receipt-run-owner-b.json');
      expect(screen.getByRole('status').textContent).toBe(RECEIPT_FEEDBACK_COPY['receipt-download-requested']);

      await act(async () => {
        if (settlement === 'resolve') held.resolve('queued');
        else held.reject(new Error('Earlier goal handoff failed.'));
        await held.promise.catch(() => undefined);
      });
      expect(screen.getByRole('status').textContent).toBe(RECEIPT_FEEDBACK_COPY['receipt-download-requested']);
      const fresh = screen.getByRole('button', { name: AGENT_RUN_HISTORY_GOAL_ACTION_COPY.idle });
      expect((fresh as HTMLButtonElement).disabled).toBe(false);
      await user.click(fresh);
      expect(onUseAsGoal).toHaveBeenCalledTimes(2);
      expect(onUseAsGoal).toHaveBeenLastCalledWith(history.second.goalText);
      expect(screen.getByRole('status').textContent).toBe(AGENT_RUN_HISTORY_GOAL_COPY.drafted);
      expect(history.deleteEntry).not.toHaveBeenCalled();
      expect(history.clearAll).not.toHaveBeenCalled();
    },
  );

  it.each(['resolve', 'reject'] as const)(
    'releases the surviving owner when the handoff settles while collapsed on %s',
    async (settlement) => {
      const user = userEvent.setup();
      const history = makeStore();
      const held = holdGoal();
      const onUseAsGoal = vi.fn(async (_goalText: string): Promise<AgentRunHistoryGoalOutcome> => 'drafted');
      onUseAsGoal.mockImplementationOnce(() => held.promise);
      render(<RunHistoryDisclosure now={() => NOW} onUseAsGoal={onUseAsGoal} store={history.store} />);
      await user.click(within(await openHistory(user)).getAllByRole('button')[0]);
      await user.click(screen.getByRole('button', { name: AGENT_RUN_HISTORY_GOAL_ACTION_COPY.idle }));
      expect(onUseAsGoal).toHaveBeenCalledExactlyOnceWith(history.first.goalText);
      await collapseHistory(user);

      await act(async () => {
        if (settlement === 'resolve') held.resolve('queued');
        else held.reject(new Error('Collapsed goal handoff failed.'));
        await held.promise.catch(() => undefined);
      });
      expect(screen.queryByLabelText('Agent Run History')).toBeNull();
      await user.click(within(await openHistory(user)).getAllByRole('button')[1]);
      expect(history.list).toHaveBeenCalledTimes(2);
      expect(screen.queryByRole('status')).toBeNull();
      const fresh = screen.getByRole('button', { name: AGENT_RUN_HISTORY_GOAL_ACTION_COPY.idle });
      expect((fresh as HTMLButtonElement).disabled).toBe(false);
      await user.click(fresh);
      expect(onUseAsGoal).toHaveBeenCalledTimes(2);
      expect(onUseAsGoal).toHaveBeenLastCalledWith(history.second.goalText);
      expect(screen.getByRole('status').textContent).toBe(AGENT_RUN_HISTORY_GOAL_COPY.drafted);
      expect(history.deleteEntry).not.toHaveBeenCalled();
      expect(history.clearAll).not.toHaveBeenCalled();
    },
  );

  it('keeps a replacement disclosure locked when its retired owner settles', async () => {
    const user = userEvent.setup();
    const history = makeStore();
    const retired = holdGoal();
    const current = holdGoal();
    const onUseAsGoal = vi.fn(async (_goalText: string): Promise<AgentRunHistoryGoalOutcome> => 'drafted');
    onUseAsGoal.mockImplementationOnce(() => retired.promise);
    onUseAsGoal.mockImplementationOnce(() => current.promise);
    const { rerender } = render(<RunHistoryDisclosure key="retired" now={() => NOW} onUseAsGoal={onUseAsGoal} store={history.store} />);
    await user.click(within(await openHistory(user)).getAllByRole('button')[0]);
    await user.click(screen.getByRole('button', { name: AGENT_RUN_HISTORY_GOAL_ACTION_COPY.idle }));
    expect(onUseAsGoal).toHaveBeenCalledExactlyOnceWith(history.first.goalText);

    rerender(<RunHistoryDisclosure key="current" now={() => NOW} onUseAsGoal={onUseAsGoal} store={history.store} />);
    expect(screen.queryByLabelText('Agent Run History')).toBeNull();
    await user.click(within(await openHistory(user)).getAllByRole('button')[0]);
    expect(history.list).toHaveBeenCalledTimes(2);
    await user.click(screen.getByRole('button', { name: AGENT_RUN_HISTORY_GOAL_ACTION_COPY.idle }));
    expect(onUseAsGoal).toHaveBeenCalledTimes(2);
    expect(onUseAsGoal).toHaveBeenLastCalledWith(history.first.goalText);

    await act(async () => { retired.resolve('queued'); await retired.promise; });
    const own = screen.getByRole('button', { name: AGENT_RUN_HISTORY_GOAL_ACTION_COPY.adding });
    expect((own as HTMLButtonElement).disabled).toBe(true);
    await user.click(own);
    expect(onUseAsGoal).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('status')).toBeNull();

    await act(async () => { current.resolve('queued'); await current.promise; });
    expect(screen.getByRole('status').textContent).toBe(AGENT_RUN_HISTORY_GOAL_COPY.queued);
    const fresh = screen.getByRole('button', { name: AGENT_RUN_HISTORY_GOAL_ACTION_COPY.idle });
    expect((fresh as HTMLButtonElement).disabled).toBe(false);
    await user.click(fresh);
    expect(onUseAsGoal).toHaveBeenCalledTimes(3);
    expect(onUseAsGoal).toHaveBeenLastCalledWith(history.first.goalText);
    expect(history.deleteEntry).not.toHaveBeenCalled();
    expect(history.clearAll).not.toHaveBeenCalled();
  });
});
