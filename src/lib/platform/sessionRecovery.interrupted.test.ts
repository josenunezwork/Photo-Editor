import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { beforeEach, expect, it, vi } from 'vitest';

import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';

let recovery: typeof import('./sessionRecovery');
beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  vi.resetModules();
  recovery = await import('./sessionRecovery');
});

const VIEW = { zoom: 1, panX: 0, panY: 0 };

/** A photo of three layers; every layer is filled with its own shade, and `reads` lists the layers that were read. */
function photo() {
  const layers = ['a', 'b', 'c'].map((id) => createRasterLayer({ id, name: id, width: 2, height: 2 }));
  const shade = new Map(layers.map(({ id }, at) => [id, (at + 1) * 10])), reads: string[] = [];
  const document = createDocument({ name: 'Photo', width: 2, height: 2, layers, activeLayerId: 'a' });
  const save = (options: Partial<Parameters<typeof recovery.saveTiledRecoverySession>[0]> = {}) => recovery.saveTiledRecoverySession({
    document, tabId: 'tab', viewport: VIEW, readMaskPixels: () => null, readLayerPixelRevision: ({ id }) => `${id}-${shade.get(id)}`,
    readLayerPixels: ({ id }) => { reads.push(id); return { width: 2, height: 2, data: new Uint8Array(16).fill(shade.get(id)!) }; }, ...options,
  });
  return { document, reads, save, shade };
}

async function storedShades(document: Document): Promise<Record<string, number>> {
  const session = await recovery.loadRecoverySession('tab');
  if (!session || !recovery.isTiledRecoverySession(session)) throw new Error('No copy.');
  const snapshot = await recovery.loadTiledRecoverySnapshot(session);
  const found: Record<string, number> = {};
  for (const layer of document.layers as Layer[]) {
    const reference = session.layerResources.find(({ layerId }) => layerId === layer.id)!.source!;
    found[layer.id] = (await recovery.loadTiledRecoveryPixels(snapshot!, reference))!.data[0]!;
  }
  return found;
}

it('a copy that is interrupted again and again goes on where it stopped, and holds every layer as it is at the end', async () => {
  const { document, reads, save, shade } = photo();
  expect((await save({ mayReadNextLayer: () => false })).status).toBe('superseded');
  expect((await save({ mayReadNextLayer: () => false })).status).toBe('superseded');
  expect(reads).toEqual(['a', 'b']);
  // Painted on between two tries: this layer is read again, the other is not.
  shade.set('a', 99);
  expect((await save()).status).toBe('saved');
  expect(reads).toEqual(['a', 'b', 'a', 'c']);
  expect(await storedShades(document)).toEqual({ a: 99, b: 20, c: 30 });
});

it('a photo changed after its pixels were read is stored as it was read, one changed while they were read is not', async () => {
  const { document, reads, save } = photo();
  const during = await save({ isCurrent: () => reads.length < 3, isStillWanted: () => true });
  expect(during.status).toBe('superseded');
  reads.length = 0;
  let released = false;
  const after = await save({ isCurrent: () => !released, isStillWanted: () => true, onPixelsRead: () => { released = true; } });
  expect(after.status).toBe('saved');
  expect(await storedShades(document)).toEqual({ a: 10, b: 20, c: 30 });
});

it('a photo that was saved or closed meanwhile gets no copy', async () => {
  const { save } = photo();
  let released = false;
  expect((await save({ isStillWanted: () => !released, onPixelsRead: () => { released = true; } })).status).toBe('superseded');
  expect(await recovery.loadRecoverySession('tab')).toBeNull();
});

it('a copy that Erase deleted, also from another window, no longer counts as stored', async () => {
  const events = new EventTarget();
  vi.stubGlobal('addEventListener', events.addEventListener.bind(events));
  vi.resetModules();
  recovery = await import('./sessionRecovery');
  const { EMPTY_SAVED_SELECTIONS } = await import('@/model/SavedSelection');
  const { document, save } = photo(), stored = () => recovery.recoveryCopyIsStored('tab', document, (captured) => captured === document, EMPTY_SAVED_SELECTIONS);
  expect(stored()).toBe(false);
  await save();
  expect(stored()).toBe(true);
  events.dispatchEvent(new Event('gimpshop:workspace-erase'));
  expect(stored()).toBe(false);
});

it('a stroke begun and taken back while a layer is read does not stay in a copy', async () => {
  const { document, save, shade } = photo();
  let strokes = 0;
  const steady = { readLayerPixelRevision: ({ id }: Layer) => `${id}-${strokes}` };
  const read = ({ id }: Layer) => { if (id === 'b' && strokes === 0) { strokes += 2; return { width: 2, height: 2, data: new Uint8Array(16).fill(200) }; } return { width: 2, height: 2, data: new Uint8Array(16).fill(shade.get(id)!) }; };
  expect((await save({ ...steady, readLayerPixels: read })).status).toBe('superseded');
  expect((await save({ ...steady, readLayerPixels: read })).status).toBe('saved');
  expect(await storedShades(document)).toEqual({ a: 10, b: 20, c: 30 });
});

/** The page as Erase sees it: its events, and the storage a told window shuts. */
async function erasablePage() {
  const page = new EventTarget();
  vi.stubGlobal('window', page);
  vi.stubGlobal('addEventListener', page.addEventListener.bind(page));
  vi.stubGlobal('Storage', class { setItem() {} });
  vi.resetModules();
  recovery = await import('./sessionRecovery');
  const { EMPTY_SAVED_SELECTIONS } = await import('@/model/SavedSelection');
  const { document, save } = photo();
  const saveCopy = (options: Parameters<typeof save>[0] = {}) => save({ savedSelections: EMPTY_SAVED_SELECTIONS, ...options });
  return { page, saveCopy, counts: () => recovery.recoveryCopyIsStored('tab', document, (captured) => captured === document, EMPTY_SAVED_SELECTIONS) };
}

it('told of an erase by another window, this one stores no copy and counts none', async () => {
  const { counts, saveCopy } = await erasablePage();
  await saveCopy();
  expect(counts()).toBe(true);
  (await import('./workspaceErasedElsewhere')).stopStoringWork();
  expect(counts()).toBe(false);
  // The other window deletes only a moment later, and the connection of this one is still open until then.
  expect((await saveCopy()).status).toBe('failed');
  expect(counts()).toBe(false);
});

it('a copy under way when an erase comes does not count, and the window that erased goes on storing', async () => {
  const { counts, page, saveCopy } = await erasablePage();
  let told = false;
  const during = await saveCopy({ onPixelsRead: () => { told = true; page.dispatchEvent(new Event('gimpshop:workspace-erase')); } });
  expect([told, during.status, counts()]).toEqual([true, 'failed', false]);
  expect(await recovery.loadRecoverySession('tab')).toBeNull();
  expect((await saveCopy()).status).toBe('saved');
  expect(counts()).toBe(true);
});
