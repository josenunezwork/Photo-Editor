import { beforeEach, describe, expect, it } from 'vitest';

import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { LOCAL_STORES, type LocalStore } from '@/lib/platform/localStores';
import { contentHash, differenceText, relationOf } from './copyContent';
import { copyProject, type CopiedProject } from './copyProject';
import { mergeOwnList, ownRows, OWN_LISTS, whatStays, type RowRelation } from './ownThings';
import { ownThingsDevices, readOwnPart, readOwnThings, storeOwnPart, writeOwnThings } from './ownThingsFolder';
import { pairPhotos, photosToPair } from './pairPhotos';
import { Disk } from './safetyCopyDisk.fixture';
import { openSafetyCopyFolder, readSafetyCopy, type SafetyCopy, type SafetyCopyFolder } from './safetyCopyFolder';

const byId = { rows: 'by-id' } as const;
const list = (...rows: unknown[]) => JSON.stringify(rows);

describe('things that belong to no project', () => {
  it('never carries a key, a permission or a run', () => {
    const along = (LOCAL_STORES as readonly LocalStore[]).filter(store => store.move.way === 'along').map(store => store.name);
    for (const name of ['providerKeys', 'projectSyncConsents', 'gimpshop-safety-copies', 'gimpshop-project-deliveries', 'gimpshop-creative-studio-integrity', 'gimpshop:', 'gimpshop.', 'gimpshop-']) {
      expect(along).not.toContain(name);
    }
    expect(OWN_LISTS.every(({ key }) => along.includes(key))).toBe(true);
  });

  it('never says that something stays behind which is in the folder', () => {
    const along = new Set((LOCAL_STORES as readonly LocalStore[]).filter(store => store.move.way === 'along').map(store => store.label));
    expect(whatStays().flatMap(({ what }) => what.split(', ')).filter(what => along.has(what))).toEqual([]);
  });

  const relations = (given: Record<string, RowRelation>) => ({ relationOf: (id: string) => given[id] ?? 'new' as const });

  it('adds what is missing, takes a later state, and says what stayed', () => {
    const here = list({ id: 'a', label: 'Warm' }, { broken: true }, { id: 'c', label: 'Mine' }, { id: 'e', label: 'Old' });
    const there = list({ id: 'a', label: 'Warm' }, { id: 'b', label: 'Cool' }, { id: 'b', label: 'Cool' }, { id: 'c', label: 'Theirs' }, { id: 'd', label: 'Gone' }, { id: 'e', label: 'New' });
    const merged = mergeOwnList(here, there, byId, relations({ a: 'same', c: 'both', d: 'deleted', e: 'newer' }));
    expect(JSON.parse(merged.next!)).toEqual([{ id: 'a', label: 'Warm' }, { broken: true }, { id: 'c', label: 'Mine' }, { id: 'e', label: 'New' }, { id: 'b', label: 'Cool' }]);
    expect(merged.stayed).toEqual([{ name: 'Theirs', why: 'differs' }, { name: 'Gone', why: 'deleted' }]);
    expect(merged.updated.map(({ row }) => row.name)).toEqual(['New']);
  });

  it('never writes over a list it cannot read, and stops at a full one', () => {
    const kits = JSON.stringify({ kits: [{ id: 'k', name: 'Old' }] });
    expect(mergeOwnList('{"kits":7}', kits, { rows: 'by-id', field: 'kits' }, relations({}))).toMatchObject({ next: null, stayed: [{ why: 'refused' }] });
    expect(mergeOwnList(list('#111111'), list('#222222', '#333333'), { rows: 'words', most: 2 }, relations({}))).toMatchObject({ next: list('#111111', '#222222'), stayed: [{ why: 'full' }] });
    expect(ownRows('{"#111111":"Ink"}', { rows: 'names' })).toEqual([{ id: '#111111', name: 'Ink', value: 'Ink' }]);
  });
});

