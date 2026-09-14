// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AgentRunHistoryEntryV1 } from '@/lib/automation/agent/run/agentRunHistoryStore';
import { TooltipProvider } from '@/ui/primitives';

import {
  AgentRunHistoryPanel,
  type AgentRunHistoryPanelStore,
} from './AgentRunHistoryPanel';

vi.stubGlobal(
  'ResizeObserver',
  class {
    disconnect() {}
    observe() {}
    unobserve() {}
  },
);

afterEach(cleanup);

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

    This case MUST run before any other in this file: React.lazy caches its
    resolved payload on the module-level component, so a case that has already
    opened the dialog leaves nothing to suspend on. It fails rather than
    passing vacuously if that ordering is ever broken — the fallback simply
    will not appear.
  */
  it('names what it is loading while the replay chunk is still in flight', async () => {
    const user = await openDetail([entry('run-one')]);
    await user.click(screen.getByRole('button', { name: 'Replay Stored Run' }));

    const loading = screen.getByText('Loading the run replay…');
    // A transition, announced: not a silent gap and not a bare paragraph.
    expect(loading.getAttribute('role')).toBe('status');
    expect(screen.queryByRole('dialog', { name: 'Replay Stored Run' })).toBeNull();

    // And it is replaced by the thing it promised, not left standing.
    await screen.findByRole('dialog', { name: 'Replay Stored Run' });
    expect(screen.queryByText('Loading the run replay…')).toBeNull();
  });

  it('offers Replay alongside the existing receipt actions on a stored run', async () => {
    await openDetail([entry('run-one')]);

    expect(screen.getByRole('button', { name: 'Replay Stored Run' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Copy Run Receipt' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Download Run Receipt' })).toBeTruthy();
  });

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
