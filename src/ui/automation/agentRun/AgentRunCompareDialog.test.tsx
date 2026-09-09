// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  compareAgentRuns,
  type AgentRunComparisonResultV1,
} from '@/lib/automation/agent/run/agentRunComparison';
import type { AgentRunHistoryEntryV1 } from '@/lib/automation/agent/run/agentRunHistoryStore';
import { TooltipProvider } from '@/ui/primitives';

import { AgentRunCompareDialog } from './AgentRunCompareDialog';

// Radix's dialog chrome measures its trigger; jsdom has no ResizeObserver.
vi.stubGlobal(
  'ResizeObserver',
  class {
    disconnect() {}
    observe() {}
    unobserve() {}
  },
);

type JournalRow = AgentRunHistoryEntryV1['receipt']['journal'][number];
type InspectionRow = AgentRunHistoryEntryV1['receipt']['inspections'][number];

function journalRow(overrides: Partial<JournalRow> = {}): JournalRow {
  return {
    turn: 1,
    kind: 'execution',
    tool: 'gimpshop.set_layer_properties',
    outcome: 'ok',
    sideEffect: 'mutation',
    revisionBefore: 3,
    revisionAfter: 4,
    summaryCode: 'executed',
    errorCode: null,
    ...overrides,
  } as JournalRow;
}

function inspectionRow(metrics: Record<string, unknown>): InspectionRow {
  return {
    documentRevision: 4,
    scope: 'document',
    sampleCount: 4_096,
    metrics,
  } as unknown as InspectionRow;
}

interface EntryOverrides {
  readonly id: string;
  readonly terminalStatus?: string;
  readonly turns?: number;
  readonly journal?: readonly JournalRow[];
  readonly inspections?: readonly InspectionRow[];
  readonly goalText?: string;
  readonly receiptCounts?: {
    readonly attemptsReverted: number;
    readonly mutationAuthorityConsumed: number;
    readonly mutationAuthorityRefunded: number;
    readonly provenMutations: number;
    readonly turns: number;
    readonly visualObservations: number;
  };
}

function entry(overrides: EntryOverrides): AgentRunHistoryEntryV1 {
  const terminalStatus = overrides.terminalStatus ?? 'agent-completed';
  return {
    schemaVersion: 1,
    id: overrides.id,
    endedAt: 1_750_000_000_000,
    terminalStatus,
    goalText: overrides.goalText ?? 'Brighten the sky',
    receipt: {
      version: 'agent-run-receipt-v1',
      model: 'gemini-3.6-flash',
      profile: 'agentic-reasoning-v1',
      budget: { maxTurns: 8, maxMutations: 4, maxVisualObservations: 5 },
      counts: {
        attemptsReverted: 0,
        turns: overrides.turns ?? 4,
        provenMutations: 1,
        mutationAuthorityConsumed: 1,
        mutationAuthorityRefunded: 0,
        visualObservations: 1,
        ...overrides.receiptCounts,
      },
      terminal: { stage: 'finished', status: terminalStatus },
      journal: overrides.journal ?? [journalRow()],
      inspections: overrides.inspections ?? [inspectionRow({ meanLuma: 4_000 })],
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
      turns: { used: overrides.turns ?? 4, cap: 8 },
      mutationAuthority: { used: 2, cap: 4 },
      provenMutations: 2,
      visualObservations: { used: 1, cap: 5 },
    },
  } as unknown as AgentRunHistoryEntryV1;
}

function comparisonOf(
  left: AgentRunHistoryEntryV1,
  right: AgentRunHistoryEntryV1,
): AgentRunComparisonResultV1 {
  return compareAgentRuns(left, right);
}

function renderDialog(
  result: AgentRunComparisonResultV1,
  onOpenChange = vi.fn(),
): { readonly onOpenChange: ReturnType<typeof vi.fn> } {
  render(
    <TooltipProvider>
      <AgentRunCompareDialog onOpenChange={onOpenChange} open result={result} />
    </TooltipProvider>,
  );
  return { onOpenChange };
}

function axisRows(): HTMLElement[] {
  return screen
    .getAllByRole('row')
    .filter((row) => row.hasAttribute('data-axis'));
}

afterEach(cleanup);

