// @vitest-environment jsdom
import { cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AGENT_RUN_OPERATIONAL_BUDGET } from '@/lib/automation/agent/agentRunBudget';
import type {
  AgentRunTelemetryLiveViewV1,
  AgentRunTelemetryRecorder,
} from '@/lib/automation/agent/run/agentRunTelemetry';
import type { ProjectTargetCriteriaPlanningResult } from '@/lib/automation/project/projectTargetCriteriaPlanningContract';

import {
  ProjectTargetCriteriaPlanner,
  type ProjectTargetCriteriaPlannerProps,
  type ProjectTargetCriteriaPlannerRequest,
} from '@/ui/automation/projectMission/ProjectTargetCriteriaPlanner';
import {
  useAgentRunReceipt,
  type AgentRunReceiptInputsV1,
} from '@/ui/automation/runWorkspace/hooks/useAgentRunReceipt';

afterEach(() => {
  cleanup();
});

function receiptInputs(
  overrides: Partial<AgentRunReceiptInputsV1> = {},
): AgentRunReceiptInputsV1 {
  return {
    activeRunBudgetRef: { current: AGENT_RUN_OPERATIONAL_BUDGET },
    cumulativeRawJournalRef: { current: [] },
    journalRef: { current: [] },
    mutations: 0,
    readResultsRef: { current: [] },
    receiptStage: 'active',
    runIdRef: { current: 'qr1-hook-run' },
    runSourceLive: 'local-planner',
    runUnservedClauses: null,
    stage: 'requesting',
    statusCode: 'agent-requesting',
    telemetryRef: { current: null },
    terminalStage: false,
    turns: 1,
    visuals: 0,
    ...overrides,
  };
}

describe('QR1a runtime hook firing discipline', () => {
  it('keeps a target-rule request live across same-key rerenders and aborts it once on key change', async () => {
    const user = userEvent.setup();
    const requestSignals: AbortSignal[] = [];
    const pendingRequest = new Promise<ProjectTargetCriteriaPlanningResult>(
      () => undefined,
    );
    const requestCriteriaCall = vi.fn();
    const requestCriteria: ProjectTargetCriteriaPlannerRequest = (
      request,
      options,
    ) => {
      requestCriteriaCall(request, options);
      requestSignals.push(options.signal);
      return pendingRequest;
    };
    const onPlanningChange = vi.fn();
    const stableProps: ProjectTargetCriteriaPlannerProps = {
      invalidationKey: 'project-v1',
      onApply: vi.fn(),
      onPlanningChange,
      requestCriteria,
    };
    const view = render(createElement(ProjectTargetCriteriaPlanner, stableProps));

    await user.type(screen.getByRole('textbox'), 'picked landscapes');
    await user.click(
      screen.getByRole('checkbox', {
        name: /approve this interpretation attempt/i,
      }),
    );
    await user.click(
      screen.getByRole('button', { name: 'Interpret Local Rule' }),
    );

    await waitFor(() => expect(requestCriteriaCall).toHaveBeenCalledOnce());
    expect(requestSignals[0]?.aborted).toBe(false);

    view.rerender(
      createElement(ProjectTargetCriteriaPlanner, {
        ...stableProps,
        // A parent callback rewrap must not be an invalidation boundary.
        onApply: vi.fn(),
      }),
    );
    expect(requestCriteriaCall).toHaveBeenCalledOnce();
    expect(requestSignals[0]?.aborted).toBe(false);

    view.rerender(
      createElement(ProjectTargetCriteriaPlanner, {
        ...stableProps,
        invalidationKey: 'project-v2',
      }),
    );

    await waitFor(() => expect(requestSignals[0]?.aborted).toBe(true));
    expect(requestCriteriaCall).toHaveBeenCalledOnce();
    expect(
      screen.getByText(/The interpretation attempt was canceled locally/u),
    ).toBeTruthy();
    expect(onPlanningChange).toHaveBeenLastCalledWith(false);
  });

  it('refreshes telemetry for stage, status, and turn changes but not an identical rerender', () => {
    let elapsedMs = 0;
    const liveView = vi.fn(() => {
      elapsedMs += 1;
      return { elapsedMs } as unknown as AgentRunTelemetryLiveViewV1;
    });
    const recorder = {
      liveView,
      observeJournal: vi.fn(),
    } as unknown as AgentRunTelemetryRecorder;
    const initial = receiptInputs({ telemetryRef: { current: recorder } });
    const { result, rerender } = renderHook(
      (inputs: AgentRunReceiptInputsV1) => useAgentRunReceipt(inputs),
      { initialProps: initial },
    );

    expect(result.current.telemetryLive?.elapsedMs).toBe(1);
    rerender(initial);
    expect(liveView).toHaveBeenCalledTimes(1);

    const executing = { ...initial, stage: 'executing' as const };
    rerender(executing);
    expect(result.current.telemetryLive?.elapsedMs).toBe(2);

    const statusChanged = {
      ...executing,
      statusCode: 'agent-executing',
    };
    rerender(statusChanged);
    expect(result.current.telemetryLive?.elapsedMs).toBe(3);

    rerender({ ...statusChanged, turns: 2 });
    expect(result.current.telemetryLive?.elapsedMs).toBe(4);
    expect(liveView).toHaveBeenCalledTimes(4);
  });
});
