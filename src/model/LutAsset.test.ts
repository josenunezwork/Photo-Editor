import { describe, expect, it, vi } from 'vitest';

import { createLutAsset, cloneLutAssets, isLutAssetId, normalizeStoredLutDocument } from './LutAsset';
import { createDocument, pruneUnreferencedLutAssets, withLutAsset } from './Document';
import { createRasterLayer } from './Layer';
import { createAdjustmentNode } from '@/engine/ops/registry';

describe('document LUT assets', () => {
  it('uses a stable content digest and clones the binary payload', async () => {
    const cube = {
      title: 'Identity', size: 2,
      domainMin: [0, 0, 0] as const,
      domainMax: [1, 1, 1] as const,
      data: new Float32Array(24).fill(0.5),
    };
    const first = await createLutAsset('lut-a', cube);
    const second = await createLutAsset('lut-b', cube);
    expect(first.digest).toBe(second.digest);
    const copy = cloneLutAssets({ [first.id]: first });
    expect(copy[first.id]!.data).not.toBe(first.data);
    expect(copy[first.id]!.data).toEqual(first.data);
    const leaked = first.data;
    leaked[0] = 0;
    expect(first.data[0]).toBe(0.5);
    expect(await createLutAsset('lut-c', { ...cube, data: first.data })).toMatchObject({ digest: first.digest });
  });

  it('refuses a cube the document store would drop, instead of admitting an empty slot', async () => {
    // cloneLutAssets silently skips shapes it cannot hold. Before this guard createLutAsset
    // accepted them, and withLutAsset then stored `undefined` under the id, so the next
    // lutAssetForDigest / documentLutAssetBytes call threw on `asset.digest`.
    const flat = { title: null, size: 2, domainMin: [0, 0, 0] as const, domainMax: [0, 1, 1] as const, data: new Float32Array(24) };
    await expect(createLutAsset('lut-flat', flat)).rejects.toThrow('LUT asset shape is invalid.');
    await expect(createLutAsset('lut-one', { ...flat, size: 1, domainMax: [1, 1, 1] as const, data: new Float32Array(3) })).rejects.toThrow('LUT asset shape is invalid.');

    const document = createDocument({ name: 'LUT', width: 1, height: 1 });
    const handBuilt = { id: 'lut-hand', digest: 'sha256:' + '0'.repeat(64), title: null, size: 2, domainMin: [0, 0, 0] as const, domainMax: [0, 1, 1] as const, data: new Float32Array(24) };
    expect(() => withLutAsset(document, handBuilt)).toThrow('LUT asset shape is invalid.');
  });

  it('reuses a content-addressed LUT instead of retaining a second local id', async () => {
    const cube = { title: null, size: 2, domainMin: [0, 0, 0] as const, domainMax: [1, 1, 1] as const, data: new Float32Array(24).fill(0.25) };
    const first = await createLutAsset('lut-first', cube);
    const second = await createLutAsset('lut-second', cube);
    const document = withLutAsset(createDocument({ name: 'LUT', width: 1, height: 1 }), first);
    const repeated = withLutAsset(document, second);
    expect(repeated).toBe(document);
    expect(Object.keys(repeated.lutAssets)).toEqual(['lut-first']);
  });

  it('binds the input domain into the content digest and snapshots source bytes before awaiting', async () => {
    const data = new Float32Array(24).fill(0.25);
    const first = await createLutAsset('lut-domain-a', { title: null, size: 2, domainMin: [0, 0, 0], domainMax: [1, 1, 1], data });
    const second = await createLutAsset('lut-domain-b', { title: null, size: 2, domainMin: [-1, 0, 0], domainMax: [1, 1, 1], data });
    expect(first.digest).not.toBe(second.digest);

    const originalDigest = globalThis.crypto.subtle.digest.bind(globalThis.crypto.subtle);
    const source = new Float32Array(24).fill(0.6);
    const spy = vi.spyOn(globalThis.crypto.subtle, 'digest').mockImplementation(async (algorithm, bytes) => {
      source[0] = 0;
      return originalDigest(algorithm, bytes);
    });
    try {
      const captured = await createLutAsset('lut-snapshot', { title: null, size: 2, domainMin: [0, 0, 0], domainMax: [1, 1, 1], data: source });
      expect(captured.data[0]).toBeCloseTo(0.6, 6);
    } finally {
      spy.mockRestore();
    }
  });

  it.each(['__proto__', 'constructor', 'prototype', '', '../lut'])('rejects prototype or path-like asset ids', (id) => {
    expect(isLutAssetId(id)).toBe(false);
  });

  it('collects assets after the final 3D LUT reference is removed, so repeated import/delete stays bounded', async () => {
    const layer = createRasterLayer({ id: 'layer', name: 'Layer', width: 1, height: 1 });
    let document = createDocument({ name: 'Cycles', width: 1, height: 1, layers: [layer], activeLayerId: layer.id });
    for (let index = 0; index < 16; index += 1) {
      const asset = await createLutAsset('lut-' + index, { title: null, size: 2, domainMin: [0, 0, 0], domainMax: [1, 1, 1], data: new Float32Array(24).fill(index / 32) });
      const withAsset = withLutAsset(document, asset);
      const node = createAdjustmentNode('3d-lut'); node.params.assetId = asset.id; node.params.digest = asset.digest;
      document = { ...withAsset, layers: [{ ...layer, effects: [node] }] };
      document = pruneUnreferencedLutAssets({ ...document, layers: [{ ...layer, effects: [] }] });
      expect(Object.keys(document.lutAssets)).toHaveLength(0);
    }
  });

  it('quarantines forged, non-finite, and missing stored LUT references during async recovery admission', async () => {
    const layer = createRasterLayer({ id: 'stored-layer', name: 'Stored', width: 1, height: 1 });
    const asset = await createLutAsset('stored-lut', { title: null, size: 2, domainMin: [0, 0, 0], domainMax: [1, 1, 1], data: new Float32Array(24).fill(0.4) });
    const node = createAdjustmentNode('3d-lut'); node.params.assetId = asset.id; node.params.digest = asset.digest;
    const forged = { ...asset, data: asset.data }; forged.data[0] = 0.9;
    const finite = await normalizeStoredLutDocument({ ...createDocument({ name: 'Stored', width: 1, height: 1, layers: [{ ...layer, effects: [node] }] }), lutAssets: { [asset.id]: forged } });
    expect(finite.layers[0]!.effects[0]!).toMatchObject({ enabled: false, disabledReason: 'missing-lut-asset' });
    const bad = { ...asset, data: asset.data }; bad.data[0] = Number.NaN;
    const nonfinite = await normalizeStoredLutDocument({ ...finite, lutAssets: { [asset.id]: bad } });
    expect(Object.keys(nonfinite.lutAssets)).toEqual([]);
    const missing = await normalizeStoredLutDocument({ ...finite, lutAssets: undefined });
    expect(missing.layers[0]!.effects[0]!).toMatchObject({ enabled: false, disabledReason: 'missing-lut-asset' });
  });

  it('admits exactly the stored-LUT snapshot that was hashed when the source mutates at the digest await boundary', async () => {
    const asset = await createLutAsset('stored-race', { title: null, size: 2, domainMin: [0, 0, 0], domainMax: [1, 1, 1], data: new Float32Array(24).fill(0.45) });
    const mutable = { ...asset, data: asset.data };
    const originalDigest = globalThis.crypto.subtle.digest.bind(globalThis.crypto.subtle);
    const spy = vi.spyOn(globalThis.crypto.subtle, 'digest').mockImplementation(async (algorithm, bytes) => {
      mutable.data[0] = 0;
      await Promise.resolve();
      return originalDigest(algorithm, bytes);
    });
    try {
      const admitted = await normalizeStoredLutDocument({ ...createDocument({ name: 'Race', width: 1, height: 1 }), lutAssets: { [asset.id]: mutable } });
      expect(admitted.lutAssets[asset.id]!.digest).toBe(asset.digest);
      expect(admitted.lutAssets[asset.id]!.data[0]).toBeCloseTo(0.45, 6);
      expect(mutable.data[0]).toBe(0);
    } finally { spy.mockRestore(); }
  });
});
