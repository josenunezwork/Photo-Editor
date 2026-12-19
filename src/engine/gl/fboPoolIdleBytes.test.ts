/**
 * The idle pool's byte bound.
 *
 * `MAX_IDLE_FRAMEBUFFERS` counts framebuffers, so it cannot distinguish a
 * 64x64 idle target from a 4096x3072 RGBA16F one (96 MiB). Measured against
 * the real `Compositor` on a real WebGL2 context, one 4096x3072 document
 * leaves ten document-sized targets idle — 960 MiB — and every further
 * document size adds up to ten more that will never be asked for again, up to
 * the 32-framebuffer count bound. These cover the byte bound that evicts those
 * stale bytes and, just as importantly, the reuse window that stops it from
 * evicting the set a live document re-acquires on every frame.
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const created: FakeFramebuffer[] = [];
  class FakeFramebuffer {
    readonly texture: { width: number; height: number };
    readonly destroy = vi.fn();

    constructor(width: number, height: number) {
      this.texture = { width, height };
    }

    static create = vi.fn((_gl: WebGL2RenderingContext, options: { width: number; height: number }) => {
      const framebuffer = new FakeFramebuffer(options.width, options.height);
      created.push(framebuffer);
      return framebuffer;
    });
  }
  return { created, FakeFramebuffer };
});

vi.mock('./framebuffer', () => ({ Framebuffer: mocks.FakeFramebuffer }));

import { FboPool } from './fboPool';

const gl = { CLAMP_TO_EDGE: 0x812f, NEAREST: 0x2600, UNSIGNED_BYTE: 0x1401 } as unknown as WebGL2RenderingContext;
/** HALF_FLOAT: the float-renderable path the compositor prefers, 8 bytes per pixel. */
const formats = { internalFormat: 0x881a, format: 0x1908, type: 0x140b };

const MAX_IDLE_BYTES = 256 * 1024 * 1024;
const MIN_IDLE_ACQUISITION_AGE = 128;
/** 4096x3072 RGBA16F = 96 MiB; four of them are 384 MiB, over the byte bound. */
const BIG = { width: 4096, height: 3072 };
const BIG_BYTES = BIG.width * BIG.height * 8;

/** Leases `count` framebuffers of one size at once, then returns them all. */
function leaseTogether(pool: FboPool, count: number, size = BIG) {
  const leased = Array.from({ length: count }, () => pool.acquire(size.width, size.height));
  for (const framebuffer of leased) pool.release(framebuffer);
}

/** Advances the pool's acquisition clock the way further rendering would. */
function age(pool: FboPool, acquisitions: number) {
  for (let index = 0; index < acquisitions; index += 1) {
    pool.release(pool.acquire(8, 8));
  }
}

const destroyCalls = (index: number) => mocks.created[index]?.destroy.mock.calls.length ?? -1;

