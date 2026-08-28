import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  AGENT_SHIFT_MAX_CONSECUTIVE_FAILURES,
  AGENT_SHIFT_MAX_ITEMS,
  AGENT_SHIFT_MAX_WINDOW_MS,
  classifyAgentShiftJobOutcomeV1,
  endAgentShiftV1,
  getAgentShiftSnapshotV1,
  openAgentShiftV1,
  readAgentShiftVerdictV1,
  recordAgentShiftOutcomeV1,
  resetAgentShiftWindowForTestsV1,
  runAgentShiftPumpV1,
  subscribeAgentShiftV1,
  type AgentShiftPumpCandidateV1,
} from './shiftWindow';

const NOW = 10_000;

afterEach(() => resetAgentShiftWindowForTestsV1());

function openShift(overrides: Partial<{
  maxItems: number;
  endsAt: number;
  maxConsecutiveFailures: number;
}> = {}) {
  return openAgentShiftV1({
    maxItems: 10,
    endsAt: NOW + 60_000,
    maxConsecutiveFailures: 3,
    ...overrides,
  }, NOW);
}

describe('agent shift window', () => {
  it('keeps the ordinary queue open and drains two candidates when no shift exists', async () => {
    const candidates: AgentShiftPumpCandidateV1[] = [
      { status: 'ran', outcomeId: 'job-a:succeeded', outcome: 'succeeded' },
      { status: 'ran', outcomeId: 'job-b:succeeded', outcome: 'succeeded' },
      { status: 'idle' },
    ];
    const runNext = vi.fn(async () => candidates.shift() ?? { status: 'idle' as const });

    expect(readAgentShiftVerdictV1(NOW)).toEqual({ state: 'open' });
    await expect(runAgentShiftPumpV1({ now: () => NOW, runNext }))
      .resolves.toEqual({ status: 'idle', ran: 2 });
    expect(runNext).toHaveBeenCalledTimes(3);
    expect(getAgentShiftSnapshotV1()).toBeNull();
  });

  it('clamps every operator ceiling to the frozen maximum', () => {
    expect(openAgentShiftV1({
      maxItems: 5_000,
      endsAt: NOW + AGENT_SHIFT_MAX_WINDOW_MS * 3,
      maxConsecutiveFailures: 99,
    }, NOW)).toMatchObject({
      state: 'open',
      maxItems: AGENT_SHIFT_MAX_ITEMS,
      endsAt: NOW + AGENT_SHIFT_MAX_WINDOW_MS,
      maxConsecutiveFailures: AGENT_SHIFT_MAX_CONSECUTIVE_FAILURES,
    });
  });

  it('stops after one success without starting the next queued candidate', async () => {
    openShift({ maxItems: 1 });
    const runNext = vi.fn(async () => ({
      status: 'ran' as const,
      outcomeId: 'job-a:succeeded',
      outcome: 'succeeded' as const,
    }));

    await expect(runAgentShiftPumpV1({ now: () => NOW, runNext }))
      .resolves.toEqual({ status: 'closed', ran: 1 });
    expect(runNext).toHaveBeenCalledOnce();
    expect(getAgentShiftSnapshotV1()).toMatchObject({
      state: 'closed',
      reason: 'items',
      completed: 1,
      parked: 0,
      failed: 0,
    });
  });

  it('advances after a parked candidate and does not count it as completed', async () => {
    openShift();
    const candidates: AgentShiftPumpCandidateV1[] = [
      { status: 'ran', outcomeId: 'job-a:paused', outcome: 'parked' },
      { status: 'ran', outcomeId: 'job-b:succeeded', outcome: 'succeeded' },
      { status: 'idle' },
    ];
    const runNext = vi.fn(async () => candidates.shift() ?? { status: 'idle' as const });

    await expect(runAgentShiftPumpV1({ now: () => NOW, runNext }))
      .resolves.toEqual({ status: 'idle', ran: 2 });
    expect(runNext).toHaveBeenCalledTimes(3);
    expect(getAgentShiftSnapshotV1()).toMatchObject({
      state: 'open',
      completed: 1,
      parked: 1,
      failed: 0,
      consecutiveFailures: 0,
    });
  });

  it('closes on consecutive failures and resets the streak after a park', () => {
    const shift = openShift({ maxConsecutiveFailures: 2 });
    recordAgentShiftOutcomeV1(shift.id, 'job-a:failed', 'failed', NOW);
    recordAgentShiftOutcomeV1(shift.id, 'job-b:paused', 'parked', NOW);
    recordAgentShiftOutcomeV1(shift.id, 'job-c:failed', 'failed', NOW);
    expect(readAgentShiftVerdictV1(NOW)).toEqual({ state: 'open' });
    recordAgentShiftOutcomeV1(shift.id, 'job-d:failed', 'failed', NOW);
    expect(readAgentShiftVerdictV1(NOW)).toEqual({ state: 'closed', reason: 'failures' });
    expect(getAgentShiftSnapshotV1()).toMatchObject({ failed: 3, parked: 1, consecutiveFailures: 2 });
  });

  it('checks an expired window before invoking the first candidate', async () => {
    openShift({ endsAt: NOW + 100 });
    const runNext = vi.fn(async () => ({ status: 'idle' as const }));

    await expect(runAgentShiftPumpV1({ now: () => NOW + 100, runNext }))
      .resolves.toEqual({ status: 'closed', ran: 0 });
    expect(runNext).not.toHaveBeenCalled();
  });

  it('lets an acquired candidate settle after End Shift and starts no second candidate', async () => {
    openShift();
    let resolveFirst!: (result: AgentShiftPumpCandidateV1) => void;
    const first = new Promise<AgentShiftPumpCandidateV1>((resolve) => {
      resolveFirst = resolve;
    });
    const runNext = vi.fn()
      .mockImplementationOnce(() => first)
      .mockResolvedValue({
        status: 'ran',
        outcomeId: 'job-b:succeeded',
        outcome: 'succeeded',
      });
    let settled = false;
    const pump = runAgentShiftPumpV1({ now: () => NOW, runNext })
      .finally(() => { settled = true; });

    await vi.waitFor(() => expect(runNext).toHaveBeenCalledOnce());
    endAgentShiftV1();
    await Promise.resolve();
    expect(settled).toBe(false);

    resolveFirst({
      status: 'ran',
      outcomeId: 'job-a:succeeded',
      outcome: 'succeeded',
    });
    await expect(pump).resolves.toEqual({ status: 'closed', ran: 1 });
    expect(runNext).toHaveBeenCalledOnce();
    expect(getAgentShiftSnapshotV1()).toMatchObject({
      state: 'closed',
      reason: 'operator',
      completed: 1,
    });
  });

  it('rejects duplicate observations and stale results from a prior shift epoch', () => {
    const notify = vi.fn();
    const unsubscribe = subscribeAgentShiftV1(notify);
    const first = openShift();
    recordAgentShiftOutcomeV1(first.id, 'job-a:succeeded', 'succeeded', NOW);
    recordAgentShiftOutcomeV1(first.id, 'job-a:succeeded', 'succeeded', NOW);
    expect(getAgentShiftSnapshotV1()?.completed).toBe(1);

    endAgentShiftV1();
    const second = openAgentShiftV1({
      maxItems: 2,
      endsAt: NOW + 60_000,
      maxConsecutiveFailures: 2,
    }, NOW + 1);
    recordAgentShiftOutcomeV1(first.id, 'job-old:succeeded', 'succeeded', NOW + 2);
    expect(getAgentShiftSnapshotV1()).toMatchObject({ id: second.id, completed: 0 });
    expect(notify).toHaveBeenCalledTimes(4);
    unsubscribe();
  });

  it('classifies attention-bearing settlements as parked without inventing authority', () => {
    const base = { steps: [], batchSummary: undefined };
    expect(classifyAgentShiftJobOutcomeV1({ ...base, status: 'succeeded' })).toBe('succeeded');
    expect(classifyAgentShiftJobOutcomeV1({ ...base, status: 'failed' })).toBe('failed');
    expect(classifyAgentShiftJobOutcomeV1({ ...base, status: 'paused' })).toBe('parked');
    expect(classifyAgentShiftJobOutcomeV1({ ...base, status: 'interrupted' })).toBe('parked');
    expect(classifyAgentShiftJobOutcomeV1({ ...base, status: 'cancelled' })).toBe('cancelled');
    expect(classifyAgentShiftJobOutcomeV1({
      ...base,
      status: 'cancelled',
      steps: [{
        id: 'target',
        label: 'Target',
        sideEffect: 'none',
        status: 'uncertain',
        startedAt: NOW,
        endedAt: NOW + 1,
        error: 'The target result is uncertain.',
      }],
    })).toBe('parked');
    expect(classifyAgentShiftJobOutcomeV1({ ...base, status: 'queued' })).toBeNull();
  });
});
