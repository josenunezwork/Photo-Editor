import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  createRunScheduler,
  parseLocalDateTime,
  readRunSchedule,
  RUN_SCHEDULE_GRACE_MS,
  RUN_SCHEDULE_MAX_ENTRIES,
  RUN_SCHEDULE_MAX_TICK_MS,
  RUN_SCHEDULE_STORAGE_KEY,
  type RunSchedulerDeps,
  type ScheduledRun,
  type ScheduledRunStartResult,
} from './runSchedule';

const HOUR = 3_600_000;
const T0 = Date.UTC(2026, 11, 12, 0, 0, 0);

function setup(options: { result?: ScheduledRunStartResult | (() => Promise<ScheduledRunStartResult>); noHold?: boolean; seed?: readonly ScheduledRun[]; startsAt?: number } = {}) {
  const store = new Map<string, string>();
  if (options.seed) store.set(RUN_SCHEDULE_STORAGE_KEY, JSON.stringify(options.seed));
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } };
  let clock = options.startsAt ?? T0;
  const timers = new Map<number, { at: number; callback: () => void }>();
  let nextTimer = 1;
  const log: string[] = [];
  let wakeListener = null as (() => void) | null;
  let ids = 0;
  const deps: RunSchedulerDeps = {
    storage,
    now: () => clock,
    setTimer: (callback, ms) => { const id = nextTimer++; timers.set(id, { at: clock + ms, callback }); return id; },
    clearTimer: (handle) => { timers.delete(handle as number); },
    start: vi.fn(async (entry: ScheduledRun) => {
      log.push(`start:${entry.id}`);
      const result = typeof options.result === 'function' ? await options.result() : options.result ?? 'started';
      return result;
    }),
    hold: vi.fn(async () => {
      if (options.noHold) return null;
      log.push('hold');
      let released = false;
      return () => { if (!released) { released = true; log.push('release'); } };
    }),
    onWake: (listener) => { wakeListener = listener; return () => { wakeListener = null; }; },
    newId: () => `r${++ids}`,
  };
  const scheduler = createRunScheduler(deps);
  /** Moves the fake clock and fires the single timer if it is due, as a real timer would. */
  const advance = async (ms: number) => {
    clock += ms;
    const due = [...timers.entries()].filter(([, timer]) => timer.at <= clock);
    for (const [id, timer] of due) { timers.delete(id); timer.callback(); }
    await scheduler.wake();
  };
  return { scheduler, deps, store, storage, log, timers, advance, setClock: (value: number) => { clock = value; }, wakeListener: () => wakeListener, states: () => readRunSchedule(storage).map(entry => `${entry.id}:${entry.state}`) };
}

const input = (at: number, runIfMissed = false) => ({ projectId: 'p1', methodId: 'm1', at, runIfMissed });

