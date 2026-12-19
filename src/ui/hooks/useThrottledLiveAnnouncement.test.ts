// @vitest-environment jsdom
import { createElement, StrictMode } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  progressMilestoneBucket,
  useThrottledLiveAnnouncement,
  type ThrottledLiveAnnouncementOptions,
} from './useThrottledLiveAnnouncement';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function Probe(props: ThrottledLiveAnnouncementOptions) {
  const announcement = useThrottledLiveAnnouncement(props);
  return createElement('span', { role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' }, announcement);
}

describe('useThrottledLiveAnnouncement', () => {
  it('reduces 300 rapid photo updates plus completion from 301 announcements to 5 (start, 25%, 50%, 75%, completion)', () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);

    const emitted: string[] = [];
    const record = () => {
      const text = screen.getByRole('status').textContent ?? '';
      if (text && emitted.at(-1) !== text) emitted.push(text);
    };

    const { rerender } = render(
      createElement(Probe, { phase: 'running', text: '1 of 300 photos', progress: 1 / 300 }),
    );
    record();

    // 299 more rapid updates spanning 2.99 seconds (inside the 5 s throttle window).
    for (let done = 2; done <= 300; done += 1) {
      vi.setSystemTime((done - 1) * 10);
      rerender(createElement(Probe, { phase: 'running', text: `${done} of 300 photos`, progress: done / 300 }));
      record();
    }

    vi.setSystemTime(3_000);
    rerender(createElement(Probe, { phase: 'completed', text: '300 photos ready', progress: 1, throttle: false }));
    record();

    // Before throttling: 300 per-photo ticks + 1 completion = 301 announcements.
    // After throttling: 5 announcements (start + 25% + 50% + 75% + completion).
    expect(emitted).toEqual([
      '1 of 300 photos',
      '75 of 300 photos',
      '150 of 300 photos',
      '225 of 300 photos',
      '300 photos ready',
    ]);
    expect(emitted).toHaveLength(5);
  });

  it('announces stopping, failed, stopped, or waiting-for-user transitions immediately without waiting for minIntervalMs', () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);

    const { rerender } = render(
      createElement(Probe, { phase: 'running', text: '1 of 300 photos', progress: 1 / 300 }),
    );
    expect(screen.getByRole('status').textContent).toBe('1 of 300 photos');

    vi.setSystemTime(200);
    rerender(createElement(Probe, { phase: 'running', text: '5 of 300 photos', progress: 5 / 300 }));
    expect(screen.getByRole('status').textContent).toBe('1 of 300 photos');

    vi.setSystemTime(350);
    rerender(createElement(Probe, { phase: 'stopping', text: 'Stopping… · 5 of 300 photos', progress: 5 / 300, throttle: false }));
    expect(screen.getByRole('status').textContent).toBe('Stopping… · 5 of 300 photos');

    vi.setSystemTime(500);
    rerender(createElement(Probe, { phase: 'failed', text: 'The last export needs a look', progress: null, throttle: false }));
    expect(screen.getByRole('status').textContent).toBe('The last export needs a look');

    vi.setSystemTime(650);
    rerender(createElement(Probe, { phase: 'checking', text: '3 need you', progress: null, throttle: false }));
    expect(screen.getByRole('status').textContent).toBe('3 need you');
  });

  it('emits mid-phase updates once minIntervalMs has elapsed on slow runs', () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);

    const emitted: string[] = [];
    const record = () => {
      const text = screen.getByRole('status').textContent ?? '';
      if (text && emitted.at(-1) !== text) emitted.push(text);
    };

    const { rerender } = render(
      createElement(Probe, { phase: 'running', text: '1 of 300 photos', progress: 1 / 300, minIntervalMs: 5_000 }),
    );
    record();

    // Slow run: 1 photo every 1 s for 12 s (never crosses 25%).
    for (let done = 2; done <= 12; done += 1) {
      vi.setSystemTime((done - 1) * 1_000);
      rerender(createElement(Probe, { phase: 'running', text: `${done} of 300 photos`, progress: done / 300, minIntervalMs: 5_000 }));
      record();
    }

    expect(emitted).toEqual(['1 of 300 photos', '6 of 300 photos', '11 of 300 photos']);
  });

  it('emits immediately on every text change when throttle is false', () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);

    const { rerender } = render(
      createElement(Probe, { phase: 'ready', text: '8 ready · 3 need you', progress: null, throttle: false }),
    );
    expect(screen.getByRole('status').textContent).toBe('8 ready · 3 need you');

    vi.setSystemTime(50);
    rerender(createElement(Probe, { phase: 'ready', text: '7 ready · 1 set aside · 3 need you', progress: null, throttle: false }));
    expect(screen.getByRole('status').textContent).toBe('7 ready · 1 set aside · 3 need you');
  });

  it('resets milestones if a new run starts in the same phase with lower progress', () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);

    const { rerender } = render(
      createElement(Probe, { phase: 'running', text: '150 of 300 photos', progress: 0.5 }),
    );
    expect(screen.getByRole('status').textContent).toBe('150 of 300 photos');

    vi.setSystemTime(100);
    rerender(createElement(Probe, { phase: 'running', text: '1 of 100 photos', progress: 0.01 }));
    expect(screen.getByRole('status').textContent).toBe('1 of 100 photos');

    vi.setSystemTime(200);
    rerender(createElement(Probe, { phase: 'running', text: '25 of 100 photos', progress: 0.25 }));
    expect(screen.getByRole('status').textContent).toBe('25 of 100 photos');
  });

  it('stays accurate under React StrictMode double-rendering', () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);

    const emitted: string[] = [];
    const record = () => {
      const text = screen.getByRole('status').textContent ?? '';
      if (text && emitted.at(-1) !== text) emitted.push(text);
    };

    const wrap = (props: ThrottledLiveAnnouncementOptions) =>
      createElement(StrictMode, null, createElement(Probe, props));

    const { rerender } = render(wrap({ phase: 'running', text: '1 of 300 photos', progress: 1 / 300 }));
    record();
    for (let done = 2; done <= 300; done += 1) {
      vi.setSystemTime((done - 1) * 10);
      rerender(wrap({ phase: 'running', text: `${done} of 300 photos`, progress: done / 300 }));
      record();
    }
    vi.setSystemTime(3_000);
    rerender(wrap({ phase: 'completed', text: '300 photos ready', progress: 1, throttle: false }));
    record();

    expect(emitted).toEqual([
      '1 of 300 photos',
      '75 of 300 photos',
      '150 of 300 photos',
      '225 of 300 photos',
      '300 photos ready',
    ]);
  });

  it('speaks a held-back change once the run goes quiet, and leaves no timer behind on unmount', () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const { rerender, unmount } = render(createElement(Probe, { phase: 'running', text: '1 of 10 photos · 0 need you', progress: 0.1 }));
    vi.setSystemTime(1_000);
    rerender(createElement(Probe, { phase: 'running', text: '2 of 10 photos · 1 needs you', progress: 0.2 }));
    expect(screen.getByRole('status').textContent).toBe('1 of 10 photos · 0 need you');
    expect(vi.getTimerCount()).toBe(1);

    // No further renders from the run: the timer alone must flush the latest text.
    act(() => { vi.advanceTimersByTime(4_100); });
    expect(screen.getByRole('status').textContent).toBe('2 of 10 photos · 1 needs you');
    expect(vi.getTimerCount()).toBe(0);

    vi.setSystemTime(10_000);
    rerender(createElement(Probe, { phase: 'running', text: '3 of 10 photos · 1 needs you', progress: 0.22 }));
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('buckets progress cleanly at 25%, 50%, and 75%', () => {
    expect(progressMilestoneBucket(null)).toBe(0);
    expect(progressMilestoneBucket(undefined)).toBe(0);
    expect(progressMilestoneBucket(Number.NaN)).toBe(0);
    expect(progressMilestoneBucket(0.249)).toBe(0);
    expect(progressMilestoneBucket(0.25)).toBe(1);
    expect(progressMilestoneBucket(0.499)).toBe(1);
    expect(progressMilestoneBucket(0.5)).toBe(2);
    expect(progressMilestoneBucket(0.749)).toBe(2);
    expect(progressMilestoneBucket(0.75)).toBe(3);
    expect(progressMilestoneBucket(1)).toBe(3);
  });
});
