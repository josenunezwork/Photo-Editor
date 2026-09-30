// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AgentRunHistoryEntryV1 } from '@/lib/automation/agent/run/agentRunHistoryStore';
import { TooltipProvider } from '@/ui/primitives';

import {
  AgentRunHistoryPanel,
  type AgentRunHistoryPanelStore,
} from './AgentRunHistoryPanel';
import {
  AGENT_RUN_HISTORY_COMPARE_LOADING_COPY,
  agentRunHistoryCompareCheckboxLabel,
  agentRunHistoryCompareSelectionCount,
} from './agentRunHistoryCompareCopy';

/*
  R6-H item 4 — a hold on the compare dialog's own module, so the Suspense
  boundary can be observed mid-load deterministically. Ordering cannot be
  relied on: the repo's serial runs are not module-isolated, so React.lazy may
  already hold a resolved payload from another file. Suspending inside the
  mocked component reproduces the cold-chunk render regardless, and releases
  into the real dialog so every other case here is untouched.
*/
const compareGate = vi.hoisted(() => {
  const state: { pending: Promise<void> | null; release: () => void } = {
    pending: null,
    release: () => undefined,
  };
  return {
    hold(): void {
      state.pending = new Promise<void>((resolve) => {
        state.release = () => { state.pending = null; resolve(); };
      });
    },
    release(): void { state.release(); },
    suspendWhileHeld(): void { if (state.pending) throw state.pending; },
  };
});

vi.mock('./AgentRunCompareDialog', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./AgentRunCompareDialog')>();
  const Real = actual.AgentRunCompareDialog;
  return {
    ...actual,
    AgentRunCompareDialog: (props: ComponentProps<typeof Real>) => {
      compareGate.suspendWhileHeld();
      return <Real {...props} />;
    },
  };
});

// Radix's dialog chrome measures its trigger; jsdom has no ResizeObserver.
vi.stubGlobal(
  'ResizeObserver',
  class {
    disconnect() {}
    observe() {}
    unobserve() {}
  },
);

const NOW = 1_750_000_000_000;

function entry(
  id: string,
  endedAt: number,
  turns: number,
  goalText = 'Brighten the sky',
): AgentRunHistoryEntryV1 {
  return {
    schemaVersion: 1,
    id,
    endedAt,
    terminalStatus: 'agent-completed',
    goalText,
    receipt: {
      version: 'agent-run-receipt-v1',
      model: 'gemini-3.6-flash',
      profile: 'agentic-reasoning-v1',
      budget: { maxTurns: 8, maxMutations: 4, maxVisualObservations: 5 },
      counts: {
        attemptsReverted: 0,
        turns,
        provenMutations: 1,
        mutationAuthorityConsumed: 1,
        mutationAuthorityRefunded: 0,
        visualObservations: 1,
      },
      terminal: { stage: 'finished', status: 'agent-completed' },
      journal: [
        {
          turn: 1,
          kind: 'execution',
          tool: 'gimpshop.set_layer_properties',
          outcome: 'ok',
          sideEffect: 'mutation',
          revisionBefore: 3,
          revisionAfter: 4,
          summaryCode: 'executed',
          errorCode: null,
        },
      ],
      inspections: [
        {
          documentRevision: 4,
          scope: 'document',
          sampleCount: 4_096,
          metrics: { meanLuma: 4_000 },
        },
      ],
    },
    telemetry: {
      version: 'agent-run-telemetry-summary-v1',
      elapsedMs: 65_000,
      provider: {
        requestCount: 3,
        totalLatencyMs: 2_400,
        maxLatencyMs: 1_200,
        lastLatencyMs: 1_200,
        recentLatenciesMs: [1_200],
      },
      turns: { used: turns, cap: 8 },
      mutationAuthority: { used: 2, cap: 4 },
      provenMutations: 2,
      visualObservations: { used: 1, cap: 5 },
    },
  } as unknown as AgentRunHistoryEntryV1;
}

type FakeStore = AgentRunHistoryPanelStore & {
  readonly deleteMock: ReturnType<typeof vi.fn>;
  readonly clearMock: ReturnType<typeof vi.fn>;
};

