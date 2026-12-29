import { deflateSync, inflateSync } from 'fflate';
import { describe, expect, it, vi } from 'vitest';

import { pageTransitionDocument, hydrateDocumentResources } from '@/ui/canvas/hooks/documentTabPaging';
import { createBlankDocument } from '@/model/Document';
import type { Compositor } from '@/engine/Compositor';
import { createHistoryState, undoCommand, redoCommand } from '@/state/history';
import { useEditorStore } from '@/state/editorStore';
import type { RawTextureTileSnapshot } from '@/engine/gl/rawTextureTileSnapshot';

const spillMockState = vi.hoisted(() => ({
  records: new Map<string, Uint8Array>(),
  nextWriteResult: null as ('opfs' | 'idb' | 'quota' | 'unavailable' | 'throw') | null,
}));
const records = spillMockState.records;

vi.mock('./regionTileSpillStore', () => ({
  createRegionTileSpillId: () => 'spill-1',
  deleteRegionTileSpillRecord: async (id: string) => { spillMockState.records.delete(id); },
  isRegionTileSpillAvailable: () => true,
  readRegionTileSpillRecord: async (id: string) => spillMockState.records.get(id) ?? null,
  writeRegionTileSpillRecord: async (id: string, bytes: Uint8Array) => {
    const override = spillMockState.nextWriteResult;
    spillMockState.nextWriteResult = null;
    if (override === 'throw') {
      throw new Error('Injected storage write crash');
    }
    if (override === 'quota' || override === 'unavailable') {
      return override;
    }
    spillMockState.records.set(id, bytes.slice());
    return override ?? 'opfs';
  },
}));

import * as regionTileCodec from './regionTileCodec';
import { loadRegionTileCodec, resetRegionTileCodecForTests } from './regionTileCodec';
import { createCompatibleRegionTileDiffCommandParts } from './regionTileHistory';
import { deserializeRetainedTilePair, spillBlobNeedsCodec } from './regionTileSpillSerialization';

function halfTile(values: number[]): RawTextureTileSnapshot {
  return { role: 'resource-color', storage: 'rgba16f-half', x: 0, y: 0, width: 2, height: 1, glY: 0, data: new Uint16Array(values) };
}

