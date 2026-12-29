import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { storeOwnPart, writeOwnThings } from '@/lib/library/safetyCopies/ownThingsFolder';
import { Disk } from '@/lib/library/safetyCopies/safetyCopyDisk.fixture';
import type { SafetyCopyFolder } from '@/lib/library/safetyCopies/safetyCopyFolder';
import { BROUGHT_TAB_PREFIX, clearRecoverySession, readRecoveryInventory } from '@/lib/platform/lazySessionRecovery';
import { bringBackOwnThings, findOwnThings } from './ownThingsHere';

const SHAPES = 'gimpshop:myShapes';

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  vi.stubGlobal('window', { localStorage, dispatchEvent: () => true, addEventListener: () => undefined, removeEventListener: () => undefined });
  vi.stubGlobal('StorageEvent', class {});
});
afterEach(() => { vi.unstubAllGlobals(); });

const unsavedHere = async () => {
  const read = await readRecoveryInventory({ lockManager: null });
  return read.status === 'read' ? read.sessions.map(({ name }) => name) : read.status;
};

/** The folder with one unsaved photo of the computer `there`. */
async function folderFromThere(lists: Record<string, string> = {}): Promise<SafetyCopyFolder> {
  const root = new Disk().directory();
  const folder: SafetyCopyFolder = { root, projects: root, photos: root };
  const part = await storeOwnPart(folder, 'there', new TextEncoder().encode('an unsaved photo'), 'gates');
  await writeOwnThings(folder, { deviceId: 'there', lists, logos: [], leftOut: [], unsaved: [{ id: 'there.tab', name: 'Mug', width: 4, height: 3, layerCount: 1, savedAt: 5, ...part }] });
  return folder;
}
const bring = async (folder: SafetyCopyFolder) => bringBackOwnThings(folder, (await findOwnThings(folder, 'here')).things, 'here', new Map());

it('brings unsaved edits once, also into a browser where nobody made a look, a preset or a kit', async () => {
  const folder = await folderFromThere();
  expect((await bring(folder)).came).toHaveLength(1);
  expect(await unsavedHere()).toEqual(['Mug']);

  // The person saves or closes the photo here.
  expect(await clearRecoverySession(`${BROUGHT_TAB_PREFIX}there.tab`)).toBe(true);
  const again = await bring(folder);
  expect(again).toMatchObject({ came: [], stayed: ['Unsaved edits of Mug were here before, and were saved or closed'] });
  expect(await unsavedHere()).toEqual([]);
});

it('gives everything back to a browser that lost all it had', async () => {
  const folder = await folderFromThere({ [SHAPES]: JSON.stringify([{ id: 'star', name: 'Star' }]) });
  await bring(folder);
  expect(await clearRecoverySession(`${BROUGHT_TAB_PREFIX}there.tab`)).toBe(true);
  localStorage.clear();
  await bring(folder);
  expect(JSON.parse(localStorage.getItem(SHAPES)!)).toEqual([{ id: 'star', name: 'Star' }]);
  expect(await unsavedHere()).toEqual(['Mug']);
});
