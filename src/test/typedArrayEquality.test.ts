import {
  arrayBufferEquality,
  equals,
  iterableEquality,
  sparseArrayEquality,
  typeEquality,
} from '@vitest/expect';
import { describe, expect, it } from 'vitest';
import { typedArrayBytesEqual, typedArrayEqualityStats } from './typedArrayEquality';

// The comparison vitest runs without any registered tester: the oracle for "main's result".
const defaultEqual = (a: unknown, b: unknown) => equals(a, b, [iterableEquality]);
const defaultStrictEqual = (a: unknown, b: unknown) => equals(
  a,
  b,
  [iterableEquality, typeEquality, sparseArrayEquality, arrayBufferEquality],
  true,
);

function passes(assertion: () => void): boolean {
  try {
    assertion();
    return true;
  } catch {
    return false;
  }
}

function ramp<T extends { length: number; [index: number]: number }>(view: T): T {
  for (let i = 0; i < view.length; i += 1) view[i] = (i * 7 + 3) % 251;
  return view;
}

function backed(bytes: number, offset: number): Uint8Array {
  // Same content at different offsets of different backing buffers.
  const buffer = new Uint8Array(bytes + offset + 5);
  buffer.fill(offset + 1);
  return ramp(buffer.subarray(offset, offset + bytes));
}

const differing = () => {
  const b = ramp(new Uint8Array(64));
  b[17] ^= 1;
  return b;
};

const negativeZero = new Float32Array([1, -0, 3]);
const positiveZero = new Float32Array([1, 0, 3]);

interface Case {
  name: string;
  a: unknown;
  b: unknown;
  equal: boolean;
  strictEqual: boolean;
}

const cases: Case[] = [
  { name: 'equal Uint8Array', a: ramp(new Uint8Array(64)), b: ramp(new Uint8Array(64)), equal: true, strictEqual: true },
  { name: 'equal Uint8ClampedArray', a: ramp(new Uint8ClampedArray(64)), b: ramp(new Uint8ClampedArray(64)), equal: true, strictEqual: true },
  { name: 'equal Int16Array', a: ramp(new Int16Array(32)), b: ramp(new Int16Array(32)), equal: true, strictEqual: true },
  { name: 'equal Uint16Array', a: ramp(new Uint16Array(32)), b: ramp(new Uint16Array(32)), equal: true, strictEqual: true },
  { name: 'equal Uint32Array', a: ramp(new Uint32Array(16)), b: ramp(new Uint32Array(16)), equal: true, strictEqual: true },
  { name: 'one differing byte', a: ramp(new Uint8Array(64)), b: differing(), equal: false, strictEqual: false },
  { name: 'different length', a: ramp(new Uint8Array(64)), b: ramp(new Uint8Array(63)), equal: false, strictEqual: false },
  {
    name: 'Uint8Array vs Uint8ClampedArray, equal bytes',
    a: ramp(new Uint8Array(64)),
    b: ramp(new Uint8ClampedArray(64)),
    equal: false,
    strictEqual: false,
  },
  {
    name: 'Uint16Array vs Int16Array, equal bytes',
    a: ramp(new Uint16Array(8)),
    b: ramp(new Int16Array(8)),
    equal: false,
    strictEqual: false,
  },
  { name: 'subarrays at different offsets', a: backed(40, 3), b: backed(40, 11), equal: true, strictEqual: true },
  {
    name: 'subarray vs whole array with the same bytes',
    a: backed(40, 7),
    b: ramp(new Uint8Array(40)),
    equal: true,
    strictEqual: true,
  },
  {
    name: 'nested in objects and arrays, equal',
    a: { width: 4, layers: [{ data: ramp(new Uint8ClampedArray(64)) }, ramp(new Uint16Array(4))] },
    b: { width: 4, layers: [{ data: ramp(new Uint8ClampedArray(64)) }, ramp(new Uint16Array(4))] },
    equal: true,
    strictEqual: true,
  },
  {
    name: 'nested in objects and arrays, one differing byte',
    a: { width: 4, layers: [{ data: ramp(new Uint8Array(64)) }] },
    b: { width: 4, layers: [{ data: differing() }] },
    equal: false,
    strictEqual: false,
  },
  {
    name: 'Float32Array NaN',
    a: new Float32Array([1, Number.NaN]),
    b: new Float32Array([1, Number.NaN]),
    equal: true,
    strictEqual: true,
  },
  { name: 'equal Float32Array', a: ramp(new Float32Array(16)), b: ramp(new Float32Array(16)), equal: true, strictEqual: true },
  { name: 'Float32Array -0 vs 0', a: negativeZero, b: positiveZero, equal: false, strictEqual: false },
  {
    name: 'Float64Array NaN with different payload bytes',
    a: new Float64Array(new Uint32Array([1, 0x7ff80000]).buffer),
    b: new Float64Array([Number.NaN]),
    equal: true,
    strictEqual: true,
  },
  { name: 'Buffer (a Uint8Array subclass)', a: Buffer.from([1, 2, 3]), b: Buffer.from([1, 2, 3]), equal: true, strictEqual: true },
];

