// @vitest-environment jsdom
//
// Two tabs are two module graphs over one localStorage, one IndexedDB and one lock manager.
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const KEY = 'gimpshop.recentFiles.v1';
const handle = { kind: 'file' } as unknown as FileSystemFileHandle;

async function openTab() {
  vi.resetModules();
  const [{ removeRecentFile }, { useEditorStore }, { useLibraryStore }, db, recent] = await Promise.all([
    import('./removeRecentFile'),
    import('./editorStore'),
    import('./libraryStore'),
    import('@/lib/library/libraryDb'),
    import('@/lib/recent/recentFiles'),
  ]);
  return {
    remove: removeRecentFile,
    remember: (name: string) => useEditorStore.getState().rememberRecentFile(name, 'image'),
    shown: () => useEditorStore.getState().recentFiles.map((entry) => entry.name),
    library: useLibraryStore,
    db,
    recent,
  };
}

type Tab = Awaited<ReturnType<typeof openTab>>;

const listed = (): string[] => (JSON.parse(localStorage.getItem(KEY) ?? '[]') as { name: string }[]).map((entry) => entry.name);
const saved = async (tab: Tab): Promise<string[]> => (await tab.db.loadRecentAssetsStrict()).map((asset) => asset.id).sort();

/** Exclusive, first come first served, shared by every tab: what the browser gives one origin. */
function sharedLocks() {
  const tails = new Map<string, Promise<unknown>>();
  const stats = { running: 0, most: 0, requests: 0 };
  const request = (name: string, work: () => Promise<unknown>): Promise<unknown> => {
    stats.requests += 1;
    const run = async () => {
      stats.running += 1;
      stats.most = Math.max(stats.most, stats.running);
      try { return await work(); } finally { stats.running -= 1; }
    };
    const pending = (tails.get(name) ?? Promise.resolve()).then(run, run);
    tails.set(name, pending);
    return pending;
  };
  return { request, stats };
}

let locks: ReturnType<typeof sharedLocks>;

async function seed(tab: Tab, names: string[]): Promise<void> {
  localStorage.setItem(KEY, JSON.stringify(names.map((name, index) => ({ name, kind: 'image', timestamp: 100 - index }))));
  for (const name of names) await tab.db.saveRecentAsset({ id: `image:${name}`, handle, updatedAt: 1 });
}

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  localStorage.clear();
  locks = sharedLocks();
  Object.defineProperty(navigator, 'locks', { configurable: true, value: locks });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'locks');
});

describe('removeRecentFile', () => {
  it('two tabs removing at once each lose only their own entry, one after the other', async () => {
    const seeder = await openTab();
    await seed(seeder, ['a', 'b', 'c', 'd']);
    const one = await openTab();
    const two = await openTab();
    expect(one.shown()).toEqual(['a', 'b', 'c', 'd']);

    await expect(Promise.all([one.remove('image:a'), two.remove('image:c')])).resolves.toEqual([true, true]);
    expect(listed()).toEqual(['b', 'd']);
    expect(await saved(one)).toEqual(['image:b', 'image:d']);
    expect(locks.stats).toMatchObject({ requests: 2, most: 1 });
    // The second to finish also drops the row the first tab removed.
    expect(one.shown()).toEqual(['b', 'c', 'd']);
    expect(two.shown()).toEqual(['b', 'd']);
  });

  it('two tabs removing the same entry both succeed and nothing else goes', async () => {
    await seed(await openTab(), ['a', 'b']);
    const one = await openTab();
    const two = await openTab();
    await expect(Promise.all([one.remove('image:a'), two.remove('image:a')])).resolves.toEqual([true, true]);
    expect(listed()).toEqual(['b']);
    expect(await saved(one)).toEqual(['image:b']);
  });

  it('removals in one tab still queue where the browser has no Web Locks', async () => {
    Reflect.deleteProperty(navigator, 'locks');
    const tab = await openTab();
    await seed(tab, ['a', 'b', 'c']);
    await expect(Promise.all(['a', 'b'].map((name) => tab.remove(`image:${name}`)))).resolves.toEqual([true, true]);
    expect(listed()).toEqual(['c']);
    expect(await saved(tab)).toEqual(['image:c']);
  });

  it('keeps a file another tab opened while the saved access was being deleted', async () => {
    await seed(await openTab(), ['a', 'b']);
    const one = await openTab();
    const two = await openTab();
    const remove = IDBObjectStore.prototype.delete;
    vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementationOnce(function (this: IDBObjectStore, key) {
      expect(listed()).toEqual(['a', 'b']);
      two.remember('new');
      return remove.call(this, key);
    });
    await expect(one.remove('image:a')).resolves.toBe(true);
    expect(listed()).toEqual(['new', 'b']);
    expect(one.shown()).toEqual(['new', 'b']);
  });

  it('keeps the entry itself when it was opened again meanwhile', async () => {
    await seed(await openTab(), ['a', 'b']);
    const one = await openTab();
    const two = await openTab();
    const remove = IDBObjectStore.prototype.delete;
    vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementationOnce(function (this: IDBObjectStore, key) {
      two.remember('a');
      return remove.call(this, key);
    });
    await one.remove('image:a');
    expect(listed()).toEqual(['a', 'b']);
    expect(one.shown()).toEqual(['a', 'b']);
  });

  it('changes nothing when the saved access cannot be deleted', async () => {
    const tab = await openTab();
    await seed(tab, ['a', 'b']);
    const reopened = await openTab();
    reopened.library.setState({ recentAssets: { 'image:a': { id: 'image:a', handle, updatedAt: 1 } } });
    vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementationOnce(() => { throw new Error('refused'); });
    await expect(reopened.remove('image:a')).resolves.toBe(false);
    expect(listed()).toEqual(['a', 'b']);
    expect(reopened.shown()).toEqual(['a', 'b']);
    expect(Object.keys(reopened.library.getState().recentAssets)).toEqual(['image:a']);
    expect(await saved(reopened)).toEqual(['image:a', 'image:b']);
  });

  it.each(['setItem', 'getItem'] as const)('says so when the browser refuses %s, keeps the row, and a second try works', async (method) => {
    await seed(await openTab(), ['a', 'b']);
    const tab = await openTab();
    const refused = vi.spyOn(localStorage, method).mockImplementation(() => { throw new Error('refused'); });
    await expect(tab.remove('image:a')).resolves.toBe(false);
    refused.mockRestore();
    expect(listed()).toEqual(['a', 'b']);
    expect(tab.shown()).toEqual(['a', 'b']);
    await expect(tab.remove('image:a')).resolves.toBe(true);
    expect(listed()).toEqual(['b']);
  });

  it('keeps an entry the browser refused to store when another is removed', async () => {
    await seed(await openTab(), ['a', 'b']);
    const tab = await openTab();
    const refused = vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    tab.remember('session');
    refused.mockRestore();
    await expect(tab.remove('image:a')).resolves.toBe(true);
    expect(tab.shown()).toEqual(['session', 'b']);
    expect(listed()).toEqual(['b']);
  });
});