describe('region tile history — half-float layer tiles through the spill store', () => {
  it('restores the exact half-float words after a spill and hydrate', async () => {
    const before = halfTile([0x3c00, 0x0000, 0x3800, 0x3c00, 0x1234, 0xabcd, 0x7bff, 0x3c00]);
    const after = halfTile([0x0001, 0x8000, 0x3555, 0x3c00, 0x4000, 0xc000, 0x0400, 0x3bff]);
    const restore = vi.fn();
    const parts = createCompatibleRegionTileDiffCommandParts(
      { layerId: 'layer', kind: 'layer' },
      { before: [before], after: [after], bytes: 32 },
      () => ({ restoreDrawableTilesChecked: restore }),
    );

    expect(parts.memoryBytes).toBe(32);
    expect(await parts.spill.beginSpill()).toBe(true);
    expect(parts.spill.residentMemoryBytes()).toBe(0);
    expect(parts.spill.needsHydration()).toBe(true);
    expect(await parts.spill.hydrate()).toBe(true);

    parts.undo();
    const [, , restored, expected] = restore.mock.calls[0]!;
    expect(restored[0].storage).toBe('rgba16f-half');
    expect(restored[0].data).toBeInstanceOf(Uint16Array);
    expect(Array.from(restored[0].data)).toEqual(Array.from(before.data as Uint16Array));
    expect(Array.from(expected[0].data)).toEqual(Array.from(after.data as Uint16Array));
    parts.dispose();
  });

  it('writes a spill that was asked for before the codec arrived, and stays replayable meanwhile', async () => {
    resetRegionTileCodecForTests();
    records.clear();
    const before = halfTile([1, 2, 3, 4, 5, 6, 7, 8]);
    const after = halfTile([8, 7, 6, 5, 4, 3, 2, 1]);
    const restore = vi.fn();
    const parts = createCompatibleRegionTileDiffCommandParts(
      { layerId: 'layer', kind: 'layer' },
      { before: [before], after: [after], bytes: 32 },
      () => ({ restoreDrawableTilesChecked: restore }),
    );

    const spilled = parts.spill.beginSpill();
    expect(records.size).toBe(0);
    expect(parts.spill.beginSpill()).toBe(spilled);
    parts.undo();
    expect(restore).toHaveBeenCalledTimes(1);

    expect(await spilled).toBe(true);
    expect(records.size).toBe(1);
    // The replay during the wait keeps the tiles in memory; the record on disk is a spare copy.
    expect(parts.spill.needsHydration()).toBe(false);
    parts.redo();
    expect(restore).toHaveBeenCalledTimes(2);

    expect(await parts.spill.beginSpill()).toBe(true);
    expect(parts.spill.needsHydration()).toBe(true);
    expect(await parts.spill.hydrate()).toBe(true);
    parts.undo();
    const [, , restored] = restore.mock.calls[2]!;
    expect(Array.from(restored[0].data)).toEqual(Array.from(before.data as Uint16Array));
    parts.dispose();
    expect(records.size).toBe(0);
  });

  it('writes nothing when the command is retired while the codec is still loading', async () => {
    resetRegionTileCodecForTests();
    records.clear();
    const parts = createCompatibleRegionTileDiffCommandParts(
      { layerId: 'layer', kind: 'layer' },
      { before: [halfTile([1, 2, 3, 4, 5, 6, 7, 8])], after: [halfTile([8, 7, 6, 5, 4, 3, 2, 1])], bytes: 32 },
      () => ({ restoreDrawableTilesChecked: vi.fn() }),
    );

    const spilled = parts.spill.beginSpill();
    parts.dispose();

    expect(await spilled).toBe(false);
    expect(records.size).toBe(0);
  });

  it('skips loadRegionTileCodec when spilling and hydrating rgba16f-half and rgba16f-float32 tiles', async () => {
    resetRegionTileCodecForTests();
    records.clear();
    const loadSpy = vi.spyOn(regionTileCodec, 'loadRegionTileCodec');
    try {
      const before = halfTile([0x3c00, 0x0001, 0x3800, 0x3c00, 0x1234, 0xabcd, 0x7bff, 0x3c00]);
      const after = halfTile([0x0002, 0x8000, 0x3555, 0x3c00, 0x4000, 0xc000, 0x0400, 0x3bff]);
      const floatBefore: RawTextureTileSnapshot = {
        role: 'resource-color',
        storage: 'rgba16f-float32',
        x: 2,
        y: 0,
        width: 1,
        height: 1,
        glY: 0,
        data: new Float32Array([0.125, 0.25, 0.5, 1.0]),
      };
      const floatAfter: RawTextureTileSnapshot = {
        role: 'resource-color',
        storage: 'rgba16f-float32',
        x: 2,
        y: 0,
        width: 1,
        height: 1,
        glY: 0,
        data: new Float32Array([0.875, 0.75, 0.5, 1.0]),
      };
      const restore = vi.fn();
      const parts = createCompatibleRegionTileDiffCommandParts(
        { layerId: 'layer', kind: 'layer' },
        { before: [before, floatBefore], after: [after, floatAfter], bytes: 64 },
        () => ({ restoreDrawableTilesChecked: restore }),
      );

      expect(await parts.spill.beginSpill()).toBe(true);
      expect(loadSpy).not.toHaveBeenCalled();
      const stored = records.get('spill-1');
      expect(stored).toBeDefined();
      // First entry header encodingCode is 0 (raw).
      expect(stored![12 + 3]).toBe(0);

      expect(await parts.spill.hydrate()).toBe(true);
      expect(loadSpy).not.toHaveBeenCalled();

      parts.undo();
      const [, , restored, expected] = restore.mock.calls[0]!;
      expect(Array.from(restored[0].data)).toEqual(Array.from(before.data as Uint16Array));
      expect(Array.from(restored[1].data)).toEqual(Array.from(floatBefore.data as Float32Array));
      expect(Array.from(expected[0].data)).toEqual(Array.from(after.data as Uint16Array));
      expect(Array.from(expected[1].data)).toEqual(Array.from(floatAfter.data as Float32Array));
      parts.dispose();
    } finally {
      loadSpy.mockRestore();
    }
  });

  it('loads the codec on demand to hydrate legacy deflated GUS1 half-float spill records', async () => {
    resetRegionTileCodecForTests();
    records.clear();
    const before = halfTile([0x3c00, 0x3c00, 0x3c00, 0x3c00, 0x3800, 0x3800, 0x3800, 0x3c00]);
    const after = halfTile([0x0000, 0x0000, 0x0000, 0x3c00, 0x3400, 0x3400, 0x3400, 0x3c00]);
    const restore = vi.fn();
    const parts = createCompatibleRegionTileDiffCommandParts(
      { layerId: 'layer', kind: 'layer' },
      { before: [before], after: [after], bytes: 32 },
      () => ({ restoreDrawableTilesChecked: restore }),
    );

    expect(await parts.spill.beginSpill()).toBe(true);
    // Replace the stored spill blob with a legacy main-shaped encodingCode=1 deflated GUS1 record.
    const rawBefore = new Uint8Array(before.data.buffer, before.data.byteOffset, before.data.byteLength);
    const rawAfter = new Uint8Array(after.data.buffer, after.data.byteOffset, after.data.byteLength);
    const defBefore = deflateSync(rawBefore, { level: 1 });
    const defAfter = deflateSync(rawAfter, { level: 1 });
    const legacyBuf = new ArrayBuffer(12 + 28 + defBefore.byteLength + 28 + defAfter.byteLength);
    const legacy = new Uint8Array(legacyBuf);
    const view = new DataView(legacyBuf);
    legacy.set([0x47, 0x55, 0x53, 0x31], 0);
    view.setUint32(4, 1, true);
    view.setUint32(8, 1, true);
    let offset = 12;
    for (const payload of [defBefore, defAfter]) {
      legacy[offset] = 0; // kindCode: raw
      legacy[offset + 1] = 0; // roleCode: resource-color
      legacy[offset + 2] = 4; // storageCode: rgba16f-half
      legacy[offset + 3] = 1; // encodingCode: deflated (legacy main format)
      view.setInt32(offset + 4, 0, true);
      view.setInt32(offset + 8, 0, true);
      view.setUint32(offset + 12, 2, true);
      view.setUint32(offset + 16, 1, true);
      view.setInt32(offset + 20, 0, true);
      view.setUint32(offset + 24, payload.byteLength, true);
      legacy.set(payload, offset + 28);
      offset += 28 + payload.byteLength;
    }
    records.set('spill-1', legacy);

    resetRegionTileCodecForTests();
    const loadSpy = vi.spyOn(regionTileCodec, 'loadRegionTileCodec');
    try {
      expect(await parts.spill.hydrate()).toBe(true);
      expect(loadSpy).toHaveBeenCalledTimes(1);

      parts.undo();
      const [, , restored, expected] = restore.mock.calls[0]!;
      expect(restored[0].storage).toBe('rgba16f-half');
      expect(restored[0].data).toBeInstanceOf(Uint16Array);
      expect(Array.from(restored[0].data)).toEqual(Array.from(before.data as Uint16Array));
      expect(Array.from(expected[0].data)).toEqual(Array.from(after.data as Uint16Array));
      parts.dispose();
    } finally {
      loadSpy.mockRestore();
    }
  });

  it('defers mask8-raw deflate to background spill, loads the codec on hydrate, and replays without synchronous inflate', async () => {
    resetRegionTileCodecForTests();
    records.clear();
    const makeMask = (pattern: 'solid' | 'banded'): RawTextureTileSnapshot => {
      const w = 64;
      const h = 64;
      const data = new Uint8Array(w * h * 4);
      for (let i = 0; i < w * h; i += 1) {
        const v = pattern === 'solid' ? 255 : (i < 1024 ? 0 : i < 2048 ? 128 : 255);
        data[i * 4] = v;
        data[i * 4 + 1] = v;
        data[i * 4 + 2] = v;
        data[i * 4 + 3] = 255;
      }
      return { role: 'resource-mask', storage: 'rgba8', x: 0, y: 0, width: w, height: h, glY: 0, data };
    };
    const beforeMask = makeMask('solid');
    const afterMask = makeMask('banded');
    const restore = vi.fn();
    const loadSpy = vi.spyOn(regionTileCodec, 'loadRegionTileCodec');
    try {
      const parts = createCompatibleRegionTileDiffCommandParts(
        { layerId: 'mask-1', kind: 'mask' },
        { before: [beforeMask], after: [afterMask], bytes: 0 },
        () => ({ restoreDrawableTilesChecked: restore }),
      );

      // Commit did not load the codec: before is 1-byte solid-mask8, after is 4096-byte mask8-raw.
      expect(loadSpy).not.toHaveBeenCalled();
      expect(parts.memoryBytes).toBe(1 + 64 * 64);

      // Background spill loads codec once and compresses the non-uniform mask8-raw tile to mask8-deflate (code 2).
      expect(await parts.spill.beginSpill()).toBe(true);
      expect(loadSpy).toHaveBeenCalledTimes(1);
      const stored = records.get('spill-1')!;
      expect(stored.byteLength).toBeLessThan(1024);
      // First entry is solid-mask8 (encodingCode 6), second is mask8-deflate (encodingCode 2).
      expect(stored[12 + 3]).toBe(6);
      expect(stored[12 + 28 + 1 + 3]).toBe(2);
      expect(spillBlobNeedsCodec(stored)).toBe(true);

      // Simulate codec unloaded before hydrate.
      resetRegionTileCodecForTests();
      loadSpy.mockClear();
      expect(await parts.spill.hydrate()).toBe(true);
      expect(loadSpy).toHaveBeenCalledTimes(1);

      // Hydrate decoded mask8-deflate back into resident mask8-raw, so synchronous undo/redo need no codec at all.
      resetRegionTileCodecForTests();
      parts.undo();
      parts.redo();
      const [, , restored, expected] = restore.mock.calls[0]!;
      expect(Array.from(restored[0].data)).toEqual(Array.from(beforeMask.data as Uint8Array));
      expect(Array.from(expected[0].data)).toEqual(Array.from(afterMask.data as Uint8Array));
      parts.dispose();
    } finally {
      loadSpy.mockRestore();
    }
  });

  it('spills and hydrates uniform solid-mask8 commands without ever loading the codec', async () => {
    resetRegionTileCodecForTests();
    records.clear();
    const makeSolidMask = (v: number): RawTextureTileSnapshot => {
      const data = new Uint8Array(32 * 32 * 4);
      for (let i = 0; i < 32 * 32; i += 1) {
        data[i * 4] = v;
        data[i * 4 + 1] = v;
        data[i * 4 + 2] = v;
        data[i * 4 + 3] = 255;
      }
      return { role: 'resource-mask', storage: 'rgba8', x: 0, y: 0, width: 32, height: 32, glY: 0, data };
    };
    const beforeMask = makeSolidMask(255);
    const afterMask = makeSolidMask(64);
    const restore = vi.fn();
    const loadSpy = vi.spyOn(regionTileCodec, 'loadRegionTileCodec');
    try {
      const parts = createCompatibleRegionTileDiffCommandParts(
        { layerId: 'mask-1', kind: 'mask' },
        { before: [beforeMask], after: [afterMask], bytes: 0 },
        () => ({ restoreDrawableTilesChecked: restore }),
      );
      expect(parts.memoryBytes).toBe(2);
      expect(await parts.spill.beginSpill()).toBe(true);
      expect(loadSpy).not.toHaveBeenCalled();

      const stored = records.get('spill-1')!;
      expect(stored[12 + 3]).toBe(6);
      expect(stored[12 + 28 + 1 + 3]).toBe(6);
      expect(spillBlobNeedsCodec(stored)).toBe(false);

      expect(await parts.spill.hydrate()).toBe(true);
      expect(loadSpy).not.toHaveBeenCalled();

      parts.undo();
      parts.redo();
      expect(Array.from(restore.mock.calls[0]![2][0].data)).toEqual(Array.from(beforeMask.data as Uint8Array));
      expect(Array.from(restore.mock.calls[1]![2][0].data)).toEqual(Array.from(afterMask.data as Uint8Array));
      parts.dispose();
    } finally {
      loadSpy.mockRestore();
    }
  });

  it('hydrates legacy main-shaped mask8-deflate (code 2) and rgba8-deflate (code 4) GUS1 spill records unchanged', async () => {
    resetRegionTileCodecForTests();
    records.clear();
    const w = 16;
    const h = 16;
    const beforeRgba = new Uint8Array(w * h * 4);
    const beforeGray = new Uint8Array(w * h);
    const afterRgba = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i += 1) {
      const g = i < 128 ? 255 : 64;
      beforeGray[i] = g;
      beforeRgba[i * 4] = g;
      beforeRgba[i * 4 + 1] = g;
      beforeRgba[i * 4 + 2] = g;
      beforeRgba[i * 4 + 3] = 255;
      // Non-canonical RGBA8 mask payload (alpha=200) encoded as legacy rgba8-deflate (code 4).
      afterRgba[i * 4] = 10;
      afterRgba[i * 4 + 1] = 20;
      afterRgba[i * 4 + 2] = 30;
      afterRgba[i * 4 + 3] = 200;
    }
    const beforeMask: RawTextureTileSnapshot = { role: 'resource-mask', storage: 'rgba8', x: 0, y: 0, width: w, height: h, glY: 0, data: beforeRgba };
    const afterMask: RawTextureTileSnapshot = { role: 'resource-mask', storage: 'rgba8', x: 0, y: 0, width: w, height: h, glY: 0, data: afterRgba };
    const restore = vi.fn();
    const parts = createCompatibleRegionTileDiffCommandParts(
      { layerId: 'mask-1', kind: 'mask' },
      { before: [beforeMask], after: [afterMask], bytes: 0 },
      () => ({ restoreDrawableTilesChecked: restore }),
    );
    expect(await parts.spill.beginSpill()).toBe(true);

    // Replace stored spill with a hand-built legacy GUS1 record (encodingCode 2 + encodingCode 4 as main writes it).
    const defBefore = deflateSync(beforeGray, { level: 1 });
    const defAfter = deflateSync(afterRgba, { level: 1 });
    const legacyBuf = new ArrayBuffer(12 + 28 + defBefore.byteLength + 28 + defAfter.byteLength);
    const legacy = new Uint8Array(legacyBuf);
    const view = new DataView(legacyBuf);
    legacy.set([0x47, 0x55, 0x53, 0x31], 0);
    view.setUint32(4, 1, true);
    view.setUint32(8, 1, true);
    let offset = 12;
    for (const [encodingCode, payload] of [[2, defBefore], [4, defAfter]] as const) {
      legacy[offset] = 1; // kindCode: compressed-mask
      legacy[offset + 1] = 1; // roleCode: resource-mask
      legacy[offset + 2] = 1; // storageCode: rgba8
      legacy[offset + 3] = encodingCode;
      view.setInt32(offset + 4, 0, true);
      view.setInt32(offset + 8, 0, true);
      view.setUint32(offset + 12, w, true);
      view.setUint32(offset + 16, h, true);
      view.setInt32(offset + 20, 0, true);
      view.setUint32(offset + 24, payload.byteLength, true);
      legacy.set(payload, offset + 28);
      offset += 28 + payload.byteLength;
    }
    records.set('spill-1', legacy);

    resetRegionTileCodecForTests();
    const loadSpy = vi.spyOn(regionTileCodec, 'loadRegionTileCodec');
    try {
      expect(await parts.spill.hydrate()).toBe(true);
      expect(loadSpy).toHaveBeenCalledTimes(1);
      parts.undo();
      const [, , restored, expected] = restore.mock.calls[0]!;
      expect(Array.from(restored[0].data)).toEqual(Array.from(beforeRgba));
      expect(Array.from(expected[0].data)).toEqual(Array.from(afterRgba));
      parts.dispose();
    } finally {
      loadSpy.mockRestore();
    }
  });

  it('recovers cleanly if background mask spill fails mid-write (crash / quota refusal) and allows retry', async () => {
    resetRegionTileCodecForTests();
    records.clear();
    const w = 16;
    const h = 16;
    const beforeData = new Uint8Array(w * h * 4).fill(255);
    const afterData = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i += 1) {
      const v = i < 64 ? 0 : 255;
      afterData[i * 4] = v;
      afterData[i * 4 + 1] = v;
      afterData[i * 4 + 2] = v;
      afterData[i * 4 + 3] = 255;
    }
    const beforeMask: RawTextureTileSnapshot = { role: 'resource-mask', storage: 'rgba8', x: 0, y: 0, width: w, height: h, glY: 0, data: beforeData };
    const afterMask: RawTextureTileSnapshot = { role: 'resource-mask', storage: 'rgba8', x: 0, y: 0, width: w, height: h, glY: 0, data: afterData };
    const restore = vi.fn();
    const parts = createCompatibleRegionTileDiffCommandParts(
      { layerId: 'mask-1', kind: 'mask' },
      { before: [beforeMask], after: [afterMask], bytes: 0 },
      () => ({ restoreDrawableTilesChecked: restore }),
    );

    // Simulate a crash / rejected write after codec load: resident memory must stay intact and replayable.
    spillMockState.nextWriteResult = 'throw';
    expect(await parts.spill.beginSpill()).toBe(false);
    expect(parts.spill.needsHydration()).toBe(false);
    // The tiles stay resident; spill preparation already deflated them, so they count smaller.
    const compactedBytes = parts.spill.residentMemoryBytes();
    expect(compactedBytes).toBeGreaterThan(0);
    expect(compactedBytes).toBeLessThan(parts.memoryBytes);
    expect(records.size).toBe(0);
    parts.undo();
    expect(Array.from(restore.mock.calls[0]![2][0].data)).toEqual(Array.from(beforeData));

    // Simulate quota refusal: same clean recovery.
    spillMockState.nextWriteResult = 'quota';
    expect(await parts.spill.beginSpill()).toBe(false);
    expect(parts.spill.needsHydration()).toBe(false);
    expect(parts.spill.residentMemoryBytes()).toBe(compactedBytes);
    // History counts it from now on instead of taking it for written: on a full disk memory would have no limit.
    expect(parts.spill.canSpill()).toBe(false);

    // Retry succeeds and round-trips bit-identically.
    expect(await parts.spill.beginSpill()).toBe(true);
    expect(parts.spill.needsHydration()).toBe(true);
    expect(await parts.spill.hydrate()).toBe(true);
    parts.redo();
    expect(Array.from(restore.mock.calls[1]![2][0].data)).toEqual(Array.from(afterData));
    parts.dispose();
  });

  it('fails closed on corrupt solid-mask8, mask8-deflate, mask8-raw, rgba8-deflate, rgba8-raw, and unknown mask encoding codes', () => {
    const codec = { deflateSync, inflateSync };
    const buildMaskBlob = (encodingCode: number, width: number, height: number, payload: Uint8Array): Uint8Array => {
      const buf = new ArrayBuffer(12 + 28 + payload.byteLength);
      const bytes = new Uint8Array(buf);
      const view = new DataView(buf);
      bytes.set([0x47, 0x55, 0x53, 0x31], 0);
      view.setUint32(4, 1, true);
      view.setUint32(8, 0, true);
      bytes[12] = 1; // compressed-mask
      bytes[13] = 1; // resource-mask
      bytes[14] = 1; // rgba8
      bytes[15] = encodingCode;
      view.setUint32(24, width, true);
      view.setUint32(28, height, true);
      view.setUint32(36, payload.byteLength, true);
      bytes.set(payload, 40);
      return bytes;
    };

    // solid-mask8 (code 6) with empty payload, 2-byte payload, or 0x0 tile fails closed.
    expect(deserializeRetainedTilePair(buildMaskBlob(6, 4, 4, new Uint8Array(0)), codec)).toBeNull();
    expect(deserializeRetainedTilePair(buildMaskBlob(6, 4, 4, new Uint8Array([1, 2])), codec)).toBeNull();
    expect(deserializeRetainedTilePair(buildMaskBlob(6, 0, 4, new Uint8Array([255])), codec)).toBeNull();
    // Valid solid-mask8 decodes without codec.
    expect(deserializeRetainedTilePair(buildMaskBlob(6, 4, 4, new Uint8Array([128])), null)).not.toBeNull();

    // mask8-deflate (code 2): missing codec, bad zlib, or wrong inflated length fails closed.
    const validDeflated = deflateSync(new Uint8Array(16).fill(42), { level: 1 });
    expect(deserializeRetainedTilePair(buildMaskBlob(2, 4, 4, validDeflated), null)).toBeNull();
    expect(deserializeRetainedTilePair(buildMaskBlob(2, 4, 4, new Uint8Array([1, 2, 3, 4])), codec)).toBeNull();
    expect(deserializeRetainedTilePair(buildMaskBlob(2, 8, 8, validDeflated), codec)).toBeNull();

    // mask8-raw (code 3) with mismatched length fails closed.
    expect(deserializeRetainedTilePair(buildMaskBlob(3, 4, 4, new Uint8Array(15)), null)).toBeNull();

    // rgba8-deflate (code 4) with missing codec, bad zlib, or wrong inflated length fails closed.
    const validRgbaDeflated = deflateSync(new Uint8Array(16 * 4).fill(99), { level: 1 });
    expect(deserializeRetainedTilePair(buildMaskBlob(4, 4, 4, validRgbaDeflated), null)).toBeNull();
    expect(deserializeRetainedTilePair(buildMaskBlob(4, 4, 4, new Uint8Array([9, 8, 7])), codec)).toBeNull();
    expect(deserializeRetainedTilePair(buildMaskBlob(4, 8, 8, validRgbaDeflated), codec)).toBeNull();

    // rgba8-raw (code 5) with wrong length and unknown code 99 fail closed.
    expect(deserializeRetainedTilePair(buildMaskBlob(5, 4, 4, new Uint8Array(16)), null)).toBeNull();
    expect(deserializeRetainedTilePair(buildMaskBlob(99, 4, 4, new Uint8Array([0])), codec)).toBeNull();
  });

  it('refuses to populate resident tiles if disposed while awaiting loadRegionTileCodec during hydrate', async () => {
    await loadRegionTileCodec();
    records.clear();
    const maskData = new Uint8Array(32 * 32 * 4).fill(255);
    const afterData = new Uint8Array(32 * 32 * 4);
    for (let i = 0; i < 32 * 32; i += 1) {
      const v = i < 512 ? 0 : 255;
      afterData[i * 4] = v;
      afterData[i * 4 + 1] = v;
      afterData[i * 4 + 2] = v;
      afterData[i * 4 + 3] = 255;
    }
    const beforeMask: RawTextureTileSnapshot = {
      role: 'resource-mask', storage: 'rgba8', x: 0, y: 0, width: 32, height: 32, glY: 0, data: maskData,
    };
    const afterMask: RawTextureTileSnapshot = {
      role: 'resource-mask', storage: 'rgba8', x: 0, y: 0, width: 32, height: 32, glY: 0, data: afterData,
    };
    const parts = createCompatibleRegionTileDiffCommandParts(
      { layerId: 'mask-1', kind: 'mask' },
      { before: [beforeMask], after: [afterMask], bytes: 0 },
      () => ({ restoreDrawableTilesChecked: vi.fn() }),
    );
    expect(await parts.spill.beginSpill()).toBe(true);

    resetRegionTileCodecForTests();
    let resolveCodec = null as ((codec: regionTileCodec.RegionTileCodec) => void) | null;
    const deferred = new Promise<regionTileCodec.RegionTileCodec>((resolve) => {
      resolveCodec = resolve;
    });
    const loadSpy = vi.spyOn(regionTileCodec, 'loadRegionTileCodec').mockReturnValue(deferred);
    try {
      const hydrating = parts.spill.hydrate();
      await vi.waitFor(() => {
        expect(loadSpy).toHaveBeenCalledTimes(1);
      });
      parts.dispose();
      resolveCodec!({ deflateSync, inflateSync: (b) => b });
      expect(await hydrating).toBe(false);
      expect(() => parts.undo()).toThrow('Retained raster tile history has been disposed.');
    } finally {
      loadSpy.mockRestore();
    }
  });
});

