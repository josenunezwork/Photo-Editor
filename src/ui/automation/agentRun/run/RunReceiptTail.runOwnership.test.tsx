// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  MAX_AGENT_JOURNAL_ENTRIES,
  type AgentJournalEntryV1,
} from '@/lib/automation/agent/agentRunProtocol';
import { buildAgentRunReceiptV1 } from '@/lib/automation/agent/run/agentRunReceipt';
import { AgentRunReceiptRegion } from './AgentRunReceiptRegion';
import { agentRunAwayDigestV1 } from './runAwayDigest';

function entry(turn: number, actionId: string): AgentJournalEntryV1 {
  return {
    turn,
    actionId,
    kind: 'execution',
    tool: 'gimpshop.add_adjustment',
    outcome: 'ok',
    sideEffect: 'mutation',
    revisionBefore: turn,
    revisionAfter: turn + 1,
    summaryCode: 'executed',
    errorCode: null,
  };
}

function receiptFor(journal: readonly AgentJournalEntryV1[]) {
  const receipt = buildAgentRunReceiptV1({
    model: 'agent-local-planner-v1',
    profile: 'agentic-reasoning-v1',
    budget: { maxTurns: 20, maxMutations: 4, maxVisualObservations: 12 },
    counts: {
      turns: Math.max(0, ...journal.map((item) => item.turn)),
      mutations: journal.length,
      visualObservations: 0,
    },
    terminal: { stage: 'finished', status: 'agent-completed' },
    journal,
    readResults: [],
  });
  if (!receipt) throw new Error('fixture receipt did not parse');
  return receipt;
}

function region(
  journalRunKey: string | null,
  journal: readonly AgentJournalEntryV1[],
  onCopy = vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
  onDownload = vi.fn<() => void>(),
) {
  return (
    <AgentRunReceiptRegion
      activeRunSource="local-planner"
      copyRunReceipt={onCopy}
      downloadRunReceipt={onDownload}
      fullRawJournal={journal}
      hasRunReceipt={journal.length > 0}
      journalRunKey={journalRunKey}
      receiptCopyBusy={false}
      receiptFeedback={null}
      runReceipt={receiptFor(journal)}
      telemetryLive={null}
      timeline={[
        { code: 'agent-completed', outcome: 'ok', turn: journal.at(-1)?.turn ?? 0 },
      ]}
    />
  );
}

function summary(disclosure: HTMLElement): HTMLElement {
  const node = disclosure.querySelector('summary');
  if (!node) throw new Error('fixture disclosure has no summary');
  return node;
}

function expectCatchUp(
  journal: readonly AgentJournalEntryV1[],
  watermarkTurn = 0,
) {
  const expected = agentRunAwayDigestV1({
    journal,
    watermarkTurn,
    journalCapacity: MAX_AGENT_JOURNAL_ENTRIES,
  });
  if (!expected) throw new Error('fixture has no unread turns');
  const digest = screen.getByTestId('agent-run-away-digest') as HTMLDetailsElement;
  expect(
    within(digest)
      .getAllByRole('listitem', { hidden: true })
      .map((node) => node.textContent),
  ).toEqual(expected.lines);
  return digest;
}

async function readAndClose(user: ReturnType<typeof userEvent.setup>) {
  const digest = screen.getByTestId('agent-run-away-digest') as HTMLDetailsElement;
  await user.click(summary(digest));
  await waitFor(() => expect(digest.open).toBe(true));
  await user.click(summary(digest));
  await waitFor(() =>
    expect(screen.queryByTestId('agent-run-away-digest')).toBeNull(),
  );
}

