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

import { resetRegionTileCodecForTests } from './regionTileCodec';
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
