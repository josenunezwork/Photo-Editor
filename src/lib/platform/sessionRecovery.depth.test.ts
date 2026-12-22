import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';

import {
  clearRecoverySession, isTiledRecoverySession, loadRecoverySession, loadTiledRecoveryDepth, loadTiledRecoveryPixels, loadTiledRecoverySnapshot,
  migrateRecoveryDocumentMetadata, saveTiledRecoverySession, type SaveTiledRecoverySessionOptions, type StoredTiledSession,
} from './sessionRecovery';
import { IndexedDbTileStore, type PixelRect } from './tileStore';

const TAB = 'depth-tab';
// The 8-bit grid stays one resource; the 16-bit grid, twice as wide, passes 4 MP and is stored in tiles.
const WIDTH = 1601;
const HEIGHT = 1301;

function halfBits(): Uint16Array {
  const data = new Uint16Array(WIDTH * HEIGHT * 4);
  for (let i = 0; i < data.length; i += 1) data[i] = (i * 40_503) & 0x3bff;
  return data;
}

/** The checkpoint readers over plain arrays, with the revision and dirty rectangle a real renderer gives. */
function source(half: Uint16Array) {
  const eight = new Uint8Array(WIDTH * HEIGHT * 4).fill(90);
  const reads: Array<PixelRect | 'whole'> = [];
  const state = { revision: 1, dirty: null as PixelRect | null };
  const options = {
    readLayerPixels: () => ({ width: WIDTH, height: HEIGHT, data: eight.slice() }),
    readMaskPixels: () => null,
    readLayerPixelRevision: () => `r${state.revision}`,
    readLayerDirtyRect: () => state.dirty,
    readLayerDeepPixels: async (_layer: Layer, rect?: PixelRect) => {
      reads.push(rect ?? 'whole');
      const area = rect ?? { x: 0, y: 0, w: WIDTH, h: HEIGHT };
      const out = new Uint16Array(area.w * area.h * 4);
      for (let y = 0; y < area.h; y += 1) {
        const from = ((area.y + y) * WIDTH + area.x) * 4;
        out.set(half.subarray(from, from + area.w * 4), y * area.w * 4);
      }
      return { width: area.w * 2, height: area.h, data: new Uint8Array(out.buffer) };
    },
    transferReadbackBuffers: true,
  } satisfies Partial<SaveTiledRecoverySessionOptions>;
  return { options, reads, state, eight };
}

function photo(bitDepth?: 16) {
  return createDocument({ name: 'Photo', width: WIDTH, height: HEIGHT, bitDepth, layers: [createRasterLayer({ name: 'Photo', width: WIDTH, height: HEIGHT })] });
}

const save = (document: ReturnType<typeof photo>, options: ReturnType<typeof source>['options']) =>
  saveTiledRecoverySession({ document, tabId: TAB, viewport: { zoom: 1, panX: 0, panY: 0 }, ...options });

async function offer(): Promise<StoredTiledSession> {
  const session = await loadRecoverySession(TAB);
  if (!session || !isTiledRecoverySession(session)) throw new Error('No tiled checkpoint was stored.');
  return session;
}

async function restore(session: StoredTiledSession) {
  const snapshot = await loadTiledRecoverySnapshot(session);
  if (!snapshot) return null;
  const refs = snapshot.session.layerResources[0]!;
  const deep = refs.deepSource ? await loadTiledRecoveryDepth(snapshot, refs.deepSource) : null;
  return { deep, eight: await loadTiledRecoveryPixels(snapshot, refs.source!) };
}