describe('RunReceiptTail retained journal ownership', () => {
  afterEach(cleanup);

  it('starts a fresh lower-turn run unread while preserving sibling disclosure nodes and actions', async () => {
    const user = userEvent.setup();
    const onCopy = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
    const onDownload = vi.fn<() => void>();
    const first = [entry(1, 'a-1'), entry(2, 'a-2'), entry(3, 'a-3')];
    const next = [entry(1, 'b-1')];
    const { rerender } = render(region('run-a', first, onCopy, onDownload));
    expectCatchUp(first);
    const journalDisclosure = screen.getByTestId(
      'agent-run-journal-disclosure',
    ) as HTMLDetailsElement;
    const timelineDisclosure = screen.getByTestId(
      'agent-run-timeline-disclosure',
    ) as HTMLDetailsElement;
    await user.click(summary(journalDisclosure));
    await user.click(summary(timelineDisclosure));
    await waitFor(() => {
      expect(journalDisclosure.open).toBe(false);
      expect(timelineDisclosure.open).toBe(false);
    });
    const buttons = screen
      .getAllByRole('button')
      .filter((node) => node instanceof HTMLButtonElement);
    expect(buttons).toHaveLength(2);
    const [copyButton, downloadButton] = buttons;
    if (!copyButton || !downloadButton)
      throw new Error('fixture receipt controls are missing');
    await readAndClose(user);
    copyButton.focus();

    rerender(region('run-b', next, onCopy, onDownload));
    expect(expectCatchUp(next).open).toBe(false);
    expect(screen.getByTestId('agent-run-journal-disclosure')).toBe(
      journalDisclosure,
    );
    expect(screen.getByTestId('agent-run-timeline-disclosure')).toBe(
      timelineDisclosure,
    );
    expect(journalDisclosure.open).toBe(false);
    expect(timelineDisclosure.open).toBe(false);
    expect(
      screen.getAllByRole('button').filter((node) => node instanceof HTMLButtonElement),
    ).toEqual(buttons);
    expect(document.activeElement).toBe(copyButton);
    expect(onCopy).not.toHaveBeenCalled();
    expect(onDownload).not.toHaveBeenCalled();
    expect(
      within(journalDisclosure).getAllByRole('listitem', { hidden: true }),
    ).toHaveLength(1);

    await user.click(copyButton);
    await user.click(downloadButton);
    expect(onCopy).toHaveBeenCalledTimes(1);
    expect(onDownload).toHaveBeenCalledTimes(1);
  });

  it('preserves seen state across same-owner rebuilt data and an empty pause', async () => {
    const user = userEvent.setup();
    const first = [entry(1, 'a-1'), entry(2, 'a-2')];
    const { rerender } = render(region('run-a', first));
    await readAndClose(user);
    rerender(region('run-a', first.map((item) => ({ ...item }))));
    expect(screen.queryByTestId('agent-run-away-digest')).toBeNull();
    rerender(region('run-a', []));
    expect(screen.queryByTestId('agent-run-away-digest')).toBeNull();
    rerender(region('run-a', first.map((item) => ({ ...item }))));
    expect(screen.queryByTestId('agent-run-away-digest')).toBeNull();

    const appended = [...first, entry(3, 'a-3')];
    rerender(region('run-a', appended));
    expectCatchUp(appended, 2);
  });

  it('starts a new journal owner unread after an empty interval', async () => {
    const user = userEvent.setup();
    const { rerender } = render(region('run-a', [entry(3, 'a-3')]));
    await readAndClose(user);
    rerender(region('run-a', []));
    const next = [entry(1, 'b-1')];
    rerender(region('run-b', next));
    expectCatchUp(next);
  });

  it('marks the latest same-owner projection seen when an open catch-up closes', async () => {
    const user = userEvent.setup();
    const first = [entry(1, 'a-1')];
    const { rerender } = render(region('run-a', first));
    const digest = expectCatchUp(first);
    await user.click(summary(digest));
    await waitFor(() => expect(digest.open).toBe(true));
    const appended = [...first, entry(2, 'a-2')];
    rerender(region('run-a', appended));
    expect(expectCatchUp(appended)).toBe(digest);
    expect(digest.open).toBe(true);
    await user.click(summary(digest));
    await waitFor(() =>
      expect(screen.queryByTestId('agent-run-away-digest')).toBeNull(),
    );
    rerender(region('run-a', [...appended, entry(3, 'a-3')]));
    expectCatchUp([entry(3, 'a-3')], 2);
  });

  it('keeps the replacement unread when a detached old disclosure closes', async () => {
    const user = userEvent.setup();
    const first = [entry(3, 'a-3')];
    const { rerender } = render(region('run-a', first));
    const oldDigest = expectCatchUp(first);
    await user.click(summary(oldDigest));
    await waitFor(() => expect(oldDigest.open).toBe(true));
    const next = [entry(1, 'b-1')];
    rerender(region('run-b', next));
    const newDigest = expectCatchUp(next);
    expect(newDigest).not.toBe(oldDigest);
    expect(oldDigest.isConnected).toBe(false);
    oldDigest.open = false;
    fireEvent(oldDigest, new Event('toggle'));
    expect(expectCatchUp(next)).toBe(newDigest);
    expect(newDigest.open).toBe(false);
  });
});