describe('run scheduler', () => {
  it('starts a schedule once when its time comes, holding the Mac awake around the start', async () => {
    const t = setup();
    t.scheduler.schedule(input(T0 + HOUR));
    expect(t.timers.size).toBe(1);
    await t.advance(HOUR - 1000);
    expect(t.deps.start).not.toHaveBeenCalled();
    await t.advance(1000);
    expect(t.log).toEqual(['hold', 'start:r1', 'release']);
    expect(t.states()).toEqual(['r1:started']);
    await t.advance(HOUR);
    expect(t.deps.start).toHaveBeenCalledTimes(1);
    expect(t.timers.size).toBe(0);
  });

  it('never sleeps longer than a minute, so a wake or clock change is noticed', () => {
    const t = setup();
    t.scheduler.schedule(input(T0 + 10 * HOUR));
    expect([...t.timers.values()][0]!.at - T0).toBe(RUN_SCHEDULE_MAX_TICK_MS);
  });

  it('re-arms on wake from the wall clock: a window focus after sleep starts a run that came due', async () => {
    const t = setup();
    t.scheduler.schedule(input(T0 + HOUR));
    t.setClock(T0 + HOUR + 60_000);
    t.wakeListener()!();
    await vi.waitFor(() => expect(t.states()).toEqual(['r1:started']));
    expect(t.deps.start).toHaveBeenCalledTimes(1);
  });

  it('starts a run that is late by less than the grace time even without the catch-up tick', async () => {
    const t = setup({ seed: [{ id: 'a', projectId: 'p1', methodId: 'm1', at: T0 - RUN_SCHEDULE_GRACE_MS, runIfMissed: false, state: 'waiting' }] });
    await t.scheduler.wake();
    expect(t.states()).toEqual(['a:started']);
  });

  it('marks a run missed when the app was closed and the person did not ask to catch up', async () => {
    const t = setup({ seed: [{ id: 'a', projectId: 'p1', methodId: 'm1', at: T0 - 3 * HOUR, runIfMissed: false, state: 'waiting' }] });
    await t.scheduler.wake();
    expect(t.states()).toEqual(['a:missed']);
    expect(t.deps.start).not.toHaveBeenCalled();
    expect(t.deps.hold).not.toHaveBeenCalled();
  });

  it('runs a missed schedule on the next launch when the person ticked "run when the app next opens"', async () => {
    const t = setup({ seed: [{ id: 'a', projectId: 'p1', methodId: 'm1', at: T0 - 3 * HOUR, runIfMissed: true, state: 'waiting' }] });
    await t.scheduler.wake();
    expect(t.states()).toEqual(['a:started']);
    expect(t.deps.start).toHaveBeenCalledTimes(1);
  });

  it('catches up once for one look in one project, however many of its runs were missed', async () => {
    const late = (id: string, hoursAgo: number, over: Partial<ScheduledRun> = {}): ScheduledRun =>
      ({ id, projectId: 'p1', methodId: 'm1', at: T0 - hoursAgo * HOUR, runIfMissed: true, state: 'waiting', ...over });
    const t = setup({ seed: [late('old', 48), late('newest', 2), late('middle', 24), late('other', 24, { projectId: 'p2' })] });
    const onOutcome = vi.fn();
    await createRunScheduler({ ...t.deps, onOutcome }).wake();
    expect(t.log.filter(line => line.startsWith('start:'))).toEqual(['start:newest', 'start:other']);
    expect(t.states()).toEqual(['old:missed', 'newest:started', 'middle:missed', 'other:started']);
    expect(onOutcome).toHaveBeenCalledTimes(2);
  });

  it('starts an entry once across two tabs, and neither calls the other\'s run interrupted', async () => {
    let finish!: () => void;
    const reading = new Promise<void>(resolve => { finish = resolve; });
    const t = setup({ seed: [{ id: 'a', projectId: 'p1', methodId: 'm1', at: T0, runIfMissed: false, state: 'waiting' }], result: async () => { await reading; return 'started'; } });
    let held = false;
    const exclusive = async (work: () => Promise<void>) => {
      if (held) return;
      held = true;
      try { await work(); } finally { held = false; }
    };
    const [one, two] = [createRunScheduler({ ...t.deps, exclusive }), createRunScheduler({ ...t.deps, exclusive })];
    const first = one.wake();
    await two.wake();
    expect(t.states()).toEqual(['a:starting']);
    finish();
    await first;
    await two.wake();
    expect(t.states()).toEqual(['a:started']);
    expect(t.deps.start).toHaveBeenCalledTimes(1);
  });

  it('does not start twice: concurrent wakes, and a second launch after a crash mid-start', async () => {
    let finish = () => undefined as void;
    const t = setup({ result: () => new Promise<ScheduledRunStartResult>((resolve) => { finish = () => resolve('started'); }) });
    t.scheduler.schedule(input(T0 + 1000));
    t.setClock(T0 + 2000);
    const first = t.scheduler.wake();
    await vi.waitFor(() => expect(t.deps.start).toHaveBeenCalledTimes(1));
    void t.scheduler.wake();
    void t.scheduler.wake();
    finish();
    await first;
    await t.scheduler.wake();
    expect(t.deps.start).toHaveBeenCalledTimes(1);
    // The app dies after `starting` was written: the next launch shows it, and never repeats it.
    const crashed = setup({ seed: [{ id: 'a', projectId: 'p1', methodId: 'm1', at: T0 - 1000, runIfMissed: true, state: 'starting' }] });
    await crashed.scheduler.wake();
    expect(crashed.states()).toEqual(['a:interrupted']);
    expect(crashed.deps.start).not.toHaveBeenCalled();
  });

  it('starts nothing it cannot first mark as starting, however often it looks at the clock', async () => {
    const t = setup({ seed: [1, 2].map(id => ({ id: `r${id}`, projectId: 'p1', methodId: 'm1', at: T0 - id * HOUR, runIfMissed: true, state: 'waiting' as const })) });
    let full = true;
    const storage = { getItem: t.storage.getItem, setItem: (key: string, value: string) => { if (full) throw new Error('full'); t.storage.setItem(key, value); } };
    const scheduler = createRunScheduler({ ...t.deps, storage });
    await scheduler.wake();
    await scheduler.wake();
    expect(t.deps.start).not.toHaveBeenCalled();
    full = false;
    await scheduler.wake();
    expect(t.states()).toEqual(['r1:started', 'r2:missed']);
    expect(t.deps.start).toHaveBeenCalledTimes(1);
  });

  it('writes `starting` before the run begins', async () => {
    const t = setup();
    let seen = null as string[] | null;
    vi.mocked(t.deps.start).mockImplementation(async () => { seen = t.states(); return 'started'; });
    t.scheduler.schedule(input(T0 + 1000));
    await t.advance(2000);
    expect(seen).toEqual(['r1:starting']);
  });

  it('gives the awake hold back on finish, on a busy refusal, on a failure and on a throw', async () => {
    for (const result of ['started', 'busy', 'failed'] as const) {
      const t = setup({ result });
      t.scheduler.schedule(input(T0 + 1000));
      await t.advance(2000);
      expect(t.log).toEqual(['hold', 'start:r1', 'release']);
      expect(t.states()).toEqual([result === 'started' ? 'r1:started' : 'r1:not-started']);
    }
    const t = setup();
    vi.mocked(t.deps.start).mockRejectedValue(new Error('boom'));
    t.scheduler.schedule(input(T0 + 1000));
    await t.advance(2000);
    expect(t.log).toEqual(['hold', 'release']);
    expect(t.states()).toEqual(['r1:not-started']);
  });

  it('drops a run the person withdrew while it was starting, and reports no outcome for it', async () => {
    const t = setup({ result: 'cancelled' });
    const onOutcome = vi.fn();
    const scheduler = createRunScheduler({ ...t.deps, onOutcome });
    scheduler.schedule(input(T0 + 1000));
    scheduler.schedule(input(T0 + HOUR));
    t.setClock(T0 + 2000);
    await scheduler.wake();
    expect(t.states()).toEqual(['r2:waiting']);
    expect(t.log).toEqual(['hold', 'start:r1', 'release']);
    expect(onOutcome).not.toHaveBeenCalled();
    await scheduler.wake();
    expect(t.deps.start).toHaveBeenCalledTimes(1);
  });

  it('still starts when the shell offers no hold, and when taking the hold fails', async () => {
    const none = setup({ noHold: true });
    none.scheduler.schedule(input(T0 + 1000));
    await none.advance(2000);
    expect(none.states()).toEqual(['r1:started']);
    const broken = setup();
    vi.mocked(broken.deps.hold).mockRejectedValue(new Error('no'));
    broken.scheduler.schedule(input(T0 + 1000));
    await broken.advance(2000);
    expect(broken.states()).toEqual(['r1:started']);
  });

  it('starts schedules one after another, earliest first, and keeps the rest waiting', async () => {
    const t = setup();
    t.scheduler.schedule(input(T0 + 2000));
    t.scheduler.schedule(input(T0 + 1000));
    await t.advance(3000);
    expect(t.log.filter(line => line.startsWith('start'))).toEqual(['start:r1', 'start:r2']);
  });

  it('cancels a waiting schedule and cannot cancel one that is starting', async () => {
    const t = setup();
    const entry = t.scheduler.schedule(input(T0 + HOUR))!;
    t.scheduler.cancel(entry.id);
    expect(t.scheduler.list()).toEqual([]);
    expect(t.timers.size).toBe(0);
    const running = setup({ seed: [{ id: 'a', projectId: 'p1', methodId: 'm1', at: T0, runIfMissed: false, state: 'starting' }] });
    running.scheduler.cancel('a');
    expect(running.states()).toEqual(['a:starting']);
  });

  it('stop clears the timer and the wake listener and starts nothing more', async () => {
    const t = setup();
    t.scheduler.schedule(input(T0 + 1000));
    t.scheduler.stop();
    expect(t.timers.size).toBe(0);
    expect(t.wakeListener()).toBeNull();
    await t.advance(5000);
    expect(t.deps.start).not.toHaveBeenCalled();
  });

  it('refuses a schedule storage cannot keep and a time that is not a time', () => {
    const t = setup();
    expect(t.scheduler.schedule({ projectId: 'p1', methodId: 'm1', at: Number.NaN, runIfMissed: false })).toBeNull();
    const full = createRunScheduler({ ...t.deps, storage: { getItem: () => null, setItem: () => { throw new Error('full'); } } });
    expect(full.schedule(input(T0 + HOUR))).toBeNull();
    const none = createRunScheduler({ ...t.deps, storage: null });
    expect(none.schedule(input(T0 + HOUR))).toBeNull();
  });

  it('keeps at most the limit, dropping the oldest finished entries before any waiting one', () => {
    const seed: ScheduledRun[] = Array.from({ length: RUN_SCHEDULE_MAX_ENTRIES }, (_, i) => ({ id: `old${i}`, projectId: 'p1', methodId: 'm1', at: T0, runIfMissed: false, state: i === 0 ? 'waiting' : 'started' }));
    const t = setup({ seed });
    t.scheduler.schedule(input(T0 + HOUR));
    const ids = t.scheduler.list().map(entry => entry.id);
    expect(ids).toHaveLength(RUN_SCHEDULE_MAX_ENTRIES);
    expect(ids).toContain('old0');
    expect(ids).not.toContain('old1');
    expect(ids).toContain('r1');
  });
});

