import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DESTINATION_STARTERS, MAX_PROJECT_DESTINATIONS, recipeFingerprint, type ProjectDestination } from './destination';
import {
  MAX_DELIVERY_ROWS, PENDING_DELIVERY_REMOVALS_KEY, PROJECT_DELIVERIES_DB_NAME, createDeliveryStore, drainPendingDeliveryRemovals,
  removeProjectDeliveries, subscribeProjectDeliveries, type DeliveryStore,
} from './deliveryStore';
import type { DeliveryRow } from './deliveryState';

const project = { projectId: 'p', projectCreatedAt: 1 };
const destination = (id: string, extra: Partial<ProjectDestination> = {}): ProjectDestination => ({
  v: 1, ...project, id, name: id, recipe: DESTINATION_STARTERS.shop, createdAt: 2, updatedAt: 2, ...extra,
});
const row = (destinationId: string, photoId: string, extra: Partial<DeliveryRow> = {}): DeliveryRow => ({
  v: 1, ...project, destinationId, photoId, version: 's:t1', recipe: recipeFingerprint(DESTINATION_STARTERS.shop), at: 10, via: 'zip', receiptId: 'r', ...extra,
});
const rawPut = (factory: IDBFactory, store: string, value: unknown) => new Promise<void>((resolve, reject) => {
  const open = factory.open(PROJECT_DELIVERIES_DB_NAME);
  open.onerror = () => reject(open.error ?? new Error('open'));
  open.onsuccess = () => {
    const tx = open.result.transaction(store, 'readwrite');
    tx.objectStore(store).put(value);
    tx.oncomplete = () => { open.result.close(); resolve(); };
    tx.onerror = () => reject(tx.error ?? new Error('put'));
  };
});

