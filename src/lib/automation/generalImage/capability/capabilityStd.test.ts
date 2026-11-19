import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

import { compileCapabilityUnit } from './capabilityCompiler';
import {
  buildCapabilityDefinition,
  CAPABILITY_HARD_CEILINGS,
  CAPABILITY_RUNTIME_ID,
  CAPABILITY_STD_REVISION,
  CAPABILITY_STD_REVISION_V1,
  PROJECT_CAPABILITY_SCHEMA,
} from './capabilityProtocol';
import { CAPABILITY_STD_MEMBER_NAMES, compareSadRatiosExact, createCapabilityStd } from './capabilityStd';
import { buildCapabilityWorkerSource } from './capabilityWorkerSource';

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

  it('reuses internal scratch buffers and optional out destinations so an 8-iteration 1 MP opening loop stays < 12 MiB and a 12 MP erode + labelComponents fits in 96 MiB', () => {
    // 1 MP (1000 x 1000) 8-iteration erode + dilate opening loop using ping-pong out buffers.
    const w1 = 1000;
    const h1 = 1000;
    const n1 = w1 * h1;
    let fuel1 = 200_000_000;
    const env1 = createCapabilityStd(12 * 1024 * 1024, (steps) => {
      fuel1 -= steps;
      if (fuel1 <= 0) throw new Error('capability-fuel-exhausted');
    });
    const a = env1.std.u8(n1);
    const b = env1.std.u8(n1);
    for (let y = 200; y < 800; y += 1) {
      for (let x = 200; x < 800; x += 1) {
        a[y * w1 + x] = 255;
      }
    }
    for (let iter = 0; iter < 8; iter += 1) {
      env1.std.erode(a, w1, h1, 1, b);
      env1.std.dilate(b, w1, h1, 1, a);
    }
    // 2 live 1 MB buffers + 1 reusable 1 MB scratchU8 high-water = 3,000,000 B (< 12 MiB).
    expect(env1.getUsedBytes()).toBe(3 * n1);
    expect(env1.getUsedBytes()).toBeLessThan(12 * 1024 * 1024);
    expect(a[500 * w1 + 500]).toBe(255);
    expect(a[0]).toBe(0);

    // 12 MP (4000 x 3000) erode + labelComponents succeeds inside the 96 MiB ceiling.
    const w12 = 4000;
    const h12 = 3000;
    const n12 = w12 * h12;
    let fuel12 = 200_000_000;
    const env12 = createCapabilityStd(96 * 1024 * 1024, (steps) => {
      fuel12 -= steps;
      if (fuel12 <= 0) throw new Error('capability-fuel-exhausted');
    });
    const mask12 = env12.std.u8(n12);
    for (let y = 100; y < 300; y += 1) {
      mask12.fill(255, y * w12 + 100, y * w12 + 400);
    }
    for (let y = 2000; y < 2200; y += 1) {
      mask12.fill(255, y * w12 + 3000, y * w12 + 3300);
    }
    env12.std.erode(mask12, w12, h12, 1, mask12);
    const cc12 = env12.std.labelComponents(mask12, w12, h12);
    expect(cc12.count).toBe(2);
    expect(cc12.pixels[1]).toBe(198 * 298);
    expect(cc12.pixels[2]).toBe(198 * 298);
    expect(env12.getUsedBytes()).toBeLessThanOrEqual(96 * 1024 * 1024);
  });

  it('enforces exact live+scratch memory accounting and refuses unsafe or protected buffer aliasing', () => {
    const protectedRgba = new Uint8Array(4 * 4 * 4).fill(200);
    const protectedSummary = new Uint8Array(16).fill(1);
    const { std, getUsedBytes } = createCapabilityStd(
      64,
      () => {},
      [protectedRgba, protectedSummary],
    );

    // Allocate 48 B live; 16 B remain.
    const buf = std.u8(48);
    expect(getUsedBytes()).toBe(48);
    // Reusing `buf` for a 4x4=16 B erode needs 16 B scratchU8 -> 48 + 16 = 64 B (exact fit).
    const small = std.u8(0);
    expect(small.length).toBe(0);

    // Tight ceiling: 64 B budget with 48 B live leaves 16 B; a 4x5 (20 B) scratch cannot fit even if out is reused!
    const envTight = createCapabilityStd(39, () => {}, [protectedRgba, protectedSummary]);
    const tightMask = envTight.std.u8(20); // 20 B live, 19 B remaining (< 20 B scratch needed for 5x4 erode)
    tightMask.fill(255);
    expect(() => envTight.std.erode(tightMask, 5, 4, 1, tightMask)).toThrow('capability-memory-limit');
    expect(envTight.getUsedBytes()).toBe(20);

    // Protected input buffers (photo.rgba / summary) cannot be aliased as `out`.
    const envAlias = createCapabilityStd(4096, () => {}, [protectedRgba, protectedSummary]);
    const m16 = envAlias.std.u8(16);
    expect(() => envAlias.std.notMask(m16, protectedSummary)).toThrow('capability-std-invalid-args');
    expect(() => envAlias.std.rgbToLuma(protectedRgba, 4, 4, protectedSummary)).toThrow('capability-std-invalid-args');

    // Overlapping input/output views where in-place execution is unsafe MUST be refused.
    const rawBacking = new ArrayBuffer(64);
    const rgbaView = new Uint8Array(rawBacking, 0, 64); // 4x4 RGBA
    const overlappingLumaOut = new Uint8Array(rawBacking, 0, 16);
    expect(() => envAlias.std.rgbToLuma(rgbaView, 4, 4, overlappingLumaOut)).toThrow('capability-std-invalid-args');

    const dtBacking = new ArrayBuffer(64);
    const dtMask = new Uint8Array(dtBacking, 0, 16);
    const dtOut = new Int32Array(dtBacking, 0, 16);
    expect(() => envAlias.std.distanceTransformSq(dtMask, 4, 4, dtOut)).toThrow('capability-std-invalid-args');

    const shiftBacking = new ArrayBuffer(32);
    const viewA = new Uint8Array(shiftBacking, 0, 16);
    const viewB = new Uint8Array(shiftBacking, 1, 16); // shifted overlapping view
    expect(() => envAlias.std.notMask(viewA, viewB)).toThrow('capability-std-invalid-args');
    expect(() => envAlias.std.dilate(viewA, 4, 4, 1, viewB)).toThrow('capability-std-invalid-args');
    expect(() => envAlias.std.boxFilter(viewA, 4, 4, 1, viewB)).toThrow('capability-std-invalid-args');
  });

  it('computes boxFilter, rgbToLuma, thresholdAbove/Below, notMask, andMask, orMask and matches BFS labelComponents bit-for-bit', () => {
    const { std } = createCapabilityStd(4 * 1024 * 1024, () => {});

    // rgbToLuma + thresholdAbove/Below + boolean mask ops + boxFilter
    const rgba = new Uint8Array([
      255, 255, 255, 255,
      0, 0, 0, 255,
      255, 0, 0, 255,
      0, 255, 0, 255,
    ]);
    const luma = std.rgbToLuma(rgba, 2, 2);
    expect(Array.from(luma)).toEqual([255, 0, 77, 149]);

    const hi = std.thresholdAbove(luma, 100);
    expect(Array.from(hi)).toEqual([255, 0, 0, 255]);
    const lo = std.thresholdBelow(luma, 100);
    expect(Array.from(lo)).toEqual([0, 255, 255, 0]);
    expect(Array.from(std.notMask(hi))).toEqual([0, 255, 255, 0]);
    expect(Array.from(std.andMask(hi, lo))).toEqual([0, 0, 0, 0]);
    expect(Array.from(std.orMask(hi, lo))).toEqual([255, 255, 255, 255]);

    const flat = std.u8(9);
    flat.fill(100);
    expect(Array.from(std.boxFilter(flat, 3, 3, 1))).toEqual(new Array(9).fill(100));
    // Safe in-place matches out-of-place
    const inPlace = luma.slice();
    const outOfPlace = std.boxFilter(luma, 2, 2, 1);
    std.boxFilter(inPlace, 2, 2, 1, inPlace);
    expect(Array.from(inPlace)).toEqual(Array.from(outOfPlace));

    // Reference BFS vs 2-pass union-find labelComponents parity on U-shape + diagonal + pseudo-random mask.
    const refBfs = (mask: Uint8Array, w: number, h: number) => {
      const n = w * h;
      const labels = new Int32Array(n);
      const queue = new Int32Array(n);
      const pixels: number[] = [0];
      let count = 0;
      for (let i = 0; i < n; i += 1) {
        if (mask[i] === 0 || labels[i] !== 0) continue;
        count += 1;
        labels[i] = count;
        let head = 0;
        let tail = 0;
        queue[tail++] = i;
        let px = 0;
        while (head < tail) {
          const cur = queue[head++]!;
          const cx = cur % w;
          const cy = (cur - cx) / w;
          px += 1;
          for (let dy = -1; dy <= 1; dy += 1) {
            const ny = cy + dy;
            if (ny < 0 || ny >= h) continue;
            for (let dx = -1; dx <= 1; dx += 1) {
              if (dx === 0 && dy === 0) continue;
              const nx = cx + dx;
              if (nx < 0 || nx >= w) continue;
              const ni = ny * w + nx;
              if (mask[ni]! > 0 && labels[ni] === 0) {
                labels[ni] = count;
                queue[tail++] = ni;
              }
            }
          }
        }
        pixels[count] = px;
      }
      return { count, labels, pixels };
    };

    const w = 31;
    const h = 29;
    const mask = new Uint8Array(w * h);
    let seed = 1337;
    for (let i = 0; i < mask.length; i += 1) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      mask[i] = (seed % 100) < 38 ? 255 : 0;
    }
    const got = std.labelComponents(mask, w, h);
    const exp = refBfs(mask, w, h);
    expect(got.count).toBe(exp.count);
    expect(Array.from(got.labels)).toEqual(Array.from(exp.labels));
    for (let id = 1; id <= exp.count; id += 1) {
      expect(got.pixels[id]).toBe(exp.pixels[id]);
    }
  });

  it('computes iouMasks and alignPatchSad deterministically with exact fuel and memory accounting', () => {
    let fuel = 500_000;
    const { std, getUsedBytes } = createCapabilityStd(64 * 1024, (steps) => {
      fuel -= steps;
      if (fuel <= 0) throw new Error('capability-fuel-exhausted');
    });

    const a = std.u8(16);
    const b = std.u8(16);
    expect(std.iouMasks(a, b)).toBe(1); // both empty
    a[0] = 255;
    a[1] = 255;
    b[1] = 255;
    b[2] = 255;
    expect(std.iouMasks(a, b)).toBeCloseTo(1 / 3, 10);
    expect(() => std.iouMasks(a, std.u8(8))).toThrow('capability-std-invalid-args');

    // Align a 16x16 patch shifted by (dx=3, dy=-2) inside a 16x16 target.
    const w = 16;
    const h = 16;
    const pA = std.u8(w * h);
    const pB = std.u8(w * h);
    for (let y = 5; y < 10; y += 1) {
      for (let x = 4; x < 9; x += 1) {
        pA[y * w + x] = 255;
        pB[(y - 2) * w + (x + 3)] = 255;
      }
    }
    const beforeMem = getUsedBytes();
    const res = std.alignPatchSad(pA, w, h, pB, w, h, 4);
    expect(res).toBeInstanceOf(Int32Array);
    expect(res.length).toBe(4);
    expect(res[0]).toBe(3);
    expect(res[1]).toBe(-2);
    expect(res[2]).toBe(0); // exact match at (3, -2)
    expect(res[3]).toBe((16 - 3) * (16 - 2));
    expect(getUsedBytes() - beforeMem).toBe(16); // Int32Array(4) = 16 bytes
  });

  it('charges full replacement scratch allocations and the reply copy so accounted >= real at 4 MP and 16 MP', () => {
    // Host-side scratchU8 and scratchI32 growth must charge the full replacement buffer, not just delta.
    const hostU8 = createCapabilityStd(100 * 1024 * 1024, () => {});
    const mSmall = hostU8.std.u8(1_000);
    const mBig = hostU8.std.u8(2_000);
    hostU8.std.dilate(mSmall, 100, 10, 1, mSmall); // scratchU8: +1_000
    expect(hostU8.getUsedBytes()).toBe(1_000 + 2_000 + 1_000);
    hostU8.std.dilate(mBig, 200, 10, 1, mBig); // replacement scratchU8: +2_000 (not +1_000)
    expect(hostU8.getUsedBytes()).toBe(1_000 + 2_000 + 1_000 + 2_000);

    const hostI32 = createCapabilityStd(100 * 1024 * 1024, () => {});
    const d1 = hostI32.std.u8(4 * 4);
    const d2 = hostI32.std.u8(8 * 8);
    const dtOut1 = hostI32.std.i32(4 * 4);
    const dtOut2 = hostI32.std.i32(8 * 8);
    const beforeDt = hostI32.getUsedBytes();
    hostI32.std.distanceTransformSq(d1, 4, 4, dtOut1); // scratchI32: (3 * 4) * 4 = 48 B
    const afterDt1 = hostI32.getUsedBytes();
    expect(afterDt1 - beforeDt).toBe(3 * 4 * 4);
    hostI32.std.distanceTransformSq(d2, 8, 8, dtOut2); // replacement scratchI32: full (3 * 8) * 4 = 96 B (not 48 B delta)
    const afterDt2 = hostI32.getUsedBytes();
    expect(afterDt2 - afterDt1).toBe(3 * 8 * 4);

    // Helper that instruments all TypedArray allocations inside the generated VM script during
    // `_runCapabilityOnce` (excluding the staged input ArrayBuffer) to measure real allocated bytes.
    const runInstrumentedVm = (
      source: string,
      width: number,
      height: number,
      maxMemoryBytes: number,
      maxFuel = 60_000_000,
    ): { readonly reply: unknown[]; readonly realAllocatedBytes: number } => {
      const def = buildCapabilityDefinition({
        schema: PROJECT_CAPABILITY_SCHEMA,
        capabilityId: 'mem-accounting-probe',
        version: 1,
        name: 'Memory Accounting Probe',
        description: 'Probe scratch growth and reply copy accounting.',
        runtime: CAPABILITY_RUNTIME_ID,
        stdRevision: CAPABILITY_STD_REVISION,
        stage: 'pre-subject',
        inputKind: 'photo-rgba8',
        outputKind: 'exclusion-mask',
        regionBound: { scope: 'full-frame', maxChangedFraction: 0.25 },
        limits: {
          maxCodeBytes: 16_384,
          maxMemoryBytes,
          maxFuel,
          maxMilliseconds: 1000,
        },
        source,
        selfTests: [{
          name: 'tiny',
          width: 2,
          height: 2,
          rgba: new Array(16).fill(0),
          expectNonZeroMin: 0,
          expectNonZeroMax: 4,
        }],
      });
      const vmSource = buildCapabilityWorkerSource(def, 'node');
      // Instrument TypedArray allocations inside `_runCapabilityOnce` (only new buffers, not views over input ArrayBuffer).
      const instrumented = vmSource.replace(
        'const _Uint8Array = Uint8Array;\n    const _Int32Array = Int32Array;\n    const _Float32Array = Float32Array;\n    const _Float64Array = Float64Array;',
        `const _rawU8 = Uint8Array;
    const _rawI32 = Int32Array;
    const _rawF32 = Float32Array;
    const _rawF64 = Float64Array;
    let _instrumentedRealBytes = 0;
    const _wrapCtor = (Base, elemBytes) => {
      const Wrapped = function(arg) {
        if (typeof arg === 'number' && arg > 0) _instrumentedRealBytes += arg * elemBytes;
        return new Base(arg);
      };
      Wrapped.prototype = Base.prototype;
      Object.setPrototypeOf(Wrapped, Base);
      return Wrapped;
    };
    const _Uint8Array = _wrapCtor(_rawU8, 1);
    const _Int32Array = _wrapCtor(_rawI32, 4);
    const _Float32Array = _wrapCtor(_rawF32, 4);
    const _Float64Array = _wrapCtor(_rawF64, 8);`,
      ).replace(
        'return { alloc, exec };',
        'return { alloc, exec, getRealBytes: () => _instrumentedRealBytes };',
      );
      expect(instrumented).toContain('_instrumentedRealBytes');
      const ctx = vm.createContext(Object.create(null), {
        codeGeneration: { strings: false, wasm: false },
      });
      const handle = vm.runInContext(instrumented, ctx) as {
        alloc(rgbaBytes: number, summaryBytes: number): [ArrayBuffer, ArrayBuffer | null];
        exec(opCode: number, w: number, h: number, c: number): unknown[];
        getRealBytes(): number;
      };
      handle.alloc(width * height * 4, 0);
      const reply = handle.exec(0, width, height, 1);
      return { reply, realAllocatedBytes: handle.getRealBytes() };
    };

    const cases = [
      { label: '4 MP', width: 2000, height: 2000, ceiling: CAPABILITY_HARD_CEILINGS.maxMemoryBytesSmallInput },
      { label: '16 MP', width: 4000, height: 4000, ceiling: CAPABILITY_HARD_CEILINGS.maxMemoryBytes },
    ] as const;

    for (const tc of cases) {
      const n = tc.width * tc.height;
      // 1) Scratch growth over ceiling: 8 MB + 9 MB masks + padding leaving room for only 9 MB scratch
      //    (if delta-charged) MUST be refused once full replacement (8 MB + 9 MB = 17 MB) is charged.
      const padOver = tc.ceiling - 8_000_000 - 9_000_000 - 9_000_000 - n - 1_024;
      const scratchOverSource = `
function run(photo, std) {
  const a = std.u8(8000000);
  const b = std.u8(9000000);
  const pad = std.u8(${padOver});
  std.dilate(a, 4000, 2000, 1, a);
  std.dilate(b, 4500, 2000, 1, b);
  return std.u8(photo.width * photo.height);
}
`.trim();
      const overRes = runInstrumentedVm(scratchOverSource, tc.width, tc.height, tc.ceiling);
      expect(overRes.reply[0], `${tc.label} scratch growth over ceiling must fail`).toBe(0);
      expect(overRes.reply[1]).toBe('capability-memory-limit');

      // 2) Reply copy over ceiling: capability consumes almost the entire ceiling leaving less than
      //    the output mask size for the reply copy -> MUST be refused with capability-memory-limit.
      const padReplyOver = tc.ceiling - n - 1_024;
      const replyOverSource = `
function run(photo, std) {
  const pad = std.u8(${padReplyOver});
  return std.u8(photo.width * photo.height);
}
`.trim();
      const replyOverRes = runInstrumentedVm(replyOverSource, tc.width, tc.height, tc.ceiling);
      expect(replyOverRes.reply[0], `${tc.label} reply copy over ceiling must fail`).toBe(0);
      expect(replyOverRes.reply[1]).toBe('capability-memory-limit');

      // 3) Valid run with scratch growth + reply copy that fits within ceiling -> succeeds with accounted >= real.
      const validSource = `
function run(photo, std) {
  const a = std.u8(8000000);
  const b = std.u8(9000000);
  std.dilate(a, 4000, 2000, 1, a);
  std.dilate(b, 4500, 2000, 1, b);
  return std.u8(photo.width * photo.height);
}
`.trim();
      const validRes = runInstrumentedVm(validSource, tc.width, tc.height, tc.ceiling);
      expect(validRes.reply[0], `${tc.label} valid scratch+reply run must pass`).toBe(1);
      const accountedBytes = validRes.reply[3] as number;
      expect(accountedBytes).toBeLessThanOrEqual(tc.ceiling);
      expect(accountedBytes).toBeGreaterThanOrEqual(validRes.realAllocatedBytes);
      // Exact expected bytes: 8M + 9M + 8M (scratch1) + 9M (scratch2) + n (output) + n (reply copy)
      expect(accountedBytes).toBe(8_000_000 + 9_000_000 + 8_000_000 + 9_000_000 + n + n);
    }

    // 4) Wrong-length output is rejected BEFORE allocating the reply copy.
    const badLenRes = runInstrumentedVm(
      'function run(photo, std) { return std.u8(1024); }',
      16,
      16,
      CAPABILITY_HARD_CEILINGS.maxMemoryBytesSmallInput,
    );
    expect(badLenRes.reply[0]).toBe(0);
    expect(badLenRes.reply[1]).toBe('invalid-output-shape');
    expect(badLenRes.realAllocatedBytes).toBe(1024);
  });

  it('dispatches compilation and execution by stdRevision and preserves revision-1 accounting at the 1,250 B limit', () => {
    // Compiler must reject v2-only std methods when targeting capability-std-v1.
    const v2OnlySource = 'function run(photo, std) { return std.rgbToLuma(photo.rgba, photo.width, photo.height); }';
    expect(() => compileCapabilityUnit(v2OnlySource, 'run', 0, CAPABILITY_STD_REVISION_V1)).toThrow();
    expect(() => compileCapabilityUnit(v2OnlySource, 'run', 0, CAPABILITY_STD_REVISION)).not.toThrow();

    const v1DefCallingV2 = buildCapabilityDefinition({
      schema: PROJECT_CAPABILITY_SCHEMA,
      capabilityId: 'rev1-rejects-v2-method',
      version: 1,
      name: 'Rev1 Rejects V2 Method',
      description: 'Rev1 definition must not compile v2-only std methods.',
      runtime: CAPABILITY_RUNTIME_ID,
      stdRevision: CAPABILITY_STD_REVISION_V1,
      stage: 'pre-subject',
      inputKind: 'photo-rgba8',
      outputKind: 'exclusion-mask',
      regionBound: { scope: 'full-frame', maxChangedFraction: 0.25 },
      limits: { maxCodeBytes: 4096, maxMemoryBytes: 64 * 1024, maxFuel: 100_000, maxMilliseconds: 200 },
      source: v2OnlySource,
      selfTests: [{
        name: 'tiny',
        width: 2,
        height: 2,
        rgba: new Array(16).fill(0),
        expectNonZeroMin: 0,
        expectNonZeroMax: 4,
      }],
    });
    expect(() => buildCapabilityWorkerSource(v1DefCallingV2, 'node')).toThrow();
    expect(() => buildCapabilityWorkerSource(v1DefCallingV2, 'browser')).toThrow();

    // Revision-1 program labeling an 8x8 mask (via 4x4 RGBA = 64 bytes) under a 1,250 B budget
    // MUST succeed and return [1, 64] using exactly 1,242 B (matching main's rev-1 accounting).
    const labelSource = `
function run(photo, std) {
  const cc = std.labelComponents(photo.rgba, 8, 8);
  const out = std.f64(2);
  out[0] = cc.count;
  out[1] = cc.pixels[1];
  return out;
}
`.trim();
    const makeLabelDef = (stdRevision: typeof CAPABILITY_STD_REVISION_V1 | typeof CAPABILITY_STD_REVISION, maxMemoryBytes: number) =>
      buildCapabilityDefinition({
        schema: PROJECT_CAPABILITY_SCHEMA,
        capabilityId: `label-limit-${stdRevision}`,
        version: 1,
        name: 'Label Limit Parity',
        description: 'Labels an 8x8 mask near the memory limit.',
        runtime: CAPABILITY_RUNTIME_ID,
        stdRevision,
        stage: 'pre-check',
        inputKind: 'photo-rgba8',
        outputKind: 'measurement',
        measurementSpec: { count: 2, min: 0, max: 1000 },
        limits: { maxCodeBytes: 4096, maxMemoryBytes, maxFuel: 100_000, maxMilliseconds: 200 },
        source: labelSource,
        selfTests: [{
          name: 'all-on',
          width: 4,
          height: 4,
          rgba: new Array(64).fill(255),
          expectMin: [1, 64],
          expectMax: [1, 64],
        }],
      });

    const runLabelVm = (def: ReturnType<typeof makeLabelDef>) => {
      const vmSrc = buildCapabilityWorkerSource(def, 'node');
      const ctx = vm.createContext(Object.create(null), { codeGeneration: { strings: false, wasm: false } });
      const h = vm.runInContext(vmSrc, ctx) as {
        alloc(r: number, s: number): [ArrayBuffer, ArrayBuffer | null];
        exec(op: number, w: number, h: number, c: number): unknown[];
      };
      const [rgbaBuf] = h.alloc(64, 0);
      new Uint8Array(rgbaBuf).fill(255);
      return h.exec(0, 4, 4, 1);
    };

    const v1Reply = runLabelVm(makeLabelDef(CAPABILITY_STD_REVISION_V1, 1_250));
    expect(v1Reply[0]).toBe(1);
    expect(Array.from(new Float64Array(v1Reply[2] as ArrayBuffer))).toEqual([1, 64]);
    expect(v1Reply[3]).toBe(1_242);

    // At 2,048 B both revisions return identical bytes while keeping distinct revision accounting.
    const v2Reply = runLabelVm(makeLabelDef(CAPABILITY_STD_REVISION, 2_048));
    expect(v2Reply[0]).toBe(1);
    expect(Array.from(new Float64Array(v2Reply[2] as ArrayBuffer))).toEqual([1, 64]);
    expect(v2Reply[3]).toBe(1_274); // 1,258 (v2 labelComponents + out) + 16 (charged reply copy)
  });

  it('validates finite non-negative integer maxShift, compares SAD ratios exactly past MAX_SAFE_INTEGER, and saturates out[2] at INT32_MAX', () => {
    const { std } = createCapabilityStd(96 * 1024 * 1024, () => {});
    const a = std.u8(16);
    const b = std.u8(16);

    // Invalid maxShift values (negative wraparound, negative, Infinity, -Infinity, NaN, non-integer) MUST throw.
    for (const badShift of [-2_147_483_649, -1, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NaN, 1.5]) {
      expect(() => std.alignPatchSad(a, 4, 4, b, 4, 4, badShift), `badShift=${String(badShift)}`).toThrow('capability-std-invalid-args');
    }

    // Valid large finite non-negative integer clamps safely to 32 without 32-bit wraparound.
    const clampedOk = std.alignPatchSad(a, 4, 4, b, 4, 4, 100);
    expect(Array.from(clampedOk)).toEqual([0, 0, 0, 16]);

    // Verify VM-generated alignPatchSad also rejects -2147483649 and Infinity.
    for (const badExpr of ['-2147483649', '1 / 0']) {
      const def = buildCapabilityDefinition({
        schema: PROJECT_CAPABILITY_SCHEMA,
        capabilityId: 'align-bad-shift',
        version: 1,
        name: 'Align Bad Shift',
        description: 'Reject invalid maxShift in VM.',
        runtime: CAPABILITY_RUNTIME_ID,
        stdRevision: CAPABILITY_STD_REVISION,
        stage: 'pre-check',
        inputKind: 'photo-rgba8',
        outputKind: 'measurement',
        measurementSpec: { count: 1, min: 0, max: 10 },
        limits: { maxCodeBytes: 4096, maxMemoryBytes: 64 * 1024, maxFuel: 100_000, maxMilliseconds: 200 },
        source: `function run(photo, std) { const m = std.u8(16); std.alignPatchSad(m, 4, 4, m, 4, 4, ${badExpr}); return std.f64(1); }`,
        selfTests: [{ name: 't', width: 2, height: 2, rgba: new Array(16).fill(0), expectMin: [0], expectMax: [10] }],
      });
      const vmSrc = buildCapabilityWorkerSource(def, 'node');
      const ctx = vm.createContext(Object.create(null), { codeGeneration: { strings: false, wasm: false } });
      const h = vm.runInContext(vmSrc, ctx) as {
        alloc(r: number, s: number): [ArrayBuffer, ArrayBuffer | null];
        exec(op: number, w: number, h: number, c: number): unknown[];
      };
      h.alloc(16, 0);
      const reply = h.exec(0, 2, 2, 1);
      expect(reply[0]).toBe(0);
      expect(reply[1]).toBe('capability-std-invalid-args');
    }

    // Exact integer ratio comparison where Number cross-products collide due to 53-bit float rounding:
    // 100_000_000 * 100_000_002 = 10_000_000_200_000_000
    // 100_000_001 * 100_000_001 = 10_000_000_200_000_001 (identical in IEEE-754 double!)
    expect(100_000_000 * 100_000_002 === 100_000_001 * 100_000_001).toBe(true);
    expect(compareSadRatiosExact(100_000_000, 100_000_001, 100_000_001, 100_000_002)).toBe(-1);
    expect(compareSadRatiosExact(100_000_001, 100_000_002, 100_000_000, 100_000_001)).toBe(1);
    expect(compareSadRatiosExact(100_000_000, 100_000_001, 100_000_000, 100_000_001)).toBe(0);

    // Explicit INT32_MAX saturation test (> 2,147,483,647 true SAD): 9M pixels * 255 = 2,295,000,000.
    // Both (0, 0) and (1, 0) saturate INT32_MAX, yet (1, 0) has lower true mean SAD (column 0 of A
    // matches column 1 of B) so exact unsaturated ranking MUST still select dx = 1, dy = 0.
    const satW = 3000;
    const satH = 3000;
    const satA = std.u8(satW * satH);
    const satB = std.u8(satW * satH);
    satA.fill(0);
    satB.fill(255);
    // Left-edge strip x=0..99 is 255 in satA, while satB[x=0]=0 and satB[x>=1]=255:
    // dx=0 has 99 matching cols / 3000, dx=-1 has 98 / 2999, dx=+1 has 100 / 2999 (unique minimum).
    for (let y = 0; y < satH; y += 1) {
      const row = y * satW;
      satB[row] = 0;
      for (let x = 0; x < 100; x += 1) {
        satA[row + x] = 255;
      }
    }
    const satRes0 = std.alignPatchSad(satA, satW, satH, satB, satW, satH, 0);
    expect(satRes0[0]).toBe(0);
    expect(satRes0[1]).toBe(0);
    expect(satRes0[2]).toBe(2_147_483_647); // explicitly saturated to INT32_MAX
    expect(satRes0[3]).toBe(satW * satH);

    const satRes1 = std.alignPatchSad(satA, satW, satH, satB, satW, satH, 1);
    expect(satRes1[0]).toBe(1);
    expect(satRes1[1]).toBe(0);
    expect(satRes1[2]).toBe(2_147_483_647); // true SAD ~2.218e9 > INT32_MAX, still ranked below dx=0 (~2.295e9)
    expect(satRes1[3]).toBe((satW - 1) * satH);
  });
});