describe('saved schedule records', () => {
  it('reads a record written in the stored shape, skips a damaged entry and survives garbage', () => {
    const good = { id: 'a', projectId: 'p', methodId: 'm', at: 5, runIfMissed: true, state: 'waiting' };
    const read = (raw: string | null) => readRunSchedule({ getItem: () => raw, setItem: () => undefined });
    expect(read(JSON.stringify([good, { id: 'b' }, 7, { ...good, state: 'bogus' }]))).toEqual([good]);
    expect(read('not json')).toEqual([]);
    expect(read(JSON.stringify({ not: 'a list' }))).toEqual([]);
    expect(read(null)).toEqual([]);
    expect(readRunSchedule(null)).toEqual([]);
  });

  it('keeps what a second window scheduled and what only a newer version can read', () => {
    const newer = '{"future":"only-a-newer-version"}';
    const here = setup();
    here.deps.storage!.setItem(RUN_SCHEDULE_STORAGE_KEY, `[${newer}]`);
    const there = createRunScheduler({ ...here.deps, newId: () => 'other-window' });
    const input = (methodId: string) => ({ projectId: 'shop', methodId, at: T0 + HOUR, runIfMissed: false });
    for (const [window, look] of [[here.scheduler, 'a'], [there, 'b'], [here.scheduler, 'c']] as const) expect(window.schedule(input(look))).not.toBeNull();
    expect(readRunSchedule(here.deps.storage).map(run => run.methodId)).toEqual(['a', 'b', 'c']);
    expect(here.deps.storage!.getItem(RUN_SCHEDULE_STORAGE_KEY)).toContain(newer);

    // A whole value in a form of its own is not written over, and the person is told that nothing was saved.
    here.deps.storage!.setItem(RUN_SCHEDULE_STORAGE_KEY, '{"version":2}');
    expect(here.scheduler.schedule(input('d'))).toBeNull();
    expect(here.deps.storage!.getItem(RUN_SCHEDULE_STORAGE_KEY)).toBe('{"version":2}');
  });
});

