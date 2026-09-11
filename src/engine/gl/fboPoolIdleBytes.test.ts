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
