// @vitest-environment jsdom
import { IDBFactory } from 'fake-indexeddb';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  AGENT_RUN_HISTORY_ENTRY_CANONICAL_BUDGET,
  AgentRunHistoryStore,
  type AgentRunHistoryEntryV1,
} from '@/lib/automation/agent/run/agentRunHistoryStore';
import { AGENT_RUN_PROFILE } from '@/lib/automation/agent/agentRunProtocol';
import { canonicalStableJson } from '@/lib/automation/core/index';
import { parseAgentOutcomeRecordV1 } from '@/lib/automation/agent/review/agentOutcomeRecord';

import {
  AgentRunHistoryPanel,
  type AgentRunHistoryPanelStore,
} from './AgentRunHistoryPanel';
import {
  AGENT_RUN_HISTORY_GOAL_ACTION_COPY,
  AGENT_RUN_HISTORY_GOAL_COPY,
  type AgentRunHistoryGoalOutcome,
} from './agentRunHistoryGoalCopy';
import { AGENT_RUN_HISTORY_EMPTY_COPY } from './agentRunHistoryEmptyCopy';
import { AGENT_RUN_HISTORY_RECEIPT_COPY } from './agentRunHistoryReceiptCopy';
import {
  AGENT_STORED_JOURNAL_SUMMARY_COPY,
  AGENT_STORED_JOURNAL_TECHNICAL_DETAILS_COPY,
} from './agentStoredJournalCopy';
import {
  REPAIR_TERMINAL_PRESENTATION_COPY,
  repairAccountingPresentationV1,
} from '@/ui/automation/agentRun/repair/repairLedgerCopy';
import {
  AGENT_LOCAL_PLANNER_REFUSAL_COPY,
  AGENT_LOCAL_PLANNER_VERSION,
} from '@/lib/automation/agent/local/agentLocalPlanner';
import {
  AGENT_LOCAL_PLANNER_HISTORY_LABEL_COPY,
  AGENT_LOCAL_PLANNER_REFUSAL_EARLIER_EDITS_COPY,
  RECEIPT_FEEDBACK_COPY,
} from '@/ui/automation/agentRun/workspace/copy';

const download = vi.hoisted(() => vi.fn());
vi.mock('@/lib/export/encode', () => ({ downloadBlob: download }));

const copyText = vi.hoisted(() => vi.fn(async (_text: string): Promise<void> => undefined));
vi.mock('@/lib/clipboard/clipboardText', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/clipboard/clipboardText')>();
  return { ...actual, copyTextToClipboard: copyText };
});

// AX21 — the reopen offer's two ports: the canvas actions registry (which
// throws without a provider) and the header probe. Both are module-mocked so
// the offer's zero-call guarantees are assertable.
const openSnapshot = vi.hoisted(() =>
  vi.fn(async (_tileDocumentId: string, _title: string) => ({
    opened: true as const,
    fidelity: 'editable' as const,
  })),
);
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({
  useCanvasActions: () => ({ openLibrarySnapshotInTab: openSnapshot }),
}));
const probeHeader = vi.hoisted(() =>
  vi.fn(async (_tileDocumentId: string): Promise<unknown> => ({ fidelity: 'editable' })),
);
vi.mock('@/lib/library/projectDocuments', () => ({
  loadProjectDocumentSnapshotHeader: probeHeader,
  // `@/state/libraryStore` (imported for live title resolution) also imports
  // these two names from this module; give it inert stand-ins.
  deleteProjectDocumentSnapshot: vi.fn(async () => {}),
  reconcileProjectDocumentTileIntegrity: vi.fn(async () => ({
    report: {
      referencedTileIds: [],
      missingReferencedTileIds: [],
      orphanTileIds: [],
      corruptMaintenanceRecords: 0,
    },
    deletedTileIds: [],
  })),
}));

const NOW = 1_750_000_000_000;
type OutcomeVerdict = NonNullable<
  AgentRunHistoryEntryV1['outcome']
>['verdict'];

function validOutcomeRecord(
  verdict: OutcomeVerdict,
): NonNullable<AgentRunHistoryEntryV1['outcome']> {
  const unavailable = verdict === 'unverifiable';
  const matched = verdict === 'pass';
  const afterBp = unavailable ? null : matched ? 3_400 : 3_250;
  const parsed = parseAgentOutcomeRecordV1({
    version: 'agent-outcome-record-v1',
    verdict,
    assertions: [
      {
        metric: 'luminance-p50',
        comparator: 'increase',
        rangeBp: [100, 500],
        beforeBp: 3_200,
        afterBp,
        deltaBp: afterBp === null ? null : afterBp - 3_200,
        ok: matched,
        unverifiable: unavailable,
      },
    ],
  });
  if (!parsed) throw new Error('expected a valid stored outcome fixture');
  return parsed;
}

function makeReceipt(
  overrides: Partial<Record<string, unknown>> = {},
): AgentRunHistoryEntryV1['receipt'] {
  return {
    version: 'agent-run-receipt-v1',
    model: 'gemini-3.6-flash',
    profile: 'agent-run-profile-v1',
    budget: { maxTurns: 12, maxMutations: 4, maxVisualObservations: 3 },
    counts: {
      turns: 4,
      provenMutations: 2,
      mutationAuthorityConsumed: 2,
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
        scope: 'image',
        sampleCount: 4096,
        metrics: { meanLuma: 128 },
      },
    ],
    ...overrides,
  } as unknown as AgentRunHistoryEntryV1['receipt'];
}

function makeEntry(
  overrides: Partial<AgentRunHistoryEntryV1> &
    Pick<AgentRunHistoryEntryV1, 'id' | 'endedAt'>,
): AgentRunHistoryEntryV1 {
  return {
    schemaVersion: 1,
    terminalStatus: 'agent-completed',
    receipt: makeReceipt(),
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
      turns: { used: 4, cap: 12 },
      mutationAuthority: { used: 2, cap: 4 },
      provenMutations: 2,
      visualObservations: { used: 1, cap: 3 },
    } as AgentRunHistoryEntryV1['telemetry'],
    ...overrides,
  };
}

type FakeStore = AgentRunHistoryPanelStore & {
  readonly listMock: ReturnType<typeof vi.fn>;
  readonly deleteMock: ReturnType<typeof vi.fn>;
  readonly clearMock: ReturnType<typeof vi.fn>;
};

function fakeStore(
  initial: readonly AgentRunHistoryEntryV1[],
  options: { corruptCount?: number } = {},
): FakeStore {
  const state = [...initial];
  const listMock = vi.fn(async () => ({
    status: 'listed' as const,
    entries: Object.freeze(
      [...state].sort(
        (left, right) =>
          right.endedAt - left.endedAt || left.id.localeCompare(right.id),
      ),
    ),
    corruptCount: options.corruptCount ?? 0,
  }));
  const deleteMock = vi.fn(async (id: string) => {
    const index = state.findIndex((entry) => entry.id === id);
    if (index < 0) return { status: 'missing' as const };
    state.splice(index, 1);
    return { status: 'deleted' as const };
  });
  const clearMock = vi.fn(async () => {
    const deleted = state.length;
    state.length = 0;
    return { status: 'cleared' as const, deleted };
  });
  return {
    list: listMock,
    deleteEntry: deleteMock,
    clearAll: clearMock,
    listMock,
    deleteMock,
    clearMock,
  } as FakeStore;
}

afterEach(() => {
  cleanup();
  download.mockReset();
  copyText.mockClear();
  openSnapshot.mockClear();
  probeHeader.mockClear();
  probeHeader.mockImplementation(async () => ({ fidelity: 'editable' }));
});

/**
 * One measure out of the stored-run fact grid, as `value` + `hint` with no
 * separator — the exact text the `<dd>` for that `<dt>` renders.
 */
