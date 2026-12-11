// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PROJECT_METHOD_RUNNING_COPY as COPY } from './projectMethodRunningCopy';
import { ProjectMethodRunningView, RUNNING_STALL_MS, runPaceLine, type ProjectMethodRunningSummary } from './ProjectMethodRunningView';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const summary = (patch: Partial<ProjectMethodRunningSummary> = {}): ProjectMethodRunningSummary => ({
  completed: 0, total: 40, ready: 0, needsCheck: 0, holdReasons: [], ...patch,
});
const view = (patch: Partial<ProjectMethodRunningSummary>) => <ProjectMethodRunningView recent={[]} summary={summary(patch)} />;

it('says the run is starting while no photo has finished', () => {
  render(view({}));
  expect(screen.getByText(COPY.starting)).toBeTruthy();
  expect(screen.queryByText(COPY.estimating)).toBeNull();
});

it('says almost done only when too few photos remain for a pace to settle', () => {
  expect(runPaceLine(null, 1, 3, false)).toBe(COPY.almostDone);
  expect(runPaceLine(null, 38, 40, false)).toBe(COPY.almostDone);
  expect(runPaceLine(null, 2, 40, false)).toBe(COPY.estimating);
  render(view({ completed: 1, total: 3 }));
  expect(screen.getByText(COPY.almostDone)).toBeTruthy();
});

it('keeps the settled pace text on a long run near its end', () => {
  const pace = { at: 0, completed: 38, settled: 5, msPerPhoto: 1000, primed: true };
  expect(runPaceLine(pace, 38, 40, false)).toBe(COPY.pace(60, 2));
});

it('adds the still-on line after 20 s without a new photo and clears it on the next count', () => {
  vi.useFakeTimers();
  const { rerender } = render(view({ completed: 1, total: 40 }));
  expect(screen.queryByText(new RegExp(COPY.stillOnNext))).toBeNull();
  act(() => { vi.advanceTimersByTime(RUNNING_STALL_MS - 1); });
  expect(screen.queryByText(new RegExp(COPY.stillOnNext))).toBeNull();
  act(() => { vi.advanceTimersByTime(1); });
  expect(screen.getByText(new RegExp(COPY.stillOnNext))).toBeTruthy();
  rerender(view({ completed: 2, total: 40 }));
  expect(screen.queryByText(new RegExp(COPY.stillOnNext))).toBeNull();
  act(() => { vi.advanceTimersByTime(RUNNING_STALL_MS); });
  expect(screen.getByText(new RegExp(COPY.stillOnNext))).toBeTruthy();
});

it('starts no timer before the first photo and clears it on unmount', () => {
  vi.useFakeTimers();
  const { unmount, rerender } = render(view({}));
  expect(vi.getTimerCount()).toBe(0);
  rerender(view({ completed: 1 }));
  expect(vi.getTimerCount()).toBe(1);
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});
