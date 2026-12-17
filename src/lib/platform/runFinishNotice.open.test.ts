import { describe, expect, it, vi } from 'vitest';
import { createRunFinishNotifier, RUN_DONE_TITLE_PREFIX } from './runFinishNotice';

const FINISHED = { kind: 'finished', ready: 280, needsCheck: 20 } as const;

function setup() {
  const calls = [] as string[];
  const handles = [] as { onclick: ((event: Event) => void) | null; close: ReturnType<typeof vi.fn> }[];
  const doc = { hidden: true, title: 'Photos', addEventListener: vi.fn(), removeEventListener: vi.fn() };
  const notifier = createRunFinishNotifier({
    document: doc,
    permission: () => 'granted',
    focusWindow: () => { calls.push('focus'); },
    createNotice: () => {
      const handle = { onclick: null as ((event: Event) => void) | null, close: vi.fn(() => { calls.push('close'); }) };
      handles.push(handle);
      return handle;
    },
  });
  return { calls, handles, doc, notifier };
}

describe('finish notice click opens the run', () => {
  it('focuses, then runs the open function once, then clears', () => {
    const { calls, handles, notifier } = setup();
    notifier.notify('job-1', FINISHED, 'Spring catalogue', () => { calls.push('open'); });
    handles[0]!.onclick?.(new Event('click'));
    expect(calls).toEqual(['focus', 'open', 'close']);
  });

  it('behaves as before with no open function', () => {
    const { calls, handles, notifier } = setup();
    notifier.notify('job-1', FINISHED, 'Spring catalogue');
    handles[0]!.onclick?.(new Event('click'));
    expect(calls).toEqual(['focus', 'close']);
  });

  it('an open function that throws still clears the notice and the title mark', () => {
    const { handles, doc, notifier } = setup();
    notifier.notify('job-1', FINISHED, 'X', () => { throw new Error('route failed'); });
    expect(doc.title).toBe(`${RUN_DONE_TITLE_PREFIX}Photos`);
    expect(() => handles[0]!.onclick?.(new Event('click'))).not.toThrow();
    expect(handles[0]!.close).toHaveBeenCalled();
    expect(doc.title).toBe('Photos');
  });

  it('a second ending replaces the notice: only the newer click runs', () => {
    const { handles, notifier } = setup();
    const first = vi.fn();
    const second = vi.fn();
    notifier.notify('job-1', { kind: 'paused', reason: 'needs-you', ready: 1, needsCheck: 0 }, 'X', first);
    notifier.notify('job-1', FINISHED, 'X', second);
    handles[1]!.onclick?.(new Event('click'));
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
  });
});