describe('AgentRunCompareDialog', () => {
  it('renders one labelled row per axis with a text verdict, never colour alone', () => {
    renderDialog(
      comparisonOf(
        entry({ id: 'run-left', turns: 3 }),
        entry({ id: 'run-right', turns: 5 }),
      ),
    );

    const rows = axisRows();
    expect(rows).toHaveLength(9);
    expect(rows.map((row) => row.getAttribute('data-axis'))).toEqual([
      'terminal-status',
      'turns-used',
      'proven-mutations',
      'mutation-authority-consumed',
      'visual-observations',
      'elapsed-ms',
      'provider-request-count',
      'mean-provider-latency-ms',
      'max-provider-latency-ms',
    ]);

    const turnsRow = rows[1] as HTMLElement;
    expect(turnsRow.textContent).toContain('Turns used');
    expect(turnsRow.textContent).toContain('+2');
    // Every verdict badge carries its own words; the tint is a reinforcement.
    expect(turnsRow.getAttribute('data-verdict')).toBe('left-better');
    expect(turnsRow.textContent).toContain('Left is cheaper');

    const statusRow = rows[0] as HTMLElement;
    expect(statusRow.getAttribute('data-verdict')).toBe('equal');
    expect(statusRow.textContent).toContain('Same');
  });

  it('renders the terminal status as humanized code and a duration axis as a duration', () => {
    renderDialog(
      comparisonOf(entry({ id: 'run-left' }), entry({ id: 'run-right', turns: 5 })),
    );
    const rows = axisRows();
    expect((rows[0] as HTMLElement).textContent).toContain('agent completed');
    expect((rows[5] as HTMLElement).textContent).toContain('1m 05s');
  });

  it('moves focus between rows with the arrow keys, Home, and End', async () => {
    const user = userEvent.setup();
    renderDialog(
      comparisonOf(entry({ id: 'run-left' }), entry({ id: 'run-right', turns: 5 })),
    );
    const rows = axisRows();
    const first = rows[0] as HTMLElement;
    const second = rows[1] as HTMLElement;
    const last = rows[rows.length - 1] as HTMLElement;

    first.focus();
    expect(document.activeElement).toBe(first);
    expect(first.getAttribute('tabindex')).toBe('0');

    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(second);
    // Roving tabindex: exactly one row is in the tab order at a time.
    expect(second.getAttribute('tabindex')).toBe('0');
    expect(first.getAttribute('tabindex')).toBe('-1');

    await user.keyboard('{ArrowUp}');
    expect(document.activeElement).toBe(first);

    await user.keyboard('{End}');
    expect(document.activeElement).toBe(last);

    await user.keyboard('{Home}');
    expect(document.activeElement).toBe(first);
  });

  it('clamps arrow navigation at both ends instead of wrapping', async () => {
    const user = userEvent.setup();
    renderDialog(
      comparisonOf(entry({ id: 'run-left' }), entry({ id: 'run-right', turns: 5 })),
    );
    const rows = axisRows();
    const first = rows[0] as HTMLElement;
    const last = rows[rows.length - 1] as HTMLElement;

    first.focus();
    await user.keyboard('{ArrowUp}');
    expect(document.activeElement).toBe(first);

    last.focus();
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(last);
  });

  it('closes on Escape', async () => {
    const user = userEvent.setup();
    const { onOpenChange } = renderDialog(
      comparisonOf(entry({ id: 'run-left' }), entry({ id: 'run-right', turns: 5 })),
    );
    (axisRows()[0] as HTMLElement).focus();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it('always states that receipts carry no document identity', () => {
    renderDialog(
      comparisonOf(entry({ id: 'run-left' }), entry({ id: 'run-right', turns: 5 })),
    );
    const caveats = screen.getByRole('list', { name: 'Comparison caveats' });
    expect(caveats.textContent).toContain(
      'cannot show that they worked on the same image',
    );
    expect(
      within(caveats).getAllByRole('listitem')[0]?.getAttribute('data-caveat'),
    ).toBe('no-document-identity');
  });

  it('shows the aligned journal with explicit only-left and only-right gaps', () => {
    renderDialog(
      comparisonOf(
        entry({
          id: 'run-left',
          receiptCounts: {
            attemptsReverted: 0,
            mutationAuthorityConsumed: 2,
            mutationAuthorityRefunded: 0,
            provenMutations: 2,
            turns: 4,
            visualObservations: 1,
          },
          journal: [
            journalRow({ turn: 1, tool: 'gimpshop.add_adjustment' }),
            journalRow({ turn: 2, revisionBefore: 4, revisionAfter: 5 }),
          ],
        }),
        entry({
          id: 'run-right',
          receiptCounts: {
            attemptsReverted: 0,
            mutationAuthorityConsumed: 2,
            mutationAuthorityRefunded: 0,
            provenMutations: 1,
            turns: 4,
            visualObservations: 1,
          },
          journal: [
            journalRow({ turn: 2, outcome: 'failed', errorCode: 'execution-failed' }),
            journalRow({ turn: 3, tool: 'gimpshop.transform_layer' }),
          ],
        }),
      ),
    );
    const journal = screen.getByRole('list', { name: 'Aligned run journal' });
    const rows = within(journal).getAllByRole('listitem');
    expect(rows.map((row) => row.getAttribute('data-journal-row'))).toEqual([
      'only-left',
      'changed',
      'only-right',
    ]);
    expect(rows[0]?.textContent).toContain('Only in the earlier run');
    expect(rows[0]?.textContent).toContain('Later run: not present');
    expect(rows[1]?.textContent).toContain('Differs by: outcome, error-code');
    expect(rows[2]?.textContent).toContain('Earlier run: not present');
  });

  it('reports basis-point metric deltas and names the metrics it skipped', () => {
    renderDialog(
      comparisonOf(
        entry({
          id: 'run-left',
          inspections: [inspectionRow({ meanLuma: 4_000, onlyLeftKey: 10 })],
        }),
        entry({
          id: 'run-right',
          inspections: [inspectionRow({ meanLuma: 3_600, onlyRightKey: 20 })],
        }),
      ),
    );
    const metrics = screen.getByRole('list', { name: 'Whole-image metric deltas' });
    const rows = within(metrics).getAllByRole('listitem');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.getAttribute('data-metric')).toBe('meanLuma');
    expect(rows[0]?.textContent).toContain('−400 bp');
    expect(screen.getByText(/Skipped \(present in only one run\)/).textContent).toContain(
      'onlyLeftKey, onlyRightKey',
    );
  });

  it('explains an unavailable inspection instead of inventing a delta', () => {
    renderDialog(
      comparisonOf(
        entry({ id: 'run-left', inspections: [] }),
        entry({ id: 'run-right', turns: 5 }),
      ),
    );
    expect(screen.queryByRole('list', { name: 'Whole-image metric deltas' })).toBeNull();
    expect(
      screen.getByText(/never took a whole-image reading/).textContent,
    ).toBeTruthy();
  });

  it('treats not-comparable as a first-class explanatory state with no table', () => {
    const only = entry({ id: 'run-left' });
    renderDialog(comparisonOf(only, only));
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getByRole('status').getAttribute('data-compare-refusal')).toBe(
      'same-entry',
    );
    expect(screen.getByText(/Choose two different runs to compare/)).toBeTruthy();
  });

  it('explains an undecodable entry rather than rendering a partial comparison', () => {
    renderDialog(
      compareAgentRuns(
        entry({ id: 'run-left' }),
        null as unknown as AgentRunHistoryEntryV1,
      ),
    );
    expect(screen.getByRole('status').getAttribute('data-compare-refusal')).toBe(
      'undecodable-right-entry',
    );
    expect(screen.queryByRole('table')).toBeNull();
  });

  it("never renders either run's stored goal text", () => {
    renderDialog(
      comparisonOf(
        entry({ id: 'run-left', goalText: 'SECRET-GOAL-LEFT' }),
        entry({ id: 'run-right', goalText: 'SECRET-GOAL-RIGHT', turns: 5 }),
      ),
    );
    expect(document.body.textContent).not.toContain('SECRET-GOAL');
  });

  it('shows no currency figures, and says plainly that timings are not costs', () => {
    renderDialog(
      comparisonOf(entry({ id: 'run-left' }), entry({ id: 'run-right', turns: 5 })),
    );
    expect(document.body.textContent).not.toMatch(/[$€£]|billing/i);
    expect(document.body.textContent).toContain('never a cost or a price');
  });
});
