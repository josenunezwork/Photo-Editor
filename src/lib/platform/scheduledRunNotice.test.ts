import { describe, expect, it, vi } from 'vitest';
import {
  createRunScheduler,
  readRunSchedule,
  RUN_SCHEDULE_GRACE_MS,
  RUN_SCHEDULE_STORAGE_KEY,
  SCHEDULED_RUN_NOT_STARTED_CAUSES,
  type RunSchedulerDeps,
  type ScheduledRun,
  type ScheduledRunOutcome,
  type ScheduledRunStartResult,
} from '@/lib/automation/project/schedule/runSchedule';
import type { PlatformNotifySection } from './host/platformHost';
import {
  createScheduledRunNotifier,
  SCHEDULED_RUN_NOT_STARTED_COPY,
  SCHEDULED_RUN_NOTICE_COPY as COPY,
  scheduledRunNoticeEnvironment,
  scheduledRunNoticeTag,
} from './scheduledRunNotice';

const HOUR = 3_600_000;
const T0 = Date.UTC(2026, 11, 12, 0, 0, 0);

/** Scheduler fakes over one shared storage, so a second scheduler is "the app reloaded". */
function rig(seed: readonly ScheduledRun[] = [], result: ScheduledRunStartResult = 'started') {
  const store = new Map<string, string>();
  if (seed.length) store.set(RUN_SCHEDULE_STORAGE_KEY, JSON.stringify(seed));
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } };
  let clock = T0;
  const outcomes: string[] = [];
  const timers = new Map<number, { at: number; callback: () => void }>();
  let nextTimer = 1;
  let ids = 0;
  const make = (onOutcome: RunSchedulerDeps['onOutcome'] = (entry, state, cause) => { outcomes.push([entry.id, state, entry.state, ...(cause ? [cause] : [])].join(':')); }) => createRunScheduler({
    storage,
    now: () => clock,
    setTimer: (callback, ms) => { const id = nextTimer++; timers.set(id, { at: clock + ms, callback }); return id; },
    clearTimer: (handle) => { timers.delete(handle as number); },
    start: async () => result,
    hold: async () => null,
    onOutcome,
    newId: () => `r${++ids}`,
  });
  return {
    make, outcomes, storage,
    setClock: (value: number) => { clock = value; },
    states: () => readRunSchedule(storage).map(entry => `${entry.id}:${entry.state}`),
  };
}

const waiting = (id: string, at: number, runIfMissed = false): ScheduledRun => ({ id, projectId: 'p1', methodId: 'm1', at, runIfMissed, state: 'waiting' });

describe('scheduler outcomes (onOutcome)', () => {
  it('reports started, not-started and missed exactly once each, never waiting or starting, not again after re-arm or reload', async () => {
    const seed = [waiting('ok', T0 + HOUR), waiting('late', T0 + HOUR - RUN_SCHEDULE_GRACE_MS - 60_000), waiting('later', T0 + 2 * HOUR)];
    const t = rig(seed);
    const scheduler = t.make();
    await scheduler.wake();
    expect(t.outcomes).toEqual([]); // nothing is due: waiting is never reported
    t.setClock(T0 + HOUR + 1000);
    await scheduler.wake();
    expect(t.outcomes).toEqual(['ok:started:started', 'late:missed:missed']);
    // Re-armed wakes on the same scheduler, then a reload: a second scheduler over the same storage.
    await scheduler.wake();
    await scheduler.wake();
    scheduler.stop();
    const reloaded = t.make();
    await reloaded.wake();
    expect(t.outcomes).toEqual(['ok:started:started', 'late:missed:missed']);
    expect(t.states()).toEqual(['ok:started', 'late:missed', 'later:waiting']);
    reloaded.stop();
  });

  it.each(SCHEDULED_RUN_NOT_STARTED_CAUSES)('reports not-started once, with its cause: %s', async (cause) => {
    const t = rig([waiting('due', T0)], cause);
    t.setClock(T0 + 1000);
    const scheduler = t.make();
    await scheduler.wake();
    await scheduler.wake();
    expect(t.outcomes).toEqual([`due:not-started:not-started:${cause}`]);
  });

  it('never reports an entry left starting by a closed app (shown as interrupted)', async () => {
    const t = rig([{ ...waiting('crashed', T0), state: 'starting' }]);
    t.setClock(T0 + 1000);
    await t.make().wake();
    expect(t.states()).toEqual(['crashed:interrupted']);
    expect(t.outcomes).toEqual([]);
  });

  it('a throwing onOutcome does not stop the scheduler', async () => {
    const t = rig([waiting('a', T0), waiting('b', T0 + 500)]);
    t.setClock(T0 + 1000);
    const calls: string[] = [];
    await t.make((entry) => { calls.push(entry.id); throw new Error('boom'); }).wake();
    expect(calls).toEqual(['a', 'b']);
    expect(t.states()).toEqual(['a:started', 'b:started']);
  });
});

