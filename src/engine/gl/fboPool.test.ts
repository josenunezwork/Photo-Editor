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

const gl = {
  CLAMP_TO_EDGE: 0x812f,
  NEAREST: 0x2600,
} as unknown as WebGL2RenderingContext;

const formats = { internalFormat: 1, format: 2, type: 3 };

describe('FboPool ownership', () => {
  it('counts acquired and idle allocations once, without double-counting a reused framebuffer', () => {
    const pool = new FboPool(gl, formats), first = pool.acquire(4, 5), second = pool.acquire(2, 3);
    expect(pool.allocationStats()).toEqual({ acquired: 2, idle: 0, acquiredBytes: 208, idleBytes: 0, estimatedTextureBytes: 208 });
    pool.release(first); expect(pool.allocationStats().idleBytes).toBe(160); expect(pool.acquire(4, 5)).toBe(first);
    expect(pool.allocationStats().estimatedTextureBytes).toBe(208); pool.release(first); pool.release(second); pool.dispose();
    expect(pool.allocationStats().estimatedTextureBytes).toBe(0);
  });

  it('rejects double-release and keeps a released framebuffer reusable', () => {
    const pool = new FboPool(gl, formats);
    const framebuffer = pool.acquire(4, 5);
    pool.release(framebuffer);
    expect(() => pool.release(framebuffer)).toThrow(/not currently acquired/);
    expect(pool.acquire(4, 5)).toBe(framebuffer);
  });

  it('prunes a bounded bucket and does not double-delete during dispose', () => {
    mocks.created.length = 0;
    const pool = new FboPool(gl, formats);
    const leased = Array.from({ length: 11 }, () => pool.acquire(8, 8));
    for (const framebuffer of leased) pool.release(framebuffer);

    expect(mocks.created[10]?.destroy).toHaveBeenCalledTimes(1);
    pool.dispose();
    expect(mocks.created.slice(0, 10).every((framebuffer) => framebuffer.destroy.mock.calls.length === 1)).toBe(true);
    expect(mocks.created[10]?.destroy).toHaveBeenCalledTimes(1);
  });

  it('evicts the oldest idle allocations across distinct size buckets', () => {
    mocks.created.length = 0;
    const pool = new FboPool(gl, formats);
    const leased = Array.from({ length: 33 }, (_, index) => pool.acquire(index + 1, 1));
    for (const framebuffer of leased) pool.release(framebuffer);

    expect(mocks.created[0]?.destroy).toHaveBeenCalledTimes(1);
    expect(mocks.created.slice(1).every((framebuffer) => framebuffer.destroy.mock.calls.length === 0)).toBe(true);
    pool.dispose();
    expect(mocks.created[0]?.destroy).toHaveBeenCalledTimes(1);
    expect(mocks.created.slice(1).every((framebuffer) => framebuffer.destroy.mock.calls.length === 1)).toBe(true);
  });

  it('destroys an outstanding lease released after disposal', () => {
    mocks.created.length = 0;
    const pool = new FboPool(gl, formats);
    const leased = pool.acquire(3, 3);
    pool.dispose();
    expect(mocks.created[0]?.destroy).toHaveBeenCalledTimes(1);
    pool.release(leased);

    expect(mocks.created[0]?.destroy).toHaveBeenCalledTimes(1);
    expect(() => pool.acquire(3, 3)).toThrow(/disposed pool/);
  });

  it('tears down idle and leased framebuffers together exactly once', () => {
    mocks.created.length = 0;
    const pool = new FboPool(gl, formats);
    const idle = pool.acquire(4, 4);
    const leased = pool.acquire(5, 5);
    pool.release(idle);
    pool.dispose();
    pool.release(leased);

    expect(mocks.created[0]?.destroy).toHaveBeenCalledTimes(1);
    expect(mocks.created[1]?.destroy).toHaveBeenCalledTimes(1);
  });

  it('releases every idle framebuffer at once and leaves leases and later reuse intact', () => {
    mocks.created.length = 0;
    const pool = new FboPool(gl, formats);
    const idleA = pool.acquire(8, 8), idleB = pool.acquire(4, 4), leased = pool.acquire(8, 8);
    pool.release(idleA);
    pool.release(idleB);

    pool.releaseIdle();

    expect(mocks.created[0]?.destroy).toHaveBeenCalledTimes(1);
    expect(mocks.created[1]?.destroy).toHaveBeenCalledTimes(1);
    expect(mocks.created[2]?.destroy).not.toHaveBeenCalled();
    expect(pool.allocationStats()).toMatchObject({ acquired: 1, idle: 0, idleBytes: 0 });
    // A destroyed framebuffer is never handed out again.
    expect(pool.acquire(8, 8)).not.toBe(idleA);
    pool.release(leased);
    expect(pool.acquire(8, 8)).toBe(leased);
    pool.dispose();
    expect(mocks.created[0]?.destroy).toHaveBeenCalledTimes(1);
    expect(mocks.created[1]?.destroy).toHaveBeenCalledTimes(1);
  });
});
