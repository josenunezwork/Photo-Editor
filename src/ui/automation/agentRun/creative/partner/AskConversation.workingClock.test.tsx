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
  it('counts as m:ss, the same form as the engine\'s live line', () => {
    expect(askWorkingElapsed(0)).toBe('0:00');
    expect(askWorkingElapsed(6)).toBe('0:06');
    expect(askWorkingElapsed(59)).toBe('0:59');
    expect(askWorkingElapsed(60)).toBe('1:00');
    expect(askWorkingElapsed(65)).toBe('1:05');
    expect(askWorkingElapsed(125)).toBe('2:05');
  });
});

describe('Ask working clock', () => {
  it('shows nothing before 5 s, then the elapsed time, ticking each second', () => {
    render(view('Drafting…'));
    act(() => { vi.advanceTimersByTime(4900); });
    expect(clock()).toBeNull();
    act(() => { vi.advanceTimersByTime(100); });
    expect(clock()?.textContent).toBe('·\u00a00:05');
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(clock()?.textContent).toBe('·\u00a01:05');
  });

  it('keeps counting when the stage sentence changes', () => {
    const { rerender } = render(view('Drafting…'));
    act(() => { vi.advanceTimersByTime(7000); });
    expect(clock()?.textContent).toBe('·\u00a00:07');
    rerender(view('Checking the draft…'));
    act(() => { vi.advanceTimersByTime(1000); });
    expect(clock()?.textContent).toBe('·\u00a00:08');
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