describe('FboPool idle byte bound', () => {
  it('keeps an over-budget idle set that the current document is still reusing', () => {
    mocks.created.length = 0;
    const pool = new FboPool(gl, formats);
    leaseTogether(pool, 4);

    expect(pool.allocationStats().idleBytes).toBe(4 * BIG_BYTES);
    expect(4 * BIG_BYTES).toBeGreaterThan(MAX_IDLE_BYTES);
    expect([0, 1, 2, 3].map(destroyCalls)).toEqual([0, 0, 0, 0]);

    // Re-acquiring the whole set, as the next frame does, must not create one.
    const reacquired = [0, 1, 2, 3].map(() => pool.acquire(BIG.width, BIG.height));
    expect(new Set(reacquired).size).toBe(4);
    expect(mocks.created).toHaveLength(4);
  });

  it('evicts the oldest idle bytes once they fall outside the reuse window', () => {
    mocks.created.length = 0;
    const pool = new FboPool(gl, formats);
    leaseTogether(pool, 4);

    age(pool, MIN_IDLE_ACQUISITION_AGE);

    const stats = pool.allocationStats();
    expect(stats.idleBytes).toBeLessThanOrEqual(MAX_IDLE_BYTES);
    // 384 MiB -> evict to 192 MiB: exactly the two least recently used, and
    // the 8x8 framebuffer that did the ageing is still there.
    expect([0, 1, 2, 3].map(destroyCalls)).toEqual([1, 1, 0, 0]);
    expect(stats.idleBytes).toBe(2 * BIG_BYTES + 8 * 8 * 8);
    expect(stats.idle).toBe(3);
  });

  it('refreshes the reuse window on every use, so a reused framebuffer is never charged', () => {
    mocks.created.length = 0;
    const pool = new FboPool(gl, formats);
    leaseTogether(pool, 4);

    // The same four are re-acquired throughout, exactly as a steady frame does.
    for (let frame = 0; frame < 40; frame += 1) leaseTogether(pool, 4);

    expect(mocks.created).toHaveLength(4);
    expect([0, 1, 2, 3].map(destroyCalls)).toEqual([0, 0, 0, 0]);
    expect(pool.allocationStats().idleBytes).toBe(4 * BIG_BYTES);
  });

  it('leaves a small idle set alone however old it gets', () => {
    mocks.created.length = 0;
    const pool = new FboPool(gl, formats);
    // 31 idle targets in distinct size buckets, plus the one the ageing loop
    // adds: the count bound's full allowance of 32, and about 16 MiB in total.
    const leased = Array.from({ length: 31 }, (_, index) => pool.acquire(256 + index, 256));
    for (const framebuffer of leased) pool.release(framebuffer);

    age(pool, MIN_IDLE_ACQUISITION_AGE * 2);

    expect(mocks.created.slice(0, 31).every((framebuffer) => framebuffer.destroy.mock.calls.length === 0)).toBe(true);
    expect(pool.allocationStats().idle).toBe(32);
  });

  it('still bounds the idle set by count when every framebuffer is small', () => {
    mocks.created.length = 0;
    const pool = new FboPool(gl, formats);
    const leased = Array.from({ length: 33 }, (_, index) => pool.acquire(index + 1, 1));
    for (const framebuffer of leased) pool.release(framebuffer);

    expect(pool.allocationStats().idle).toBe(32);
    expect(destroyCalls(0)).toBe(1);
  });
});

/**
 * The idle set's retirement deadline.
 *
 * `MIN_IDLE_ACQUISITION_AGE` is counted in acquisitions, so it can only expire
 * while something is still compositing. Close every document and sit in the
 * Project Hub — which `CanvasView` renders, so the compositor stays alive — and
 * the clock freezes with the window still open: the whole idle set of a
 * document that no longer exists is retained until the compositor is disposed.
 * `retireIdle` is the other half, measured in wall-clock time, and these cover
 * both directions — it charges the byte bound once work has stopped, and it
 * never charges a set that work is still reusing.
 */
