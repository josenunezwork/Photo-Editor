import { IDBFactory, IDBKeyRange, IDBObjectStore } from 'fake-indexeddb';
import { beforeEach, expect, it, vi } from 'vitest';
beforeEach(() => { vi.stubGlobal('indexedDB', new IDBFactory()); vi.stubGlobal('IDBKeyRange', IDBKeyRange); vi.stubGlobal('IDBObjectStore', IDBObjectStore); });
const load = async () => ({ p: await import('./projectDocuments'), a: await import('@/model/AdjustmentArea'), r: await import('@/model/adjustmentAreaRecords'), d: await import('@/model/Document'), l: await import('@/model/Layer'), o: await import('@/engine/ops/registry'), s: await import('@/model/Selection') });
it('a project version, saved again from its own copy, keeps the area in a fresh page', async () => {
  let m = await load(); const px = { width: 4, height: 4, data: new Uint8Array(64).fill(9) };
  const doc = { ...m.d.createDocument({ id: 'd', name: 'D', width: 4, height: 4, layers: [m.l.createRasterLayer({ id: 'p', name: 'P', width: 4, height: 4 })], activeLayerId: 'p' }), selection: m.s.rasterizeRectangle({ x: 1, y: 1, w: 2, h: 1 }, { width: 4, height: 4, antialias: false }) };
  const add = m.a.addAdjustments(doc, 'p', [m.o.createNewAdjustmentNode('exposure')]); if (!add.ok) throw new Error(add.message);
  const input = (document: unknown) => ({ document, compositePixels: px, composite: px, readLayerPixels: () => px, readMaskPixels: () => null }) as never;
  let id = await m.p.saveProjectDocumentSnapshot(input({ ...add.document, selection: null }));
  for (let i = 0; i < 3; i += 1) {
    vi.resetModules(); m = await load();
    const h = (await m.p.loadProjectDocumentSnapshotHeader(id as string))!;
    const node = h.document.layers[0]!.effects[0]!;
    expect(node).toMatchObject({ enabled: true }); expect(m.r.resolveAdjustmentArea(node.area!)?.bounds).toEqual({ x: 1, y: 1, w: 2, h: 1 });
    expect(h.document).not.toHaveProperty('adjustmentAreas');
    id = await m.p.saveProjectDocumentSnapshot(input(structuredClone(h.document)));
  }
});
