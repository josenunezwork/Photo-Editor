// @vitest-environment jsdom
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';

const refresh = vi.hoisted(() => vi.fn(async () => true));
vi.mock('@/state/automationJobsStore', () => ({
  useAutomationJobsStore: { getState: () => ({ jobs: [], refresh }) },
}));

const { bindPersonStartedRun, rememberRuntimeLoader, useRememberedChoices } = await import('./useRememberedChoices');

const runtime = {
  readRememberedState: vi.fn(),
  applyAfterRun: vi.fn(),
  turnOnOffer: vi.fn(),
  touchesOfFix: vi.fn(),
  bindRun: vi.fn(),
};
rememberRuntimeLoader.load = async () => runtime as never;

const project = { id: 'project-1', createdAt: 1, documents: [] } as unknown as LibraryProject;
const run = (id: string, status: AutomationJobRecord['status']) =>
  ({ id, status, plan: { recipeId: 'look-1', projectMethod: {} } }) as unknown as AutomationJobRecord;
const EMPTY = { offers: [], askAgain: [], active: [], touches: [], secondThoughts: new Map() };

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('useRememberedChoices', () => {
  it('runs the applier once per run, across re-renders and a second visit', async () => {
    runtime.readRememberedState.mockResolvedValue(EMPTY);
    runtime.applyAfterRun.mockResolvedValue({ status: 'applied', applied: [{ fixId: 'fix-1', ordinal: 0 }], skipped: 0 });
    const first = renderHook(({ job }) => useRememberedChoices(project, job), { initialProps: { job: run('job-once', 'succeeded') } });
    await waitFor(() => expect(runtime.applyAfterRun).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(first.result.current.applying).toBeNull());
    first.rerender({ job: run('job-once', 'succeeded') });
    first.unmount();
    const again = renderHook(() => useRememberedChoices(project, run('job-once', 'succeeded')));
    await waitFor(() => expect(runtime.readRememberedState).toHaveBeenCalled());
    again.unmount();
    expect(runtime.applyAfterRun).toHaveBeenCalledTimes(1);
    expect(runtime.applyAfterRun.mock.calls[0]![1]).toBe('job-once');
    expect(refresh).toHaveBeenCalled();
  });

  it('leaves the jobs store alone when the applier made nothing', async () => {
    runtime.readRememberedState.mockResolvedValue(EMPTY);
    runtime.applyAfterRun.mockResolvedValue({ status: 'nothing-bound', applied: [], skipped: 0 });
    const view = renderHook(() => useRememberedChoices(project, run('job-empty', 'succeeded')));
    await waitFor(() => expect(runtime.applyAfterRun).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(view.result.current.applying).toBeNull());
    expect(refresh).not.toHaveBeenCalled();
  });

  it('does not run the applier before the run has succeeded', async () => {
    runtime.readRememberedState.mockResolvedValue(EMPTY);
    const view = renderHook(() => useRememberedChoices(project, run('job-running', 'running')));
    await waitFor(() => expect(runtime.readRememberedState).toHaveBeenCalled());
    view.unmount();
    expect(runtime.applyAfterRun).not.toHaveBeenCalled();
  });

  it('a throwing record load leaves the page working with an empty view', async () => {
    runtime.readRememberedState.mockRejectedValue(new Error('record unavailable'));
    runtime.applyAfterRun.mockRejectedValue(new Error('record unavailable'));
    runtime.turnOnOffer.mockRejectedValue(new Error('record unavailable'));
    runtime.touchesOfFix.mockRejectedValue(new Error('record unavailable'));
    const { result } = renderHook(() => useRememberedChoices(project, run('job-broken', 'succeeded')));
    await waitFor(() => expect(runtime.applyAfterRun).toHaveBeenCalled());
    await waitFor(() => expect(result.current.applying).toBeNull());
    expect(result.current.offers).toEqual([]);
    expect(result.current.touchedRefIds.size).toBe(0);
    await expect(result.current.turnOn({} as never)).resolves.toBe(false);
    await expect(result.current.touchesOfFix('fix-1')).resolves.toEqual([]);
  });
});

describe('bindPersonStartedRun', () => {
  it('writes nothing for a run that may leave the device', async () => {
    await bindPersonStartedRun(project, 'job-1', false);
    expect(runtime.bindRun).not.toHaveBeenCalled();
  });

  it('binds a device-only run and never throws', async () => {
    runtime.bindRun.mockRejectedValueOnce(new Error('record unavailable'));
    await expect(bindPersonStartedRun(project, 'job-1', true)).resolves.toBeUndefined();
    expect(runtime.bindRun).toHaveBeenCalledWith(project, 'job-1');
  });
});