function fakeNotify() {
  const shown: Array<{ title: string; body: string; tag: string }> = [];
  const listeners = new Set<(click: { tag: string }) => void>();
  const notify = {
    show: vi.fn(async (value: { title: string; body: string; tag: string }) => { shown.push(value); return { ok: true as const, value: null }; }),
    progress: vi.fn(),
    onClicked: (listener: (click: { tag: string }) => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  } as unknown as PlatformNotifySection;
  return { notify, shown, listeners, click: (tag: string) => { for (const listener of [...listeners]) listener({ tag }); } };
}

const entry = { id: 'sr-abc-1-xyz' };
const outcomes: readonly ScheduledRunOutcome[] = ['started', 'not-started', 'missed'];

describe('scheduled run notice', () => {
  it('shows the stated title, body and tag for each outcome when away', () => {
    const fake = fakeNotify();
    const show = createScheduledRunNotifier({ notify: fake.notify, away: () => true, focusWindow: () => undefined });
    for (const state of outcomes) expect(show({ id: `e-${state}` }, state)).toBe(true);
    expect(fake.shown).toEqual([
      { title: 'Scheduled run started', body: COPY.startedBody, tag: 'gimpshop-schedule-e-started' },
      { title: 'A scheduled run did not start', body: 'Something went wrong while it was starting.', tag: 'gimpshop-schedule-e-not-started' },
      { title: 'A scheduled run was missed', body: 'The app was closed at that time.', tag: 'gimpshop-schedule-e-missed' },
    ]);
  });

  it('says each cause in its own one sentence', () => {
    const fake = fakeNotify();
    const show = createScheduledRunNotifier({ notify: fake.notify, away: () => true, focusWindow: () => undefined });
    for (const cause of SCHEDULED_RUN_NOT_STARTED_CAUSES) show({ id: cause }, 'not-started', cause);
    expect(Object.fromEntries(SCHEDULED_RUN_NOT_STARTED_CAUSES.map((cause, index) => [cause, fake.shown[index]?.body]))).toEqual({
      'not-turned-on': 'The box that lets it start by itself isn’t ticked.',
      'setting-unreadable': 'The setting that lets it start by itself could not be read.',
      'nothing-new': 'There were no new photos.',
      'project-deleted': 'Its project was deleted.',
      'project-unreadable': 'The project’s saved looks or results could not be read.',
      'look-missing': 'Its saved look could not be found.',
      'look-outdated': 'Its saved look was made with an earlier version of the editor.',
      'model-not-on-device': 'The look’s model wasn’t ready on this device.',
      busy: 'Another run was already starting in that project.',
      failed: 'Something went wrong while it was starting.',
    });
    const sentences = Object.values(SCHEDULED_RUN_NOT_STARTED_COPY);
    expect(new Set(sentences).size).toBe(SCHEDULED_RUN_NOT_STARTED_CAUSES.length);
    for (const sentence of sentences) expect(sentence).toMatch(/^[A-Z][^.]+\.$/u);
  });

  it('shows nothing when the window is in front or the host has no notify section', () => {
    const fake = fakeNotify();
    const inFront = createScheduledRunNotifier({ notify: fake.notify, away: () => false, focusWindow: () => undefined });
    const browser = createScheduledRunNotifier({ notify: null, away: () => true, focusWindow: () => undefined });
    for (const state of outcomes) {
      expect(inFront(entry, state)).toBe(false);
      expect(browser(entry, state)).toBe(false);
    }
    expect(fake.shown).toEqual([]);
    expect(fake.listeners.size).toBe(0);
  });

  it('no notice text carries a project or Look name (fixed words only)', () => {
    const fake = fakeNotify();
    const show = createScheduledRunNotifier({ notify: fake.notify, away: () => true, focusWindow: () => undefined });
    const named = { id: 'sr-1', projectId: 'Summer Shop', methodId: 'Clean White Look', at: T0, runIfMissed: false, state: 'waiting' as const };
    for (const state of outcomes) show(named, state);
    const text = JSON.stringify(fake.shown);
    expect(text).not.toMatch(/Summer|Shop|Clean White/u);
    for (const value of Object.values(COPY)) expect(value).not.toMatch(/Summer|Clean White/u);
  });

  it('a click on its notice focuses the window and clears it; a click on another tag does nothing', () => {
    const fake = fakeNotify();
    const focusWindow = vi.fn();
    const show = createScheduledRunNotifier({ notify: fake.notify, away: () => true, focusWindow });
    show(entry, 'started');
    fake.click('gimpshop-run-other');
    expect(focusWindow).not.toHaveBeenCalled();
    fake.click(scheduledRunNoticeTag(entry.id));
    expect(focusWindow).toHaveBeenCalledTimes(1);
    expect(fake.listeners.size).toBe(0);
    fake.click(scheduledRunNoticeTag(entry.id));
    expect(focusWindow).toHaveBeenCalledTimes(1);
  });

  it('a second notice for the same entry replaces the first listener', () => {
    const fake = fakeNotify();
    const show = createScheduledRunNotifier({ notify: fake.notify, away: () => true, focusWindow: () => undefined });
    show(entry, 'started');
    show(entry, 'started');
    expect(fake.listeners.size).toBe(1);
  });

  it('the tag stays inside the shell tag rule for any stored id', () => {
    for (const id of ['sr-mk2-0-abc123', 'a b/c?d', 'x'.repeat(200)]) {
      expect(scheduledRunNoticeTag(id)).toMatch(/^[A-Za-z0-9._:-]{1,64}$/u);
    }
  });

  it('the app environment is away when the page is hidden or the window lacks focus', () => {
    const fake = fakeNotify();
    const focus = vi.fn();
    const doc = { hidden: false, hasFocus: () => true };
    vi.stubGlobal('document', doc);
    try {
      const environment = scheduledRunNoticeEnvironment({ notify: fake.notify, window: { focus } });
      expect(environment.away()).toBe(false);
      doc.hasFocus = () => false;
      expect(environment.away()).toBe(true);
      doc.hasFocus = () => true;
      doc.hidden = true;
      expect(environment.away()).toBe(true);
      environment.focusWindow();
      expect(focus).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
