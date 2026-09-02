// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { AgentRunHistoryEntryV1 } from '@/lib/automation/agent/run/agentRunHistoryStore';
import { AGENT_RUN_PROFILE } from '@/lib/automation/agent/agentRunProtocol';

import { AgentRunInsightsPanel } from './AgentRunInsightsPanel';

function stored(value: unknown): AgentRunHistoryEntryV1 {
  return value as AgentRunHistoryEntryV1;
}

function journalRow(
  overrides: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    turn: 1,
    kind: 'execution',
    tool: 'gimpshop.apply_recipe',
    outcome: 'ok',
    sideEffect: 'mutation',
    revisionBefore: 1,
    revisionAfter: 2,
    summaryCode: 'executed',
    errorCode: null,
    ...overrides,
  };
}

function telemetry(
  overrides: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    version: 'agent-run-telemetry-summary-v1',
    elapsedMs: 5_000,
    provider: {
      requestCount: 2,
      totalLatencyMs: 600,
      maxLatencyMs: 400,
      lastLatencyMs: 200,
      recentLatenciesMs: [400, 200],
    },
    turns: { used: 2, cap: 8 },
    mutationAuthority: { used: 1, cap: 4 },
    provenMutations: 1,
    visualObservations: { used: 0, cap: 5 },
    ...overrides,
  };
}

const PROVIDER_FREE_TELEMETRY = telemetry({
  provider: {
    requestCount: 0,
    totalLatencyMs: 0,
    maxLatencyMs: 0,
    lastLatencyMs: null,
    recentLatenciesMs: [],
  },
});

function receipt(
  overrides: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    version: 'agent-run-receipt-v1',
    model: 'gemini-3.6-flash',
    profile: AGENT_RUN_PROFILE,
    budget: { maxTurns: 8, maxMutations: 4, maxVisualObservations: 5 },
    counts: {
      turns: 2,
      provenMutations: 1,
      mutationAuthorityConsumed: 1,
      visualObservations: 0,
    },
    terminal: { stage: 'finished', status: 'agent-completed' },
    journal: [journalRow()],
    inspections: [],
    ...overrides,
  };
}

function entry(
  overrides: Readonly<Record<string, unknown>> = {},
): AgentRunHistoryEntryV1 {
  return stored({
    schemaVersion: 1,
    id: 'run-1',
    endedAt: 1_000,
    terminalStatus: 'agent-completed',
    receipt: receipt(),
    goalText: 'brighten the sky',
    telemetry: telemetry(),
    ...overrides,
  });
}

/** Three decodable runs: two completed, one that needs attention. */
function mixedRuns(): AgentRunHistoryEntryV1[] {
  return [
    entry({ id: 'run-a', endedAt: 1 }),
    entry({
      id: 'run-b',
      endedAt: 2,
      receipt: receipt({
        journal: [
          journalRow({ outcome: 'rejected', sideEffect: 'none', errorCode: 'validation-failed' }),
        ],
        counts: {
          turns: 4,
          provenMutations: 0,
          mutationAuthorityConsumed: 0,
          visualObservations: 0,
        },
      }),
    }),
    entry({
      id: 'run-c',
      endedAt: 3,
      terminalStatus: 'commit-state-uncertain',
      telemetry: PROVIDER_FREE_TELEMETRY,
    }),
  ];
}

/** The element an `aria-describedby` points at, resolved through the DOM. */
function describedByText(chart: HTMLElement): string {
  const id = chart.getAttribute('aria-describedby');
  expect(id).toBeTruthy();
  const target = document.getElementById(id ?? '');
  expect(target).toBeTruthy();
  return target?.textContent ?? '';
}

afterEach(cleanup);

