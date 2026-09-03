// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { AGENT_RUN_OPERATIONAL_BUDGET } from '@/lib/automation/agent/agentRunBudget';
import type { AgentJournalEntryV1 } from '@/lib/automation/agent/agentRunProtocol';
import type {
  AgentRunTelemetryLiveViewV1,
  AgentRunTelemetryRecorder,
} from '@/lib/automation/agent/run/agentRunTelemetry';

import {
  useAgentRunReceipt,
  type AgentRunReceiptInputsV1,
} from './useAgentRunReceipt';

function mutation(
  turn: number,
  actionId: string,
  revisionBefore: number,
  revisionAfter: number,
): AgentJournalEntryV1 {
  return {
    turn,
    actionId,
    kind: 'execution',
    tool: 'gimpshop.add_adjustment',
    outcome: 'ok',
    sideEffect: 'mutation',
    revisionBefore,
    revisionAfter,
    summaryCode: 'executed',
    errorCode: null,
  };
}

function inputsFor(
  overrides: Partial<AgentRunReceiptInputsV1> = {},
): AgentRunReceiptInputsV1 {
  return {
    activeRunBudgetRef: { current: AGENT_RUN_OPERATIONAL_BUDGET },
    cumulativeRawJournalRef: { current: [] },
    journalRef: { current: [] },
    mutations: 0,
    readResultsRef: { current: [] },
    receiptStage: 'finished',
    runIdRef: { current: null },
    runSourceLive: 'local-planner',
    runUnservedClauses: null,
    stage: 'finished',
    statusCode: 'agent-completed',
    telemetryRef: { current: null },
    terminalStage: true,
    turns: 1,
    visuals: 0,
    ...overrides,
  };
}

describe('useAgentRunReceipt', () => {
  it('combines the persisted prefix and the live segment into one journal', () => {
    const prefix = [mutation(1, 'a-1', 1, 2)];
    const segment = [mutation(2, 'a-2', 2, 3)];
    const { result } = renderHook(() =>
      useAgentRunReceipt(
        inputsFor({
          cumulativeRawJournalRef: { current: prefix },
          journalRef: { current: segment },
          mutations: 2,
          turns: 2,
        }),
      ),
    );
    expect(result.current.fullRawJournal).toHaveLength(2);
    expect(result.current.runReceipt?.journal).toHaveLength(2);
    expect(result.current.hasRunReceipt).toBe(true);
  });

  it('reports no receipt worth surfacing for an empty run', () => {
    const { result } = renderHook(() => useAgentRunReceipt(inputsFor()));
    expect(result.current.hasRunReceipt).toBe(false);
    expect(result.current.telemetryLive).toBeNull();
    expect(result.current.budgetMeterVisible).toBe(false);
  });

  it('names the local planner for keyless runs in the receipt model line', () => {
    const { result } = renderHook(() =>
      useAgentRunReceipt(
        inputsFor({
          cumulativeRawJournalRef: { current: [mutation(1, 'a-1', 1, 2)] },
          mutations: 1,
        }),
      ),
    );
    expect(result.current.runReceipt?.model).toContain('local');
    expect(result.current.runReceipt?.model).not.toMatch(/gemini/i);
  });

  it('rebuilds the journal only when a ref identity is republished', () => {
    const first = [mutation(1, 'a-1', 1, 2)];
    const journalRef = { current: first };
    const inputs = inputsFor({ journalRef });
    const { result, rerender } = renderHook(
      (props: AgentRunReceiptInputsV1) => useAgentRunReceipt(props),
      { initialProps: inputs },
    );
    const before = result.current.fullRawJournal;
    rerender({ ...inputs });
    expect(result.current.fullRawJournal).toBe(before);
    journalRef.current = [...first, mutation(2, 'a-2', 2, 3)];
    rerender({ ...inputs });
    expect(result.current.fullRawJournal).not.toBe(before);
    expect(result.current.fullRawJournal).toHaveLength(2);
  });

  it('feeds the telemetry recorder the full journal and surfaces its view', () => {
    const view = { elapsedMs: 41 } as unknown as AgentRunTelemetryLiveViewV1;
    const observeJournal = vi.fn();
    const recorder = {
      liveView: () => view,
      observeJournal,
    } as unknown as AgentRunTelemetryRecorder;
    const journal = [mutation(1, 'a-1', 1, 2)];
    const { result } = renderHook(() =>
      useAgentRunReceipt(
        inputsFor({
          journalRef: { current: journal },
          runIdRef: { current: 'run-1' },
          stage: 'executing',
          receiptStage: 'active',
          telemetryRef: { current: recorder },
          terminalStage: false,
        }),
      ),
    );
    expect(result.current.telemetryLive).toBe(view);
    expect(observeJournal).toHaveBeenCalledWith(result.current.fullRawJournal);
    expect(result.current.budgetMeterVisible).toBe(true);
  });

  it('hides the budget meter once the run is terminal', () => {
    const recorder = {
      liveView: () => ({ elapsedMs: 1 }) as unknown as AgentRunTelemetryLiveViewV1,
      observeJournal: vi.fn(),
    } as unknown as AgentRunTelemetryRecorder;
    const { result } = renderHook(() =>
      useAgentRunReceipt(
        inputsFor({
          runIdRef: { current: 'run-1' },
          telemetryRef: { current: recorder },
          terminalStage: true,
        }),
      ),
    );
    expect(result.current.budgetMeterVisible).toBe(false);
  });

  it('carries unserved clauses into the receipt so partial never reads as done', () => {
    const { result } = renderHook(() =>
      useAgentRunReceipt(
        inputsFor({
          cumulativeRawJournalRef: { current: [mutation(1, 'a-1', 1, 2)] },
          mutations: 1,
          runUnservedClauses: [{ text: 'and blur the sky', reason: 'unmatched' }],
        }),
      ),
    );
    expect(result.current.runReceipt?.unservedClauses).toHaveLength(1);
  });
});
