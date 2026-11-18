import { describe, expect, it } from 'vitest';

import { createCapabilityStd } from './capabilityStd';

describe('capability-std-v1 frozen primitives and accounting', () => {
  it('freezes the std object and component tables, and enforces memory and fuel limits', () => {
    let fuel = 10_000;
    const { std, getUsedBytes } = createCapabilityStd(1024, (steps) => {
      fuel -= steps;
      if (fuel <= 0) throw new Error('capability-fuel-exhausted');
    });

    expect(Object.isFrozen(std)).toBe(true);
    expect(std.clamp(-5, 0, 10)).toBe(0);
    expect(std.clamp(15, 0, 10)).toBe(10);
    expect(std.clamp(6, 0, 10)).toBe(6);
    expect(std.imul(6, 7)).toBe(42);
    expect(std.hypot(3, 4)).toBe(5);

    const a = std.u8(256);
    const b = std.i32(64);
    const c = std.f32(32);
    const d = std.f64(16);
    expect(a.length + b.length + c.length + d.length).toBe(368);
    expect(getUsedBytes()).toBe(256 + 256 + 128 + 128);

    // Remaining budget is 256 B; requesting 257 B fails before allocating
    expect(() => std.u8(257)).toThrow('capability-memory-limit');
    expect(getUsedBytes()).toBe(768);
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

    // Add a corner pixel so we have 2 disconnected components (1 touching frame, 1 interior)
    mask[0] = 255;
    const cc = std.labelComponents(mask, w, h);
    expect(Object.isFrozen(cc)).toBe(true);
    expect(cc.count).toBe(2);
    expect([cc.pixels[1], cc.pixels[2]]).toEqual([1, 1]);
    expect([cc.touchesFrame[1], cc.touchesFrame[2]]).toEqual([1, 0]);

    // Squared Euclidean distance transform on a 3x3 block of 255s inside 7x7: center has d^2 = 4 (dist 2 to zero)
    const dt = std.distanceTransformSq(dilated, w, h);
    expect(dt[0]).toBe(0);
    expect(dt[2 * w + 2]).toBe(1);
    expect(dt[3 * w + 3]).toBe(4);

    // Rejects invalid mask dimensions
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
