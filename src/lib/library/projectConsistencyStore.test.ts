// @vitest-environment node
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  readConsistencyRows, readConsistencySettings, removeConsistencyRows,
  writeConsistencyRows, writeConsistencySettings, type ConsistencyMeasurement,
} from './projectConsistencyStore';
import { CONSISTENCY_DATABASE, deleteProjectConsistency } from './projectConsistencyDatabase';

const measurement: ConsistencyMeasurement = {
  width: 1800, height: 1200, kind: 'plain', backdrop: [246, 246, 245], uneven: 0.02, mean: 0.7, highlight: 0.97, shadow: 0.1,
  neutral: { warm: 0.01, green: 0 }, framing: { fill: 0.7, x: 0.5, y: 0.5 }, cropped: false, sharpness: 0.6, smooth: true, product: null, glint: [246, 244, 238], lights: [250, 250, 249], text: false,
};
const project = { id: 'p1', createdAt: 10 };
const row = (refId: string) => ({ refId, sourceKey: `${refId}-v1`, measurement });

/** Changes a stored row behind the module's back, as an older or newer build would have left it. */
async function rewrite(store: string, key: IDBValidKey, change: (value: Record<string, unknown>) => void) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open(CONSISTENCY_DATABASE);
    open.onsuccess = () => resolve(open.result); open.onerror = () => reject(open.error);
  });
  await new Promise<void>(resolve => {
    const tx = db.transaction(store, 'readwrite'), get = tx.objectStore(store).get(key);
    get.onsuccess = () => { change(get.result); tx.objectStore(store).put(get.result); };
    tx.oncomplete = () => resolve();
  });
  db.close();
}

describe('project consistency store', () => {
  beforeEach(() => { vi.stubGlobal('indexedDB', new IDBFactory()); vi.stubGlobal('IDBKeyRange', IDBKeyRange); });

  it('returns what was written, for that project incarnation only', async () => {
    await writeConsistencyRows(project, [row('a'), row('b')]);
    await writeConsistencyRows({ id: 'p1', createdAt: 11 }, [row('c')]);
    expect([...(await readConsistencyRows(project)).values()]).toEqual([row('a'), row('b')]);
    await removeConsistencyRows(project, ['a']);
    expect([...(await readConsistencyRows(project)).keys()]).toEqual(['b']);
  });

  it('passes over a row it cannot read, or one measured by another rule, and keeps the rest', async () => {
    await writeConsistencyRows(project, ['a', 'b', 'c', 'd'].map(row));
    await rewrite('photos', ['p1', 10, 'a'], value => { (value.measurement as Record<string, unknown>).mean = 'bright'; });
    await rewrite('photos', ['p1', 10, 'b'], value => { value.v = 2; });
    await rewrite('photos', ['p1', 10, 'c'], value => { value.rule = 0; });
    expect([...(await readConsistencyRows(project)).keys()]).toEqual(['d']);
  });

  it('keeps the target and what was left alone, and falls back entry by entry', async () => {
    const settings = { target: { kind: 'color', hex: '#f5f5f5' }, leftAlone: new Map([['small', new Set(['a'])], ['darker', new Set(['b', 'c'])]]) } as const;
    await writeConsistencySettings(project, settings);
    expect(await readConsistencySettings(project)).toEqual(settings);
    await rewrite('settings', ['p1', 10], value => { value.target = { kind: 'color', hex: 'red' }; (value.leftAlone as unknown[])[0] = null; });
    expect(await readConsistencySettings(project)).toEqual({ target: { kind: 'set' }, leftAlone: new Map([['darker', new Set(['b', 'c'])]]) });
  });

  it('never writes over what a later version stored, and keeps fields it does not know', async () => {
    const settings = { target: { kind: 'photo', refId: 'a' }, leftAlone: new Map() } as const;
    await writeConsistencySettings(project, settings);
    await rewrite('settings', ['p1', 10], value => { value.later = 'kept'; });
    await writeConsistencySettings(project, settings);
    await rewrite('settings', ['p1', 10], value => { expect(value.later).toBe('kept'); value.v = 2; });
    await expect(writeConsistencySettings(project, settings)).rejects.toThrow();
    await expect(readConsistencySettings(project)).rejects.toThrow();
    await writeConsistencyRows(project, [row('a')]);
    await rewrite('photos', ['p1', 10, 'a'], value => { value.v = 2; });
    await writeConsistencyRows(project, [row('a')]);
    await rewrite('photos', ['p1', 10, 'a'], value => { expect(value.v).toBe(2); });
  });

  it('forgets one project and leaves the others', async () => {
    const other = { id: 'p2', createdAt: 10 };
    for (const key of [project, other]) { await writeConsistencyRows(key, [row('a')]); await writeConsistencySettings(key, { target: { kind: 'photo', refId: 'a' }, leftAlone: new Map() }); }
    await deleteProjectConsistency(project);
    expect((await readConsistencyRows(project)).size).toBe(0);
    expect((await readConsistencySettings(project)).target).toEqual({ kind: 'set' });
    expect((await readConsistencyRows(other)).size).toBe(1);
    expect((await readConsistencySettings(other)).target).toEqual({ kind: 'photo', refId: 'a' });
  });
});
