import { deflateSync } from 'fflate';
import { describe, expect, it, vi } from 'vitest';

import { pageTransitionDocument, hydrateDocumentResources } from '@/ui/canvas/hooks/documentTabPaging';
import { createBlankDocument } from '@/model/Document';
import type { Compositor } from '@/engine/Compositor';
import { createHistoryState, undoCommand, redoCommand } from '@/state/history';
import { useEditorStore } from '@/state/editorStore';
import type { RawTextureTileSnapshot } from '@/engine/gl/rawTextureTileSnapshot';

const records = vi.hoisted(() => new Map<string, Uint8Array>());

vi.mock('./regionTileSpillStore', () => ({
  createRegionTileSpillId: () => 'spill-1',
  deleteRegionTileSpillRecord: async (id: string) => { records.delete(id); },
  isRegionTileSpillAvailable: () => true,
  readRegionTileSpillRecord: async (id: string) => records.get(id) ?? null,
  writeRegionTileSpillRecord: async (id: string, bytes: Uint8Array) => { records.set(id, bytes.slice()); return 'opfs'; },
}));

import * as regionTileCodec from './regionTileCodec';
import { loadRegionTileCodec, resetRegionTileCodecForTests } from './regionTileCodec';
import { createCompatibleRegionTileDiffCommandParts } from './regionTileHistory';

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

  it('loads the codec when hydrating a spilled mask8-deflate command so synchronous undo succeeds', async () => {
    await loadRegionTileCodec();
    records.clear();
    const makeMask = (v: number): RawTextureTileSnapshot => {
      const data = new Uint8Array(16 * 16 * 4);
      for (let i = 0; i < 16 * 16; i += 1) {
        data[i * 4] = v;
        data[i * 4 + 1] = v;
        data[i * 4 + 2] = v;
        data[i * 4 + 3] = 255;
      }
      return { role: 'resource-mask', storage: 'rgba8', x: 0, y: 0, width: 16, height: 16, glY: 0, data };
    };
    const beforeMask = makeMask(255);
    const afterMask = makeMask(64);
    const restore = vi.fn();
    const parts = createCompatibleRegionTileDiffCommandParts(
      { layerId: 'mask-1', kind: 'mask' },
      { before: [beforeMask], after: [afterMask], bytes: 0 },
      () => ({ restoreDrawableTilesChecked: restore }),
    );

    expect(await parts.spill.beginSpill()).toBe(true);
    // Simulate codec unloaded before hydrate.
    resetRegionTileCodecForTests();
    const loadSpy = vi.spyOn(regionTileCodec, 'loadRegionTileCodec');
    try {
      expect(await parts.spill.hydrate()).toBe(true);
      expect(loadSpy).toHaveBeenCalledTimes(1);
      parts.undo();
      const [, , restored, expected] = restore.mock.calls[0]!;
      expect(Array.from(restored[0].data)).toEqual(Array.from(beforeMask.data as Uint8Array));
      expect(Array.from(expected[0].data)).toEqual(Array.from(afterMask.data as Uint8Array));
      parts.dispose();
    } finally {
      loadSpy.mockRestore();
    }
  });

  it('refuses to populate resident tiles if disposed while awaiting loadRegionTileCodec during hydrate', async () => {
    await loadRegionTileCodec();
    records.clear();
    const maskData = new Uint8Array(16 * 16 * 4).fill(255);
    const afterData = new Uint8Array(16 * 16 * 4);
    for (let i = 0; i < 16 * 16; i += 1) {
      afterData[i * 4 + 3] = 255;
    }
    const beforeMask: RawTextureTileSnapshot = {
      role: 'resource-mask', storage: 'rgba8', x: 0, y: 0, width: 16, height: 16, glY: 0, data: maskData,
    };
    const afterMask: RawTextureTileSnapshot = {
      role: 'resource-mask', storage: 'rgba8', x: 0, y: 0, width: 16, height: 16, glY: 0, data: afterData,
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
