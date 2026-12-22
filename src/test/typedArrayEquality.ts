import { Buffer } from 'node:buffer';

/*
 * Vitest's default deep equality walks a typed array element by element and then compares `Object.entries` of both
 * sides, which costs seconds per megabyte (a 1000x1000 RGBA raster takes about 3.4 s). This tester answers the common
 * case, two typed arrays with the same bytes, with one byte compare. It only ever answers "equal": unequal bytes,
 * different constructors and anything else return `undefined`, so vitest's own comparison and its failure diff run
 * exactly as before. That is what makes floats safe here: the same bytes are the same values to vitest (it holds NaN
 * equal to NaN and 0 unequal to -0), while different bytes that may still be equal, two NaN payloads, are left to it.
 *
 * Known difference from the default path: own non-index properties set on a typed array (expandos) are not compared
 * when the bytes are equal. Checking them would re-enumerate every index and bring the cost back.
 */

const BYTE_COMPARABLE = new Set<unknown>([
  Int8Array,
  Uint8Array,
  Uint8ClampedArray,
  Int16Array,
  Uint16Array,
  Int32Array,
  Uint32Array,
  BigInt64Array,
  BigUint64Array,
  Float32Array,
  Float64Array,
]);

/** How often the tester ran and how it answered; tests read this to show the fast path is reached. */
export const typedArrayEqualityStats = { equal: 0, deferred: 0 };

function bytesOf(view: ArrayBufferView): Buffer {
  return Buffer.from(view.buffer, view.byteOffset, view.byteLength);
}

export function typedArrayBytesEqual(a: unknown, b: unknown): boolean | undefined {
  if (
    !ArrayBuffer.isView(a)
    || !ArrayBuffer.isView(b)
    || a.constructor !== b.constructor
    || !BYTE_COMPARABLE.has(a.constructor)
    || a.byteLength !== b.byteLength
  ) {
    return undefined;
  }
  if (Buffer.compare(bytesOf(a), bytesOf(b)) === 0) {
    typedArrayEqualityStats.equal += 1;
    return true;
  }
  typedArrayEqualityStats.deferred += 1;
  return undefined;
}
