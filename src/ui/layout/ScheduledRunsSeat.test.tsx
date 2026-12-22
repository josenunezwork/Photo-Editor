// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { publishAutomationJobCoordinator } from '@/automationRuntime/automationJobCoordinatorStore';
import { readRunSchedule, resetRunSchedulerForTests, RUN_SCHEDULE_STORAGE_KEY } from '@/lib/automation/project/schedule/runSchedule';
import { useLibraryStore } from '@/state/libraryStore';
import { ScheduledRunsSeat } from './ScheduledRunsSeat';

const host = vi.hoisted(() => ({ background: null as null | { hold: () => Promise<{ ok: false }> } }));
vi.mock('@/lib/platform/host/platformHost', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/platform/host/platformHost')>();
  return { ...real, getPlatformHost: () => ({ ...real.getPlatformHost(), background: host.background }) };
});

const state = () => readRunSchedule(localStorage)[0]?.state;
const idle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });

afterEach(() => {
  cleanup();
  resetRunSchedulerForTests();
  publishAutomationJobCoordinator(null);
  localStorage.clear();
  vi.unstubAllGlobals();
});

it('judges a due run with no project page open, and not before the runner and the project list are there', async () => {
  vi.stubGlobal('requestIdleCallback', (run: () => void) => setTimeout(run, 0));
  vi.stubGlobal('cancelIdleCallback', (id: number) => clearTimeout(id));
  host.background = { hold: async () => ({ ok: false }) };
  localStorage.setItem(RUN_SCHEDULE_STORAGE_KEY, JSON.stringify([
    { id: 'a', projectId: 'p1', methodId: 'm1', at: Date.now() - 1000, runIfMissed: false, state: 'waiting' }]));
  useLibraryStore.setState({ hydrationStatus: 'loading', projects: [], closedProjects: [] });
  // Loaded already, so a start that comes too early shows within the wait below.
  await import('@/ui/projects/ScheduleRunDialog');
  render(<ScheduledRunsSeat />);
  act(() => publishAutomationJobCoordinator({ submitProjectMethod: vi.fn() } as never));
  await idle();
  // Judged now, a project whose list is still being read would be refused for good as deleted.
  expect(state()).toBe('waiting');
  act(() => useLibraryStore.setState({ hydrationStatus: 'ready' }));
  // Its project really is gone, which is the shortest path to an outcome.
  await vi.waitFor(() => expect(state()).toBe('not-started'), { timeout: 20_000 });
}, 30_000);