describe('the file for them in the folder', () => {
  let disk: Disk;
  let folder: SafetyCopyFolder;
  const things = (label: string) => ({ deviceId: 'mac', lists: { 'gimpshop:customPresets': list({ id: 'a', label }) }, logos: [], unsaved: [], leftOut: [] });
  beforeEach(async () => { disk = new Disk(); folder = await openSafetyCopyFolder(disk.directory(), 'Read me'); });

  it('keeps the last whole state when a stop comes in the middle of a write', async () => {
    const png = await storeOwnPart(folder, 'mac', new Uint8Array([1, 2, 3]), 'png');
    const logo = { id: 'bl-1', width: 1, height: 1, ...png };
    await writeOwnThings(folder, { ...things('Warm'), logos: [logo] });
    disk.room = 4;
    await expect(writeOwnThings(folder, things('Cool'))).rejects.toThrow();
    const back = await readOwnThings(folder, 'mac');
    expect(back).toMatchObject({ lists: things('Warm').lists, logos: [logo] });
    expect([...(await readOwnPart(folder, logo))!]).toEqual([1, 2, 3]);
    disk.room = Infinity;
    await writeOwnThings(folder, things('Cool'));
    expect(await readOwnPart(folder, logo)).toBeNull();
    expect(await ownThingsDevices(folder)).toEqual(['mac']);
    const [path] = [...disk.files.keys()].filter(name => name.endsWith('mac.json'));
    disk.put(path!, new TextDecoder().decode(disk.files.get(path!)).replace('Cool', 'Evil'));
    expect(await readOwnThings(folder, 'mac')).toBe('damaged');
  });
});

describe('a project that comes home', () => {
  it('is the same, newer or older by what it says, and changed on both sides when neither holds the other', async () => {
    const disk = new Disk();
    const folder = await openSafetyCopyFolder(disk.directory(), 'Read me');
    const project = (id: string, tiles: string, rating?: number) => ({ id, name: 'Mugs', createdAt: 1, updatedAt: 1, documents: [{
      id: `${id}-photo`, title: 'mug', width: 4, height: 3, layerCount: 1, addedAt: 1, thumbnail: null, ...(rating ? { rating } : {}), source: { kind: 'snapshot', tileDocumentId: tiles },
    } as unknown as LibraryDocumentRef] }) as unknown as LibraryProject;
    let stamp = 0;
    const copy = async (now: LibraryProject, known: CopiedProject | null, deviceId: string) => {
      const next = await copyProject(folder, now, known, `s${(stamp += 1).toString()}`, { deviceId, seen: new Map(), details: {}, opens: async () => true, remember: async () => undefined,
        readSnapshot: async id => new TextEncoder().encode(id) });
      return { next, copy: await readSafetyCopy(folder, next.copyId) as SafetyCopy };
    };
    const facts = async (one: SafetyCopy) => ({ hash: await contentHash(one), past: one.past ?? [] });
    const first = await copy(project('a', 'one'), null, 'mac');
    const brought = (from: SafetyCopy, hash: string): CopiedProject => ({ projectId: 'b', copyId: null, writeId: '', stamp: '', uncopied: [], photos: {}, past: [...from.past ?? [], hash] });
    const start = await facts(first.copy);
    const same = await copy(project('b', 'one'), brought(first.copy, start.hash), 'air');
    expect(relationOf(await facts(same.copy), start)).toBe('same');
    const changed = await copy(project('b', 'two', 4), same.next, 'air');
    expect(relationOf(await facts(changed.copy), start)).toBe('newer');
    expect(relationOf(start, await facts(changed.copy))).toBe('older');
    expect(differenceText(changed.copy, first.copy)).toBe('1 photo edited, ratings or flags on 1 photo');
    // Only the mark of the edit differs from here on: no detail.
    const marked = { ...first.copy, manifest: { ...first.copy.manifest, documents: first.copy.manifest.documents.map(entry => ({ ...entry, rating: 4, record: { editedBefore: true } })) } };
    expect(differenceText(changed.copy, marked)).toBe('1 photo edited');
    const both = await copy(project('a', 'three'), first.next, 'mac');
    expect(relationOf(await facts(changed.copy), await facts(both.copy))).toBe('both');
    // The photo is known again by the file it had, whatever its id and name are now.
    const renamed = { ...changed.copy.manifest.documents[0]!, title: 'cup' };
    expect(pairPhotos(photosToPair([renamed], changed.copy.photos), photosToPair(first.copy.manifest.documents, first.copy.photos)).get(renamed.id)?.id).toBe('a-photo');
    // A state that came again is in both pasts, and nothing says which one is later.
    expect(relationOf({ hash: 'x', past: ['y'] }, { hash: 'y', past: ['x'] })).toBe('both');
  });
});
