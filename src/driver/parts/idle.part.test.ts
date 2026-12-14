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
  it.each(['jobs', 'photoPrep', 'thumbnails'] as const)('does not resolve while %s is pending, then resolves within one poll after it clears', async (key) => {
    const world = fakeWorld();
    world.counts[key] = 3;
    const api = createIdleApi(world.sources);
    const result = track(api.idle());
    await world.advance(5_000);
    expect(result.settled).toBe(false);
    world.counts[key] = 0;
    await world.advance(IDLE_POLL_MS);
    expect(result.settled).toBe(true);
    expect(result.error).toBeUndefined();
    expect(result.value?.snapshot[key]).toBe(0);
    expect(result.value?.elapsedMs).toBe(5_000 + IDLE_POLL_MS);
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

  it('resolves at once when nothing is pending', async () => {
    const world = fakeWorld();
    const result = track(createIdleApi(world.sources).idle());
    await world.advance(0);
    expect(result.value?.elapsedMs).toBe(0);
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
    await world.advance(0);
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
    await world.advance(IDLE_POLL_MS);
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
      await vi.advanceTimersByTimeAsync(IDLE_POLL_MS);
      expect(result.settled).toBe(true);
      expect(result.error).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });
});