const same = (a: ArrayLike<number> | undefined, b: ArrayLike<number>) => a?.length === b.length && Array.prototype.every.call(a, (value: number, i: number) => value === b[i]);

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
});
afterEach(async () => {
  await clearRecoverySession(TAB);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('a 16-bit document’s recovery copy', () => {
  it('holds every 16-bit value beside the 8-bit pixels, and after a stroke reads again only the tiles it touched', async () => {
    const half = halfBits();
    const { options, reads, state, eight } = source(half);
    const document = photo(16);
    expect((await save(document, options)).status).toBe('saved');
    const first = await offer();
    expect(migrateRecoveryDocumentMetadata(first.document).bitDepth).toBe(16);
    expect(first.layerResources[0]!.source!.tiles).toBeUndefined();
    // The record lists what every reader restores from; one that lists more is refused by a reader without 16-bit support.
    const record = await new IndexedDbTileStore().loadDocument(first.tileDocumentId);
    expect(record?.resourceIds).toEqual([`source/${document.layers[0]!.id}`]);
    expect(record?.resourceHashes).toEqual([first.layerResources[0]!.source!.contentHash]);
    expect(first.layerResources[0]!.deepSource).toMatchObject({ width: WIDTH * 2, height: HEIGHT, format: 'rgba8' });
    const back = await restore(first);
    expect(back?.deep).toMatchObject({ format: 'rgba16f-linear', width: WIDTH, height: HEIGHT });
    expect(same(back?.deep?.data, half)).toBe(true);
    expect(same(back?.eight?.data, eight)).toBe(true);

    // One pixel, in the last column, where the right-hand tiles are not a full tile wide.
    half[((700 * WIDTH) + WIDTH - 1) * 4 + 1] = 0x2abc;
    reads.length = 0;
    state.revision = 2;
    state.dirty = { x: WIDTH - 1, y: 700, w: 1, h: 1 };
    expect((await save({ ...document, revision: 2 }, options)).status).toBe('saved');
    expect(reads).toEqual([{ x: 1536, y: 512, w: 65, h: 512 }]);
    expect(same((await restore(await offer()))?.deep?.data, half)).toBe(true);
  }, 60_000);

  it('never restores 16-bit values an edit has replaced: a stroke, a whole-layer filter, Undo, an 8-bit upload, a save that left them out', async () => {
    const half = halfBits();
    const { options, state } = source(half);
    let document = photo(16);
    const original = half.slice();
    const checkpoint = async (edit: string, dirty: PixelRect | null, extra: Partial<SaveTiledRecoverySessionOptions> = {}) => {
      state.revision += 1;
      state.dirty = dirty;
      document = { ...document, revision: document.revision + 1 };
      expect((await save(document, { ...options, ...extra } as typeof options)).status, edit).toBe('saved');
      return (await restore(await offer()))?.deep?.data;
    };
    expect(same(await checkpoint('open', null), half)).toBe(true);

    for (let y = 500; y < 530; y += 1) half.fill(0x2111, (y * WIDTH + 760) * 4, (y * WIDTH + 780) * 4);
    expect(same(await checkpoint('stroke across four tiles', { x: 760, y: 500, w: 20, h: 30 }), half)).toBe(true);
    for (let i = 0; i < half.length; i += 1) half[i] = half[i]! ^ 1;
    expect(same(await checkpoint('filter', null), half)).toBe(true);
    half.set(original);
    expect(same(await checkpoint('undo', null), half)).toBe(true);
    // A filter that runs in 8 bits leaves only 8-bit values in the layer.
    half.fill(0x3c00);
    expect(same(await checkpoint('8-bit upload', null), half)).toBe(true);

    // A copy saved without its 16-bit values must not hand the next, partial save the older ones to reuse.
    half.fill(0x3801, 0, 4_000);
    const starved = await checkpoint('no room', { x: 0, y: 0, w: 1000, h: 1 }, { readLayerDeepPixels: async () => { throw new DOMException('full', 'QuotaExceededError'); } });
    expect(starved).toBeUndefined();
    half.fill(0x3802, 8_000, 8_004);
    expect(same(await checkpoint('room again', { x: 399, y: 1, w: 1, h: 1 }), half)).toBe(true);
  }, 90_000);

  it('stores no 16-bit values for an 8-bit document', async () => {
    const { options, reads } = source(halfBits());
    expect((await save(photo(), options)).status).toBe('saved');
    expect(reads).toEqual([]);
    expect((await offer()).layerResources[0]).not.toHaveProperty('deepSource');
  }, 60_000);

  it('gives way to the 8-bit copy when the 16-bit one cannot be stored', async () => {
    const { options } = source(halfBits());
    const result = await save(photo(16), { ...options, readLayerDeepPixels: async () => { throw new DOMException('full', 'QuotaExceededError'); } });
    expect(result.status).toBe('saved');
    const session = await offer();
    expect(session.layerResources[0]).not.toHaveProperty('deepSource');
    expect((await restore(session))?.eight).toBeTruthy();
  }, 60_000);

  it('still restores the 8-bit pixels when the 16-bit ones are damaged', async () => {
    const { options, eight } = source(halfBits());
    await save(photo(16), options);
    const session = await offer();
    const [tile] = session.layerResources[0]!.deepSource!.tiles!;
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('gimpshop-tile-checkpoints');
      request.onerror = () => { reject(request.error); };
      request.onsuccess = () => {
        const store = request.result.transaction('resources', 'readwrite');
        store.objectStore('resources').delete(tile!.contentHash);
        store.oncomplete = () => { request.result.close(); resolve(); };
      };
    });
    const back = await restore(session);
    expect(back?.deep).toBeNull();
    expect(same(back?.eight?.data, eight)).toBe(true);
  }, 60_000);
});
