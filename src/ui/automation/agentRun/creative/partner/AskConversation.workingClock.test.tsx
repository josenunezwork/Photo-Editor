// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { AskConversation } from './AskConversation';
import { askWorkingElapsed } from './askWorkingCopy';

/** A long request says how long it has run, quietly, after 5 s; the count survives stage changes. */
const messages = [{ id: 'm1', role: 'user' as const, text: 'Make it warmer', requestOrdinal: 1 }];
const clock = () => document.querySelector('[data-ask-working-clock]');
function view(line: string) {
  return <AskConversation view={creativeAssignmentViewFixtureV1()} messages={messages} working={{ line, action: null }} />;
}

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance', 'Date'] });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('askWorkingElapsed', () => {
  it('counts seconds, then minutes and seconds', () => {
    expect(askWorkingElapsed(0)).toBe('0 s');
    expect(askWorkingElapsed(59)).toBe('59 s');
    expect(askWorkingElapsed(60)).toBe('1 min 0 s');
    expect(askWorkingElapsed(125)).toBe('2 min 5 s');
  });
});

describe('Ask working clock', () => {
  it('shows nothing before 5 s, then the elapsed time, ticking each second', () => {
    render(view('Drafting…'));
    act(() => { vi.advanceTimersByTime(4900); });
    expect(clock()).toBeNull();
    act(() => { vi.advanceTimersByTime(100); });
    expect(clock()?.textContent).toBe('5 s');
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(clock()?.textContent).toBe('1 min 5 s');
  });

  it('keeps counting when the stage sentence changes', () => {
    const { rerender } = render(view('Drafting…'));
    act(() => { vi.advanceTimersByTime(7000); });
    expect(clock()?.textContent).toBe('7 s');
    rerender(view('Checking the draft…'));
    act(() => { vi.advanceTimersByTime(1000); });
    expect(clock()?.textContent).toBe('8 s');
  });

  it('is hidden from screen readers and kept out of the live region', () => {
    render(view('Drafting…'));
    act(() => { vi.advanceTimersByTime(6000); });
    const span = clock()!;
    expect(span.getAttribute('aria-hidden')).toBe('true');
    expect(span.closest('[aria-live]')).toBeNull();
    expect(span.className).toContain('numeric');
  });

  it('leaves no timers behind when the working line goes away', () => {
    const { unmount } = render(view('Drafting…'));
    act(() => { vi.advanceTimersByTime(6000); });
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
