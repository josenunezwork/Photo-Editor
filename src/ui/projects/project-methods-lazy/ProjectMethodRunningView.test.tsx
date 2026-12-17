// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RunNoticePermission } from '@/lib/platform/runFinishNotice';
import { PROJECT_METHOD_REVIEW_COPY as REVIEW_COPY } from './projectMethodReviewCopy';
import { PROJECT_METHOD_RUNNING_COPY as COPY } from './projectMethodRunningCopy';
import { RUN_NOW_DONE_SLOTS, RUN_NOW_SLOTS } from './ProjectMethodRunningNow';
import { nextRunPace, ProjectMethodRunningView, RunFinishNoticeOptIn, runningHoldReasons, runPaceText, type ProjectMethodRunningSummary } from './ProjectMethodRunningView';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const summary = (patch: Partial<ProjectMethodRunningSummary> = {}): ProjectMethodRunningSummary => ({
  completed: 55, total: 300, ready: 19, needsCheck: 36, holdReasons: [], ...patch,
});

it('shows a determinate progress bar and the walk-away line', () => {
  render(<ProjectMethodRunningView recent={[]} summary={summary()} />);
  const bar = screen.getByRole('progressbar', { name: COPY.progressLabel });
  expect(bar.getAttribute('aria-valuenow')).toBe('55');
  expect(bar.getAttribute('aria-valuemax')).toBe('300');
  expect(screen.getByText(COPY.walkAway)).toBeTruthy();
  expect(screen.getByText(COPY.estimating)).toBeTruthy();
});

it('shows a smoothed pace and time left once three photos settle after the first tick', () => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
  const { rerender } = render(<ProjectMethodRunningView recent={[]} summary={summary({ completed: 10 })} />);
  // The first tick only primes: the time before it is unknown when Review opens mid-run.
  for (const [at, completed] of [[1_000, 11], [1_200, 12], [1_400, 13]] as const) {
    vi.setSystemTime(at);
    rerender(<ProjectMethodRunningView recent={[]} summary={summary({ completed })} />);
  }
  expect(screen.getByText(COPY.estimating)).toBeTruthy();
  vi.setSystemTime(1_600);
  rerender(<ProjectMethodRunningView recent={[]} summary={summary({ completed: 14 })} />);
  // 200 ms a photo: 300 a minute, 286 left take about 57 s.
  expect(screen.getByText(COPY.pace(300, 57.2))).toBeTruthy();
});

it('mounts a bounded strip and the top live reasons for a 300-photo run, never 300 cards or hold chrome', () => {
  const recent = Array.from({ length: 19 }, (_unused, index) => ({ id: `r${index}`, title: `Photo ${index}`, thumbnail: null }));
  const holdReasons = runningHoldReasons([
    { groupKey: 'margin-text', title: 'Margin text', rows: Array(12) },
    { groupKey: 'small', title: 'Smaller than target size', rows: Array(20) },
    { groupKey: 'many', title: 'More than one product', rows: Array(4) },
  ]);
  const { container } = render(<ProjectMethodRunningView recent={recent} summary={summary({ holdReasons })} />);
  expect(container.querySelectorAll('[data-project-method-running-recent] li')).toHaveLength(RUN_NOW_DONE_SLOTS);
  expect(container.querySelectorAll('[data-project-method-result]')).toHaveLength(0);
  expect(screen.getByText(COPY.ready(19))).toBeTruthy();
  expect(screen.getByText(COPY.needsCheck(36))).toBeTruthy();
  expect([...container.querySelectorAll('[data-project-method-running-reasons] li')].map(item => item.textContent)).toEqual([
    'Smaller than target size20', 'Margin text12', 'More than one product4',
  ]);
  expect(screen.queryByText(REVIEW_COPY.unresolvedStatus(0, 36))).toBeNull();
  expect(screen.queryByText(/held/u)).toBeNull();
});

it('shows retries only when the run summary carries them', () => {
  const { rerender } = render(<ProjectMethodRunningView recent={[]} summary={summary()} />);
  expect(screen.queryByText(COPY.retried(2))).toBeNull();
  rerender(<ProjectMethodRunningView recent={[]} summary={summary({ retried: 2 })} />);
  expect(screen.getByText(COPY.retried(2))).toBeTruthy();
});

it('starts the pace over when the count goes backwards', () => {
  let pace = nextRunPace(null, 0, 0);
  for (let completed = 1; completed <= 5; completed += 1) pace = nextRunPace(pace, completed, completed * 100);
  expect(runPaceText(pace, 10)).toBe(COPY.pace(600, 0.5));
  pace = nextRunPace(pace, 2, 1_000);
  expect(runPaceText(pace, 10)).toBe(COPY.estimating);
});

it('leads with the count at page-title size, the pace beside it, and a thin full-round bar', () => {
  const { container } = render(<ProjectMethodRunningView recent={[]} summary={summary({ completed: 4, total: 24 })} />);
  const count = container.querySelector<HTMLElement>('[data-project-method-running-count]')!;
  expect(count.textContent).toBe(COPY.progressCount(4, 24));
  expect(count.className).toContain('text-[20px]');
  const pace = container.querySelector<HTMLElement>('[data-project-method-running-pace]')!;
  expect(pace.parentElement).toBe(count.parentElement);
  expect(pace.className).toContain('text-[13px]');
  const bar = screen.getByRole('progressbar', { name: COPY.progressLabel });
  expect(bar.className).toContain('h-1.5');
  expect(bar.className).toContain('rounded-full');
  // One bar: the split bar is the progressbar, nothing else draws progress.
  expect(container.querySelectorAll('[role="progressbar"]')).toHaveLength(1);
  expect(bar.getAttribute('data-project-method-running-split')).toBe('true');
  expect(container.querySelector('[data-project-method-running]')!.className).toContain('max-w-[560px]');
});