function fakeStore(entries: readonly AgentRunHistoryEntryV1[]): FakeStore {
  const deleteMock = vi.fn(async () => ({ status: 'missing' as const }));
  const clearMock = vi.fn(async () => ({ status: 'cleared' as const, deleted: 0 }));
  return {
    list: vi.fn(async () => ({
      status: 'listed' as const,
      entries: [...entries].sort(
        (left, right) =>
          right.endedAt - left.endedAt || left.id.localeCompare(right.id),
      ),
      corruptCount: 0,
    })),
    deleteEntry: deleteMock,
    clearAll: clearMock,
    deleteMock,
    clearMock,
  } as unknown as FakeStore;
}

/** Newest-first order: run-new, run-mid, run-old. */
function threeRuns(): readonly AgentRunHistoryEntryV1[] {
  return [
    entry('run-old', NOW - 3 * 3_600_000, 3),
    entry('run-mid', NOW - 3_600_000, 4),
    entry('run-new', NOW - 5 * 60_000, 6),
  ];
}

function renderPanel(entries: readonly AgentRunHistoryEntryV1[]) {
  const store = fakeStore(entries);
  render(
    <TooltipProvider>
      <AgentRunHistoryPanel now={() => NOW} store={store} />
    </TooltipProvider>,
  );
  return store;
}

async function compareCheckboxes(): Promise<HTMLInputElement[]> {
  const list = await screen.findByRole('list', { name: 'Stored Agent Runs' });
  return within(list).getAllByRole('checkbox') as HTMLInputElement[];
}

async function selectFirstPair(
  order: readonly [number, number] = [0, 1],
): Promise<ReturnType<typeof userEvent.setup>> {
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Compare Runs' }));
  const checkboxes = await compareCheckboxes();
  await user.click(checkboxes[order[0]] as HTMLInputElement);
  await user.click(checkboxes[order[1]] as HTMLInputElement);
  expect(screen.getByText(agentRunHistoryCompareSelectionCount(2, 2))).toBeTruthy();
  return user;
}

function expectComparisonRetired(): void {
  expect(screen.queryByText(AGENT_RUN_HISTORY_COMPARE_LOADING_COPY)).toBeNull();
  expect(screen.queryByRole('dialog', { name: 'Compare Two Agent Runs' })).toBeNull();
}

async function openComparison(
  user: ReturnType<typeof userEvent.setup>,
  turns: readonly [number, number],
): Promise<void> {
  await user.click(screen.getByRole('button', { name: 'Compare Selected Runs' }));
  const dialog = await screen.findByRole('dialog', { name: 'Compare Two Agent Runs' });
  const cells = dialog.querySelector('[data-axis="turns-used"]')?.querySelectorAll('td');
  expect(cells?.[0]?.textContent).toBe(String(turns[0]));
  expect(cells?.[1]?.textContent).toBe(String(turns[1]));
}

afterEach(cleanup);
// A case that fails before its own release must not leave the dialog
// suspended for every case after it.
afterEach(() => { compareGate.release(); });

