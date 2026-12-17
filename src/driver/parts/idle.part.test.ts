// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const app = vi.hoisted(() => ({
  photoPrep: vi.fn(() => 0),
  thumbnails: vi.fn(() => 0),
  jobs: [] as { status: string }[],
}));
vi.mock('@/lib/library/projectPhotoPrepScheduler', () => ({ pendingProjectPhotoPrepCount: app.photoPrep }));
vi.mock('@/lib/library/projectGridThumbnails', () => ({ pendingGridThumbnailCount: app.thumbnails }));
vi.mock('@/state/automationJobsStore', () => ({ useAutomationJobsStore: { getState: () => ({ jobs: app.jobs }) } }));

import type { DriverContext, DriverBuild, ModelState } from '@/driver/driverApi';
import idlePart, { createIdleApi, DEFAULT_QUIET_MS, IDLE_POLL_MS, type IdleSources } from './idle.part';
import type { DrawCounter } from './draws';

/** A fake clock the idle loop reads and waits on. */
function fakeWorld() {
  let now = 0;
  let waits: { at: number; resolve: () => void }[] = [];
  const counts = { jobs: 0, photoPrep: 0, thumbnails: 0, toasts: 0 };
  const draws: number[] = [];
  const modelStates: Record<string, ModelState> = { objectFinder: 'unknown', subjectCutout: 'unknown', catalogueLook: 'unknown' };
  const drawCounter: DrawCounter = {
    read: () => ({ count: draws.length, lastAt: draws.at(-1) ?? null }),
    recent: (windowMs, at) => draws.filter((t) => at - t < windowMs).length,
  };
  const sources: IdleSources = {
    jobs: () => counts.jobs,
    photoPrep: () => counts.photoPrep,
    thumbnails: () => counts.thumbnails,
    toasts: () => counts.toasts,
    draws: drawCounter,
    models: () => ({ ...modelStates }),
    now: () => now,
    wait: (ms) => new Promise<void>((resolve) => { waits.push({ at: now + ms, resolve }); }),
  };
  /** Moves the clock and wakes every wait that is due, one poll at a time. */
  const advance = async (ms: number) => {
    const end = now + ms;
    for (;;) {
      await Promise.resolve();
      await Promise.resolve();
      const due = waits.filter((w) => w.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      now = Math.max(now, due.at);
      waits = waits.filter((w) => w !== due);
      due.resolve();
    }
    now = end;
    for (let i = 0; i < 4; i += 1) await Promise.resolve();
  };
  return { sources, counts, draws, modelStates, advance, draw: () => draws.push(now), now: () => now };
}

function track<T>(promise: Promise<T>) {
  const state = { settled: false, value: undefined as T | undefined, error: undefined as Error | undefined };
  promise.then((value) => { state.settled = true; state.value = value; }, (error: Error) => { state.settled = true; state.error = error; });
  return state;
}

describe('driver idle', () => {
  it.each(['jobs', 'photoPrep', 'thumbnails'] as const)('does not resolve while %s is pending, then resolves once it has been clear for quietMs', async (key) => {
    const world = fakeWorld();
    world.counts[key] = 3;
    const api = createIdleApi(world.sources);
    const result = track(api.idle());
    await world.advance(5_000);
    expect(result.settled).toBe(false);
    world.counts[key] = 0;
    await world.advance(DEFAULT_QUIET_MS - IDLE_POLL_MS);
    expect(result.settled).toBe(false);
    await world.advance(IDLE_POLL_MS);
    expect(result.settled).toBe(true);
    expect(result.error).toBeUndefined();
    expect(result.value?.snapshot[key]).toBe(0);
    expect(result.value?.elapsedMs).toBe(5_000 + DEFAULT_QUIET_MS);
  });

  it('waits until no workspace draw has happened for quietMs', async () => {
    const world = fakeWorld();
    const api = createIdleApi(world.sources);
    world.draw();
    const result = track(api.idle({ quietMs: 500 }));
    await world.advance(300);
    world.draw();
    await world.advance(450);
    expect(result.settled).toBe(false);
    await world.advance(50);
    expect(result.settled).toBe(true);
    expect(result.value?.snapshot.draws).toEqual({ count: 2, lastAt: 300 });
  });

  it('with nothing pending, still watches for quietMs from the call before resolving', async () => {
    const world = fakeWorld();
    const result = track(createIdleApi(world.sources).idle());
    await world.advance(DEFAULT_QUIET_MS - IDLE_POLL_MS);
    expect(result.settled).toBe(false);
    await world.advance(IDLE_POLL_MS);
    expect(result.value?.elapsedMs).toBe(DEFAULT_QUIET_MS);
  });

  it('refuses a non-finite or negative timeout or quiet window instead of polling forever', async () => {
    const api = createIdleApi(fakeWorld().sources);
    await expect(api.idle({ timeoutMs: Number.NaN })).rejects.toThrow(/timeoutMs must be a finite number/);
    await expect(api.idle({ timeoutMs: Number.POSITIVE_INFINITY })).rejects.toThrow(/timeoutMs/);
    await expect(api.idle({ timeoutMs: 0 })).rejects.toThrow(/timeoutMs/);
    await expect(api.idle({ quietMs: -1 })).rejects.toThrow(/quietMs/);
  });

  it('times out with the quiet shortfall when nothing is pending but quietMs outlasts the timeout', async () => {
    const world = fakeWorld();
    const result = track(createIdleApi(world.sources).idle({ quietMs: 1_000, timeoutMs: 200 }));
    await world.advance(300);
    expect(result.error?.message).toBe('Driver idle() timed out after 200 ms: quiet for only 200 of 1000 ms.');
  });

  it('rejects on timeout and names what is still pending', async () => {
    const world = fakeWorld();
    world.counts.photoPrep = 3;
    world.counts.jobs = 1;
    const api = createIdleApi(world.sources);
    const result = track(api.idle({ timeoutMs: 2_000 }));
    // A steady stream of workspace draws, 12 inside the last quiet window when the timeout lands.
    for (let t = 0; t < 2_000; t += 40) {
      world.draw();
      await world.advance(40);
    }
    await world.advance(IDLE_POLL_MS);
    expect(result.error?.message).toMatch(/^Driver idle\(\) timed out after 2000 ms: jobs 1, photoPrep 3, draws \d+ in last 500 ms\.$/);
    expect(result.error?.message).toContain('draws 12 in last 500 ms');
  });

  it('reports toasts without waiting for them', async () => {
    const world = fakeWorld();
    world.counts.toasts = 2;
    const result = track(createIdleApi(world.sources).idle());
    await world.advance(DEFAULT_QUIET_MS);
    expect(result.value?.snapshot.toasts).toBe(2);
  });

  it('waits out a listed model download, ignores unlisted ones, and refuses an unknown model name', async () => {
    const world = fakeWorld();
    world.modelStates.objectFinder = 'downloading';
    const api = createIdleApi(world.sources);
    const unlisted = track(api.idle());
    const listed = track(api.idle({ models: ['objectFinder'] }));
    await world.advance(1_000);
    expect(unlisted.settled).toBe(true);
    expect(listed.settled).toBe(false);
    world.modelStates.objectFinder = 'ready';
    await world.advance(DEFAULT_QUIET_MS);
    expect(listed.settled).toBe(true);
    await expect(api.idle({ models: ['nope'] })).rejects.toThrow(/unknown model nope/);
  });

  it('defaults quietMs to 500', () => {
    expect(DEFAULT_QUIET_MS).toBe(500);
  });
});

describe('the installed idle part', () => {
  beforeEach(() => {
    app.photoPrep.mockReturnValue(0);
    app.thumbnails.mockReturnValue(0);
    app.jobs = [];
  });
  afterEach(() => { document.body.innerHTML = ''; });

  const install = () => {
    const ctx: DriverContext = { window, document, build: { mode: 'dev', agentic: false, sha: null } satisfies DriverBuild };
    return idlePart.install(ctx);
  };

  it('reads the app counters, running and queued jobs, and the toast stack', () => {
    app.photoPrep.mockReturnValue(4);
    app.thumbnails.mockReturnValue(2);
    app.jobs = [{ status: 'running' }, { status: 'queued' }, { status: 'paused' }, { status: 'succeeded' }];
    document.body.innerHTML = '<div data-canvas-toast-stack="true"><div></div><div></div><div></div></div>';
    const snapshot = install().pending!();
    expect(snapshot).toMatchObject({ jobs: 2, photoPrep: 4, thumbnails: 2, toasts: 3, lazySurfaces: 0, draws: { count: 0, lastAt: null } });
    expect(Object.keys(snapshot.models).sort()).toEqual(['catalogueLook', 'objectFinder', 'subjectCutout']);
  });

  it('idle() on the real wiring waits for photo preparation', async () => {
    vi.useFakeTimers();
    try {
      app.photoPrep.mockReturnValue(1);
      const result = track(install().idle!({ timeoutMs: 10_000 }));
      await vi.advanceTimersByTimeAsync(2_000);
      expect(result.settled).toBe(false);
      app.photoPrep.mockReturnValue(0);
      await vi.advanceTimersByTimeAsync(DEFAULT_QUIET_MS - 2 * IDLE_POLL_MS);
      expect(result.settled).toBe(false);
      await vi.advanceTimersByTimeAsync(2 * IDLE_POLL_MS);
      expect(result.settled).toBe(true);
      expect(result.error).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });
});

// Review round 1 probes (kept verbatim in shape): each failed on 0df3f6c432d6.
function probeWorld() {
  let now = 0;
  const timers: { at: number; fn: () => void }[] = [];
  const draws: number[] = [];
  const counts = { photoPrep: 0 };
  const sources: IdleSources = {
    jobs: () => 0, photoPrep: () => counts.photoPrep, thumbnails: () => 0, toasts: () => 0,
    draws: { read: () => ({ count: draws.length, lastAt: draws.at(-1) ?? null }), recent: (w, at) => draws.filter((t) => at - t < w).length },
    models: () => ({}), now: () => now,
    wait: (ms) => new Promise<void>((r) => { timers.push({ at: now + ms, fn: r }); }),
  };
  const later = (ms: number, fn: () => void) => timers.push({ at: now + ms, fn });
  const run = async (ms: number) => {
    const end = now + ms;
    for (;;) {
      for (let i = 0; i < 4; i += 1) await Promise.resolve();
      timers.sort((a, b) => a.at - b.at);
      const t = timers[0];
      if (!t || t.at > end) break;
      timers.shift(); now = t.at; t.fn();
    }
    now = end;
  };
  return { sources, draws, counts, later, run, now: () => now };
}

describe('review round 1: idle() must not resolve before the app has been quiet for quietMs', () => {
  it('does not resolve before the repaint an action scheduled for the next frame', async () => {
    const w = probeWorld();
    // The action (e.g. a filter apply) schedules its workspace repaint for the next animation frame (~16 ms).
    w.later(16, () => w.draws.push(w.now()));
    let settledAt: number | null = null;
    void createIdleApi(w.sources).idle({ quietMs: 500 }).then(() => { settledAt = w.now(); });
    await w.run(2_000);
    expect(w.draws.length).toBe(1);
    // Idle must be after the draw (16) plus quietMs (500).
    expect(settledAt).not.toBeNull();
    expect(settledAt!).toBeGreaterThanOrEqual(516);
  });

  it('does not resolve in a handoff gap shorter than quietMs between two pieces of photo prep', async () => {
    const w = probeWorld();
    // Prep starts 10 ms after idle() is called (an effect, a lazy chunk, an IntersectionObserver tick).
    w.later(10, () => { w.counts.photoPrep = 3; });
    w.later(1_000, () => { w.counts.photoPrep = 0; });
    let settledAt: number | null = null;
    void createIdleApi(w.sources).idle({ quietMs: 500 }).then(() => { settledAt = w.now(); });
    await w.run(3_000);
    expect(settledAt!).toBeGreaterThanOrEqual(1_000);
  });

  it('a NaN timeout still times out', async () => {
    const w = probeWorld();
    w.counts.photoPrep = 1;
    let error: unknown = null;
    void createIdleApi(w.sources).idle({ timeoutMs: Number.NaN }).catch((e: unknown) => { error = e; });
    await w.run(120_000 + IDLE_POLL_MS);
    expect(error).not.toBeNull();
  });
});
