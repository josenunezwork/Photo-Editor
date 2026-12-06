import { IDBDatabase, IDBFactory } from 'fake-indexeddb';
import { beforeEach, expect, it, vi } from 'vitest';

import type { PixelBuffer } from '@/lib/export/encode';
import { IndexedDbTileStore, extractRgbaTiles } from '@/lib/platform/tileStore';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import {
  PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID,
  PROJECT_SNAPSHOT_TILE_DATABASE,
  loadProjectDocumentSnapshotHeader,
  loadProjectDocumentSnapshotHeaders,
} from './projectDocuments';

beforeEach(() => {
  vi.restoreAllMocks();
  vi.stubGlobal('indexedDB', new IDBFactory());
});

/** Writes a composite-only snapshot record; `fidelity: 'editable'` makes it corrupt (its layer resources are missing). */
async function storeSnapshot(tileDocumentId: string, size: number, fidelity?: 'editable'): Promise<void> {
  const layer = createRasterLayer({ name: 'Photo', width: size, height: size });
  const document = createDocument({ name: tileDocumentId, width: size, height: size, layers: [layer] });
  const composite: PixelBuffer = { width: size, height: size, data: new Uint8Array(size * size * 4).fill(200) };
  const store = new IndexedDbTileStore({ databaseName: PROJECT_SNAPSHOT_TILE_DATABASE });
  await store.saveDocument({
    documentId: tileDocumentId,
    estimatedBytes: composite.data.byteLength,
    payload: fidelity ? { version: 1 as const, document, fidelity } : { version: 1 as const, document },
    resourceIds: [PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID],
    savedAt: 10,
    sessionKey: tileDocumentId,
    version: 1,
  }, [{
    checkpoint: { documentId: tileDocumentId, height: size, layerId: PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID,
      revision: document.revision, savedAt: 10, tileSize: 256, width: size },
    mode: 'replace',
    tiles: extractRgbaTiles(composite.data, size, size),
  }]);
}

function countSnapshotTransactions() {
  const original = IDBDatabase.prototype.transaction;
  let count = 0;
  vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (this: IDBDatabase, ...args) {
    if (this.name === PROJECT_SNAPSHOT_TILE_DATABASE) count++;
    return original.apply(this, args);
  });
  return () => count;
}

it('reads many headers in one transaction with the single read\'s answer per id', async () => {
  const ids = Array.from({ length: 120 }, (_, index) => `tile-${index}`);
  for (const [index, id] of ids.entries()) await storeSnapshot(id, 4 + (index % 5));
  await storeSnapshot('corrupt', 6, 'editable');
  const wanted = [...ids, 'corrupt', 'missing', ids[0]!];

  const transactions = countSnapshotTransactions();
  const headers = await loadProjectDocumentSnapshotHeaders(wanted);
  expect(transactions()).toBe(1);

  expect([...headers.keys()]).toEqual([...new Set(wanted)]);
  await expect(loadProjectDocumentSnapshotHeader('corrupt')).rejects.toThrow(/required layer resources are missing/);
  expect(headers.get('corrupt')).toBeNull();
  expect(headers.get('missing')).toBeNull();
  for (const id of ids) {
    const single = await loadProjectDocumentSnapshotHeader(id);
    expect(single).not.toBeNull();
    expect(headers.get(id)).toEqual(single);
  }
});

it('answers every id with null when IndexedDB is unavailable, as the single read does', async () => {
  vi.stubGlobal('indexedDB', undefined);
  expect(await loadProjectDocumentSnapshotHeader('tile')).toBeNull();
  expect([...await loadProjectDocumentSnapshotHeaders(['tile', 'other'])]).toEqual([['tile', null], ['other', null]]);
  expect((await loadProjectDocumentSnapshotHeaders([])).size).toBe(0);
});
