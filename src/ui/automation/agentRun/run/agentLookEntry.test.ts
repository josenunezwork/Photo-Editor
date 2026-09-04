import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  AGENT_LOOK_IDLE_TIMEOUT_MS,
  defaultAgentLookSchedulerV1,
  scheduleAgentLookImportV1,
  type AgentLookModuleV1,
} from './agentLookEntry';

const module = {} as AgentLookModuleV1;

function manualScheduler() {
  const state: { task: (() => void) | null; cancels: number } = { task: null, cancels: 0 };
  return {
    state,
    schedule: (task: () => void) => {
      state.task = task;
      return () => { state.cancels += 1; };
    },
  };
}

afterEach(() => { vi.unstubAllGlobals(); });

describe('the Look bridge schedules exactly one cancelable import per gesture', () => {
  it('fetches nothing until the scheduled task runs', async () => {
    const load = vi.fn(async () => module);
    const scheduler = manualScheduler();
    const resolved: (AgentLookModuleV1 | null)[] = [];
    scheduleAgentLookImportV1((value) => resolved.push(value), { load, schedule: scheduler.schedule });
    expect(load).not.toHaveBeenCalled();
    scheduler.state.task?.();
    await Promise.resolve();
    await Promise.resolve();
    expect(load).toHaveBeenCalledTimes(1);
    expect(resolved).toEqual([module]);
  });

  it('cancels the scheduled task and never resolves afterwards', async () => {
    const load = vi.fn(async () => module);
    const scheduler = manualScheduler();
    const resolved: unknown[] = [];
    const handle = scheduleAgentLookImportV1((value) => resolved.push(value), { load, schedule: scheduler.schedule });
    handle.cancel();
    expect(scheduler.state.cancels).toBe(1);
    scheduler.state.task?.();
    await Promise.resolve();
    expect(load).not.toHaveBeenCalled();
    expect(resolved).toEqual([]);
    // Cancelling twice is a no-op, not a second cancel of a live schedule.
    handle.cancel();
    expect(scheduler.state.cancels).toBe(1);
  });

  it('cannot resolve after a cancel that races the load', async () => {
    const pending: { settle: ((value: AgentLookModuleV1) => void) | null } = { settle: null };
    const scheduler = manualScheduler();
    const resolved: unknown[] = [];
    const handle = scheduleAgentLookImportV1((value) => resolved.push(value), {
      load: () => new Promise<AgentLookModuleV1>((resolve) => { pending.settle = resolve; }),
      schedule: scheduler.schedule,
    });
    scheduler.state.task?.();
    handle.cancel();
    pending.settle?.(module);
    await Promise.resolve();
    await Promise.resolve();
    expect(resolved).toEqual([]);
  });

  it('answers null for a rejected import instead of throwing', async () => {
    const scheduler = manualScheduler();
    const resolved: unknown[] = [];
    scheduleAgentLookImportV1((value) => resolved.push(value), {
      load: () => Promise.reject(new Error('offline')),
      schedule: scheduler.schedule,
    });
    scheduler.state.task?.();
    await Promise.resolve();
    await Promise.resolve();
    expect(resolved).toEqual([null]);
  });
});

describe('the default scheduler', () => {
  it('uses requestIdleCallback with the 400 ms ceiling when the browser offers it', () => {
    const requestIdleCallback = vi.fn((_task: () => void, _options?: { timeout: number }) => 7);
    const cancelIdleCallback = vi.fn();
    vi.stubGlobal('window', { cancelIdleCallback, requestIdleCallback, setTimeout: vi.fn(), clearTimeout: vi.fn() });
    const cancel = defaultAgentLookSchedulerV1()(() => undefined);
    expect(requestIdleCallback).toHaveBeenCalledTimes(1);
    expect(requestIdleCallback.mock.calls[0]?.[1]).toEqual({ timeout: AGENT_LOOK_IDLE_TIMEOUT_MS });
    cancel();
    expect(cancelIdleCallback).toHaveBeenCalledWith(7);
  });

  it('falls back to a cancelable macrotask where requestIdleCallback is absent', () => {
    const setTimeoutSpy = vi.fn((_task: () => void, _delay: number) => 11);
    const clearTimeoutSpy = vi.fn();
    vi.stubGlobal('window', { setTimeout: setTimeoutSpy, clearTimeout: clearTimeoutSpy });
    const cancel = defaultAgentLookSchedulerV1()(() => undefined);
    expect(setTimeoutSpy).toHaveBeenCalledTimes(1);
    expect(setTimeoutSpy.mock.calls[0]?.[1]).toBe(0);
    cancel();
    expect(clearTimeoutSpy).toHaveBeenCalledWith(11);
  });

  it('still answers, and still cancels, with no window at all', async () => {
    vi.stubGlobal('window', undefined);
    const ran: string[] = [];
    const cancel = defaultAgentLookSchedulerV1()(() => ran.push('ran'));
    cancel();
    await Promise.resolve();
    expect(ran).toEqual([]);
  });
});
