import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { sha256Blob, sha256Bytes } from './digest';

/** A SubtleCrypto that records what it was handed and hashes it with node's own SHA-256. */
function recordingSubtle() {
  const inputs: Uint8Array[] = [];
  const subtle = {
    digest: async (_algorithm: string, data: Uint8Array) => {
      inputs.push(data);
      return new Uint8Array(createHash('sha256').update(data).digest()).buffer;
    },
  } as unknown as SubtleCrypto;
  return { subtle, inputs };
}

function syntheticBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  for (let index = 0; index < length; index += 1) bytes[index] = (index * 2654435761) >>> 24;
  return bytes;
}

describe('sha256Bytes', () => {
  it('hashes a photo-sized buffer in place instead of copying it first', async () => {
    const bytes = syntheticBytes(4 * 1024 * 1024);
    const { subtle, inputs } = recordingSubtle();

    const digest = await sha256Bytes(bytes, { subtle });

    expect(inputs).toHaveLength(1);
    // One full-size copy per hash before; none now.
    expect(inputs[0]!.buffer).toBe(bytes.buffer);
    expect(digest).toBe(createHash('sha256').update(bytes).digest('hex'));
  });

  it('hashes only the viewed bytes of a sub-view', async () => {
    const backing = syntheticBytes(1024);
    const view = backing.subarray(100, 700);
    const { subtle, inputs } = recordingSubtle();

    expect(await sha256Bytes(view, { subtle })).toBe(createHash('sha256').update(view).digest('hex'));
    expect(inputs[0]!.byteOffset).toBe(100);
    expect(inputs[0]!.byteLength).toBe(600);
  });

  it('still copies a view over a SharedArrayBuffer, which WebCrypto refuses', async () => {
    const shared = new Uint8Array(new SharedArrayBuffer(64));
    shared.set(syntheticBytes(64));
    const { subtle, inputs } = recordingSubtle();

    expect(await sha256Bytes(shared, { subtle })).toBe(createHash('sha256').update(shared).digest('hex'));
    expect(inputs[0]!.buffer).toBeInstanceOf(ArrayBuffer);
  });

  it('keeps a domain-separated digest unchanged', async () => {
    const bytes = syntheticBytes(256);
    const expected = createHash('sha256').update(Buffer.concat([Buffer.from('demo/v1\u0000'), bytes])).digest('hex');
    expect(await sha256Bytes(bytes, { domain: 'demo/v1' })).toBe(expected);
  });

  it('digests the bytes as they were when called, with the real WebCrypto', async () => {
    const bytes = syntheticBytes(1024 * 1024);
    const expected = createHash('sha256').update(bytes).digest('hex');
    const pending = sha256Bytes(bytes);
    bytes.fill(0);
    expect(await pending).toBe(expected);
  });

  it('gives the same digest for a blob as for its bytes', async () => {
    const bytes = syntheticBytes(3 * 1024 * 1024 + 17);
    expect(await sha256Blob(new Blob([bytes.slice().buffer]))).toBe(createHash('sha256').update(bytes).digest('hex'));
  });
});