it('keeps exact native tile words and both History stacks through a full tab page-out and page-in', async () => {
  const document = createBlankDocument(2, 1);
  useEditorStore.getState().setDocument(document);
  const layerId = document.layers[0]!.id;
  const before = halfTile([0x0001, 0x8000, 0x3555, 0x3c00, 0x4000, 0xc000, 0x0400, 0x3bff]);
  const after = halfTile([0x3c00, 0x0000, 0x3800, 0x3c00, 0x1234, 0xabcd, 0x7bff, 0x3c00]);
  let pixels: Uint16Array = new Uint16Array(after.data);
  let page: Uint16Array | null = null;
  let owned: readonly string[] = [];
  const parts = createCompatibleRegionTileDiffCommandParts(
    { layerId, kind: 'layer' }, { before: [before], after: [after], bytes: 32 },
    () => ({ restoreDrawableTilesChecked: (_id, _kind, desired) => { pixels = new Uint16Array(desired[0]!.data); } }),
  );
  const command = { label: 'Paint', do: parts.redo, undo: parts.undo, spill: parts.spill, memoryBytes: parts.memoryBytes };
  let history = { ...createHistoryState(), undoStack: [command], estimatedMemoryBytes: 32 };
  const renderer = { getSourceRevision: () => 0, invalidateLayerCache: vi.fn(), resources: {
    residentLayerResourceIds: () => [layerId], documentResourceIds: () => owned,
    rememberDocumentResourceIds: (_id: string, ids: readonly string[]) => { owned = ids; },
    pageLayerResource: async () => { page = pixels.slice(); pixels = new Uint16Array(); return true; },
    hydrateLayerResource: async () => { if (page) { pixels = page; page = null; } },
  } } as unknown as Compositor;
  const originalUndo = history.undoStack;
  await pageTransitionDocument(renderer, document, history, () => true);
  expect(pixels.length).toBe(0);
  expect(command.spill.needsHydration()).toBe(true);
  expect(history.undoStack).toBe(originalUndo);
  await hydrateDocumentResources(renderer, document);
  expect(pixels).toEqual(after.data);
  await command.spill.hydrate();
  const undone = undoCommand(history); undone.command!.undo(); history = undone.history as typeof history;
  expect(pixels).toEqual(before.data);
  expect(history.redoStack).toEqual([command]);
  const redone = redoCommand(history); redone.command!.do();
  expect(pixels).toEqual(after.data);
  expect(redone.history.undoStack).toEqual([command]);
  parts.dispose();
});

describe('region tile history — flat half-float tiles', () => {
  it('loads the codec and writes a small record for an all-zero half tile', async () => {
    resetRegionTileCodecForTests();
    records.clear();
    const flat = (): RawTextureTileSnapshot => ({
      role: 'resource-color', storage: 'rgba16f-half', x: 0, y: 0, width: 256, height: 256, glY: 0,
      data: new Uint16Array(256 * 256 * 4),
    });
    const loadSpy = vi.spyOn(regionTileCodec, 'loadRegionTileCodec');
    try {
      const parts = createCompatibleRegionTileDiffCommandParts(
        { layerId: 'layer', kind: 'layer' },
        { before: [flat()], after: [flat()], bytes: 2 * 256 * 256 * 8 },
        () => ({ restoreDrawableTilesChecked: vi.fn() }),
      );
      expect(await parts.spill.beginSpill()).toBe(true);
      expect(records.get('spill-1')!.byteLength).toBeLessThan(8192);
      expect(loadSpy).toHaveBeenCalled();
      parts.dispose();
    } finally {
      loadSpy.mockRestore();
    }
  });
});
