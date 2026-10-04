import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDocument } from '@/model/Document';
import type { SavedSelection } from '@/model/SavedSelection';
import { captureRecoverySavedSelections, hydrateRecoverySavedSelections, recoverySavedSelectionsBytes } from './recoverySavedSelections';
import { isTiledRecoverySession, loadRecoverySession, loadTiledRecoverySnapshot, saveTiledRecoverySession } from './sessionRecovery';

function selection(id = 'selection'): SavedSelection {
  return { id, name: 'Subject', width: 3, height: 2, bounds: { x: 1, y: 0, w: 2, h: 2 }, feather: 1.5,
    encoding: 'raw8', data: new Uint8Array([1, 127, 254, 255]) };
}

describe('named selection recovery contracts', () => {
  it('round-trips exact descriptors and bytes without retaining mutable native coverage', async () => {
    const original = selection();
    const payload = captureRecoverySavedSelections([original]);
    expect(recoverySavedSelectionsBytes(payload)).toBe(4);
    original.data.fill(0);
    const restored = await hydrateRecoverySavedSelections({ savedSelections: payload });
    expect(restored).toEqual([{ ...selection(), data: new Uint8Array([1, 127, 254, 255]) }]);
    expect(restored[0]?.data).not.toBe(original.data);
  });

  it('preserves RLE bytes and ordering, including dimensions predating a resize', async () => {
    const first = { ...selection('first'), encoding: 'rle8' as const, data: new Uint8Array([128, 4]) };
    const second = selection('second');
    const restored = await hydrateRecoverySavedSelections({ savedSelections: captureRecoverySavedSelections([first, second]) });
    expect(restored).toEqual([first, second]);
  });

  it('treats only absent payload as legacy and rejects present undefined or null', async () => {
    await expect(hydrateRecoverySavedSelections({})).resolves.toEqual([]);
    await expect(hydrateRecoverySavedSelections({ savedSelections: undefined })).rejects.toThrow();
    await expect(hydrateRecoverySavedSelections({ savedSelections: null })).rejects.toThrow();
  });

  it.each(['duplicate', 'bounds', 'capacity'] as const)('rejects invalid %s before materializing any Blob', async kind => {
    const payload = captureRecoverySavedSelections([selection()]);
    const read = vi.spyOn(payload[0]!.coverage, 'arrayBuffer');
    const invalid = kind === 'duplicate' ? [payload[0], payload[0]]
      : kind === 'capacity' ? Array.from({ length: 9 }, (_, index) => ({ ...payload[0], id: String(index) }))
        : [payload[0], { ...payload[0], id: 'bad', bounds: { x: 3, y: 0, w: 2, h: 2 } }];
    await expect(hydrateRecoverySavedSelections({ savedSelections: invalid })).rejects.toThrow();
    expect(read).not.toHaveBeenCalled();
  });

  it('rejects corrupt RLE coverage after descriptor admission', async () => {
    const descriptor = { ...selection(), encoding: 'rle8', coverage: new Blob([new Uint8Array([128, 3])]) };
    await expect(hydrateRecoverySavedSelections({ savedSelections: [descriptor] })).rejects.toThrow();
  });
});

describe('named selections in coherent checkpoints', () => {
  beforeEach(() => { vi.stubGlobal('indexedDB', new IDBFactory()); vi.stubGlobal('IDBKeyRange', IDBKeyRange); });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it('saves changed named metadata on the same native document and hydrates only the captured checkpoint', async () => {
    const document = createDocument({ name: 'Selection source', width: 3, height: 2 });
    const records = [selection()];
    const options = { document, tabId: 'named-cache', viewport: { zoom: 1, panX: 0, panY: 0 },
      readLayerPixels: () => null, readMaskPixels: () => null, savedSelections: records };
    expect((await saveTiledRecoverySession(options)).status).toBe('saved');
    const offer = await loadRecoverySession(options.tabId);
    if (!offer || !isTiledRecoverySession(offer)) throw new Error('Expected tiled offer.');
    const snapshot = await loadTiledRecoverySnapshot(offer);
    if (!snapshot) throw new Error('Expected snapshot.');
    const changed = [{ ...records[0]!, name: 'Renamed subject' }];
    expect((await saveTiledRecoverySession({ ...options, savedSelections: changed })).status).toBe('saved');
    expect(await hydrateRecoverySavedSelections(snapshot.session)).toEqual(records);
    const newer = await loadRecoverySession(options.tabId);
    if (!newer || !isTiledRecoverySession(newer)) throw new Error('Expected updated tiled offer.');
    expect(newer.checkpointId).not.toBe(offer.checkpointId);
    expect(await hydrateRecoverySavedSelections(newer)).toEqual(changed);
    snapshot.release();
  });
});
