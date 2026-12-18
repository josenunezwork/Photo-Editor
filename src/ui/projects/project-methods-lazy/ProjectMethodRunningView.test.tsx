// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RunNoticePermission } from '@/lib/platform/runFinishNotice';
import { PROJECT_METHOD_REVIEW_COPY as REVIEW_COPY } from './projectMethodReviewCopy';
import { PROJECT_METHOD_RUNNING_COPY as COPY } from './projectMethodRunningCopy';
import { nextRunPace, ProjectMethodRunningDetails, ProjectMethodRunningView, RunFinishNoticeOptIn, runningHoldReasons, runPaceText, type ProjectMethodRunningSummary } from './ProjectMethodRunningView';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const summary = (patch: Partial<ProjectMethodRunningSummary> = {}): ProjectMethodRunningSummary => ({
  completed: 55, total: 300, ready: 19, needsCheck: 36, holdReasons: [], ...patch,
});

const reasons = () => runningHoldReasons([
  { groupKey: 'margin-text', title: 'Margin text', rows: Array(12) },
  { groupKey: 'small', title: 'Smaller than target size', rows: Array(20) },
  { groupKey: 'many', title: 'More than one product', rows: Array(4) },
]);

it('gives the band\'s Details the reasons so far, the tab advice and the finish notice, with no count, bar or photo strip', () => {
  const { container } = render(<ProjectMethodRunningDetails holdReasons={reasons()} />);
  expect([...container.querySelectorAll('[data-project-method-running-reasons] li')].map(item => item.textContent)).toEqual([
    'Smaller than target size20', 'Margin text12', 'More than one product4',
  ]);
  expect(screen.getByText(COPY.walkAway).parentElement?.querySelector('[data-run-finish-notice]')).toBeTruthy();
  expect(container.querySelector('[role="progressbar"]')).toBeNull();
  expect(container.querySelector('[data-project-method-running-recent]')).toBeNull();
});

it('keeps Review\'s live view to the split bar and that same body: no large count, no pace sentence, no strip', () => {
  const { container } = render(<ProjectMethodRunningView recent={[]} summary={summary({ holdReasons: reasons(), retried: 2 })} />);
  const bar = screen.getByRole('progressbar', { name: COPY.progressLabel });
  expect(bar.getAttribute('aria-valuenow')).toBe('55');
  expect(bar.getAttribute('aria-valuemax')).toBe('300');
  expect(container.querySelectorAll('[role="progressbar"]')).toHaveLength(1);
  expect(screen.getByText(COPY.ready(19))).toBeTruthy();
  expect(screen.getByText(COPY.needsCheck(36))).toBeTruthy();
  expect(screen.getByText(COPY.retried(2))).toBeTruthy();
  expect(container.querySelectorAll('[data-project-method-running-reasons] li')).toHaveLength(3);
  expect(screen.getByText(COPY.walkAway)).toBeTruthy();
  expect(container.querySelector('[data-project-method-running-count]')).toBeNull();
  expect(container.querySelector('[data-project-method-running-pace]')).toBeNull();
  expect(container.querySelector('[data-project-method-running-recent]')).toBeNull();
  expect(container.querySelector('[data-project-method-running-slot]')).toBeNull();
  expect(screen.queryByText(COPY.estimating)).toBeNull();
  expect(screen.queryByText(REVIEW_COPY.unresolvedStatus(0, 36))).toBeNull();
});

it('starts the pace over when the count goes backwards', () => {
  let pace = nextRunPace(null, 0, 0);
  for (let completed = 1; completed <= 5; completed += 1) pace = nextRunPace(pace, completed, completed * 100);
  expect(runPaceText(pace, 10)).toBe(COPY.pace(600, 0.5));
  pace = nextRunPace(pace, 2, 1_000);
  expect(runPaceText(pace, 10)).toBe(COPY.estimating);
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