describe('local time', () => {
  it('turns a datetime-local value into the instant on this machine\'s wall clock, never a day that does not exist', () => {
    expect(parseLocalDateTime('2026-12-12T02:30')).toBe(new Date(2026, 11, 12, 2, 30).getTime());
    expect(parseLocalDateTime('2026-02-30T02:30')).toBeNull();
    expect(parseLocalDateTime('tomorrow')).toBeNull();
    expect(parseLocalDateTime('')).toBeNull();
  });

  it('fires by the clock at each wake, so a clock moved forward by an hour (DST) starts the run an hour of real time early, once', async () => {
    const t = setup();
    t.scheduler.schedule(input(T0 + 2 * HOUR));
    await t.advance(HOUR);
    expect(t.deps.start).not.toHaveBeenCalled();
    await t.advance(HOUR); // wall clock reads the scheduled time
    await t.advance(HOUR);
    expect(t.deps.start).toHaveBeenCalledTimes(1);
  });
});

describe('who can schedule a run', () => {
  it('only the schedule dialog and its start module import the schedule module (no automation, Ask or MCP path)', () => {
    const root = join(process.cwd(), 'src');
    const importers: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) { walk(full); continue; }
        if (!/\.(ts|tsx)$/u.test(name) || /\.test\.tsx?$/u.test(name)) continue;
        const source = readFileSync(full, 'utf8');
        const valueImport = /^import\s+(?!type\s)[^;]*?from\s+['"][^'"]*schedule\/runSchedule['"]|import\(\s*['"][^'"]*schedule\/runSchedule['"]/mu;
        if (valueImport.test(source)) importers.push(relative(root, full));
      }
    };
    walk(root);
    expect(importers.sort()).toEqual(['ui/projects/ScheduleRunDialog.tsx', 'ui/projects/scheduledRunStart.ts']);
  });

  it('the dialog renders nothing without the shell\'s background section (every browser)', async () => {
    const [{ createElement }, { renderToStaticMarkup }, { ScheduleRunDialog }, { getPlatformHost }] = await Promise.all([
      import('react'), import('react-dom/server'), import('@/ui/projects/ScheduleRunDialog'), import('@/lib/platform/host/platformHost'),
    ]);
    expect(getPlatformHost().background).toBeNull();
    const project = { id: 'p1', name: 'P', documents: [] } as unknown as Parameters<typeof ScheduleRunDialog>[0]['project'];
    expect(renderToStaticMarkup(createElement(ScheduleRunDialog, { project }))).toBe('');
  });
});

describe('cancel while another scheduled run is starting', () => {
  it('a run the person cancelled is never started', async () => {
    let releaseFirst!: () => void;
    const started: string[] = [];
    const first = new Promise<void>(resolve => { releaseFirst = resolve; });
    const seed: ScheduledRun[] = [
      { id: 'r1', projectId: 'p1', methodId: 'm1', at: T0, runIfMissed: false, state: 'waiting' },
      { id: 'r2', projectId: 'p2', methodId: 'm1', at: T0, runIfMissed: false, state: 'waiting' },
    ];
    const { scheduler, deps, states } = setup({ seed, startsAt: T0 + 60_000 });
    (deps.start as ReturnType<typeof vi.fn>).mockImplementation(async (entry: ScheduledRun) => {
      started.push(entry.id);
      if (entry.id === 'r1') await first;
      return 'started';
    });
    const pending = scheduler.wake();
    await new Promise(resolve => setTimeout(resolve, 0));
    scheduler.cancel('r2');
    expect(states()).toEqual(['r1:starting']);
    releaseFirst();
    await pending;
    expect(started).toEqual(['r1']);
    expect(states()).toEqual(['r1:started']);
  });
});