describe('FboPool idle retirement deadline', () => {
  const RETIREMENT_MS = 15_000;

  it('retires an over-budget idle set once work has stopped', () => {
    mocks.created.length = 0;
    const pool = new FboPool(gl, formats);
    leaseTogether(pool, 4);

    // 384 MiB, inside the reuse window, and no future acquisition will advance
    // that window: exactly the state a closed document leaves behind.
    expect(pool.allocationStats().idleBytes).toBe(4 * BIG_BYTES);

    pool.retireIdle(0);
    pool.retireIdle(RETIREMENT_MS);

    const stats = pool.allocationStats();
    expect(stats.idleBytes).toBeLessThanOrEqual(MAX_IDLE_BYTES);
    expect(stats.idleBytes).toBe(2 * BIG_BYTES);
    expect([0, 1, 2, 3].map(destroyCalls)).toEqual([1, 1, 0, 0]);
  });

  it('waits out the whole deadline before retiring anything', () => {
    mocks.created.length = 0;
    const pool = new FboPool(gl, formats);
    leaseTogether(pool, 4);

    pool.retireIdle(1_000);
    pool.retireIdle(1_000 + RETIREMENT_MS - 1);
    expect([0, 1, 2, 3].map(destroyCalls)).toEqual([0, 0, 0, 0]);

    pool.retireIdle(1_000 + RETIREMENT_MS);
    expect([0, 1, 2, 3].map(destroyCalls)).toEqual([1, 1, 0, 0]);
  });

  it('never retires while a lease is outstanding, and restarts the deadline when it unwinds', () => {
    mocks.created.length = 0;
    const pool = new FboPool(gl, formats);
    leaseTogether(pool, 4);
    // A frame in flight holds document-sized targets — a clipping run alone
    // holds three — and re-acquires the rest immediately.
    const held = pool.acquire(BIG.width, BIG.height);
    expect(pool.allocationStats().idleBytes).toBe(3 * BIG_BYTES);
    expect(3 * BIG_BYTES).toBeGreaterThan(MAX_IDLE_BYTES);

    pool.retireIdle(0);
    pool.retireIdle(10 * RETIREMENT_MS);
    expect([0, 1, 2, 3].map(destroyCalls)).toEqual([0, 0, 0, 0]);

    // Unwinding the lease must not hand the next tick an already-expired
    // deadline: the quiet spell is measured from the end of the work.
    pool.release(held);
    pool.retireIdle(10 * RETIREMENT_MS + 1);
    expect([0, 1, 2, 3].map(destroyCalls)).toEqual([0, 0, 0, 0]);
    expect(pool.allocationStats().idleBytes).toBe(4 * BIG_BYTES);
  });

  it('keeps a working set that is still being reused, however long the session runs', () => {
    mocks.created.length = 0;
    const pool = new FboPool(gl, formats);

    // A minute of frames — four deadlines' worth of wall clock — each one
    // re-acquiring the whole set, exactly as a live document does. Elapsed time
    // must not evict a set that work is still touching: re-creating one of
    // these measured 0.63 ms, and a frame needs all of them.
    for (let frame = 0; frame < 60; frame += 1) {
      leaseTogether(pool, 4);
      pool.retireIdle(frame * 1_000);
    }

    expect(mocks.created).toHaveLength(4);
    expect([0, 1, 2, 3].map(destroyCalls)).toEqual([0, 0, 0, 0]);
    expect(pool.allocationStats().idleBytes).toBe(4 * BIG_BYTES);
  });

  it('re-arms when work resumes, so one quiet spell cannot retire the next set', () => {
    mocks.created.length = 0;
    const pool = new FboPool(gl, formats);
    leaseTogether(pool, 4);
    pool.retireIdle(0);
    pool.retireIdle(RETIREMENT_MS);
    expect([0, 1, 2, 3].map(destroyCalls)).toEqual([1, 1, 0, 0]);

    // The two survivors plus two fresh targets: over budget again, but acquired
    // one tick ago, so the very next retirement pass must decline it.
    leaseTogether(pool, 4);
    expect(mocks.created).toHaveLength(6);
    pool.retireIdle(RETIREMENT_MS + 1);
    expect(mocks.created.map((framebuffer) => framebuffer.destroy.mock.calls.length)).toEqual([1, 1, 0, 0, 0, 0]);
    expect(pool.allocationStats().idleBytes).toBe(4 * BIG_BYTES);
  });

  it('is inert after dispose', () => {
    mocks.created.length = 0;
    const pool = new FboPool(gl, formats);
    leaseTogether(pool, 4);
    pool.dispose();

    expect(() => pool.retireIdle(10 * RETIREMENT_MS)).not.toThrow();
    expect([0, 1, 2, 3].map(destroyCalls)).toEqual([1, 1, 1, 1]);
  });

  it('exposes the retirement window and reports when a follow-up timer is needed', () => {
    mocks.created.length = 0;
    const pool = new FboPool(gl, formats);
    expect(FboPool.IDLE_RETIREMENT_MS).toBe(RETIREMENT_MS);
    expect(pool.idleRetirementMs).toBe(RETIREMENT_MS);
    expect(pool.nextIdleRetirementDelayMs(0)).toBeNull();

    // Within byte budget -> no follow-up timer needed.
    leaseTogether(pool, 2);
    expect(pool.nextIdleRetirementDelayMs(0)).toBeNull();

    // Over byte budget -> armed window reports exact remaining time until eviction.
    leaseTogether(pool, 4);
    expect(pool.nextIdleRetirementDelayMs(1_000)).toBe(RETIREMENT_MS);
    pool.retireIdle(1_000);
    expect(pool.nextIdleRetirementDelayMs(6_000)).toBe(RETIREMENT_MS - 5_000);

    // An out-of-band acquisition resets the window to a full deadline.
    leaseTogether(pool, 1, { width: 8, height: 8 });
    expect(pool.nextIdleRetirementDelayMs(6_000)).toBe(RETIREMENT_MS);

    // Holding a lease defers retirement until the lease unwinds.
    const held = pool.acquire(8, 8);
    expect(pool.nextIdleRetirementDelayMs(6_000)).toBe(RETIREMENT_MS);
    pool.release(held);

    // Once retireIdle evicts back within MAX_IDLE_BYTES, no further timer is needed.
    pool.retireIdle(10_000);
    pool.retireIdle(10_000 + RETIREMENT_MS);
    expect(pool.nextIdleRetirementDelayMs(10_000 + RETIREMENT_MS)).toBeNull();

    pool.dispose();
    expect(pool.nextIdleRetirementDelayMs(10_000 + RETIREMENT_MS)).toBeNull();
  });
});

