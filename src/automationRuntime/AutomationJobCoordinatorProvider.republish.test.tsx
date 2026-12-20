// @vitest-environment jsdom
/**
 * The job pump and its fallback poll run every few seconds for as long as the
 * editor is open. A pass that changes nothing a consumer can see must not hand
 * consumers a new coordinator value: each new value re-renders every component
 * that reads it (the Jobs status UI, the automation panel, the workspace host).
 */
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AutomationJobCoordinatorOptions } from '@/lib/automation/project/jobs/index';

const capturedCoordinatorOptions: AutomationJobCoordinatorOptions[] = [];

vi.mock('@/lib/automation/project/jobs/index', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/automation/project/jobs/index')>();
  return {
    ...actual,
    AutomationJobCoordinator: class extends actual.AutomationJobCoordinator {
      constructor(options: AutomationJobCoordinatorOptions) {
        capturedCoordinatorOptions.push(options);
        super(options);
      }
    },
  };
});

import {
  AutomationJobCoordinatorProvider,
  nextAutomationJobRunnerState,
  type AutomationJobCoordinatorContextValue,
  type AutomationJobRunnerState,
} from '@/automationRuntime/AutomationJobCoordinatorProvider';
import { useAutomationJobCoordinator } from '@/automationRuntime/automationJobCoordinatorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';

const seen: AutomationJobCoordinatorContextValue[] = [];

function Consumer() {
  seen.push(useAutomationJobCoordinator());
  return null;
}

beforeEach(() => {
  seen.length = 0;
  capturedCoordinatorOptions.length = 0;
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('AutomationJobCoordinatorProvider republish', () => {
  it('keeps the same coordinator value across idle fallback polls', async () => {
    render(
      <CanvasActionsProvider>
        <AutomationJobCoordinatorProvider>
          <Consumer />
        </AutomationJobCoordinatorProvider>
      </CanvasActionsProvider>,
    );
    // Let hydrate and the first pump settle.
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
    const settled = seen.length;
    const before = seen.at(-1);

    for (let poll = 0; poll < 3; poll += 1) {
      await act(async () => {
        vi.advanceTimersByTime(8_000);
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    }

    expect(seen.length - settled).toBe(0);
    expect(seen.at(-1)).toBe(before);
  });
});

describe('nextAutomationJobRunnerState', () => {
  const ready: AutomationJobRunnerState = { capability: { available: true, mode: 'web-locks' }, latestPumpFailure: null };

  it('returns the current state when nothing visible changed', () => {
    expect(nextAutomationJobRunnerState(ready, { available: true, mode: 'web-locks' })).toBe(ready);
    expect(nextAutomationJobRunnerState(ready, { available: true, mode: 'web-locks' }, null)).toBe(ready);
  });

  it('returns a new state when the capability or the failure changes', () => {
    expect(nextAutomationJobRunnerState(ready, { available: false, reason: 'web-locks-rejected' }))
      .toEqual({ capability: { available: false, reason: 'web-locks-rejected' }, latestPumpFailure: null });
    expect(nextAutomationJobRunnerState(ready, { available: true, mode: 'web-locks' }, 'stopped'))
      .toEqual({ capability: { available: true, mode: 'web-locks' }, latestPumpFailure: 'stopped' });
    const failed = { ...ready, latestPumpFailure: 'stopped' };
    expect(nextAutomationJobRunnerState(failed, { available: true, mode: 'web-locks' })).toBe(failed);
    expect(nextAutomationJobRunnerState(failed, { available: true, mode: 'web-locks' }, null).latestPumpFailure).toBeNull();
  });
});

describe('AutomationJobCoordinatorProvider heartbeatTimer wiring', () => {
  it('passes a worker-backed heartbeatTimer to AutomationJobCoordinator when Worker is defined and leaks no worker on unmount', () => {
    const created: Array<{
      started: Map<number, number>;
      terminated: boolean;
      onmessage: ((event: MessageEvent<{ id: number }>) => void) | null;
      tickAll(): void;
    }> = [];
    class FakeWorker {
      readonly started = new Map<number, number>();
      terminated = false;
      onmessage: ((event: MessageEvent<{ id: number }>) => void) | null = null;
      constructor() {
        created.push(this);
      }
      postMessage(message: { type: 'start'; id: number; ms: number } | { type: 'stop'; id: number }) {
        if (message.type === 'start') this.started.set(message.id, message.ms);
        else this.started.delete(message.id);
      }
      terminate() {
        this.terminated = true;
        this.started.clear();
      }
      addEventListener() { /* noop */ }
      tickAll() {
        for (const id of this.started.keys()) this.onmessage?.({ data: { id } } as MessageEvent<{ id: number }>);
      }
    }
    vi.stubGlobal('Worker', FakeWorker);

    const view = render(
      <CanvasActionsProvider>
        <AutomationJobCoordinatorProvider>
          <Consumer />
        </AutomationJobCoordinatorProvider>
      </CanvasActionsProvider>,
    );

    const timer = capturedCoordinatorOptions.at(-1)?.heartbeatTimer;
    expect(timer).toBeDefined();
    // Idle mount and unmount never spawn a worker.
    expect(created).toHaveLength(0);

    const tick = vi.fn();
    const handle = timer!.set(tick, 3_000);
    expect(created).toHaveLength(1);
    created[0]!.tickAll();
    expect(tick).toHaveBeenCalledTimes(1);
    timer!.clear(handle);
    expect(created[0]!.terminated).toBe(true);

    view.unmount();
    expect(created).toHaveLength(1);
    expect(created[0]!.terminated).toBe(true);
  });

  it('omits heartbeatTimer when Worker is absent and falls back to setInterval when Worker throws', () => {
    vi.stubGlobal('Worker', undefined);
    const absentView = render(
      <CanvasActionsProvider>
        <AutomationJobCoordinatorProvider>
          <Consumer />
        </AutomationJobCoordinatorProvider>
      </CanvasActionsProvider>,
    );
    expect(capturedCoordinatorOptions.at(-1)?.heartbeatTimer).toBeUndefined();
    absentView.unmount();

    class ThrowingWorker {
      constructor() {
        throw new Error('worker blocked');
      }
    }
    vi.stubGlobal('Worker', ThrowingWorker);
    const throwingView = render(
      <CanvasActionsProvider>
        <AutomationJobCoordinatorProvider>
          <Consumer />
        </AutomationJobCoordinatorProvider>
      </CanvasActionsProvider>,
    );
    const timer = capturedCoordinatorOptions.at(-1)?.heartbeatTimer;
    expect(timer).toBeDefined();
    const tick = vi.fn();
    const handle = timer!.set(tick, 3_000);
    vi.advanceTimersByTime(6_000);
    expect(tick).toHaveBeenCalledTimes(2);
    timer!.clear(handle);
    vi.advanceTimersByTime(6_000);
    expect(tick).toHaveBeenCalledTimes(2);
    throwingView.unmount();
  });
});
