/**
 * Retained-allocation billing for a typed array's backing store.
 *
 * A view's `byteLength` is a lower bound, never the retained cost: the view
 * pins the whole buffer, and a resizable or growable buffer can still expand
 * after the record that owns it has been admitted. Its maximum capacity is
 * therefore the only stable charge a history or admission budget can hold.
 *
 * The capacity getter lives on the `ArrayBuffer` / `SharedArrayBuffer`
 * prototypes and throws for a receiver of the other kind, so every probe is
 * guarded and a refused probe reads as "not resizable" rather than as zero.
 *
 * Fail direction: `retainedBufferBytes` bills an unreadable or out-of-range
 * capacity as `Number.MAX_SAFE_INTEGER`, refusing work rather than admitting
 * an allocation no budget can account for.
 */

function intrinsicBufferMaxByteLength(prototype: object, buffer: ArrayBufferLike): number | null {
  try {
    const getter = Object.getOwnPropertyDescriptor(prototype, 'maxByteLength')?.get;
    const value = getter?.call(buffer);
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
  } catch {
    return null;
  }
}

/** Bytes the buffer may grow to; its current size when it is not resizable. */
export function bufferMaxCapacityBytes(buffer: ArrayBufferLike): number {
  const maxByteLength = intrinsicBufferMaxByteLength(ArrayBuffer.prototype, buffer)
    ?? (typeof SharedArrayBuffer === 'undefined'
      ? null
      : intrinsicBufferMaxByteLength(SharedArrayBuffer.prototype, buffer));

  return maxByteLength ?? buffer.byteLength;
}

/** `bufferMaxCapacityBytes` clamped to a safe, non-negative integer charge. */
export function retainedBufferBytes(buffer: ArrayBufferLike): number {
  const bytes = bufferMaxCapacityBytes(buffer);

  return Number.isSafeInteger(bytes) && bytes >= 0 ? bytes : Number.MAX_SAFE_INTEGER;
}
