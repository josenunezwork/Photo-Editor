import { describe, expect, it, vi } from 'vitest';
import { createRunProgressReporter, normalizeRunProgress, RUN_PROGRESS_MIN_INTERVAL_MS } from './runProgressNotice';
import { createRunFinishNotifier, desktopRunFinishEnvironment } from './runFinishNotice';
import { runningHereCounts } from '@/automationRuntime/AutomationJobCoordinatorProvider';
import type { PlatformNotifySection } from './host/platformHost';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';

function setup() {
  let time = 10_000;
  const sent = [] as Array<unknown>;
  const timers = [] as Array<{ run: () => void; ms: number; live: boolean }>;
  const section = { progress: vi.fn(async (value: unknown) => { sent.push(value); return { ok: true as const, value: null }; }) } as unknown as PlatformNotifySection;
  const reporter = createRunProgressReporter({
    notify: () => section,
    now: () => time,
    setTimer: (run, ms) => { const timer = { run, ms, live: true }; timers.push(timer); return timer; },
    clearTimer: (handle) => { (handle as { live: boolean }).live = false; },
  });
  return { reporter, sent, timers, advance: (ms: number) => { time += ms; } };
}

describe('run progress reporter', () => {
  it('sends the first count at once and throttles the rest to one a second', () => {
    const { reporter, sent, timers, advance } = setup();
    reporter.report({ done: 1, total: 10, held: 0 });
    expect(sent).toEqual([{ done: 1, total: 10, held: 0 }]);
    advance(200);
    reporter.report({ done: 2, total: 10, held: 0 });
    reporter.report({ done: 3, total: 10, held: 1 });
    expect(sent).toHaveLength(1);
    expect(timers).toHaveLength(1);
    expect(timers[0]!.ms).toBe(RUN_PROGRESS_MIN_INTERVAL_MS - 200);
    advance(timers[0]!.ms);
    timers[0]!.run();
    expect(sent).toEqual([{ done: 1, total: 10, held: 0 }, { done: 3, total: 10, held: 1 }]);
  });

  it('clears at once on null, cancels a waiting send, and clears only what was shown', () => {
    const { reporter, sent, timers, advance } = setup();
    reporter.report(null);
    expect(sent).toEqual([]);
    reporter.report({ done: 1, total: 10, held: 0 });
    advance(100);
    reporter.report({ done: 2, total: 10, held: 0 });
    reporter.report(null);
    expect(timers[0]!.live).toBe(false);
    expect(sent).toEqual([{ done: 1, total: 10, held: 0 }, null]);
    reporter.dispose();
    expect(sent).toHaveLength(2);
  });

  it('clears on dispose after a run was shown', () => {
    const { reporter, sent } = setup();
    reporter.report({ done: 1, total: 10, held: 0 });
    reporter.dispose();
    expect(sent.at(-1)).toBeNull();
  });

  it('does nothing without a notify section (the web path)', () => {
    const reporter = createRunProgressReporter({ notify: () => null });
    expect(() => { reporter.report({ done: 1, total: 2, held: 0 }); reporter.report(null); reporter.dispose(); }).not.toThrow();
  });

  it('keeps counts whole and ordered for the contract', () => {
    expect(normalizeRunProgress({ done: 12.7, total: 10, held: 99 })).toEqual({ done: 10, total: 10, held: 10 });
    expect(normalizeRunProgress({ done: 1, total: 0, held: 0 })).toBeNull();
  });
});

describe('desktop finish notice', () => {
  it('goes through the host notify section with counts only, and a click reaches the notice', () => {
    let clicked = (_click: { tag: string }) => undefined as void;
    const show = vi.fn(async () => ({ ok: true as const, value: null }));
    const off = vi.fn();
    const notify = { show, onClicked: (listener: typeof clicked) => { clicked = listener; return off; } } as unknown as PlatformNotifySection;
    const focusWindow = vi.fn();
    vi.stubGlobal('document', { hidden: true, title: 'x', addEventListener: vi.fn(), removeEventListener: vi.fn() });
    const environment = { ...desktopRunFinishEnvironment(notify), focusWindow };
    const notifier = createRunFinishNotifier(environment);
    const open = vi.fn();
    notifier.notify('job-1', { kind: 'finished', ready: 5, needsCheck: 2 }, 'Secret Shop', open);
    expect(show).toHaveBeenCalledWith({ title: 'Your run finished', body: '5 ready, 2 need a check.', tag: 'gimpshop-run-job-1' });
    clicked({ tag: 'other' });
    expect(open).not.toHaveBeenCalled();
    clicked({ tag: 'gimpshop-run-job-1' });
    expect(focusWindow).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledTimes(1);
    expect(off).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

describe('runningHereCounts', () => {
  const job = (patch: object) => ({ status: 'running', lease: { ownerId: 'me' }, steps: [], ...patch }) as unknown as AutomationJobRecord;
  it('reads the batch counts and the held photos, and is null with no run here', () => {
    expect(runningHereCounts([job({ batchSummary: { total: 240, completed: 12, needsCheck: 3 } })], 'me')).toEqual({ done: 12, total: 240, held: 3 });
    expect(runningHereCounts([job({ batchSummary: { total: 240, completed: 12 } })], 'me')).toEqual({ done: 12, total: 240, held: 0 });
    expect(runningHereCounts([job({})], 'me')).toBeNull();
    expect(runningHereCounts([job({ status: 'succeeded' })], 'me')).toBeNull();
    expect(runningHereCounts([job({ batchSummary: { total: 3, completed: 1 } })], 'other')).toBeNull();
  });
});
