// @vitest-environment jsdom
/**
 * The job pump and its fallback poll run every few seconds for as long as the
 * editor is open. A pass that changes nothing a consumer can see must not hand
 * consumers a new coordinator value: each new value re-renders every component
 * that reads it (the Jobs status UI, the automation panel, the workspace host).
 */
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
});

afterEach(() => {
  cleanup();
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