/**
 * The deadline only fires if something calls it, and `fboPool.ts` cannot call
 * itself: its acquisition clock is precisely what has stopped. `CanvasView`
 * arms a single cancellable idle timer after each composite render instead of
 * polling `retireIdle` on every animation frame, so the drive is part of this
 * contract. It is guarded as source structure because the render effect lives
 * inside a 10k-line component — the same reason
 * `CanvasView.layerThumbnailRetention.contract.test.ts` guards its neighbour
 * that way.
 */
describe('FboPool idle retirement drive', () => {
  const canvasView = readFileSync(new URL('../../ui/canvas/CanvasView.tsx', import.meta.url), 'utf8');

  it('arms a cancellable idle timer after compositing instead of polling on every rAF', () => {
    const start = canvasView.indexOf('const runIdleRetirement = (compositor: Compositor, retireNowMs: number): boolean => {');
    expect(start, 'the idle retirement helper must exist inside the render effect').toBeGreaterThanOrEqual(0);
    const end = canvasView.indexOf('controller.dispose();', start);
    expect(end, 'the render effect must dispose its idle controller on unmount').toBeGreaterThan(start);

    const loop = canvasView.slice(start, end);
    expect(loop).not.toContain('frame = window.requestAnimationFrame(render);');
    expect(loop).toContain('controller.armIdleRetirement(');
    expect(loop).toContain('compositorRef.current === compositor && !renderHaltedRef.current && !compositor.isContextLost() && !retirementFailed');
    expect(loop).toContain('compositor.pool.retireIdle(retireNowMs);');
    expect(loop).toContain('cancelIdleRetirementRef.current = () => controller.cancelIdleRetirement();');
  });

  it('cannot take the render loop down with it', () => {
    // `Texture.destroy()` throws on an exhausted storage-mutation generation;
    // an uncaught escape from retirement must never disrupt canvas rendering.
    const start = canvasView.indexOf('const runIdleRetirement = (compositor: Compositor, retireNowMs: number): boolean => {');
    const end = canvasView.indexOf('const canWake =', start);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);

    const helper = canvasView.slice(start, end);
    const attempt = /try\s*\{\s*compositor\.pool\.retireIdle\(retireNowMs\);\s*return true;\s*\}\s*catch(?:\s*\([^)]*\))?\s*\{([^}]*)\}/u.exec(helper);
    expect(attempt, 'the retirement call must be wrapped where it is made').not.toBeNull();
    // Latched off rather than retried: a throwing trim does not re-stamp its
    // deadline, so an unlatched branch would raise again on subsequent timers.
    expect(attempt?.[1]).toContain('retirementFailed = true;');
  });
});