describe('typed array byte equality tester', () => {
  it.each(cases)('$name gives the default comparison\'s result', ({ a, b, equal, strictEqual }) => {
    expect(defaultEqual(a, b)).toBe(equal);
    expect(defaultStrictEqual(a, b)).toBe(strictEqual);
    expect(passes(() => expect(a).toEqual(b))).toBe(equal);
    expect(passes(() => expect(b).toEqual(a))).toBe(equal);
    expect(passes(() => expect(a).toStrictEqual(b))).toBe(strictEqual);
    expect(passes(() => expect(a).not.toEqual(b))).toBe(!equal);
  });

  it('answers only "equal" for same-constructor arrays with the same bytes and defers everything else', () => {
    expect(typedArrayBytesEqual(ramp(new Uint8Array(8)), ramp(new Uint8Array(8)))).toBe(true);
    expect(typedArrayBytesEqual(ramp(new Uint8Array(64)), differing())).toBeUndefined();
    expect(typedArrayBytesEqual(new Float32Array([1, Number.NaN]), new Float32Array([1, Number.NaN]))).toBe(true);
    expect(typedArrayBytesEqual(new Float64Array([1]), new Float64Array([1]))).toBe(true);
    // Unequal bytes are never answered "different": two NaN payloads are equal to vitest, 0 and -0 are not.
    expect(typedArrayBytesEqual(new Float64Array(new Uint32Array([1, 0x7ff80000]).buffer), new Float64Array([Number.NaN]))).toBeUndefined();
    expect(typedArrayBytesEqual(negativeZero, positiveZero)).toBeUndefined();
    expect(typedArrayBytesEqual(Buffer.from([1]), Buffer.from([1]))).toBeUndefined();
    expect(typedArrayBytesEqual(new Uint8Array([1]), new Uint8ClampedArray([1]))).toBeUndefined();
    const bytes = new Uint8Array([1, 2]);
    expect(typedArrayBytesEqual(new DataView(bytes.buffer), new DataView(bytes.slice().buffer))).toBeUndefined();
    expect(typedArrayBytesEqual([1, 2], [1, 2])).toBeUndefined();
    expect(typedArrayBytesEqual(bytes.buffer, bytes.slice().buffer)).toBeUndefined();
  });

  it('is reached for large rasters and still fails a planted one-byte difference', () => {
    const source = ramp(new Uint8ClampedArray(1000 * 1000 * 4));
    const raster = () => source.slice();
    const [a, b, c, d] = [raster(), raster(), raster(), raster()];
    const before = { ...typedArrayEqualityStats };
    const started = performance.now();
    expect(a).toEqual(b);
    expect({ data: c }).toStrictEqual({ data: d });
    const elapsed = performance.now() - started;
    expect(typedArrayEqualityStats.equal - before.equal).toBe(2);

    const planted = raster();
    planted[2_345_678] ^= 1;
    expect(() => expect(planted).toEqual(raster())).toThrow(/to deeply equal/);
    expect(typedArrayEqualityStats.deferred - before.deferred).toBeGreaterThanOrEqual(1);
    // Default element-by-element comparison of one such pair takes seconds; the byte compare takes well under one.
    expect(elapsed).toBeLessThan(1_000);
  });

  it('leaves the failure diff to vitest', () => {
    let error = null as (Error & { actual?: unknown; expected?: unknown; showDiff?: boolean }) | null;
    try {
      expect({ data: ramp(new Uint8Array(4)) }).toEqual({ data: new Uint8Array([3, 10, 17, 25]) });
    } catch (caught) {
      error = caught as typeof error;
    }
    expect(error?.message).toBe('expected { …(1) } to deeply equal { …(1) }');
    expect(error?.showDiff).toBe(true);
    expect(error?.actual).toEqual({ data: new Uint8Array([3, 10, 17, 24]) });
  });

  it('documents the one divergence: expando properties on byte-equal arrays are not compared', () => {
    const a = ramp(new Uint8Array(8));
    const b = Object.assign(ramp(new Uint8Array(8)), { label: 'extra' });
    expect(defaultEqual(a, b)).toBe(false);
    expect(passes(() => expect(a).toEqual(b))).toBe(true);
  });
});