describe('AgentRunInsightsPanel', () => {
  it('shows an honest empty state when nothing decodable is stored', () => {
    render(<AgentRunInsightsPanel entries={[]} />);

    expect(screen.getByText(/No finished runs yet/)).toBeTruthy();
    expect(screen.queryByRole('img')).toBeNull();
    expect(
      within(screen.getByRole('list', { name: 'Insight observations' }))
        .getAllByRole('listitem')[0]?.textContent,
    ).toMatch(/No finished runs are stored on this device yet/);
  });

  it('states that the figures never leave the browser', () => {
    render(<AgentRunInsightsPanel entries={mixedRuns()} />);
    expect(
      screen.getByText(
        /Computed in this browser .* Nothing here is uploaded, exported, or sent to a provider\./s,
      ),
    ).toBeTruthy();
  });

  it('gives the outcome chart an accessible name and a table with the same numbers', () => {
    render(<AgentRunInsightsPanel entries={mixedRuns()} />);

    const chart = screen.getByRole('img', {
      name: 'Stored run outcomes by tone',
    });
    const text = describedByText(chart);
    expect(text).toContain('Completed');
    expect(text).toContain('67%');
    expect(text).toContain('Needs Attention');
    expect(text).toContain('33%');
  });

  it('renders the per-tool table with every outcome column and proven edits', () => {
    render(<AgentRunInsightsPanel entries={mixedRuns()} />);

    const row = screen.getByRole('row', { name: /gimpshop\.apply_recipe/ });
    const cells = within(row).getAllByRole('cell');
    // ok, refused, failed, skipped, proven edits
    expect(cells.map((cell) => cell.textContent)).toEqual([
      '2',
      '1',
      '0',
      '0',
      '2',
    ]);
    expect(row.textContent).toContain('3 calls');
    expect(row.textContent).toContain('67% ok');
  });

  it('lists stop reasons with their closed local copy and counts', () => {
    render(<AgentRunInsightsPanel entries={mixedRuns()} />);

    const list = screen.getByRole('list', { name: 'Recorded stop reasons' });
    expect(list.textContent).toContain('Local validation refused the step');
    expect(list.textContent).toContain('1 in 1 run');
    expect(list.textContent).toContain('100%');
  });

  it('describes the turn histogram with a visible table of the same counts', () => {
    render(<AgentRunInsightsPanel entries={mixedRuns()} />);

    expect(
      screen.getByText(/Mean 2\.67 turns · median 2\.00 turns/),
    ).toBeTruthy();
    const chart = screen.getByRole('img', { name: 'Turns used per stored run' });
    expect(describedByText(chart)).toContain('Turns');
    const table = document.getElementById(
      chart.getAttribute('aria-describedby') ?? '',
    );
    const rows = within(table as HTMLElement).getAllByRole('row');
    expect(
      within(rows[0]!)
        .getAllByRole('columnheader')
        .map((cell) => cell.textContent),
    // ADR 0025: the histogram spans the 32-turn cost ceiling.
    ).toEqual([
      'Turns', '1', '2', '3', '4', '5', '6', '7', '8',
      '9', '10', '11', '12', '13', '14', '15', '16', '17',
      '18', '19', '20', '21', '22', '23', '24', '25', '26',
      '27', '28', '29', '30', '31', '32',
    ]);
    // Two runs at 2 turns and one at 4 turns.
    expect(
      within(rows[1]!)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    ).toEqual([
      '0', '2', '0', '1', '0', '0', '0', '0',
      '0', '0', '0', '0', '0', '0', '0', '0',
      '0', '0', '0', '0', '0', '0', '0', '0', '0', '0',
      '0', '0', '0', '0', '0', '0',
    ]);
    expect(within(rows[1]!).getByRole('rowheader').textContent).toBe('Runs');
  });

  it('reports provider latency over qualifying runs and names the excluded ones', () => {
    render(<AgentRunInsightsPanel entries={mixedRuns()} />);

    expect(screen.getByText(/Mean 300 ms across 2 runs/)).toBeTruthy();
    expect(screen.getByText(/worst observed 400 ms/)).toBeTruthy();
    expect(
      screen.getByText(/1 run made no provider request and is excluded/),
    ).toBeTruthy();
  });

  /**
   * IMP30 R0-P4 tripwire. `formatMs` here and `formatDurationMs` in
   * `runWorkspace/run/runDurationFormat.ts` look alike and disagree on this exact
   * input: the shared run-duration formatter renders 1,050 ms as "1s", while
   * latency keeps the tenth and renders "1.1s". The divergence is deliberate;
   * if a future dedupe collapses them, this expectation fails rather than
   * silently coarsening every latency reading on this panel.
   */
  it('keeps a tenth of a second on latency, unlike the run-duration formatter', () => {
    render(
      <AgentRunInsightsPanel
        entries={[
          entry({
            telemetry: telemetry({
              provider: {
                requestCount: 2,
                totalLatencyMs: 2_100,
                maxLatencyMs: 1_050,
                lastLatencyMs: 1_050,
                recentLatenciesMs: [1_050, 1_050],
              },
            }),
          }),
        ]}
      />,
    );

    expect(screen.getByText(/Mean 1\.1s across 1 run/)).toBeTruthy();
    expect(screen.getByText(/worst observed 1\.1s/)).toBeTruthy();
    expect(screen.queryByText(/Mean 1s across/)).toBeNull();
  });

  it('says plainly when no run recorded a provider request', () => {
    render(
      <AgentRunInsightsPanel
        entries={[entry({ telemetry: PROVIDER_FREE_TELEMETRY })]}
      />,
    );
    expect(
      screen.getByText(/no latency to report/),
    ).toBeTruthy();
    expect(
      screen.queryByRole('img', {
        name: 'Mean provider latency per stored run, oldest to newest',
      }),
    ).toBeNull();
  });

  it('pairs every sparkline with visible oldest-to-newest values', () => {
    render(<AgentRunInsightsPanel entries={mixedRuns()} />);

    const turns = screen.getByRole('img', {
      name: 'Turns per stored run, oldest to newest',
    });
    expect(describedByText(turns)).toContain('Turns per run: 2, 4, 2');

    const latency = screen.getByRole('img', {
      name: 'Mean provider latency per stored run, oldest to newest',
    });
    expect(describedByText(latency)).toContain('300, 300');
  });

  it('names undecodable entries instead of hiding them', () => {
    render(
      <AgentRunInsightsPanel
        entries={[entry(), stored(null), stored({ nope: true })]}
      />,
    );
    expect(
      screen.getByText(/2 stored runs could not be read and were left out/),
    ).toBeTruthy();
  });

  it('carries every chart figure as text, so nothing is visual-only or hover-only', () => {
    const { container } = render(<AgentRunInsightsPanel entries={mixedRuns()} />);

    const charts = screen.getAllByRole('img');
    expect(charts.length).toBeGreaterThan(0);
    for (const chart of charts) {
      expect(chart.getAttribute('aria-label')).toBeTruthy();
      expect(describedByText(chart).trim().length).toBeGreaterThan(0);
    }
    // Purely decorative in-row bars stay out of the accessibility tree.
    for (const svg of container.querySelectorAll('svg')) {
      const exposed = svg.getAttribute('role') === 'img';
      expect(exposed || svg.getAttribute('aria-hidden') === 'true').toBe(true);
    }
    // No title-attribute tooltips carrying information not present as text.
    expect(container.querySelectorAll('[title]')).toHaveLength(0);
  });

  it('has nothing to suppress under prefers-reduced-motion', () => {
    const { container } = render(<AgentRunInsightsPanel entries={mixedRuns()} />);

    for (const element of container.querySelectorAll('*')) {
      const classes = element.getAttribute('class') ?? '';
      for (const token of classes.split(/\s+/)) {
        if (!token) continue;
        const animates =
          /(^|:)animate-/.test(token) || /(^|:)transition($|-)/.test(token);
        // Any future motion must be gated behind the motion-safe variant.
        expect(animates && !token.startsWith('motion-safe:')).toBe(false);
      }
    }
    expect(container.querySelectorAll('animate, animateTransform')).toHaveLength(
      0,
    );
  });
});
