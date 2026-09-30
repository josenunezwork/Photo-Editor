// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AgentRunHistoryEntryV1 } from '@/lib/automation/agent/run/agentRunHistoryStore';
import { TooltipProvider } from '@/ui/primitives';

import {
  AgentRunHistoryPanel,
  type AgentRunHistoryPanelStore,
} from './AgentRunHistoryPanel';
import { AGENT_RUN_HISTORY_REPLAY_LOADING_COPY } from './agentRunHistoryReplayCopy';
import { agentRunHistoryCompareSelectionCount } from './agentRunHistoryCompareCopy';

/*
  R6-H item 4 — a hold on the replay dialog's own module, so the Suspense
  boundary can be observed mid-load deterministically.

  Ordering cannot be relied on here: the repo's serial runs are not
  module-isolated, so React.lazy may already hold a resolved payload from
  another file by the time this one starts. Suspending inside the mocked
  component reproduces the cold-chunk render regardless, and releases into the
  real dialog so every other case in this file is untouched.
*/
const replayGate = vi.hoisted(() => {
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

vi.mock('./AgentRunReplayDialog', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./AgentRunReplayDialog')>();
  const Real = actual.AgentRunReplayDialog;
  return {
    ...actual,
    AgentRunReplayDialog: (props: ComponentProps<typeof Real>) => {
      replayGate.suspendWhileHeld();
      return <Real {...props} />;
    },
  };
});

vi.stubGlobal(
  'ResizeObserver',
  class {
    disconnect() {}
    observe() {}
    unobserve() {}
  },
);

afterEach(cleanup);
// A case that fails before its own release must not leave the dialog
// suspended for every case after it.
afterEach(() => { replayGate.release(); });

const NOW = 1_750_000_000_000;

function receipt(
  overrides: Record<string, unknown> = {},
): AgentRunHistoryEntryV1['receipt'] {
  return {
    version: 'agent-run-receipt-v1',
    model: 'gemini-3.6-flash',
    profile: 'agentic-reasoning-v1',
    budget: { maxTurns: 8, maxMutations: 4, maxVisualObservations: 5 },
    counts: {
      turns: 1,
      provenMutations: 1,
      mutationAuthorityConsumed: 1,
      visualObservations: 0,
    },
    terminal: { stage: 'finished', status: 'agent-completed' },
    journal: [
      {
        turn: 1,
        kind: 'observation',
        tool: 'none',
        outcome: 'ok',
        sideEffect: 'none',
        revisionBefore: 3,
        revisionAfter: 3,
        summaryCode: 'observed',
        errorCode: null,
      },
      {
        turn: 1,
        kind: 'execution',
        tool: 'gimpshop.add_adjustment',
        outcome: 'ok',
        sideEffect: 'mutation',
        revisionBefore: 3,
        revisionAfter: 4,
        summaryCode: 'executed',
        errorCode: null,
      },
    ],
    inspections: [],
    ...overrides,
  } as unknown as AgentRunHistoryEntryV1['receipt'];
}

function entry(
  id: string,
  overrides: Partial<AgentRunHistoryEntryV1> = {},
): AgentRunHistoryEntryV1 {
  return {
    schemaVersion: 1,
    id,
    endedAt: NOW - 60_000,
    terminalStatus: 'agent-completed',
    receipt: receipt(),
    goalText: 'Brighten the sky',
    telemetry: {
      version: 'agent-run-telemetry-summary-v1',
      elapsedMs: 65_000,
      provider: {
        requestCount: 3,
        totalLatencyMs: 2_400,
        maxLatencyMs: 1_200,
        lastLatencyMs: 800,
        recentLatenciesMs: [400, 1_200, 800],
      },
      turns: { used: 1, cap: 8 },
      mutationAuthority: { used: 1, cap: 4 },
      provenMutations: 1,
      visualObservations: { used: 0, cap: 5 },
    } as AgentRunHistoryEntryV1['telemetry'],
    ...overrides,
  };
}

function fakeStore(
  entries: readonly AgentRunHistoryEntryV1[],
): AgentRunHistoryPanelStore {
  return {
    list: vi.fn(async () => ({
      status: 'listed' as const,
      entries,
      corruptCount: 0,
    })),
    deleteEntry: vi.fn(async () => ({ status: 'deleted' as const })),
    clearAll: vi.fn(async () => ({ status: 'cleared' as const, deleted: 0 })),
  };
}

async function openDetail(
  entries: readonly AgentRunHistoryEntryV1[],
): Promise<ReturnType<typeof userEvent.setup>> {
  const user = userEvent.setup();
  render(
    <TooltipProvider>
      <AgentRunHistoryPanel now={() => NOW} store={fakeStore(entries)} />
    </TooltipProvider>,
  );
  const rows = await screen.findAllByRole('button', { name: /Completed/ });
  await user.click(rows[0] as HTMLElement);
  return user;
}

describe('AgentRunHistoryPanel — replay action (IMP15 lane B)', () => {
  /*
    R6-H item 4. The boundary shipped `fallback={null}`: on the first press in
    a session the chunk has not been fetched, so the press rendered literally
    nothing — the button stayed enabled, no dialog appeared, and the panel's
    own feedback region was never written. A cold connection reads as a dead
    control and the operator presses again.
  */
  it('names what it is loading while the replay chunk is still in flight', async () => {
    replayGate.hold();
    const user = await openDetail([entry('run-one')]);
    await user.click(screen.getByRole('button', { name: 'Replay Stored Run' }));

    const loading = screen.getByText(AGENT_RUN_HISTORY_REPLAY_LOADING_COPY);
    // A transition, announced: not a silent gap and not a bare paragraph.
    expect(loading.getAttribute('role')).toBe('status');
    expect(screen.queryByRole('dialog', { name: 'Replay Stored Run' })).toBeNull();

    // And it is replaced by the thing it promised, not left standing.
    await act(async () => { replayGate.release(); await Promise.resolve(); });
    await screen.findByRole('dialog', { name: 'Replay Stored Run' });
    expect(screen.queryByText(AGENT_RUN_HISTORY_REPLAY_LOADING_COPY)).toBeNull();
  });

  it('retires pending replay when leaving a detail, including a return to the same run', async () => {
    replayGate.hold();
    const user = await openDetail([
      entry('run-one'),
      entry('run-two', { endedAt: NOW - 120_000, goalText: 'Second sky request' }),
    ]);
    await user.click(screen.getByRole('button', { name: 'Replay Stored Run' }));
    expect(screen.getByText(AGENT_RUN_HISTORY_REPLAY_LOADING_COPY)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Back to Stored Runs' }));
    let rows = await screen.findAllByRole('button', { name: /Completed/ });
    await user.click(rows[1] as HTMLElement);
    expect(screen.getByText('Second sky request')).toBeTruthy();
    expect(screen.queryByText(AGENT_RUN_HISTORY_REPLAY_LOADING_COPY)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Back to Stored Runs' }));
    rows = await screen.findAllByRole('button', { name: /Completed/ });
    await user.click(rows[0] as HTMLElement);

    expect(screen.getByText('Brighten the sky')).toBeTruthy();
    expect(screen.queryByText(AGENT_RUN_HISTORY_REPLAY_LOADING_COPY)).toBeNull();
    expect(screen.queryByRole('dialog', { name: 'Replay Stored Run' })).toBeNull();
    await act(async () => { replayGate.release(); await Promise.resolve(); });
    expect(screen.queryByText(AGENT_RUN_HISTORY_REPLAY_LOADING_COPY)).toBeNull();
    expect(screen.queryByRole('dialog', { name: 'Replay Stored Run' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Replay Stored Run' }));
    await screen.findByRole('dialog', { name: 'Replay Stored Run' });
  });

  it.each(['Refresh', 'store replacement'] as const)(
    'retires pending replay through %s with a reconstructed same-id entry',
    async (boundary) => {
      replayGate.hold();
      const user = userEvent.setup();
      const store = fakeStore([entry('run-one')]);
      const panel = render(
        <TooltipProvider>
          <AgentRunHistoryPanel now={() => NOW} store={store} />
        </TooltipProvider>,
      );
      const rows = await screen.findAllByRole('button', { name: /Completed/ });
      await user.click(rows[0] as HTMLElement);
      await user.click(screen.getByRole('button', { name: 'Replay Stored Run' }));
      expect(screen.getByText(AGENT_RUN_HISTORY_REPLAY_LOADING_COPY)).toBeTruthy();

      type ListResult = Awaited<ReturnType<AgentRunHistoryPanelStore['list']>>;
      let finishList: (result: ListResult) => void = () => undefined;
      const pendingList = new Promise<ListResult>((resolveList) => {
        finishList = resolveList;
      });
      const reconstructed = entry('run-one', { goalText: 'Refreshed sky request' });
      const replacementStore = {
        ...fakeStore([reconstructed]),
        list: vi.fn(() => pendingList),
      };
      if (boundary === 'Refresh') {
        vi.mocked(store.list).mockReturnValueOnce(pendingList);
        await user.click(screen.getByRole('button', { name: 'Refresh' }));
      } else {
        panel.rerender(
          <TooltipProvider>
            <AgentRunHistoryPanel now={() => NOW} store={replacementStore} />
          </TooltipProvider>,
        );
      }

      expect(screen.queryByRole('button', { name: 'Back to Stored Runs' })).toBeNull();
      expect(screen.queryByText('Refreshed sky request')).toBeNull();
      await act(async () => { replayGate.release(); await Promise.resolve(); });
      await act(async () => {
        finishList({ status: 'listed', entries: [reconstructed], corruptCount: 0 });
        await pendingList;
      });
      await screen.findByText('Refreshed sky request');
      expect(boundary === 'Refresh' ? store.list : replacementStore.list)
        .toHaveBeenCalledTimes(boundary === 'Refresh' ? 2 : 1);
      expect(screen.queryByText(AGENT_RUN_HISTORY_REPLAY_LOADING_COPY)).toBeNull();
      expect(screen.queryByRole('dialog', { name: 'Replay Stored Run' })).toBeNull();

      await user.click(screen.getByRole('button', { name: 'Replay Stored Run' }));
      await screen.findByRole('dialog', { name: 'Replay Stored Run' });
    },
  );

  it('offers Replay alongside the existing receipt actions on a stored run', async () => {
    await openDetail([entry('run-one')]);

    expect(screen.getByRole('button', { name: 'Replay Stored Run' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Copy Run Receipt' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Download Run Receipt' })).toBeTruthy();
  });

  it.each(['Compare', 'Delete'] as const)(
    'hands pending Replay to %s without a late older viewer',
    async (action) => {
      replayGate.hold();
      const user = userEvent.setup();
      const store = fakeStore([
        entry('run-one'),
        entry('run-two', { endedAt: NOW - 120_000 }),
      ]);
      render(
        <TooltipProvider><AgentRunHistoryPanel now={() => NOW} store={store} /></TooltipProvider>,
      );
      await user.click(await screen.findByRole('button', { name: 'Compare Runs' }));
      const checkboxes = screen.getAllByRole('checkbox');
      await user.click(checkboxes[0] as HTMLInputElement);
      await user.click(checkboxes[1] as HTMLInputElement);
      const rows = screen.getAllByRole('button', { name: /Completed/ });
      await user.click(rows[0] as HTMLElement);
      await user.click(screen.getByRole('button', { name: 'Replay Stored Run' }));
      expect(screen.getByText(AGENT_RUN_HISTORY_REPLAY_LOADING_COPY)).toBeTruthy();

      if (action === 'Compare') {
        await user.click(screen.getByRole('button', { name: 'Compare Selected Runs' }));
        const comparison = await screen.findByRole('dialog', { name: 'Compare Two Agent Runs' });
        expect(screen.queryByText(AGENT_RUN_HISTORY_REPLAY_LOADING_COPY)).toBeNull();
        await act(async () => { replayGate.release(); await Promise.resolve(); });
        expect(screen.getByRole('dialog', { name: 'Compare Two Agent Runs' })).toBe(comparison);
        expect(screen.getAllByRole('dialog')).toHaveLength(1);
        expect(screen.queryByRole('dialog', { name: 'Replay Stored Run' })).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Close Compare Two Agent Runs dialog' }));
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Compare Two Agent Runs' })).toBeNull());
      } else {
        await user.click(screen.getByRole('button', { name: 'Delete Stored Run' }));
        const confirmation = screen.getByRole('alertdialog');
        const cancel = screen.getByRole('button', { name: 'Keep Stored Run' });
        await waitFor(() => expect(document.activeElement).toBe(cancel));
        expect(screen.queryByText(AGENT_RUN_HISTORY_REPLAY_LOADING_COPY)).toBeNull();
        await act(async () => { replayGate.release(); await Promise.resolve(); });
        expect(screen.getByRole('alertdialog')).toBe(confirmation);
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(document.activeElement).toBe(cancel);
        await user.click(cancel);
        await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      }

      expect(screen.queryByRole('dialog', { name: 'Replay Stored Run' })).toBeNull();
      expect(screen.getByText(agentRunHistoryCompareSelectionCount(2, 2))).toBeTruthy();
      await user.click(screen.getByRole('button', { name: 'Replay Stored Run' }));
      await screen.findByRole('dialog', { name: 'Replay Stored Run' });
      expect(store.deleteEntry).not.toHaveBeenCalled();
      expect(store.clearAll).not.toHaveBeenCalled();
    },
  );

  it('opens the step-through dialog for that run and closes it again', async () => {
    const user = await openDetail([entry('run-one')]);

    expect(screen.queryByRole('dialog', { name: 'Replay Stored Run' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Replay Stored Run' }));

    const dialog = await screen.findByRole('dialog', { name: 'Replay Stored Run' });
    await waitFor(() => {
      expect(dialog.textContent).toContain('Step 1 of 2');
    });
    expect(dialog.textContent).toContain('Read the document state');

    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Replay Stored Run' })).toBeNull();
    });
    expect(screen.getByRole('button', { name: 'Replay Stored Run' })).toBeTruthy();
  });

  it('does not carry an open replay across to another stored run', async () => {
    const user = await openDetail([
      entry('run-one'),
      entry('run-two', { endedAt: NOW - 120_000 }),
    ]);

    await user.click(screen.getByRole('button', { name: 'Replay Stored Run' }));
    await screen.findByRole('dialog', { name: 'Replay Stored Run' });
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Replay Stored Run' })).toBeNull();
    });

    await user.click(screen.getByRole('button', { name: 'Back to Stored Runs' }));
    const rows = await screen.findAllByRole('button', { name: /Completed/ });
    await user.click(rows[1] as HTMLElement);

    expect(screen.getByRole('button', { name: 'Replay Stored Run' })).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: 'Replay Stored Run' })).toBeNull();
  });

  it('renders the coded refusal for a stored receipt the film cannot read', async () => {
    const user = await openDetail([
      entry('run-one', { receipt: receipt({ profile: 'freeform-agent-v1' }) }),
    ]);

    await user.click(screen.getByRole('button', { name: 'Replay Stored Run' }));
    const dialog = await screen.findByRole('dialog', { name: 'Replay Stored Run' });

    await waitFor(() => {
      expect(dialog.textContent).toContain(
        'not produced by the bounded Agent Run profile',
      );
    });
  });

  it('defers the replay dialog module instead of bundling it with the panel', () => {
    const source = readFileSync(
      resolve(import.meta.dirname, 'AgentRunHistoryPanel.tsx'),
      'utf8',
    );

    // Quote-agnostic: this guard proves the dialog is *deferred*, and it must not report a still-lazy
    // import as eager just because the source changed quote style (IMP56's lint tier).
    expect(source).toMatch(/await import\(["']\.\/AgentRunReplayDialog["']\)/u);
    expect(source).toContain('lazy(async () => ({');
    expect(source).not.toContain('from "./AgentRunReplayDialog"');
  });
});