function runMeasure(label: string): string {
  const grid = screen.getByTestId('stored-run-measures');
  const term = [...grid.querySelectorAll('dt')].find(
    (node) => node.textContent === label,
  );
  if (!term) throw new Error(`No stored-run measure labelled ${label}`);
  const value = term.nextElementSibling;
  if (!value) throw new Error(`Measure ${label} has no value`);
  return value.textContent ?? '';
}

describe('AgentRunHistoryPanel', () => {
  it('labels a stored local refusal clearly and shows its exact explanation', async () => {
    const status = 'local-planner-goal-unmatched';
    const store = fakeStore([
      makeEntry({
        id: 'local-refusal',
        endedAt: NOW - 60_000,
        terminalStatus: status,
        receipt: makeReceipt({
          model: AGENT_LOCAL_PLANNER_VERSION,
          profile: AGENT_RUN_PROFILE,
          terminal: { stage: 'finished', status },
          counts: {
            turns: 1,
            provenMutations: 0,
            mutationAuthorityConsumed: 0,
            visualObservations: 0,
          },
          journal: [],
          inspections: [],
        }),
        telemetry: {
          ...makeEntry({ id: 'local-refusal-telemetry', endedAt: NOW }).telemetry,
          provider: {
            requestCount: 0,
            totalLatencyMs: 0,
            maxLatencyMs: 0,
            lastLatencyMs: null,
            recentLatenciesMs: [],
          },
          turns: { used: 1, cap: 12 },
          mutationAuthority: { used: 0, cap: 4 },
          provenMutations: 0,
          visualObservations: { used: 0, cap: 3 },
        } as AgentRunHistoryEntryV1['telemetry'],
      }),
    ]);
    const user = userEvent.setup();
    render(<AgentRunHistoryPanel now={() => NOW} store={store} />);

    const list = await screen.findByRole('list', { name: 'Stored Agent Runs' });
    const row = within(list).getByRole('listitem');
    await user.click(within(row).getByRole('button'));

    expect(screen.getByText(AGENT_LOCAL_PLANNER_REFUSAL_COPY['goal-unmatched'])).toBeTruthy();
    expect(screen.queryByText(AGENT_LOCAL_PLANNER_REFUSAL_EARLIER_EDITS_COPY)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Back to Stored Runs' }));
    expect(within(await screen.findByRole('list', { name: 'Stored Agent Runs' })).getByRole('listitem').textContent)
      .toContain(AGENT_LOCAL_PLANNER_HISTORY_LABEL_COPY);
  });

  it('adds local-refusal context only when the stored receipt proves earlier edits', async () => {
    const status = 'local-planner-observation-unavailable';
    const store = fakeStore([
      makeEntry({
        id: 'local-refusal-after-edit',
        endedAt: NOW - 60_000,
        terminalStatus: status,
        receipt: makeReceipt({
          model: AGENT_LOCAL_PLANNER_VERSION,
          profile: AGENT_RUN_PROFILE,
          terminal: { stage: 'finished', status },
          counts: {
            turns: 2,
            provenMutations: 1,
            mutationAuthorityConsumed: 1,
            visualObservations: 1,
          },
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
              scope: 'image',
              sampleCount: 4096,
              metrics: { meanLuma: 128 },
            },
          ],
        }),
        telemetry: {
          ...makeEntry({ id: 'local-refusal-after-edit-telemetry', endedAt: NOW }).telemetry,
          provider: {
            requestCount: 0,
            totalLatencyMs: 0,
            maxLatencyMs: 0,
            lastLatencyMs: null,
            recentLatenciesMs: [],
          },
          turns: { used: 2, cap: 12 },
          mutationAuthority: { used: 1, cap: 4 },
          provenMutations: 1,
          visualObservations: { used: 1, cap: 3 },
        } as AgentRunHistoryEntryV1['telemetry'],
      }),
    ]);
    const user = userEvent.setup();
    render(<AgentRunHistoryPanel now={() => NOW} store={store} />);

    await user.click(
      within(await screen.findByRole('list', { name: 'Stored Agent Runs' })).getByRole('button'),
    );
    expect(screen.getByText(AGENT_LOCAL_PLANNER_REFUSAL_COPY['observation-unavailable'])).toBeTruthy();
    const context = screen.getByText(AGENT_LOCAL_PLANNER_REFUSAL_EARLIER_EDITS_COPY);
    const detail = screen.getByText(
      AGENT_LOCAL_PLANNER_REFUSAL_COPY['observation-unavailable'],
    );
    expect(context.compareDocumentPosition(detail) & Node.DOCUMENT_POSITION_FOLLOWING)
      .toBeGreaterThan(0);
    expect(runMeasure('Proven edit')).toBe('1with revision evidence');
    expect(screen.getByTestId('stored-run-journal-disclosure').textContent).toContain(
      '1 step',
    );
  });

  it('lists stored runs newest-first with timeline-consistent tone, relative time, proven edits, and a bounded goal prefix', async () => {
    const longGoal = 'g'.repeat(120);
    const store = fakeStore([
      makeEntry({
        id: 'run-old',
        endedAt: NOW - 3 * 3_600_000,
        terminalStatus: 'run-stopped',
        goalText: longGoal,
        telemetry: {
          ...makeEntry({ id: 'x', endedAt: 0 }).telemetry,
          provenMutations: 1,
        } as AgentRunHistoryEntryV1['telemetry'],
      }),
      makeEntry({ id: 'run-new', endedAt: NOW - 5 * 60_000 }),
    ]);
    render(<AgentRunHistoryPanel now={() => NOW} store={store} />);

    const list = await screen.findByRole('list', { name: 'Stored Agent Runs' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(2);

    // Newest first with the completed tone and relative end time.
    expect(rows[0]!.textContent).toContain('Completed');
    expect(rows[0]!.textContent).toContain('5 minutes ago');
    expect(rows[0]!.textContent).toContain('2 proven edits');
    expect(rows[0]!.textContent).toContain('Brighten the sky');

    // Stopped runs use the timeline's yellow "Stopped Safely" tone.
    expect(rows[1]!.textContent).toContain('Stopped Safely');
    expect(rows[1]!.textContent).toContain('3 hours ago');
    expect(rows[1]!.textContent).toContain('1 proven edit');
    const stoppedButton = within(rows[1]!).getByRole('button');
    expect(stoppedButton.getAttribute('data-run-tone')).toBe('stopped');

    // Goal prefix is bounded to 80 chars including the ellipsis.
    expect(rows[1]!.textContent).toContain(`${'g'.repeat(79)}…`);
    expect(rows[1]!.textContent).not.toContain('g'.repeat(80));

    // No cost or price figures anywhere.
    expect(screen.queryByText(/\$|price|cost/i)).toBeNull();
  });

  it('uses the danger tone for terminal statuses that need attention', async () => {
    const store = fakeStore([
      makeEntry({
        id: 'run-bad',
        endedAt: NOW - 60_000,
        terminalStatus: 'commit-state-uncertain',
      }),
    ]);
    render(<AgentRunHistoryPanel now={() => NOW} store={store} />);
    const list = await screen.findByRole('list', { name: 'Stored Agent Runs' });
    const button = within(list).getByRole('button');
    expect(button.textContent).toContain('Needs Attention');
    expect(button.getAttribute('data-run-tone')).toBe('attention');
  });

  it('opens a keyboard-focused detail view that renders the stored receipt and supports copy and download', async () => {
    const store = fakeStore([makeEntry({ id: 'run-new', endedAt: NOW - 60_000 })]);
    const user = userEvent.setup();
    render(<AgentRunHistoryPanel now={() => NOW} store={store} />);

    await user.click(
      within(
        await screen.findByRole('list', { name: 'Stored Agent Runs' }),
      ).getByRole('button'),
    );

    const back = screen.getByRole('button', { name: 'Back to Stored Runs' });
    await waitFor(() => expect(document.activeElement).toBe(back));

    // Receipt detail: every measure is a labelled fact rather than a run-on
    // line, and each still carries its cap.
    expect(runMeasure('Turns')).toBe('4of 12 allowed');
    expect(runMeasure('Proven edits')).toBe('2with revision evidence');
    expect(runMeasure('Mutation authority')).toBe('2of 4 allowed');
    expect(runMeasure('Visual observations')).toBe('1of 3 allowed');
    expect(runMeasure('Elapsed')).toBe('1m 05s');
    expect(runMeasure('Provider requests')).toBe('3last 800 ms · max 1s');

    // The long evidence lists moved behind counted disclosures. Nothing was
    // dropped: opening them shows the same journal and inspection rows.
    expect(
      screen.getByTestId('stored-run-journal-disclosure').textContent,
    ).toContain('1 step');
    await user.click(screen.getByText('Step journal'));
    const journal = screen.getByRole('list', { name: 'Stored run journal' });
    expect(journal.textContent).toContain(
      'Turn 1 · execution · gimpshop.set_layer_properties',
    );
    expect(journal.textContent).toContain('revision 3 → 4 · executed');
    expect(
      screen.getByTestId('stored-run-inspections-disclosure').textContent,
    ).toContain('1 reading');
    await user.click(screen.getByText('Numeric inspections'));
    expect(
      screen.getByRole('list', { name: 'Stored run numeric inspections' })
        .textContent,
    ).toContain('Revision 4: image, 4096 samples');
    expect(screen.getByText('Brighten the sky')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: AGENT_RUN_HISTORY_RECEIPT_COPY.idle }));
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toMatch(
        /Run receipt copied locally/,
      ),
    );
    expect(copyText).toHaveBeenCalledTimes(1);
    const copied = copyText.mock.calls[0]?.[0] as string;
    expect(copied).toContain('"version":"agent-run-receipt-v1"');
    expect(copied).not.toContain('Brighten the sky');

    await user.click(
      screen.getByRole('button', { name: 'Download Run Receipt' }),
    );
    expect(download).toHaveBeenCalledTimes(1);
    expect(download.mock.calls[0]?.[1]).toBe(
      'gimpshop-agent-run-receipt-run-new.json',
    );

    // Back returns focus to the list heading.
    await user.click(back);
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('heading', { name: 'Agent Run History' }),
      ),
    );
  });

  it.each(['resolve', 'reject'] as const)(
    'identifies the pending receipt after navigation and preserves newer feedback on %s',
    async (settlement) => {
      const first = makeEntry({ id: 'run-a', endedAt: NOW - 60_000 });
      const second = makeEntry({
        id: 'run-b', endedAt: NOW - 120_000,
        receipt: makeReceipt({ model: 'second-receipt-model' }),
      });
      const store = fakeStore([first, second]);
      const user = userEvent.setup();
      let resolve!: () => void;
      let reject!: (error: unknown) => void;
      const pending = new Promise<void>((yes, no) => { resolve = yes; reject = no; });
      copyText.mockImplementationOnce(() => pending);
      render(<AgentRunHistoryPanel now={() => NOW} store={store} />);

      const list = await screen.findByRole('list', { name: 'Stored Agent Runs' });
      await user.click(within(list).getAllByRole('button')[0]);
      await user.click(screen.getByRole('button', { name: AGENT_RUN_HISTORY_RECEIPT_COPY.idle }));
      expect((screen.getByRole('button', { name: AGENT_RUN_HISTORY_RECEIPT_COPY.copying }) as HTMLButtonElement).disabled).toBe(true);
      expect(copyText).toHaveBeenCalledOnce();
      expect(copyText).toHaveBeenLastCalledWith(canonicalStableJson(first.receipt, AGENT_RUN_HISTORY_ENTRY_CANONICAL_BUDGET));

      await user.click(screen.getByRole('button', { name: 'Back to Stored Runs' }));
      await user.click(within(screen.getByRole('list', { name: 'Stored Agent Runs' })).getAllByRole('button')[1]);
      const otherCopy = screen.getByRole('button', { name: AGENT_RUN_HISTORY_RECEIPT_COPY.copyingAnother });
      expect((otherCopy as HTMLButtonElement).disabled).toBe(true);
      await user.click(otherCopy);
      expect(copyText).toHaveBeenCalledOnce();

      await user.click(screen.getByRole('button', { name: 'Back to Stored Runs' }));
      await user.click(within(screen.getByRole('list', { name: 'Stored Agent Runs' })).getAllByRole('button')[0]);
      expect((screen.getByRole('button', { name: AGENT_RUN_HISTORY_RECEIPT_COPY.copying }) as HTMLButtonElement).disabled).toBe(true);
      await user.click(screen.getByRole('button', { name: 'Back to Stored Runs' }));
      await user.click(within(screen.getByRole('list', { name: 'Stored Agent Runs' })).getAllByRole('button')[1]);
      await user.click(screen.getByRole('button', { name: 'Download Run Receipt' }));
      expect(download).toHaveBeenCalledOnce();
      expect(download.mock.calls[0]?.[1]).toBe('gimpshop-agent-run-receipt-run-b.json');
      expect(screen.getByRole('status').textContent).toBe(RECEIPT_FEEDBACK_COPY['receipt-download-requested']);
      expect((screen.getByRole('button', { name: AGENT_RUN_HISTORY_RECEIPT_COPY.copyingAnother }) as HTMLButtonElement).disabled).toBe(true);

      await act(async () => {
        if (settlement === 'resolve') resolve();
        else reject(new Error('Earlier receipt Copy failed.'));
        await pending.catch(() => undefined);
      });
      expect(screen.getByRole('status').textContent).toBe(RECEIPT_FEEDBACK_COPY['receipt-download-requested']);
      expect((screen.getByRole('button', { name: AGENT_RUN_HISTORY_RECEIPT_COPY.idle }) as HTMLButtonElement).disabled).toBe(false);
      expect(copyText).toHaveBeenCalledOnce();

      await user.click(screen.getByRole('button', { name: AGENT_RUN_HISTORY_RECEIPT_COPY.idle }));
      await waitFor(() => expect(screen.getByRole('status').textContent).toBe(RECEIPT_FEEDBACK_COPY['receipt-copied']));
      expect(copyText).toHaveBeenCalledTimes(2);
      expect(copyText).toHaveBeenLastCalledWith(canonicalStableJson(second.receipt, AGENT_RUN_HISTORY_ENTRY_CANONICAL_BUDGET));
    },
  );

  it('recognizes the same pending receipt after Refresh reconstructs its entry', async () => {
    const entry = makeEntry({ id: 'run-refresh', endedAt: NOW - 60_000 });
    const store = fakeStore([entry]);
    const user = userEvent.setup();
    let resolve!: () => void;
    const pending = new Promise<void>((yes) => { resolve = yes; });
    copyText.mockImplementationOnce(() => pending);
    render(<AgentRunHistoryPanel now={() => NOW} store={store} />);
    await user.click(within(await screen.findByRole('list', { name: 'Stored Agent Runs' })).getByRole('button'));
    await user.click(screen.getByRole('button', { name: AGENT_RUN_HISTORY_RECEIPT_COPY.idle }));
    expect(screen.queryByRole('region', { name: 'Stored outcome check' })).toBeNull();
    store.listMock.mockResolvedValueOnce({
      status: 'listed',
      entries: [{ ...entry, outcome: validOutcomeRecord('pass') }],
      corruptCount: 0,
    });
    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    expect((await screen.findByRole('region', { name: 'Stored outcome check' })).getAttribute('data-agent-outcome-verdict')).toBe('pass');
    expect(store.listMock).toHaveBeenCalledTimes(2);
    const ownCopy = screen.getByRole('button', { name: AGENT_RUN_HISTORY_RECEIPT_COPY.copying });
    expect((ownCopy as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: AGENT_RUN_HISTORY_RECEIPT_COPY.copyingAnother })).toBeNull();
    expect(copyText).toHaveBeenCalledOnce();
    await act(async () => { resolve(); await pending; });
    expect((screen.getByRole('button', { name: AGENT_RUN_HISTORY_RECEIPT_COPY.idle }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('renders journal entries with missing, null, or numeric tools after actual storage', async () => {
    const base = {
      kind: 'execution',
      outcome: 'ok',
      sideEffect: 'mutation',
      revisionBefore: 3,
      revisionAfter: 4,
      summaryCode: 'executed',
      errorCode: null,
    };
    const journal = [
      { ...base, turn: 1 },
      { ...base, turn: 2, tool: null },
      { ...base, turn: 3, tool: 17 },
    ];
    const store = new AgentRunHistoryStore({ indexedDb: new IDBFactory() });
    const entry = makeEntry({
      id: 'run-opaque-journal',
      endedAt: NOW - 60_000,
      receipt: makeReceipt({ journal }),
    });
    expect((await store.append(entry)).status).toBe('stored');
    const listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected readable stored History');
    expect(listed.corruptCount).toBe(0);
    expect(listed.entries[0]?.receipt.journal).toEqual(journal);

    const user = userEvent.setup();
    render(<AgentRunHistoryPanel now={() => NOW} store={store} />);
    await user.click(within(await screen.findByRole('list', { name: 'Stored Agent Runs' })).getByRole('button'));
    await user.click(screen.getByText('Step journal'));
    const rows = within(screen.getByRole('list', { name: 'Stored run journal' })).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    for (const [index, row] of rows.entries()) {
      expect(row.textContent).toContain(`Turn ${index + 1} · ${AGENT_STORED_JOURNAL_SUMMARY_COPY.unnamedEdit}`);
      expect(within(row).getByText(AGENT_STORED_JOURNAL_TECHNICAL_DETAILS_COPY)).toBeTruthy();
    }
    expect(rows[2]?.textContent).toContain('· 17 · ok · mutation');
  });

  it.each([
    ['drafted', AGENT_RUN_HISTORY_GOAL_COPY.drafted],
    ['queued', AGENT_RUN_HISTORY_GOAL_COPY.queued],
    ['refused', AGENT_RUN_HISTORY_GOAL_COPY.refused],
  ] as const)('reports the confirmed %s result from Use as New Goal', async (outcome, expected) => {
    const store = fakeStore([
      makeEntry({
        id: 'run-new',
        endedAt: NOW - 60_000,
        goalText: 'Add gentle warmth to the portrait',
      }),
    ]);
    const onUseAsGoal = vi.fn(async (): Promise<AgentRunHistoryGoalOutcome> => outcome);
    const user = userEvent.setup();
    render(
      <AgentRunHistoryPanel
        now={() => NOW}
        onUseAsGoal={onUseAsGoal}
        store={store}
      />,
    );

    await user.click(
      within(
        await screen.findByRole('list', { name: 'Stored Agent Runs' }),
      ).getByRole('button'),
    );
    await user.click(screen.getByRole('button', { name: AGENT_RUN_HISTORY_GOAL_ACTION_COPY.idle }));

    expect(onUseAsGoal).toHaveBeenCalledExactlyOnceWith(
      'Add gentle warmth to the portrait',
    );
    expect(store.deleteMock).not.toHaveBeenCalled();
    expect(store.clearMock).not.toHaveBeenCalled();
    expect(await screen.findByText(expected)).toBeTruthy();
  });

  it('reports an unconfirmed goal result when the callback rejects', async () => {
    const store = fakeStore([makeEntry({ id: 'run-new', endedAt: NOW - 60_000 })]);
    const user = userEvent.setup();
    render(<AgentRunHistoryPanel
      now={() => NOW}
      onUseAsGoal={async () => { throw new Error('goal destination unavailable'); }}
      store={store}
    />);
    await user.click(within(await screen.findByRole('list', { name: 'Stored Agent Runs' })).getByRole('button'));
    await user.click(screen.getByRole('button', { name: AGENT_RUN_HISTORY_GOAL_ACTION_COPY.idle }));
    expect(await screen.findByText(AGENT_RUN_HISTORY_GOAL_COPY.unconfirmed)).toBeTruthy();
  });

  it.each(['queued', 'refused', 'reject'] as const)(
    'admits one held goal gesture and unlocks after %s',
    async (settlement) => {
      const entry = makeEntry({ id: 'run-held-goal', endedAt: NOW - 60_000 });
      const store = fakeStore([entry]);
      const user = userEvent.setup();
      let resolve!: (outcome: AgentRunHistoryGoalOutcome) => void;
      let reject!: (error: unknown) => void;
      const pending = new Promise<AgentRunHistoryGoalOutcome>((yes, no) => {
        resolve = yes;
        reject = no;
      });
      const onUseAsGoal = vi.fn(async (_goalText: string): Promise<AgentRunHistoryGoalOutcome> => 'drafted');
      onUseAsGoal.mockImplementationOnce(() => pending);
      render(<AgentRunHistoryPanel now={() => NOW} onUseAsGoal={onUseAsGoal} store={store} />);
      await user.click(within(await screen.findByRole('list', { name: 'Stored Agent Runs' })).getByRole('button'));
      await user.dblClick(screen.getByRole('button', { name: AGENT_RUN_HISTORY_GOAL_ACTION_COPY.idle }));

      const heldButton = screen.getByRole('button', { name: AGENT_RUN_HISTORY_GOAL_ACTION_COPY.adding });
      expect((heldButton as HTMLButtonElement).disabled).toBe(true);
      await user.click(heldButton);
      expect(onUseAsGoal).toHaveBeenCalledExactlyOnceWith(entry.goalText);
      expect(screen.queryByRole('status')).toBeNull();

      await act(async () => {
        if (settlement === 'reject') reject(new Error('goal destination unavailable'));
        else resolve(settlement);
        await pending.catch(() => undefined);
      });
      const expected = settlement === 'reject'
        ? AGENT_RUN_HISTORY_GOAL_COPY.unconfirmed
        : AGENT_RUN_HISTORY_GOAL_COPY[settlement];
      expect(screen.getByRole('status').textContent).toBe(expected);
      const freshButton = screen.getByRole('button', { name: AGENT_RUN_HISTORY_GOAL_ACTION_COPY.idle });
      expect((freshButton as HTMLButtonElement).disabled).toBe(false);
      await user.click(freshButton);
      expect(onUseAsGoal).toHaveBeenCalledTimes(2);
      expect(onUseAsGoal).toHaveBeenLastCalledWith(entry.goalText);
      expect(screen.getByRole('status').textContent).toBe(AGENT_RUN_HISTORY_GOAL_COPY.drafted);
      expect(store.deleteMock).not.toHaveBeenCalled();
      expect(store.clearMock).not.toHaveBeenCalled();
    },
  );

  it.each(['resolve', 'reject'] as const)(
    'keeps the goal handoff locked across detail navigation and preserves newer feedback on %s',
    async (settlement) => {
      const first = makeEntry({ id: 'run-goal-a', endedAt: NOW - 60_000, goalText: 'Warm the first portrait' });
      const second = makeEntry({ id: 'run-goal-b', endedAt: NOW - 120_000, goalText: 'Cool the second portrait' });
      const store = fakeStore([first, second]);
      const user = userEvent.setup();
      let resolve!: (outcome: AgentRunHistoryGoalOutcome) => void;
      let reject!: (error: unknown) => void;
      const pending = new Promise<AgentRunHistoryGoalOutcome>((yes, no) => {
        resolve = yes;
        reject = no;
      });
      const onUseAsGoal = vi.fn(async (_goalText: string): Promise<AgentRunHistoryGoalOutcome> => 'drafted');
      onUseAsGoal.mockImplementationOnce(() => pending);
      render(<AgentRunHistoryPanel now={() => NOW} onUseAsGoal={onUseAsGoal} store={store} />);
      await user.click(within(await screen.findByRole('list', { name: 'Stored Agent Runs' })).getAllByRole('button')[0]);
      await user.click(screen.getByRole('button', { name: AGENT_RUN_HISTORY_GOAL_ACTION_COPY.idle }));
      expect(onUseAsGoal).toHaveBeenCalledExactlyOnceWith(first.goalText);
      expect((screen.getByRole('button', { name: AGENT_RUN_HISTORY_GOAL_ACTION_COPY.adding }) as HTMLButtonElement).disabled).toBe(true);

      await user.click(screen.getByRole('button', { name: 'Back to Stored Runs' }));
      await user.click(within(screen.getByRole('list', { name: 'Stored Agent Runs' })).getAllByRole('button')[1]);
      const anotherButton = screen.getByRole('button', { name: AGENT_RUN_HISTORY_GOAL_ACTION_COPY.addingAnother });
      expect((anotherButton as HTMLButtonElement).disabled).toBe(true);
      await user.click(anotherButton);
      expect(onUseAsGoal).toHaveBeenCalledOnce();

      await user.click(screen.getByRole('button', { name: 'Back to Stored Runs' }));
      await user.click(within(screen.getByRole('list', { name: 'Stored Agent Runs' })).getAllByRole('button')[0]);
      expect((screen.getByRole('button', { name: AGENT_RUN_HISTORY_GOAL_ACTION_COPY.adding }) as HTMLButtonElement).disabled).toBe(true);
      await user.click(screen.getByRole('button', { name: 'Back to Stored Runs' }));
      await user.click(within(screen.getByRole('list', { name: 'Stored Agent Runs' })).getAllByRole('button')[1]);
      await user.click(screen.getByRole('button', { name: 'Download Run Receipt' }));
      expect(download).toHaveBeenCalledOnce();
      expect(download.mock.calls[0]?.[1]).toBe('gimpshop-agent-run-receipt-run-goal-b.json');
      expect(screen.getByRole('status').textContent).toBe(RECEIPT_FEEDBACK_COPY['receipt-download-requested']);
      expect((screen.getByRole('button', { name: AGENT_RUN_HISTORY_GOAL_ACTION_COPY.addingAnother }) as HTMLButtonElement).disabled).toBe(true);

      await act(async () => {
        if (settlement === 'resolve') resolve('queued');
        else reject(new Error('Earlier goal handoff failed.'));
        await pending.catch(() => undefined);
      });
      expect(screen.getByRole('status').textContent).toBe(RECEIPT_FEEDBACK_COPY['receipt-download-requested']);
      const freshButton = screen.getByRole('button', { name: AGENT_RUN_HISTORY_GOAL_ACTION_COPY.idle });
      expect((freshButton as HTMLButtonElement).disabled).toBe(false);
      expect(onUseAsGoal).toHaveBeenCalledOnce();
      await user.click(freshButton);
      expect(onUseAsGoal).toHaveBeenCalledTimes(2);
      expect(onUseAsGoal).toHaveBeenLastCalledWith(second.goalText);
      expect(screen.getByRole('status').textContent).toBe(AGENT_RUN_HISTORY_GOAL_COPY.drafted);
      expect(store.deleteMock).not.toHaveBeenCalled();
      expect(store.clearMock).not.toHaveBeenCalled();
    },
  );

  it.each(['resolve', 'reject'] as const)(
    'retains the pending goal identity after same-id Refresh and retires its feedback on %s',
    async (settlement) => {
      const entry = makeEntry({ id: 'run-refresh-goal', endedAt: NOW - 60_000, goalText: 'Warm the original portrait' });
      const refreshedEntry = { ...entry, goalText: 'Cool the refreshed portrait' };
      const store = fakeStore([entry]);
      const user = userEvent.setup();
      let resolve!: (outcome: AgentRunHistoryGoalOutcome) => void;
      let reject!: (error: unknown) => void;
      const pending = new Promise<AgentRunHistoryGoalOutcome>((yes, no) => {
        resolve = yes;
        reject = no;
      });
      const onUseAsGoal = vi.fn(async (_goalText: string): Promise<AgentRunHistoryGoalOutcome> => 'drafted');
      onUseAsGoal.mockImplementationOnce(() => pending);
      render(<AgentRunHistoryPanel now={() => NOW} onUseAsGoal={onUseAsGoal} store={store} />);
      await user.click(within(await screen.findByRole('list', { name: 'Stored Agent Runs' })).getByRole('button'));
      await user.click(screen.getByRole('button', { name: AGENT_RUN_HISTORY_GOAL_ACTION_COPY.idle }));
      expect(onUseAsGoal).toHaveBeenCalledExactlyOnceWith(entry.goalText);
      expect((screen.getByRole('button', { name: AGENT_RUN_HISTORY_GOAL_ACTION_COPY.adding }) as HTMLButtonElement).disabled).toBe(true);

      store.listMock.mockResolvedValueOnce({ status: 'listed', entries: [refreshedEntry], corruptCount: 0 });
      await user.click(screen.getByRole('button', { name: 'Refresh' }));
      expect(await screen.findByText(refreshedEntry.goalText)).toBeTruthy();
      expect(store.listMock).toHaveBeenCalledTimes(2);
      const heldButton = screen.getByRole('button', { name: AGENT_RUN_HISTORY_GOAL_ACTION_COPY.adding });
      expect((heldButton as HTMLButtonElement).disabled).toBe(true);
      expect(screen.queryByRole('button', { name: AGENT_RUN_HISTORY_GOAL_ACTION_COPY.addingAnother })).toBeNull();
      await user.click(heldButton);
      expect(onUseAsGoal).toHaveBeenCalledOnce();

      await act(async () => {
        if (settlement === 'resolve') resolve('queued');
        else reject(new Error('Earlier goal handoff failed.'));
        await pending.catch(() => undefined);
      });
      expect(screen.queryByRole('status')).toBeNull();
      const freshButton = screen.getByRole('button', { name: AGENT_RUN_HISTORY_GOAL_ACTION_COPY.idle });
      expect((freshButton as HTMLButtonElement).disabled).toBe(false);
      await user.click(freshButton);
      expect(onUseAsGoal).toHaveBeenCalledTimes(2);
      expect(onUseAsGoal).toHaveBeenLastCalledWith(refreshedEntry.goalText);
      expect(screen.getByRole('status').textContent).toBe(AGENT_RUN_HISTORY_GOAL_COPY.drafted);
      expect(store.deleteMock).not.toHaveBeenCalled();
      expect(store.clearMock).not.toHaveBeenCalled();
    },
  );

  it('discards a late goal outcome after navigating away from its run', async () => {
    let resolveGoal: ((outcome: AgentRunHistoryGoalOutcome) => void) | undefined;
    const onUseAsGoal = vi.fn(() => new Promise<AgentRunHistoryGoalOutcome>((resolve) => {
      resolveGoal = resolve;
    }));
    const store = fakeStore([makeEntry({ id: 'run-new', endedAt: NOW - 60_000 })]);
    const user = userEvent.setup();
    render(<AgentRunHistoryPanel now={() => NOW} onUseAsGoal={onUseAsGoal} store={store} />);
    await user.click(within(await screen.findByRole('list', { name: 'Stored Agent Runs' })).getByRole('button'));
    await user.click(screen.getByRole('button', { name: AGENT_RUN_HISTORY_GOAL_ACTION_COPY.idle }));
    expect(onUseAsGoal).toHaveBeenCalledOnce();
    await user.click(screen.getByRole('button', { name: 'Back to Stored Runs' }));
    await act(async () => { resolveGoal?.('queued'); });
    expect(screen.queryByText(AGENT_RUN_HISTORY_GOAL_COPY.queued)).toBeNull();
    await user.click(within(screen.getByRole('list', { name: 'Stored Agent Runs' })).getByRole('button'));
    expect(screen.queryByText(AGENT_RUN_HISTORY_GOAL_COPY.queued)).toBeNull();
  });

  it('hides the Use as New Goal action when no callback is provided', async () => {
    const store = fakeStore([makeEntry({ id: 'run-new', endedAt: NOW - 60_000 })]);
    const user = userEvent.setup();
    render(<AgentRunHistoryPanel now={() => NOW} store={store} />);
    await user.click(
      within(
        await screen.findByRole('list', { name: 'Stored Agent Runs' }),
      ).getByRole('button'),
    );
    expect(screen.queryByRole('button', { name: AGENT_RUN_HISTORY_GOAL_ACTION_COPY.idle })).toBeNull();
  });

  it('deletes one stored run only after an explicit confirmation', async () => {
    const store = fakeStore([
      makeEntry({ id: 'run-new', endedAt: NOW - 60_000 }),
      makeEntry({ id: 'run-old', endedAt: NOW - 3_600_000 }),
    ]);
    const user = userEvent.setup();
    render(<AgentRunHistoryPanel now={() => NOW} store={store} />);

    const list = await screen.findByRole('list', { name: 'Stored Agent Runs' });
    await user.click(within(list).getAllByRole('button')[0]!);
    await user.click(screen.getByRole('button', { name: 'Delete Stored Run' }));

    const dialog = screen.getByRole('alertdialog', {
      name: 'Delete Stored Run?',
    });
    expect(dialog.textContent).toContain('goal text are removed permanently');

    // Cancelling deletes nothing.
    await user.click(screen.getByRole('button', { name: 'Keep Stored Run' }));
    expect(store.deleteMock).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Delete Stored Run' }));
    await user.click(screen.getByRole('button', { name: 'Delete Run' }));

    await waitFor(() =>
      expect(store.deleteMock).toHaveBeenCalledExactlyOnceWith('run-new'),
    );
    const refreshed = await screen.findByRole('list', {
      name: 'Stored Agent Runs',
    });
    expect(within(refreshed).getAllByRole('listitem')).toHaveLength(1);
    expect(screen.getByRole('status').textContent).toMatch(
      /Deleted the stored run, including its goal text/,
    );
  });

  it('clears all stored runs only after an explicit confirmation', async () => {
    const store = fakeStore([
      makeEntry({ id: 'run-new', endedAt: NOW - 60_000 }),
      makeEntry({ id: 'run-old', endedAt: NOW - 3_600_000 }),
    ]);
    const user = userEvent.setup();
    render(<AgentRunHistoryPanel now={() => NOW} store={store} />);

    await screen.findByRole('list', { name: 'Stored Agent Runs' });
    await user.click(
      screen.getByRole('button', { name: 'Clear All Stored Runs' }),
    );
    expect(store.clearMock).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Delete All Runs' }));

    await waitFor(() => expect(store.clearMock).toHaveBeenCalledTimes(1));
    await screen.findByText(/No stored runs yet/);
    expect(screen.getByRole('status').textContent).toMatch(
      /Deleted all stored runs/,
    );
  });

  it('offers confirmed Clear All when only unreadable stored records remain', async () => {
    const store = fakeStore([], { corruptCount: 2 });
    const user = userEvent.setup();
    render(<AgentRunHistoryPanel now={() => NOW} store={store} />);

    expect(await screen.findByText(AGENT_RUN_HISTORY_EMPTY_COPY.unreadableOnly)).toBeTruthy();
    const clear = screen.getByRole('button', { name: 'Clear All Stored Runs' });
    await user.click(clear);
    expect(store.clearMock).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Keep Stored Runs' }));
    expect(store.clearMock).not.toHaveBeenCalled();
    await user.click(clear);
    await user.click(screen.getByRole('button', { name: 'Delete All Runs' }));
    await waitFor(() => expect(store.clearMock).toHaveBeenCalledOnce());
    expect(await screen.findByText(AGENT_RUN_HISTORY_EMPTY_COPY.confirmedEmpty)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Clear All Stored Runs' })).toBeNull();
  });

  it('shows a calm History unavailable state instead of an error and can retry', async () => {
    const entries = [makeEntry({ id: 'run-new', endedAt: NOW - 60_000 })];
    const listMock = vi
      .fn()
      .mockResolvedValueOnce({
        status: 'unavailable' as const,
        reason: 'IndexedDB is unavailable',
      })
      .mockResolvedValue({
        status: 'listed' as const,
        entries,
        corruptCount: 0,
      });
    const store: AgentRunHistoryPanelStore = {
      list: listMock,
      deleteEntry: vi.fn(),
      clearAll: vi.fn(),
    } as unknown as AgentRunHistoryPanelStore;
    const user = userEvent.setup();
    render(<AgentRunHistoryPanel now={() => NOW} store={store} />);

    await screen.findByText(/History unavailable/);
    expect(screen.queryByRole('alert')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Retry' }));
    const list = await screen.findByRole('list', { name: 'Stored Agent Runs' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
  });

  it('counts undecodable rows without rendering them', async () => {
    const store = fakeStore(
      [makeEntry({ id: 'run-new', endedAt: NOW - 60_000 })],
      { corruptCount: 2 },
    );
    render(<AgentRunHistoryPanel now={() => NOW} store={store} />);
    await screen.findByText(/2 stored runs could not be read and were skipped/);
  });

  it('keeps the latest Refresh result when an earlier History read settles afterward', async () => {
    type ListResult = Awaited<ReturnType<AgentRunHistoryPanelStore['list']>>;
    let resolveFirst: ((result: ListResult) => void) | undefined;
    const oldEntry = makeEntry({ id: 'old-read', endedAt: NOW - 120_000, goalText: 'Old read goal' });
    const freshEntry = makeEntry({ id: 'fresh-read', endedAt: NOW - 60_000, goalText: 'Fresh read goal' });
    const list = vi.fn()
      .mockImplementationOnce(() => new Promise<ListResult>((resolve) => { resolveFirst = resolve; }))
      .mockResolvedValueOnce({ status: 'listed', entries: [freshEntry], corruptCount: 0 });
    const store = {
      list,
      deleteEntry: vi.fn(),
      clearAll: vi.fn(),
    } as unknown as AgentRunHistoryPanelStore;
    const user = userEvent.setup();
    render(<AgentRunHistoryPanel now={() => NOW} store={store} />);
    await waitFor(() => expect(list).toHaveBeenCalledOnce());
    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    const listNode = await screen.findByRole('list', { name: 'Stored Agent Runs' });
    expect(listNode.textContent).toContain('Fresh read goal');
    expect(within(listNode).getAllByRole('listitem')).toHaveLength(1);

    await act(async () => {
      resolveFirst?.({ status: 'listed', entries: [oldEntry], corruptCount: 2 });
    });
    expect(screen.getByRole('list', { name: 'Stored Agent Runs' })).toBe(listNode);
    expect(screen.queryByText(/stored runs could not be read and were skipped/)).toBeNull();
    expect(listNode.textContent).toContain('Fresh read goal');
    expect(listNode.textContent).not.toContain('Old read goal');
  });
});

/**
 * ADR 0026 says a receipt after a three-attempt repair reads "3 attempts, 2
 * reverted, 1 committed" — the refund moves a budget and never erases a
 * record. History is where that guarantee is easiest to lose, because a
 * refunded run's counts are numerically identical to a first-try success.
 */
describe('AgentRunHistoryPanel repair accounting (ADR 0026)', () => {
  function repairAttemptEntry(
    terminalStatus = 'result-kept',
    outcomeVerdict: OutcomeVerdict | null = 'pass',
  ): AgentRunHistoryEntryV1 {
    const terminalStage =
      terminalStatus === 'agent-completed' ||
      terminalStatus === 'local-agent-completed' ||
      terminalStatus === 'repair-repaired' ||
      terminalStatus === 'result-kept'
        ? 'finished'
        : 'stopped';
    return makeEntry({
      id: 'run-repaired',
      endedAt: NOW - 60_000,
      ...(outcomeVerdict === null
        ? {}
        : { outcome: validOutcomeRecord(outcomeVerdict) }),
      terminalStatus,
      receipt: makeReceipt({
        counts: {
          turns: 6,
          provenMutations: 5,
          mutationAuthorityConsumed: 1,
          visualObservations: 1,
          attemptsReverted: 2,
          mutationAuthorityRefunded: 2,
        },
        terminal: { stage: terminalStage, status: terminalStatus },
        journal: [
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
          {
            turn: 1,
            kind: 'execution',
            tool: 'gimpshop.revert_last_agent_change',
            outcome: 'ok',
            sideEffect: 'mutation',
            revisionBefore: 4,
            revisionAfter: 3,
            summaryCode: 'repair-attempt-reverted',
            errorCode: null,
          },
        ],
      }),
    });
  }

  it('marks a kept repair as successful only when its stored outcome passed', async () => {
    const copy = repairAccountingPresentationV1({
      attemptsReverted: 2,
      mutationAuthorityRefunded: 2,
      outcomeVerdict: 'pass',
      terminalStatus: 'result-kept',
    });
    const store = fakeStore([repairAttemptEntry()]);
    render(<AgentRunHistoryPanel now={() => NOW} store={store} />);
    const list = await screen.findByRole('list', { name: 'Stored Agent Runs' });
    expect(within(list).getByRole('button').textContent).toContain(copy.badge);
    expect(
      within(list)
        .getByRole('button')
        .querySelector('[data-agent-run-repair-state]')
        ?.getAttribute('data-agent-run-repair-state'),
    ).toBe('repaired');
  });

  it('never presents a closed unsuccessful repair as successful', async () => {
    const stoppedRepairs = Object.entries(REPAIR_TERMINAL_PRESENTATION_COPY).filter(
      ([, copy]) => copy.disposition !== 'repaired',
    );
    const store = fakeStore(
      stoppedRepairs.map(([terminalStatus], index) => ({
        ...repairAttemptEntry(terminalStatus, 'fail'),
        id: `run-give-up-${index}`,
        endedAt: NOW - index * 60_000,
      })),
    );
    render(<AgentRunHistoryPanel now={() => NOW} store={store} />);
    const list = await screen.findByRole('list', { name: 'Stored Agent Runs' });

    for (const [terminalStatus] of stoppedRepairs) {
      const copy = repairAccountingPresentationV1({
        attemptsReverted: 2,
        mutationAuthorityRefunded: 2,
        outcomeVerdict: 'fail',
        terminalStatus,
      });
      expect(within(list).getByText(copy.badge)).toBeTruthy();
    }
    expect(
      [...list.querySelectorAll('[data-agent-run-repair-state]')].some(
        (marker) =>
          marker.getAttribute('data-agent-run-repair-state') === 'repaired',
      ),
    ).toBe(false);
  });

  it('keeps a failed result neutral even when the operator kept it', async () => {
    const copy = repairAccountingPresentationV1({
      attemptsReverted: 2,
      mutationAuthorityRefunded: 2,
      outcomeVerdict: 'fail',
      terminalStatus: 'result-kept',
    });
    const store = fakeStore([repairAttemptEntry('result-kept', 'fail')]);
    render(<AgentRunHistoryPanel now={() => NOW} store={store} />);
    const button = within(
      await screen.findByRole('list', { name: 'Stored Agent Runs' }),
    ).getByRole('button');
    expect(button.textContent).toContain(copy.badge);
    expect(
      button
        .querySelector('[data-agent-run-repair-state]')
        ?.getAttribute('data-agent-run-repair-state'),
    ).toBe('recorded');
  });

  it("leaves an unrepaired run's row free of any repair marker", async () => {
    const store = fakeStore([makeEntry({ id: 'run-clean', endedAt: NOW })]);
    render(<AgentRunHistoryPanel now={() => NOW} store={store} />);
    await screen.findByRole('list', { name: 'Stored Agent Runs' });
    expect(document.querySelector('[data-agent-run-repair-state]')).toBeNull();
  });

  it('states the reverted attempts in the detail view and keeps each one in the journal', async () => {
    const copy = repairAccountingPresentationV1({
      attemptsReverted: 2,
      mutationAuthorityRefunded: 2,
      outcomeVerdict: 'pass',
      terminalStatus: 'result-kept',
    });
    const store = fakeStore([repairAttemptEntry()]);
    const user = userEvent.setup();
    render(<AgentRunHistoryPanel now={() => NOW} store={store} />);
    await user.click(
      within(
        await screen.findByRole('list', { name: 'Stored Agent Runs' }),
      ).getByRole('button'),
    );

    expect(
      document.querySelector('[data-agent-run-repair-state]')?.textContent,
    ).toContain(copy.figures);

    // The refund is visible in the authority count, and the record it was
    // refunded against is still there in full.
    expect(runMeasure('Mutation authority')).toBe('1of 4 allowed');
    await user.click(screen.getByText('Step journal'));
    const rows = within(
      screen.getByRole('list', { name: 'Stored run journal' }),
    ).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[1]!.textContent).toContain('repair-attempt-reverted');
    expect(rows[1]!.textContent).toContain('revision 4 → 3');
    expect(rows[1]!.getAttribute('data-journal-summary')).toBe(
      'repair-attempt-reverted',
    );
  });
});

/**
 * The durable outcome record (`agentOutcomeRecord.ts`) is stored beside every
 * receipt but had no reader in history: a run could report that it FINISHED
 * without ever reporting whether it ACHIEVED what it said it would.
 */
describe('AgentRunHistoryPanel stored outcome verdict', () => {
  function outcomeEntry(
    verdict: 'pass' | 'fail' | 'unverifiable',
    assertions: readonly unknown[],
  ): AgentRunHistoryEntryV1 {
    return makeEntry({
      id: `run-${verdict}`,
      endedAt: NOW - 60_000,
      outcome: {
        version: 'agent-outcome-record-v1',
        verdict,
        assertions,
      } as unknown as AgentRunHistoryEntryV1['outcome'],
    });
  }

  const missedAssertion = {
    metric: 'luminance-p50',
    comparator: 'increase',
    rangeBp: [100, 500],
    beforeBp: 3_200,
    afterBp: 3_250,
    deltaBp: 50,
    ok: false,
    unverifiable: false,
  };

  it('shows the verdict on the row without opening the run', async () => {
    const store = fakeStore([outcomeEntry('fail', [missedAssertion])]);
    render(<AgentRunHistoryPanel now={() => NOW} store={store} />);
    const list = await screen.findByRole('list', { name: 'Stored Agent Runs' });
    expect(within(list).getByRole('button').textContent).toContain(
      'Did not match expectation',
    );
  });

  it('renders every assertion with its range, readings, delta, and result', async () => {
    const store = fakeStore([outcomeEntry('fail', [missedAssertion])]);
    const user = userEvent.setup();
    render(<AgentRunHistoryPanel now={() => NOW} store={store} />);
    await user.click(
      within(
        await screen.findByRole('list', { name: 'Stored Agent Runs' }),
      ).getByRole('button'),
    );

    const card = screen.getByRole('region', { name: 'Stored outcome check' });
    expect(card.getAttribute('data-agent-outcome-verdict')).toBe('fail');
    expect(card.textContent).toContain('Did not match expectation');
    expect(card.textContent).toContain('0 met · 1 missed · 0 not measured');
    const row = within(
      within(card).getByRole('list', { name: 'Stored outcome assertions' }),
    ).getByRole('listitem');
    expect(row.getAttribute('data-outcome-assertion')).toBe('missed');
    // J1 deliberate presentation change: the expectation line speaks percent
    // in the photographer's vocabulary. The observed bp trail beneath it is
    // the audit record and deliberately stays basis points.
    // IMP35 (slate 3.4) deliberate change: the line carries the agent's voice
    // — the prediction is the agent's; the "Met/Missed" beside it is measured
    // on this device.
    expect(row.textContent).toContain(
      'Agent predicts median brightness +1% to +5%',
    );
    expect(row.textContent).toContain('3200 bp → 3250 bp · +50 bp');
    expect(card.textContent).toContain(
      'This check is advisory. It never kept or reverted an edit by itself.',
    );
  });

  it('says a checkpoint-diff assertion was measured rather than inventing a before reading', async () => {
    const store = fakeStore([
      outcomeEntry('pass', [
        {
          metric: 'diff-changed-pixel-coverage',
          comparator: 'within',
          rangeBp: [0, 4_000],
          beforeBp: null,
          afterBp: 1_500,
          deltaBp: null,
          ok: true,
          unverifiable: false,
        },
      ]),
    ]);
    const user = userEvent.setup();
    render(<AgentRunHistoryPanel now={() => NOW} store={store} />);
    await user.click(
      within(
        await screen.findByRole('list', { name: 'Stored Agent Runs' }),
      ).getByRole('button'),
    );
    const row = within(
      screen.getByRole('list', { name: 'Stored outcome assertions' }),
    ).getByRole('listitem');
    expect(row.textContent).toContain('measured 1500 bp · not measured');
    expect(row.getAttribute('data-outcome-assertion')).toBe('met');
  });

  it('renders no outcome card at all for a run stored without one', async () => {
    const store = fakeStore([makeEntry({ id: 'run-old', endedAt: NOW })]);
    const user = userEvent.setup();
    render(<AgentRunHistoryPanel now={() => NOW} store={store} />);
    await user.click(
      within(
        await screen.findByRole('list', { name: 'Stored Agent Runs' }),
      ).getByRole('button'),
    );
    expect(
      screen.queryByRole('region', { name: 'Stored outcome check' }),
    ).toBeNull();
  });
});

// AX21 — the stored pre-run version offer.
describe('stored pre-run version offer', () => {
  const RESTORE_POINT = {
    version: 'agent-run-restore-point-v1' as const,
    projectId: 'library-project-offer',
    refId: 'library-doc-ref-offer',
    tileDocumentId: 'library-doc-tile-offer',
    capturedAt: NOW - 120_000,
    revisionAtCapture: 3,
    fidelity: 'editable' as const,
  };

  async function openRowDetail(entry: AgentRunHistoryEntryV1) {
    const store = fakeStore([entry]);
    const user = userEvent.setup();
    render(<AgentRunHistoryPanel now={() => NOW} store={store} />);
    await user.click(
      within(
        await screen.findByRole('list', { name: 'Stored Agent Runs' }),
      ).getByRole('button'),
    );
    return user;
  }

  it('renders "Reopen pre-run version" with the three honest limits on a row that carries one', async () => {
    await openRowDetail(
      makeEntry({ id: 'run-rp', endedAt: NOW - 60_000, restorePoint: RESTORE_POINT }),
    );
    const offer = await screen.findByTestId('stored-run-restore-point-offer');
    const button = within(offer).getByRole('button', { name: 'Reopen pre-run version' });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    // The three limits, verbatim in substance: a NEW tab, the current
    // document unchanged, and post-run-start edits not included.
    expect(offer.textContent).toContain('as a new document tab');
    expect(offer.textContent).toContain(
      'It does not change the document you are working in',
    );
    expect(offer.textContent).toContain(
      'edits made after the run started are not in it',
    );
  });

  it('renders no offer at all on a row without a restore point', async () => {
    await openRowDetail(makeEntry({ id: 'run-plain', endedAt: NOW - 60_000 }));
    screen.getByRole('button', { name: 'Back to Stored Runs' });
    expect(screen.queryByTestId('stored-run-restore-point-offer')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reopen pre-run version' })).toBeNull();
  });

  it('reopens through the Library path under the live ref title, and reports the new tab', async () => {
    const { useLibraryStore } = await import('@/state/libraryStore');
    useLibraryStore.setState({
      projects: [
        {
          id: 'library-project-offer',
          name: 'Portfolio',
          createdAt: 1,
          updatedAt: 1,
          documents: [
            {
              id: 'library-doc-ref-offer',
              title: 'Sunset master',
              width: 2000,
              height: 1500,
              layerCount: 4,
              thumbnail: null,
              source: { kind: 'snapshot', tileDocumentId: 'library-doc-tile-offer' },
              addedAt: 1,
            },
          ],
        },
      ],
    });
    try {
      const user = await openRowDetail(
        makeEntry({ id: 'run-rp', endedAt: NOW - 60_000, restorePoint: RESTORE_POINT }),
      );
      const button = await screen.findByRole('button', { name: 'Reopen pre-run version' });
      await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
      await user.click(button);
      await waitFor(() =>
        expect(openSnapshot).toHaveBeenCalledExactlyOnceWith(
          'library-doc-tile-offer',
          'Sunset master',
        ),
      );
      await screen.findByText('Opened the pre-run version in a new document tab.');
    } finally {
      useLibraryStore.setState({ projects: [] });
    }
  });

  it('falls back to a fixed local title when the Library ref no longer resolves', async () => {
    const user = await openRowDetail(
      makeEntry({ id: 'run-rp', endedAt: NOW - 60_000, restorePoint: RESTORE_POINT }),
    );
    const button = await screen.findByRole('button', { name: 'Reopen pre-run version' });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    await user.click(button);
    await waitFor(() =>
      expect(openSnapshot).toHaveBeenCalledExactlyOnceWith(
        'library-doc-tile-offer',
        'Pre-run version',
      ),
    );
  });

  it('renders the reopen refusal reason verbatim on a failed open', async () => {
    openSnapshot.mockResolvedValueOnce({
      opened: false,
      reason: 'The WebGL editor is not ready.',
    } as never);
    const user = await openRowDetail(
      makeEntry({ id: 'run-rp', endedAt: NOW - 60_000, restorePoint: RESTORE_POINT }),
    );
    const button = await screen.findByRole('button', { name: 'Reopen pre-run version' });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    await user.click(button);
    await screen.findByText('The WebGL editor is not ready.');
  });

  it('shows the offer as unavailable with the reason — and never opens a tab — when the tile no longer resolves', async () => {
    probeHeader.mockResolvedValue(null);
    const user = await openRowDetail(
      makeEntry({ id: 'run-rp', endedAt: NOW - 60_000, restorePoint: RESTORE_POINT }),
    );
    const offer = await screen.findByTestId('stored-run-restore-point-offer');
    const unavailable = await within(offer).findByTestId(
      'stored-run-restore-point-unavailable',
    );
    expect(unavailable.textContent).toBe(
      'This Library snapshot is unavailable on this device.',
    );
    // The offer stays VISIBLE (the failure is legible, not hidden) but the
    // action is disabled and the reopen port is provably never called — the
    // click attempt is what makes the zero-call assertion load-bearing (a
    // click on a disabled control is swallowed; on a wrongly-enabled one it
    // would reach the port and turn the count red).
    const button = within(offer).getByRole('button', { name: 'Reopen pre-run version' });
    await user.click(button);
    expect(openSnapshot).toHaveBeenCalledTimes(0);
    expect((button as HTMLButtonElement).disabled).toBe(true);
  });

  it('surfaces a corrupt-header probe as the offer being unavailable', async () => {
    probeHeader.mockRejectedValue(new Error('The Library snapshot is corrupt.'));
    await openRowDetail(
      makeEntry({ id: 'run-rp', endedAt: NOW - 60_000, restorePoint: RESTORE_POINT }),
    );
    const unavailable = await screen.findByTestId('stored-run-restore-point-unavailable');
    expect(unavailable.textContent).toBe('The Library snapshot is corrupt.');
    expect(openSnapshot).toHaveBeenCalledTimes(0);
  });
});