it('keeps eight photo slots under the bar from the first result, so the block never grows as photos land', () => {
  const recent = [{ id: 'r0', title: 'Photo 0', thumbnail: null }, { id: 'r1', title: 'Photo 1', thumbnail: null }];
  const { container, rerender } = render(<ProjectMethodRunningView recent={[]} summary={summary()} />);
  const strip = screen.getByRole('list', { name: COPY.recentHeading });
  expect(container.querySelector('[data-project-run-now]')!.previousElementSibling?.querySelector('[role="progressbar"]')).toBeTruthy();
  expect(strip.children).toHaveLength(RUN_NOW_DONE_SLOTS);
  expect(container.querySelectorAll('[data-project-method-running-slot]')).toHaveLength(RUN_NOW_SLOTS);
  rerender(<ProjectMethodRunningView recent={recent} summary={summary()} />);
  expect(strip.children).toHaveLength(RUN_NOW_DONE_SLOTS);
  expect(container.querySelectorAll('[data-project-method-running-slot]')).toHaveLength(RUN_NOW_SLOTS - 2);
  expect(within(strip).getAllByRole('listitem')).toHaveLength(2);
});

it('draws Ready and Need a check as a split bar with a legend', () => {
  const { container } = render(<ProjectMethodRunningView recent={[]} summary={summary()} />);
  expect(screen.getByText(COPY.ready(19))).toBeTruthy();
  expect(screen.getByText(COPY.needsCheck(36))).toBeTruthy();
  expect(container.querySelector('[data-project-method-running-segment="remaining"]')!.getAttribute('style')).toContain('flex-grow: 245');
});

it('fills the bar to the count: kept, undone and older-Look photos fill a settled share, never the remaining one', () => {
  const grows = (container: HTMLElement) => Object.fromEntries([...container.querySelectorAll<HTMLElement>('[data-project-method-running-segment]')]
    .map(node => [node.getAttribute('data-project-method-running-segment'), Number(node.style.flexGrow)]));
  const filled = (grow: Record<string, number>) => (grow.ready ?? 0) + (grow.needsCheck ?? 0) + (grow.settled ?? 0);
  const cases = [
    { completed: 0, total: 10, ready: 0, needsCheck: 0 },
    { completed: 8, total: 10, ready: 3, needsCheck: 2 },
    { completed: 10, total: 10, ready: 4, needsCheck: 1 },
    { completed: 0, total: 0, ready: 0, needsCheck: 0 },
  ];
  for (const patch of cases) {
    const { container, unmount } = render(<ProjectMethodRunningView recent={[]} summary={summary(patch)} />);
    const grow = grows(container);
    expect(filled(grow)).toBe(patch.completed);
    expect(filled(grow) + (grow.remaining ?? 0)).toBe(patch.total);
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe(String(patch.completed));
    expect(container.querySelector('[data-project-method-running-count]')!.textContent).toBe(COPY.progressCount(patch.completed, patch.total));
    unmount();
  }
  render(<ProjectMethodRunningView recent={[]} summary={summary({ completed: 8, total: 10, ready: 3, needsCheck: 2 })} />);
  expect(screen.getByText(COPY.settled(3))).toBeTruthy();
});

describe('RunFinishNoticeOptIn', () => {
  const port = (initial: RunNoticePermission, answer: RunNoticePermission = initial) => ({
    read: vi.fn(() => initial),
    request: vi.fn(async () => answer),
  });

  it('offers one quiet button while the browser has not been asked, and asks only from the click', async () => {
    const permission = port('default', 'granted');
    render(<RunFinishNoticeOptIn permission={permission} />);
    expect(permission.request).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: COPY.notifyMe }));
    expect(permission.request).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(COPY.notifyOn)).toBeTruthy();
    expect(screen.queryByRole('button', { name: COPY.notifyMe })).toBeNull();
  });

  it('replaces the button with one plain line after a refusal', async () => {
    render(<RunFinishNoticeOptIn permission={port('default', 'denied')} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.notifyMe }));
    expect(await screen.findByText(COPY.notifyUnavailable)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('keeps the button when the prompt is dismissed without an answer', async () => {
    render(<RunFinishNoticeOptIn permission={port('default', 'default')} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.notifyMe }));
    await waitFor(() => expect((screen.getByRole('button', { name: COPY.notifyMe }) as HTMLButtonElement).disabled).toBe(false));
  });

  it.each([
    ['granted', COPY.notifyOn],
    ['denied', COPY.notifyUnavailable],
    ['unsupported', COPY.notifyUnavailable],
  ] as const)('shows no button and says so when the browser answer is already %s', (initial, line) => {
    const permission = port(initial);
    render(<RunFinishNoticeOptIn permission={permission} />);
    expect(screen.getByText(line)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(permission.request).not.toHaveBeenCalled();
  });

  it('sits beside the walk-away line in the running view', () => {
    render(<ProjectMethodRunningView recent={[]} summary={summary()} />);
    expect(screen.getByText(COPY.walkAway).parentElement?.querySelector('[data-run-finish-notice]')).toBeTruthy();
  });
});
