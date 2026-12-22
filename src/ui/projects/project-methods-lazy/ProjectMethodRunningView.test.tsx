// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RunNoticePermission } from '@/lib/platform/runFinishNotice';
import { PROJECT_METHOD_RUNNING_COPY as COPY } from './projectMethodRunningCopy';
import { nextRunPace, RunFinishNoticeOptIn, runPaceText } from './ProjectMethodRunningView';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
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
});