let factory: IDBFactory;
let store: DeliveryStore;
beforeEach(() => {
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  factory = new IDBFactory();
  store = createDeliveryStore(factory as unknown as globalThis.IDBFactory);
  localStorage.clear();
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('the delivery store', () => {
  it('keeps destinations, rows and choices of one project apart from another, and from an earlier project with its id', async () => {
    await store.saveDestination(destination('b', { createdAt: 3 }));
    await store.saveDestination(destination('a'));
    await store.saveDestination(destination('a', { projectId: 'q' }));
    await store.saveDestination(destination('a', { projectCreatedAt: 9 }));
    await store.record([row('a', 'x')]);
    await store.choose(project, 'b', ['x', 'y'], 'leave-out');
    const read = await store.read(project);
    expect(read.destinations.map(entry => entry.id)).toEqual(['a', 'b']);
    expect(read.deliveries.get('a')?.get('x')).toEqual(row('a', 'x'));
    expect([...read.choices.get('b')!.keys()]).toEqual(['x', 'y']);
    await store.choose(project, 'b', ['x'], null);
    expect([...(await store.read(project)).choices.get('b')!.keys()]).toEqual(['y']);
    expect((await store.read({ projectId: 'p', projectCreatedAt: 9 })).deliveries.size).toBe(0);
  });

  it('skips a row it cannot read and keeps the others', async () => {
    await store.saveDestination(destination('a'));
    await store.record([row('a', 'x')]);
    await rawPut(factory, 'destinations', { ...destination('future'), v: 2 });
    await rawPut(factory, 'deliveries', { ...row('a', 'broken'), at: 'yesterday' });
    const read = await store.read(project);
    expect(read.destinations.map(entry => entry.id)).toEqual(['a']);
    expect([...read.deliveries.get('a')!.keys()]).toEqual(['x']);
  });

  it('keeps what another window changed in a destination beside the change saved here', async () => {
    const shown = destination('a');
    await store.saveDestination(shown);
    await store.saveDestination({ ...shown, name: 'Shop', recipe: { ...shown.recipe, quality: 71 } }, shown);
    await store.saveDestination({ ...shown, recipe: { ...shown.recipe, background: '#aabbcc' } }, shown);
    expect((await store.read(project)).destinations).toMatchObject([{ name: 'Shop', recipe: { ...shown.recipe, quality: 71, background: '#aabbcc' } }]);
  });

  it('keeps what a later build added to a destination when this one saves it', async () => {
    const saved = destination('a');
    await store.saveDestination(saved);
    await rawPut(factory, 'destinations', { ...saved, later: 1, recipe: { ...saved.recipe, sharpen: 2 } });
    await store.saveDestination({ ...saved, name: 'Renamed' });
    const raw = await new Promise<unknown>((resolve, reject) => {
      const open = factory.open(PROJECT_DELIVERIES_DB_NAME);
      open.onerror = () => reject(open.error ?? new Error('open'));
      open.onsuccess = () => {
        const request = open.result.transaction('destinations').objectStore('destinations').get(['p', 1, 'a']);
        request.onsuccess = () => { open.result.close(); resolve(request.result); };
      };
    });
    expect(raw).toEqual({ ...saved, name: 'Renamed', later: 1, recipe: { ...saved.recipe, sharpen: 2 } });
  });

  it('writes nothing for a destination deleted meanwhile, and never replaces a newer row with an older one', async () => {
    await store.record([row('gone', 'x')]);
    await store.saveDestination(destination('a'));
    await store.record([row('a', 'x', { at: 20, version: 's:new' })]);
    await store.record([row('a', 'x', { at: 10, version: 's:old' })]);
    const read = await store.read(project);
    expect(read.deliveries.get('gone')).toBeUndefined();
    expect(read.deliveries.get('a')?.get('x')?.version).toBe('s:new');
  });

  it('removes a destination with its rows, and a project with everything', async () => {
    await store.saveDestination(destination('a'));
    await store.saveDestination(destination('b'));
    await store.saveDestination(destination('a', { projectId: 'q' }));
    await store.record([row('a', 'x'), row('b', 'x')]);
    await store.choose(project, 'a', ['y'], 'include');
    await store.removeDestination(project, 'a');
    let read = await store.read(project);
    expect([read.destinations.length, read.deliveries.has('a'), read.choices.has('a'), read.deliveries.has('b')]).toEqual([1, false, false, true]);
    await store.removeProject(project);
    read = await store.read(project);
    expect([read.destinations.length, read.deliveries.size]).toEqual([0, 0]);
    expect((await store.read({ projectId: 'q', projectCreatedAt: 1 })).destinations).toHaveLength(1);
  });

  it('holds a bounded number of destinations and of rows, dropping the oldest rows', async () => {
    for (let index = 0; index < MAX_PROJECT_DESTINATIONS; index += 1) expect(await store.saveDestination(destination(`d${index.toString()}`))).toBe(true);
    expect(await store.saveDestination(destination('one-more'))).toBe(false);
    expect(await store.saveDestination(destination('d0', { name: 'Renamed' }))).toBe(true);
    await store.record(Array.from({ length: MAX_DELIVERY_ROWS + 2 }, (_, index) => row('d0', `x${index.toString()}`, { at: index + 1 })));
    const rows = (await store.read(project)).deliveries.get('d0')!;
    expect([rows.size, rows.has('x0'), rows.has('x1'), rows.has('x2')]).toEqual([MAX_DELIVERY_ROWS, false, false, true]);
  }, 60_000);

  it('tells listeners which project changed', async () => {
    const heard: string[] = [];
    const stop = subscribeProjectDeliveries(id => heard.push(id));
    await store.saveDestination(destination('a'));
    await store.record([row('a', 'x')]);
    stop();
    await store.removeDestination(project, 'a');
    expect(heard).toEqual(['p', 'p']);
  });

  it('keeps a failed project removal and finishes it later', async () => {
    await store.saveDestination(destination('a'));
    await removeProjectDeliveries(project, { ...store, removeProject: () => Promise.reject(new Error('busy')) });
    expect(JSON.parse(localStorage.getItem(PENDING_DELIVERY_REMOVALS_KEY)!)).toEqual([project]);
    await drainPendingDeliveryRemovals(store);
    expect(localStorage.getItem(PENDING_DELIVERY_REMOVALS_KEY)).toBeNull();
    expect((await store.read(project)).destinations).toEqual([]);
  });
});
