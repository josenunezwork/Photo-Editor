import { describe, expect, it } from 'vitest';
import { EMBEDDED_SOURCE_MAX_BYTES } from '@/model/EmbeddedSource';
import { photoshopSourceRegistry } from './photoshopEmbeddedSources';

describe('PSD embedded source admission', () => {
  it('binds exact IDs once and owns an immutable copy', async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const registry = photoshopSourceRegistry([{ id: 'x', name: '../../hostile.psb', data: bytes }], () => true);
    const first = registry.bind('x').originalSourceId!;
    expect(registry.bind('x').originalSourceId).toBe(first);
    expect(Object.keys(registry.assets)).toEqual([first]);
    bytes.fill(0);
    expect([...new Uint8Array(await registry.assets[first]!.arrayBuffer())]).toEqual([1, 2, 3]);
  });
  it('rejects a view that differs from the structurally proven span', () => {
    const input = new Uint8Array([1, 2, 1, 2]);
    const proofs = new Map([['x', { id: 'x', offset: 0, length: 2 }]]);
    const registry = photoshopSourceRegistry([{ id: 'x', name: 'x', data: input.subarray(2) }], () => true, input, proofs);
    expect(registry.bind('x').loss).toBeTruthy();
  });
  it('accepts an exact proof in a nonzero-offset input and rejects a different buffer', () => {
    const backing = new Uint8Array([0, 1, 2, 3, 0]);
    const input = backing.subarray(1, 4);
    const proofs = new Map([['x', { id: 'x', offset: 1, length: 2 }]]);
    const valid = photoshopSourceRegistry([{ id: 'x', name: 'x', data: input.subarray(1) }], () => true, input, proofs);
    expect(valid.bind('x').originalSourceId).toBeTruthy();
    // Same offset and length as the proof, in another buffer: only buffer identity can refuse it.
    const wrongBuffer = photoshopSourceRegistry([{ id: 'x', name: 'x', data: new Uint8Array(new Uint8Array([0, 0, 2, 3]).buffer, 2, 2) }], () => true, input, proofs);
    expect(wrongBuffer.bind('x').loss).toBeTruthy();
  });
  it('rejects missing, ambiguous, external and over-limit records before reserving', () => {
    let reservations = 0;
    const registry = photoshopSourceRegistry([
      { id: 'duplicate', name: 'a', data: new Uint8Array([1]) },
      { id: 'duplicate', name: 'b', data: new Uint8Array([1]) },
      { id: 'external', name: 'c', data: new Uint8Array([1]), linkedFile: { fileSize: 1, name: '', fullPath: '../../x', originalPath: '', relativePath: '' } },
      { id: 'large', name: 'd', data: new Uint8Array(EMBEDDED_SOURCE_MAX_BYTES + 1) },
    ], () => { reservations++; return true; });
    for (const id of ['missing', 'duplicate', 'external', 'large']) expect(registry.bind(id).loss).toBeTruthy();
    expect(reservations).toBe(0);
    expect(Object.keys(registry.assets)).toHaveLength(0);
  });
});
