/**
 * Shared byte-buffer helpers.
 */
import { Inflate, inflateSync, Unzlib, unzlibSync } from 'fflate';

/**
 * Joins byte runs into one new `Uint8Array`.
 *
 * Sizes the destination from the parts' `byteLength`, so a part that is a view
 * into a larger buffer contributes only its own window — copying the whole
 * backing store instead is the mistake this prevents.
 */
export function concatenateBytes(parts: readonly Uint8Array[]): Uint8Array {
  const byteLength = parts.reduce((total, part) => total + part.byteLength, 0);
  const bytes = new Uint8Array(byteLength);
  let offset = 0;

  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.byteLength;
  }

  return bytes;
}

/** Deflate expands at most about 1,032:1, so this much input is at most about 66 MB of work however it was built. */
const ONE_CALL_BYTES = 64 * 1024;
/** Input that gives nothing out for this long has ended, or never will. fflate keeps and recopies it. */
const MAX_IDLE_BYTES = 256 * 1024;

/**
 * Unpacks a deflate (or zlib) stream from a file nobody vouches for: at most `limit + 1` bytes, so a longer result means
 * "too long". fflate's fixed-output call keeps to its buffer but still unpacks everything, and 3 MB can hold minutes of
 * that; so a larger stream is fed in slices and dropped once it passes the limit. Throws on damaged data.
 */
export function inflateWithin(data: Uint8Array, limit: number, zlib = false): Uint8Array {
  const out = new Uint8Array(limit + 1);
  if (data.length <= ONE_CALL_BYTES) return (zlib ? unzlibSync : inflateSync)(data, { out });
  let written = 0;
  const stream = new (zlib ? Unzlib : Inflate)((chunk) => {
    const part = chunk.subarray(0, out.length - written);
    out.set(part, written);
    written += part.length;
  });
  let idle = 0;
  for (let at = 0; at < data.length && written <= limit; at += ONE_CALL_BYTES) {
    const before = written;
    stream.push(data.subarray(at, at + ONE_CALL_BYTES), at + ONE_CALL_BYTES >= data.length);
    idle = written > before ? 0 : idle + ONE_CALL_BYTES;
    if (idle > MAX_IDLE_BYTES) throw new Error('The compressed data does not end where it should.');
  }
  return out.subarray(0, written);
}