describe('AgentRunHistoryPanel — Compare mode', () => {
  /*
    R6-H item 4. The boundary shipped `fallback={null}`, so the first press in
    a session rendered nothing at all while the chunk downloaded.
  */
  it('names what it is loading while the comparison chunk is still in flight', async () => {
    compareGate.hold();
    renderPanel(threeRuns());
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Compare Runs' }));
    const checkboxes = await compareCheckboxes();
    await user.click(checkboxes[0] as HTMLInputElement);
    await user.click(checkboxes[2] as HTMLInputElement);
    await user.click(screen.getByRole('button', { name: 'Compare Selected Runs' }));

    const loading = screen.getByText(AGENT_RUN_HISTORY_COMPARE_LOADING_COPY);
    // A transition, announced: not a silent gap and not a bare paragraph.
    expect(loading.getAttribute('role')).toBe('status');
    expect(screen.queryByRole('dialog', { name: 'Compare Two Agent Runs' })).toBeNull();

    await act(async () => { compareGate.release(); await Promise.resolve(); });
    await screen.findByRole('dialog', { name: 'Compare Two Agent Runs' });
    expect(screen.queryByText(AGENT_RUN_HISTORY_COMPARE_LOADING_COPY)).toBeNull();
  });

  it.each(['replace', 'restore'] as const)(
    'retires pending Compare when choices %s the requested pair',
    async (change) => {
      renderPanel(threeRuns());
      const user = await selectFirstPair();
      compareGate.hold();
      await user.click(screen.getByRole('button', { name: 'Compare Selected Runs' }));
      expect(screen.getByText(AGENT_RUN_HISTORY_COMPARE_LOADING_COPY)).toBeTruthy();
      const checkboxes = await compareCheckboxes();
      if (change === 'replace') {
        await user.click(checkboxes[2] as HTMLInputElement);
      } else {
        await user.click(checkboxes[0] as HTMLInputElement);
        await user.click(checkboxes[0] as HTMLInputElement);
      }
      expect(screen.getByText(agentRunHistoryCompareSelectionCount(2, 2))).toBeTruthy();
      expectComparisonRetired();
      await act(async () => { compareGate.release(); await Promise.resolve(); });
      expectComparisonRetired();
      await openComparison(user, change === 'replace' ? [3, 4] : [4, 6]);
    },
  );

  it.each(['into detail', 'back to list'] as const)(
    'retires pending Compare when navigating %s',
    async (direction) => {
      renderPanel(threeRuns());
      const user = await selectFirstPair();
      const openFirstDetail = async () => {
        const rows = within(screen.getByRole('list', { name: 'Stored Agent Runs' }))
          .getAllByRole('button');
        await user.click(rows[0] as HTMLElement);
      };
      if (direction === 'back to list') await openFirstDetail();
      compareGate.hold();
      await user.click(screen.getByRole('button', { name: 'Compare Selected Runs' }));
      expect(screen.getByText(AGENT_RUN_HISTORY_COMPARE_LOADING_COPY)).toBeTruthy();
      if (direction === 'into detail') {
        await openFirstDetail();
        expect(screen.getByRole('button', { name: 'Back to Stored Runs' })).toBeTruthy();
      } else {
        await user.click(screen.getByRole('button', { name: 'Back to Stored Runs' }));
        await screen.findByRole('list', { name: 'Stored Agent Runs' });
      }
      expectComparisonRetired();
      await act(async () => { compareGate.release(); await Promise.resolve(); });
      expectComparisonRetired();
      await openComparison(user, [4, 6]);
    },
  );

  it('retires pending Compare when Refresh removes a target and another choice fills the pair', async () => {
    const store = renderPanel(threeRuns());
    const user = await selectFirstPair();
    compareGate.hold();
    await user.click(screen.getByRole('button', { name: 'Compare Selected Runs' }));
    expect(screen.getByText(AGENT_RUN_HISTORY_COMPARE_LOADING_COPY)).toBeTruthy();
    vi.mocked(store.list).mockResolvedValueOnce({
      status: 'listed',
      entries: [
        entry('run-mid', NOW - 3_600_000, 4, 'Refreshed middle request'),
        entry('run-old', NOW - 3 * 3_600_000, 3),
      ],
      corruptCount: 0,
    });
    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    await screen.findByText('Refreshed middle request');
    const remaining = await compareCheckboxes();
    expect(remaining.map((checkbox) => checkbox.checked)).toEqual([true, false]);
    await user.click(remaining[1] as HTMLInputElement);
    expectComparisonRetired();
    await act(async () => { compareGate.release(); await Promise.resolve(); });
    expectComparisonRetired();
    await openComparison(user, [3, 4]);
  });

  it.each(['Refresh', 'store replacement'] as const)(
    'retires pending Compare through %s returning a reconstructed same-id pair',
    async (boundary) => {
      const store = fakeStore(threeRuns());
      const panel = render(
        <TooltipProvider><AgentRunHistoryPanel now={() => NOW} store={store} /></TooltipProvider>,
      );
      const user = await selectFirstPair();
      compareGate.hold();
      await user.click(screen.getByRole('button', { name: 'Compare Selected Runs' }));
      expect(screen.getByText(AGENT_RUN_HISTORY_COMPARE_LOADING_COPY)).toBeTruthy();
      type ListResult = Awaited<ReturnType<AgentRunHistoryPanelStore['list']>>;
      let finishList: (result: ListResult) => void = () => undefined;
      const pendingList = new Promise<ListResult>((resolveList) => { finishList = resolveList; });
      const replacementStore = { ...fakeStore(threeRuns()), list: vi.fn(() => pendingList) };
      if (boundary === 'Refresh') {
        vi.mocked(store.list).mockReturnValueOnce(pendingList);
        await user.click(screen.getByRole('button', { name: 'Refresh' }));
      } else {
        panel.rerender(
          <TooltipProvider><AgentRunHistoryPanel now={() => NOW} store={replacementStore} /></TooltipProvider>,
        );
      }
      expect(screen.queryByRole('list', { name: 'Stored Agent Runs' })).toBeNull();
      expectComparisonRetired();
      await act(async () => { compareGate.release(); await Promise.resolve(); });
      await act(async () => {
        finishList({
          status: 'listed',
          entries: [
            entry('run-new', NOW - 5 * 60_000, 6, 'Reloaded comparison request'),
            entry('run-mid', NOW - 3_600_000, 4),
            entry('run-old', NOW - 3 * 3_600_000, 3),
          ],
          corruptCount: 0,
        });
        await pendingList;
      });
      await screen.findByText('Reloaded comparison request');
      expect((await compareCheckboxes()).map((checkbox) => checkbox.checked)).toEqual([true, true, false]);
      expect(boundary === 'Refresh' ? store.list : replacementStore.list)
        .toHaveBeenCalledTimes(boundary === 'Refresh' ? 2 : 1);
      expectComparisonRetired();
      await openComparison(user, [4, 6]);
    },
  );

  it('hands a pending Compare to Replay without a late second viewer', async () => {
    const store = renderPanel(threeRuns());
    const user = await selectFirstPair();
    const rows = within(screen.getByRole('list', { name: 'Stored Agent Runs' }))
      .getAllByRole('button');
    await user.click(rows[0] as HTMLElement);
    compareGate.hold();
    await user.click(screen.getByRole('button', { name: 'Compare Selected Runs' }));
    expect(screen.getByText(AGENT_RUN_HISTORY_COMPARE_LOADING_COPY)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Replay Stored Run' }));
    const replay = await screen.findByRole('dialog', { name: 'Replay Stored Run' });
    expectComparisonRetired();
    await act(async () => { compareGate.release(); await Promise.resolve(); });
    expect(screen.getByRole('dialog', { name: 'Replay Stored Run' })).toBe(replay);
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expectComparisonRetired();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Replay Stored Run' })).toBeNull());
    await openComparison(user, [4, 6]);
    expect(store.deleteMock).not.toHaveBeenCalled();
    expect(store.clearMock).not.toHaveBeenCalled();
  });

  it.each(['Delete', 'Clear'] as const)(
    'retires pending Compare before %s confirmation and keeps it retired after Cancel',
    async (action) => {
      const store = renderPanel(threeRuns());
      const user = await selectFirstPair();
      if (action === 'Delete') {
        const rows = within(screen.getByRole('list', { name: 'Stored Agent Runs' }))
          .getAllByRole('button');
        await user.click(rows[0] as HTMLElement);
      }
      compareGate.hold();
      await user.click(screen.getByRole('button', { name: 'Compare Selected Runs' }));
      expect(screen.getByText(AGENT_RUN_HISTORY_COMPARE_LOADING_COPY)).toBeTruthy();
      await user.click(screen.getByRole('button', {
        name: action === 'Delete' ? 'Delete Stored Run' : 'Clear All Stored Runs',
      }));
      const confirmation = screen.getByRole('alertdialog');
      const cancel = screen.getByRole('button', {
        name: action === 'Delete' ? 'Keep Stored Run' : 'Keep Stored Runs',
      });
      await waitFor(() => expect(document.activeElement).toBe(cancel));
      expectComparisonRetired();
      await act(async () => { compareGate.release(); await Promise.resolve(); });
      expect(screen.getByRole('alertdialog')).toBe(confirmation);
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(document.activeElement).toBe(cancel);
      await user.click(cancel);
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expectComparisonRetired();
      expect(screen.getByText(agentRunHistoryCompareSelectionCount(2, 2))).toBeTruthy();
      await openComparison(user, [4, 6]);
      expect(store.deleteMock).not.toHaveBeenCalled();
      expect(store.clearMock).not.toHaveBeenCalled();
    },
  );

  it('hides every compare affordance until Compare mode is entered', async () => {
    renderPanel(threeRuns());
    await screen.findByRole('list', { name: 'Stored Agent Runs' });
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Compare Selected Runs' })).toBeNull();

    const toggle = screen.getByRole('button', { name: 'Compare Runs' });
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    await userEvent.setup().click(toggle);
    expect(
      screen.getByRole('button', { name: 'Exit Compare' }).getAttribute('aria-pressed'),
    ).toBe('true');
    expect(await compareCheckboxes()).toHaveLength(3);
  });

  it('names each row checkbox by position, outcome, goal, and end time', async () => {
    renderPanel(threeRuns());
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Compare Runs' }));
    const checkboxes = await compareCheckboxes();
    expect(checkboxes[0]?.getAttribute('aria-label')).toBe(
      agentRunHistoryCompareCheckboxLabel(1, 3, 'Completed', 'Brighten the sky', '5 minutes ago'),
    );
    expect(checkboxes[2]?.getAttribute('aria-label')).toBe(
      agentRunHistoryCompareCheckboxLabel(3, 3, 'Completed', 'Brighten the sky', '3 hours ago'),
    );
  });

  it('keeps checkbox names distinct for runs with the same goal and end time', async () => {
    renderPanel([
      entry('same-time-a', NOW - 60_000, 2),
      entry('same-time-b', NOW - 60_000, 3),
    ]);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Compare Runs' }));
    const checkboxes = await compareCheckboxes();
    expect(checkboxes.map((checkbox) => checkbox.getAttribute('aria-label'))).toEqual([
      agentRunHistoryCompareCheckboxLabel(1, 2, 'Completed', 'Brighten the sky', '1 minute ago'),
      agentRunHistoryCompareCheckboxLabel(2, 2, 'Completed', 'Brighten the sky', '1 minute ago'),
    ]);
    expect(checkboxes[0]?.getAttribute('aria-label')).not.toBe(checkboxes[1]?.getAttribute('aria-label'));
  });

  it('keeps the compare action disabled until exactly two runs are selected', async () => {
    renderPanel(threeRuns());
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Compare Runs' }));
    const action = screen.getByRole('button', {
      name: 'Compare Selected Runs',
    }) as HTMLButtonElement;
    expect(action.disabled).toBe(true);

    const checkboxes = await compareCheckboxes();
    await user.click(checkboxes[0] as HTMLInputElement);
    expect(action.disabled).toBe(true);
    expect(screen.getByText('1 of 2 selected')).toBeTruthy();

    await user.click(checkboxes[1] as HTMLInputElement);
    expect(action.disabled).toBe(false);
    expect(screen.getByText('2 of 2 selected')).toBeTruthy();
  });

  it('replaces the oldest selection when a third run is chosen', async () => {
    renderPanel(threeRuns());
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Compare Runs' }));
    const checkboxes = await compareCheckboxes();

    await user.click(checkboxes[0] as HTMLInputElement);
    await user.click(checkboxes[1] as HTMLInputElement);
    await user.click(checkboxes[2] as HTMLInputElement);

    expect((checkboxes[0] as HTMLInputElement).checked).toBe(false);
    expect((checkboxes[1] as HTMLInputElement).checked).toBe(true);
    expect((checkboxes[2] as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText('2 of 2 selected')).toBeTruthy();
  });

  it('prunes a selected run only after its confirmed deletion settles', async () => {
    const store = renderPanel(threeRuns());
    const user = await selectFirstPair();
    type DeleteResult = Awaited<ReturnType<AgentRunHistoryPanelStore['deleteEntry']>>;
    let finishDelete: (result: DeleteResult) => void = () => undefined;
    const pendingDelete = new Promise<DeleteResult>((resolveDelete) => {
      finishDelete = resolveDelete;
    });
    vi.mocked(store.deleteEntry).mockReturnValueOnce(pendingDelete);
    const rows = within(screen.getByRole('list', { name: 'Stored Agent Runs' }))
      .getAllByRole('button');
    await user.click(rows[0] as HTMLElement);
    await user.click(screen.getByRole('button', { name: 'Delete Stored Run' }));
    expect(store.deleteMock).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Delete Run' }));
    expect(store.deleteMock).toHaveBeenCalledExactlyOnceWith('run-new');
    expect(screen.getByText(agentRunHistoryCompareSelectionCount(2, 2))).toBeTruthy();
    await act(async () => {
      finishDelete({ status: 'deleted' });
      await pendingDelete;
    });

    const remaining = await compareCheckboxes();
    expect(remaining.map((checkbox) => checkbox.checked)).toEqual([true, false]);
    expect(screen.getByText(agentRunHistoryCompareSelectionCount(1, 2))).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Compare Selected Runs' }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(remaining[1] as HTMLInputElement);
    expect(screen.getByText(agentRunHistoryCompareSelectionCount(2, 2))).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Compare Selected Runs' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('clears comparison choices after confirmed Clear All', async () => {
    const store = renderPanel(threeRuns());
    const user = await selectFirstPair();
    await user.click(screen.getByRole('button', { name: 'Clear All Stored Runs' }));
    expect(store.clearMock).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Delete All Runs' }));
    await screen.findByText(agentRunHistoryCompareSelectionCount(0, 2));
    expect(store.clearMock).toHaveBeenCalledOnce();
    expect(screen.queryByRole('list', { name: 'Stored Agent Runs' })).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect((screen.getByRole('button', { name: 'Compare Selected Runs' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('prunes missing Refresh ids and lets a surviving choice form a new pair', async () => {
    const runs = threeRuns();
    const store = renderPanel(runs);
    const user = await selectFirstPair();
    vi.mocked(store.list).mockResolvedValueOnce({
      status: 'listed', entries: [runs[1]!, runs[0]!], corruptCount: 0,
    });
    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    await screen.findByText(agentRunHistoryCompareSelectionCount(1, 2));
    const remaining = await compareCheckboxes();
    expect(remaining).toHaveLength(2);
    expect(remaining.map((checkbox) => checkbox.checked)).toEqual([true, false]);
    expect((screen.getByRole('button', { name: 'Compare Selected Runs' }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(remaining[1] as HTMLInputElement);
    expect(screen.getByText(agentRunHistoryCompareSelectionCount(2, 2))).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Compare Selected Runs' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('retains same-id refreshed choices and their original selection order', async () => {
    const store = renderPanel(threeRuns());
    const user = await selectFirstPair([1, 0]);
    vi.mocked(store.list).mockResolvedValueOnce({
      status: 'listed',
      entries: [
        entry('run-new', NOW - 5 * 60_000, 6, 'Reloaded newest request'),
        entry('run-mid', NOW - 3_600_000, 4),
        entry('run-old', NOW - 3 * 3_600_000, 3),
      ],
      corruptCount: 0,
    });
    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    await screen.findByText('Reloaded newest request');
    const refreshed = await compareCheckboxes();
    expect(refreshed.map((checkbox) => checkbox.checked)).toEqual([true, true, false]);
    expect(screen.getByText(agentRunHistoryCompareSelectionCount(2, 2))).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Compare Selected Runs' }) as HTMLButtonElement).disabled).toBe(false);
    await user.click(refreshed[2] as HTMLInputElement);
    expect(refreshed.map((checkbox) => checkbox.checked)).toEqual([true, false, true]);
  });

  it.each(['rejected', 'unavailable'] as const)(
    'retains choices through a %s Refresh and a successful Retry',
    async (outcome) => {
      const store = renderPanel(threeRuns());
      const user = await selectFirstPair();
      if (outcome === 'rejected') {
        vi.mocked(store.list).mockRejectedValueOnce(new Error('held history failure'));
      } else {
        vi.mocked(store.list).mockResolvedValueOnce({ status: 'unavailable', reason: 'fixture history unavailable' });
      }
      await user.click(screen.getByRole('button', { name: 'Refresh' }));
      await user.click(await screen.findByRole('button', { name: 'Retry' }));
      const restored = await compareCheckboxes();
      expect(restored.map((checkbox) => checkbox.checked)).toEqual([true, true, false]);
      expect(screen.getByText(agentRunHistoryCompareSelectionCount(2, 2))).toBeTruthy();
      expect((screen.getByRole('button', { name: 'Compare Selected Runs' }) as HTMLButtonElement).disabled).toBe(false);
      expect(store.list).toHaveBeenCalledTimes(3);
    },
  );

  it('ignores an older Refresh that would prune the latest selected pair', async () => {
    const store = renderPanel(threeRuns());
    const user = await selectFirstPair();
    type ListResult = Awaited<ReturnType<AgentRunHistoryPanelStore['list']>>;
    let finishOlder: (result: ListResult) => void = () => undefined;
    const olderRead = new Promise<ListResult>((resolveList) => { finishOlder = resolveList; });
    vi.mocked(store.list).mockReturnValueOnce(olderRead).mockResolvedValueOnce({
      status: 'listed',
      entries: [
        entry('run-new', NOW - 5 * 60_000, 6, 'Newest admitted request'),
        entry('run-mid', NOW - 3_600_000, 4),
        entry('run-old', NOW - 3 * 3_600_000, 3),
      ],
      corruptCount: 0,
    });
    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    await screen.findByText('Newest admitted request');
    await act(async () => {
      finishOlder({ status: 'listed', entries: [], corruptCount: 0 });
      await olderRead;
    });
    expect(store.list).toHaveBeenCalledTimes(3);
    expect(screen.getByText('Newest admitted request')).toBeTruthy();
    expect((await compareCheckboxes()).map((checkbox) => checkbox.checked)).toEqual([true, true, false]);
    expect(screen.getByText(agentRunHistoryCompareSelectionCount(2, 2))).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Compare Selected Runs' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('deselects a run when its checkbox is unticked', async () => {
    renderPanel(threeRuns());
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Compare Runs' }));
    const checkboxes = await compareCheckboxes();
    await user.click(checkboxes[0] as HTMLInputElement);
    await user.click(checkboxes[0] as HTMLInputElement);
    expect((checkboxes[0] as HTMLInputElement).checked).toBe(false);
    expect(screen.getByText('0 of 2 selected')).toBeTruthy();
  });

  it('clears the selection when Compare mode is left, so nothing is retained', async () => {
    renderPanel(threeRuns());
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Compare Runs' }));
    const checkboxes = await compareCheckboxes();
    await user.click(checkboxes[0] as HTMLInputElement);
    await user.click(checkboxes[1] as HTMLInputElement);

    await user.click(screen.getByRole('button', { name: 'Exit Compare' }));
    await user.click(screen.getByRole('button', { name: 'Compare Runs' }));
    expect(screen.getByText('0 of 2 selected')).toBeTruthy();
    for (const checkbox of await compareCheckboxes()) {
      expect(checkbox.checked).toBe(false);
    }
  });

  it('opens the lazily loaded dialog with the older run on the left', async () => {
    const store = renderPanel(threeRuns());
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Compare Runs' }));
    const checkboxes = await compareCheckboxes();
    // Tick the newest run first; the dialog must still put the older one left.
    await user.click(checkboxes[0] as HTMLInputElement);
    await user.click(checkboxes[2] as HTMLInputElement);
    await user.click(screen.getByRole('button', { name: 'Compare Selected Runs' }));

    await screen.findByRole('dialog', { name: 'Compare Two Agent Runs' });
    const turnsRow = await waitFor(() => {
      const row = document.querySelector('[data-axis="turns-used"]');
      if (!row) throw new Error('turns row not rendered yet');
      return row;
    });
    const cells = turnsRow.querySelectorAll('td');
    // run-old used 3 turns and ended earlier; run-new used 6.
    expect(cells[0]?.textContent).toBe('3');
    expect(cells[1]?.textContent).toBe('6');

    // Comparing is read-only: nothing is deleted, cleared, or persisted.
    expect(store.deleteMock).not.toHaveBeenCalled();
    expect(store.clearMock).not.toHaveBeenCalled();
  });

  it('closes the dialog and leaves the panel and its selection intact', async () => {
    renderPanel(threeRuns());
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Compare Runs' }));
    const checkboxes = await compareCheckboxes();
    await user.click(checkboxes[0] as HTMLInputElement);
    await user.click(checkboxes[1] as HTMLInputElement);
    await user.click(screen.getByRole('button', { name: 'Compare Selected Runs' }));
    await screen.findByRole('dialog', { name: 'Compare Two Agent Runs' });

    await user.click(
      screen.getByRole('button', { name: 'Close Compare Two Agent Runs dialog' }),
    );
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Compare Two Agent Runs' })).toBeNull(),
    );
    expect(screen.getByText('2 of 2 selected')).toBeTruthy();
    expect(
      (
        screen.getByRole('button', {
          name: 'Compare Selected Runs',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
  });
});
