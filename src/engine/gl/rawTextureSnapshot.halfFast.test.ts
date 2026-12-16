import { afterEach, describe, expect, it, vi } from 'vitest';
import { writeFloat32AsHalfBits } from './rawTextureSnapshot';

type Ctor = new (buffer: ArrayBufferLike, byteOffset: number, length: number) => { set(source: Float32Array): void };
const native = (globalThis as { Float16Array?: Ctor }).Float16Array;

/** Every float32 bit pattern worth checking: all half values widened, NaN payloads, rounding edges, random bits. */
function samples(): Float32Array {
  const out: number[] = [];
  const scratch = new Uint32Array(1);
  for (let half = 0; half <= 0xffff; half += 1) {
    const sign = (half & 0x8000) << 16;
    const exp = (half >>> 10) & 0x1f;
    const man = half & 0x3ff;
    if (exp === 0x1f) out.push((sign | 0x7f80_0000 | (man << 13)) >>> 0);
    else if (exp === 0) {
      // subnormal half: normalise into a float32
      if (man === 0) out.push(sign >>> 0);
      else {
        const value = man * 2 ** -24;
        new Float32Array(scratch.buffer)[0] = value;
        out.push((scratch[0]! | sign) >>> 0);
      }
    } else out.push((sign | ((exp + 112) << 23) | (man << 13)) >>> 0);
  }
  for (const e of [100, 101, 102, 112, 113, 142, 143, 254]) {
    for (const m of [0, 1, 0xfff, 0x1000, 0x1001, 0x1fff, 0x2000, 0x3000, 0x7fe000, 0x7fefff, 0x7ff000, 0x7fffff]) {
      out.push(((e << 23) | m) >>> 0, (0x8000_0000 | (e << 23) | m) >>> 0);
    }
  }
  out.push(0x7f80_0001, 0x7fc0_1234, 0xffc0_0001, 0x7fa0_0000, 0xff80_2000);
  let seed = 12345;
  for (let i = 0; i < 200_000; i += 1) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    out.push(seed);
  }
  out.push(0x7fc0_6000, 0xffc0_0001, 0x7f80_2000); // NaNs in the tail, past the last full block
  return new Float32Array(new Uint32Array(out).buffer);
}

function convert(source: Float32Array, offset: number, ctor: Ctor | undefined): Uint16Array {
  vi.stubGlobal('Float16Array', ctor);
  const target = new Uint16Array(source.length + offset + 3);
  target.fill(0xabcd);
  writeFloat32AsHalfBits(source, target, offset);
  return target;
}

describe('writeFloat32AsHalfBits native Float16Array path', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([4, 5])('is bit-identical to the JS loop on every half pattern, edge and random float32 at offset %i', (offset) => {
    if (native === undefined) return;
    const source = samples();
    const reference = convert(source, offset, undefined);
    let calls = 0;
    class Counting {
      private readonly view: InstanceType<Ctor>;
      constructor(buffer: ArrayBufferLike, byteOffset: number, length: number) {
        calls += 1;
        this.view = new native!(buffer, byteOffset, length);
      }
      set(s: Float32Array): void { this.view.set(s); }
    }
    const fast = convert(source, offset, Counting as unknown as Ctor);
    expect(calls).toBe(1);
    let mismatches = 0;
    for (let i = 0; i < fast.length; i += 1) if (fast[i] !== reference[i]) mismatches += 1;
    expect(mismatches).toBe(0);
    // neighbours outside the written range are untouched
    expect(fast[0]).toBe(0xabcd);
    expect(fast[fast.length - 1]).toBe(0xabcd);
  });

  it('keeps NaN payloads exact where the native conversion canonicalises them', () => {
    if (native === undefined) return;
    const source = new Float32Array(new Uint32Array([0x7fc0_6000, 0xffc0_0001, 0x7f80_2000]).buffer);
    const out = convert(source, 0, native);
    expect(Array.from(out.subarray(0, 3))).toEqual([0x7e03, 0xfe00, 0x7c01]);
  });

  it('keeps NaN payloads exact when source and target share one ArrayBuffer', () => {
    if (native === undefined) return;
    const words = [0x7fc0_6000, 0x3f80_0000, 0x4000_0000, 0xffc0_0001, 0x4080_0000, 0x40a0_0000, 0x7f80_2000, 0x3f00_0000];
    const run = (ctor: Ctor | undefined): number[] => {
      vi.stubGlobal('Float16Array', ctor);
      const buf = new Uint32Array(words).buffer;
      writeFloat32AsHalfBits(new Float32Array(buf), new Uint16Array(buf, 0, 8));
      return Array.from(new Uint16Array(buf, 0, 8));
    };
    expect(run(native)).toEqual(run(undefined));
  });

  it.each([-1, Number.NaN, 0.5])('rejects target offset %s without writing before the view', (offset) => {
    const backing = new Uint16Array(8).fill(0xabcd);
    const sub = backing.subarray(2);
    expect(() => writeFloat32AsHalfBits(new Float32Array([1, 2]), sub, offset)).toThrow();
    expect(Array.from(backing)).toEqual(new Array(8).fill(0xabcd));
  });
});
