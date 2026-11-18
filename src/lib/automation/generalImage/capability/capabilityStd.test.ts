import { describe, expect, it } from 'vitest';

import { CAPABILITY_STD_MEMBER_NAMES, createCapabilityStd } from './capabilityStd';

describe('capability-std-v1 frozen primitives, determinism, and O(n) fuel accounting', () => {
  it('omits hypot, freezes fresh wrapper closures per run, and enforces memory limits', () => {
    let fuel = 100_000;
    const run1 = createCapabilityStd(1024, (steps) => {
      fuel -= steps;
      if (fuel <= 0) throw new Error('capability-fuel-exhausted');
    });
    const run2 = createCapabilityStd(1024, () => {});

    expect(Object.isFrozen(run1.std)).toBe(true);
    expect('hypot' in run1.std).toBe(false);
    expect(CAPABILITY_STD_MEMBER_NAMES).not.toContain('hypot');

    // Every std method is a fresh frozen wrapper per run, never shared Math.* functions.
    for (const key of CAPABILITY_STD_MEMBER_NAMES) {
      const fn1 = run1.std[key] as unknown as (...args: unknown[]) => unknown;
      const fn2 = run2.std[key] as unknown as (...args: unknown[]) => unknown;
      expect(typeof fn1).toBe('function');
      expect(Object.isFrozen(fn1)).toBe(true);
      expect(fn1).not.toBe(fn2);
      expect(fn1).not.toBe((Math as unknown as Record<string, unknown>)[key]);
    }

    expect(run1.std.clamp(-5, 0, 10)).toBe(0);
    expect(run1.std.clamp(15, 0, 10)).toBe(10);
    expect(run1.std.clamp(6, 0, 10)).toBe(6);
    expect(run1.std.imul(6, 7)).toBe(42);
    expect(run1.std.sqrt(25)).toBe(5);

    const a = run1.std.u8(256);
    const b = run1.std.i32(64);
    const c = run1.std.f32(32);
    const d = run1.std.f64(16);
    expect(a.length + b.length + c.length + d.length).toBe(368);
    expect(run1.getUsedBytes()).toBe(256 + 256 + 128 + 128);

    // Remaining budget is 256 B; requesting 257 B fails before allocating
    expect(() => run1.std.u8(257)).toThrow('capability-memory-limit');
    expect(run1.getUsedBytes()).toBe(768);
  });

  it('charges proportional fuel and memory for fill, set, and subarray copies', () => {
    let fuel = 300;
    const { std, getUsedBytes } = createCapabilityStd(4096, (steps) => {
      fuel -= steps;
      if (fuel <= 0) throw new Error('capability-fuel-exhausted');
    });

    const buf = std.u8(200);
    const beforeFill = fuel;
    std.fill(buf, 7, 10, 110);
    expect(beforeFill - fuel).toBe(100);
    expect(buf[9]).toBe(0);
    expect(buf[10]).toBe(7);
    expect(buf[109]).toBe(7);
    expect(buf[110]).toBe(0);

    const sub = std.subarray(buf, 10, 60);
    expect(sub.length).toBe(50);
    expect(sub[0]).toBe(7);
    expect(getUsedBytes()).toBe(250);
    // subarray returns an independent copy, not an aliased buffer view
    sub[0] = 99;
    expect(buf[10]).toBe(7);

    const dst = std.u8(200);
    // Remaining fuel is < 200; copying a 200-byte source exhausts fuel before mutating dst
    expect(() => std.set(dst, buf, 0)).toThrow('capability-fuel-exhausted');
    expect(dst[10]).toBe(0);
  });

  it('computes dilate, erode, labelComponents, and exact squared distance transform', () => {
    let fuel = 1_000_000;
    const { std } = createCapabilityStd(1024 * 1024, (steps) => {
      fuel -= steps;
      if (fuel <= 0) throw new Error('capability-fuel-exhausted');
    });

    const w = 7;
    const h = 7;
    const mask = std.u8(w * h);
    mask[3 * w + 3] = 255;

    const dilated = std.dilate(mask, w, h, 1);
    let dilCount = 0;
    for (let i = 0; i < dilated.length; i += 1) if (dilated[i]! > 0) dilCount += 1;
    expect(dilCount).toBe(9);

    const erodedBack = std.erode(dilated, w, h, 1);
    expect(Array.from(erodedBack)).toEqual(Array.from(mask));

    mask[0] = 255;
    const cc = std.labelComponents(mask, w, h);
    expect(Object.isFrozen(cc)).toBe(true);
    expect(cc.count).toBe(2);
    expect([cc.pixels[1], cc.pixels[2]]).toEqual([1, 1]);
    expect([cc.touchesFrame[1], cc.touchesFrame[2]]).toEqual([1, 0]);

    const dt = std.distanceTransformSq(dilated, w, h);
    expect(dt[0]).toBe(0);
    expect(dt[2 * w + 2]).toBe(1);
    expect(dt[3 * w + 3]).toBe(4);

    expect(() => std.dilate(mask, 8, 8, 1)).toThrow('capability-std-invalid-args');
  });

  it('exhausts fuel inside morphology kernels when budget is exceeded', () => {
    let fuel = 50;
    const { std } = createCapabilityStd(1024 * 1024, (steps) => {
      fuel -= steps;
      if (fuel <= 0) throw new Error('capability-fuel-exhausted');
    });
    const m = std.u8(100);
    expect(() => std.dilate(m, 10, 10, 1)).toThrow('capability-fuel-exhausted');
  });
});
