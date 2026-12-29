import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { IDBDatabase as FDBDatabase, IDBFactory as FakeIndexedDb, IDBKeyRange as FakeKeyRange, IDBObjectStore as FDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DATABASE_ROWS, STORE_ROWS, type StoreRow, type StoreWindow } from './everyStoreBreak.testing';
import { eraseStorageDiary, STORAGE_DIARY_DATABASE, startStorageDiary, type StorageDiary, type StorageDiaryPorts } from '@/lib/platform/storageDiary';

/**
 * A browser with fakes. localStorage as Chromium keeps it: every window sees a write at once, the disk gets it about five
 * seconds later, and a kill loses the rest. IndexedDB is on the disk when its transaction completes.
 */
class Browser {
  memory = new Map<string, string>();
  disk = new Map<string, string>();
  full = false;
  indexedDb = new FakeIndexedDb();
  windows: Window[] = [];
  told: string[] = [];
}
interface Window { readonly target: EventTarget; readonly storage: Storage; diary: StorageDiary | null; saves: StoreWindow }
let browser = new Browser();
const transaction = FDBDatabase.prototype.transaction;

/** A class of its own for each window: the keeper listens at the prototype, and no window may hear another's. */
function storageOf(events: () => EventTarget, memory = browser.memory): Storage {
  const changed = (key: string) => { for (const other of browser.windows) if (other.target !== events()) other.target.dispatchEvent(Object.assign(new Event('storage'), { key })); };
  class FakeStorage {
    get length() { return memory.size; }
    key(at: number) { return [...memory.keys()][at] ?? null; }
    getItem(key: string) { return memory.get(key) ?? null; }
    setItem(key: string, value: string) { if (browser.full) throw new DOMException('full', 'QuotaExceededError'); memory.set(key, String(value)); changed(key); }
    removeItem(key: string) { memory.delete(key); changed(key); }
    clear() { memory.clear(); }
  }
  return new FakeStorage() as unknown as Storage;
}
const enter = (at: Pick<Window, 'target' | 'storage'>) => { vi.stubGlobal('localStorage', at.storage); vi.stubGlobal('window', Object.assign(at.target, { localStorage: at.storage })); };

const KEEPER = process.env.EVERY_STORE_KEEPER !== 'off';
async function openWindow(row: StoreRow, memory = browser.memory): Promise<Window & StoreWindow> {
  vi.resetModules();
  const target = new EventTarget();
  const opened: Window = { target, storage: storageOf(() => target, memory), diary: null, saves: { save: () => false } };
  enter(opened);
  opened.diary = KEEPER ? await startStorageDiary({ storage: opened.storage, indexedDb: browser.indexedDb, restMs: 0, onFull: () => { browser.told.push('full'); }, onRefused: () => { browser.told.push('refused'); } }) : null;
  opened.saves = await row.open();
  browser.windows.push(opened);
  return Object.assign(opened, { save: async (mark: string) => { enter(opened); const said = await opened.saves.save(mark); await opened.diary?.settled(); await new Promise(resolve => { setTimeout(resolve, 0); }); return said; } });
}
const close = () => { for (const { diary } of browser.windows) diary?.stop(); browser.windows = []; };
/** Reads as the app does after its next start. */
async function hasAfterStart(row: StoreRow, mark: string): Promise<boolean> { close(); await openWindow(row); return row.has(mark); }
const kill = () => { close(); browser.memory = new Map(browser.disk); };
const commit = () => { browser.disk = new Map(browser.memory); };
afterEach(() => { close(); vi.unstubAllGlobals(); });

/** Puts a row only a newer version understands into the first list of the stored value; its text, or null when there is no list. */
function addNewerRow(key: string): string | null {
  const name = [...browser.memory.keys()].find(entry => entry.startsWith(key));
  const value = name === undefined ? '' : browser.memory.get(name)!;
  const at = value.indexOf('[');
  if (at < 0) return null;
  const text = '{"fromNewerVersion":{"a":[1,2]}}';
  browser.memory.set(name!, `${value.slice(0, at + 1)}${text}${value[at + 1] === ']' ? '' : ','}${value.slice(at + 1)}`);
  return text;
}

/** Each gives back what was lost without a word, or null. */
const BREAKS: Readonly<Record<string, (row: StoreRow) => Promise<string | null>>> = {
  'works at all': async row => (await (await openWindow(row)).save('m1')) && await hasAfterStart(row, 'm1') ? null : 'not saved or not read back',
  'killed at once': async row => { const said = await (await openWindow(row)).save('m1'); kill(); return said && !await hasAfterStart(row, 'm1') ? 'the thing just saved' : null; },
  'killed after more was saved': async row => {
    const a = await openWindow(row); await a.save('m1'); commit(); await a.save('m2'); kill();
    return !await hasAfterStart(row, 'm2') ? 'the thing just saved' : !await row.has('m1') ? 'the thing before' : null;
  },
  'second window': async row => {
    const [a, b] = [await openWindow(row), await openWindow(row)];
    const saidB = await b.save('m2'); const saidA = await a.save('m1');
    return saidB && !await hasAfterStart(row, 'm2') ? 'what the other window saved' : saidA && !await row.has('m1') ? 'what this window saved' : null;
  },
  'deleted in another window': async row => {
    const a = await openWindow(row); await a.save('m1'); const before = new Map(browser.memory);
    const said = await a.save('m2'); if (!said || row.single) return null;
    for (const [key, value] of before) if (key.startsWith(row.key)) a.storage.setItem(key, value);
    await a.diary?.settled(); await a.save('m3');
    return await hasAfterStart(row, 'm2') ? 'the deletion' : !await row.has('m3') ? 'the thing just saved' : null;
  },
  'disk full': async row => {
    const a = await openWindow(row); await a.save('m1'); browser.full = true;
    const said = await a.save('m2'); browser.full = false;
    return said && !browser.told.length && !await hasAfterStart(row, 'm2') ? 'said saved, was not' : !await hasAfterStart(row, 'm1') ? 'the thing before' : null;
  },
  'unreadable record': async row => {
    await (await openWindow(row)).save('m1'); close();
    const text = row.single ? null : addNewerRow(row.key); if (text === null) return null;
    const said = await (await openWindow(row)).save('m2');
    return ![...browser.memory.values()].some(value => value.includes(text)) ? 'the record this version cannot read' : said && !await hasAfterStart(row, 'm2') ? 'said saved, was not' : null;
  },
};

/** Files that call `setItem` on localStorage without a row above. The diary has their changes too. */
const LEFT_OUT: Readonly<Record<string, RegExp>> = {
  'a choice, a place or a size on the screen, made again with one click; nothing says "saved"': /\/(?:aiMark|maskTint|appearance|agentWorkspaceLayout|experienceMode|localInpaintPreference|nextStepsStrip|paidImageGenerationPreference|panelDock|modelYes|headStartChoice|workspaceSlice|replaceContentsCutOut|sizeLineStyle|useCanvasNavigator|fillIdea|screenshotPlan|exportMoreOptions|PhotoDragOut|AdjustmentDisclosure|colorPanelMoreState|layerFindToggle|ProjectDetail|objectModelAsk|projectGridScrollState|projectGridViewState|catalogueLookProposalMemory|GeneralImageTaskHost|generalImageConnection|askAreaState|batchExportSettings|projectExportSettings|printLayout|sizeExports|projectsHomePrefs)\.tsx?$/,
  'a list or a marker the app fills again by itself': /\/(?:recent\w+|hiddenRecentWork|storagePersistence|safetyCopiesStart|SafetyCopies|programMemoryStorage|generalImageEstimate|toolHintMemory|hubFirstRun|hubOpeningPhotoStore|whatsNewStore|sampleTourSteps|quitMarker|since|askPhotoEditMemory|askSetKeepAllBatch|contextForgetStore|deleteProjectRecord|deliveryStore|projectLeftovers|photoSceneLog|localRecordList|engineOffer|editorGuardSuppressionStore|contextPreselectSetting|roleProgramMemory)\.tsx?$/,
  'a person\'s own, copied by the keeper, not driven by a row yet': /\/(?:hotFolderRun|runSchedule|recordedAutomationStorage|projectBackupLooks|calendarProject|projectMethodFixRecords|groupDecisionRecords|reviewLedgerStore|agentAssignmentStore|colorSamplers|reshot|keptFileRecords|useLookScope|projectMethodGroupDecisions)\.tsx?$/,
  'kept in sessionStorage, for this tab only': /\/(?:recoveryDeparture|GeneralImageTaskPanel|generalImageSessionSetup|HostedAccessGateImpl|endedRecording|ProjectMethodRecoveredReceipt|projectMethodTeachStepFlow)\.tsx?$/,
  'the keeper itself': /\/storageDiary\.ts$/,
};

describe('nothing a person saved is lost without a word', () => {
  for (const row of STORE_ROWS) {
    it(row.key, async () => {
      const lost: string[] = [];
      for (const [name, run] of Object.entries(BREAKS)) { browser = new Browser(); const what = await run(row); close(); if (what) lost.push(`${name}: ${what}`); }
      if (process.env.EVERY_STORE_OUT) appendFileSync(process.env.EVERY_STORE_OUT, `${row.key} | ${lost.join(' | ') || 'nothing lost'}\n`);
      expect(lost).toEqual([]);
    });
  }
});

describe('the keeper', () => {
  const row = STORE_ROWS[0]!;
  const KEY = row.key;
  it('has a row or a reason for every file that writes localStorage', () => {
    const files = execFileSync('git', ['grep', '-lE', String.raw`\.setItem\??\.?\(`, '--', 'src', ':!*.test.*', ':!*.testing.ts', ':!src/driver', ':!src/test'], { encoding: 'utf8' }).trim().split('\n');
    const known = new Set(STORE_ROWS.flatMap(entry => entry.files));
    expect(files.filter(file => !known.has(file) && !Object.values(LEFT_OUT).some(left => left.test(file)))).toEqual([]);
  });
  it('does not bring back what was removed, nor what was erased', async () => {
    browser = new Browser();
    const a = await openWindow(row); await a.save('m1'); commit();
    enter(a); a.storage.removeItem(KEY); await a.diary!.settled(); kill();
    expect(await hasAfterStart(row, 'm1')).toBe(false);
    const b = await openWindow(row); await b.save('m2');
    vi.stubGlobal('addEventListener', undefined);
    browser.memory.clear(); browser.indexedDb = new FakeIndexedDb();
    expect(await hasAfterStart(row, 'm2')).toBe(false);
  });
  /** The keeper alone, with lists of rows written by hand. */
  const LIST = 'gimpshop:breakList';
  const keeper = async (ports: Partial<StorageDiaryPorts> = {}) => {
    const target = new EventTarget(); const storage = storageOf(() => target);
    const window: Window = { target, storage, diary: null, saves: { save: () => false } };
    enter(window); vi.stubGlobal('addEventListener', target.addEventListener.bind(target)); vi.stubGlobal('dispatchEvent', target.dispatchEvent.bind(target));
    window.diary = await startStorageDiary({ storage, indexedDb: browser.indexedDb, restMs: 0, onFull: () => { browser.told.push('full'); }, onRefused: () => { browser.told.push('refused'); }, ...ports });
    browser.windows.push(window);
    return { ...window, diary: window.diary, write: (...rows: string[]) => storage.setItem(LIST, JSON.stringify(rows)), rows: () => JSON.parse(storage.getItem(LIST) ?? '[]') as string[], tell: (detail?: string) => target.dispatchEvent(new CustomEvent('gimpshop:workspace-erase', { detail })) };
  };
  const changes = async () => new Promise<{ key: string; before?: string | null; text: string | null }[]>((resolve, reject) => {
    const request = browser.indexedDb.open(STORAGE_DIARY_DATABASE);
    request.onerror = () => reject(request.error as Error);
    request.onsuccess = () => { const all = request.result.transaction('changes').objectStore('changes').getAll(); all.onsuccess = () => { request.result.close(); resolve((all.result as (string | { key: string; before?: string | null; text: string | null })[]).filter(change => typeof change !== 'string')); }; };
  });
  beforeEach(() => { browser = new Browser(); });

  it('leaves the refusal of a window that was told of an erase in place', async () => {
    const a = await keeper();
    const proto = Object.getPrototypeOf(a.storage) as Storage; const under = proto.setItem;
    proto.setItem = function (this: Storage, key: string, value: string) { if (key.startsWith('gimpshop')) throw new Error('erased'); under.call(this, key, value); };
    a.tell('elsewhere');
    expect(() => { a.write('later'); }).toThrow('erased');
    a.storage.setItem('sb-token', 'x');
    expect(a.storage.getItem('sb-token')).toBe('x');
  });
  for (const moment of ['opened', 'read'] as const) it(`does not start in a window that hears of an erase while the diary is being ${moment}`, async () => {
    const a = await keeper(); a.write('m1'); await a.diary.settled(); kill();
    const target = new EventTarget(); const storage = storageOf(() => target);
    enter({ target, storage }); vi.stubGlobal('addEventListener', target.addEventListener.bind(target));
    const native = storage.setItem;
    const erase = () => { target.dispatchEvent(new CustomEvent('gimpshop:workspace-erase', { detail: 'elsewhere' })); };
    const getAll = FDBObjectStore.prototype.getAll;
    const reading = vi.spyOn(FDBObjectStore.prototype, 'getAll').mockImplementation(function (this: unknown, ...args: unknown[]) { if (moment === 'read') erase(); return getAll.apply(this as never, args as never) as never; });
    const starting = startStorageDiary({ storage, indexedDb: browser.indexedDb, restMs: 0, onFull: () => undefined, onRefused: () => undefined });
    if (moment === 'opened') erase();
    await starting.catch(() => undefined); reading.mockRestore();
    expect([storage.getItem(LIST), storage.setItem === native]).toEqual([null, true]);
  });
  it('keeps erased values erased when the browser is killed before localStorage reached the disk', async () => {
    await keeper(); commit(); kill();
    const a = await keeper(); a.write('erased'); await a.diary.settled(); commit();
    const erase = eraseStorageDiary(browser.indexedDb, a.storage); browser.memory.clear(); await erase; kill();
    const b = await keeper();
    expect([b.rows(), [...browser.memory.keys()], (await changes()).map(diary => diary.key)]).toEqual([[], ['gimpshop.lastChange'], [null]]);
    b.write('new'); await b.diary.settled(); kill();
    expect((await keeper()).rows()).toEqual(['new']);
  });
  it('does not bring back what one window deletes while another one saves', async () => {
    const [a, b] = [await keeper(), await keeper()];
    a.write('old'); await a.diary.settled();
    // Two writes of this window wait, the other window saves on top of them, then this one deletes what it saw there.
    a.write('old', 'c'); a.write('old', 'c', 'd');
    b.write('old', 'c', 'd', 'e'); await b.diary.settled();
    a.write('c', 'd'); await a.diary.settled(); await b.diary.settled();
    expect(a.rows()).toEqual(['c', 'd']);
  });
  it('does not bring back what is deleted while this window waits its turn to store', async () => {
    const [a, b] = [await keeper(), await keeper()];
    a.write('old'); await a.diary.settled(); await new Promise(resolve => { setTimeout(resolve, 5); });
    const begun: IDBTransaction[] = [];
    const begin = vi.spyOn(FDBDatabase.prototype, 'transaction').mockImplementation(function (this: IDBDatabase, ...args: unknown[]) {
      const tx = transaction.apply(this, args as never) as unknown as IDBTransaction; begun.push(tx);
      // The other window's change is stored, this window's comes next: now the person deletes what the other one saved.
      if (begun.length === 1) tx.addEventListener('complete', () => { a.write('old', 'c'); });
      return tx as never;
    });
    b.storage.setItem('gimpshop:breakFirst', '1'); a.write('old', 'c'); b.write('old', 'c', 'e');
    await b.diary.settled(); await a.diary.settled(); begin.mockRestore();
    expect(a.rows()).toEqual(['old', 'c']);
  });
  /** A window of the version before this one: it writes localStorage and nothing else. */
  const older = () => { const target = new EventTarget(); const storage = storageOf(() => target); return (...rows: string[]) => { storage.setItem(LIST, JSON.stringify(rows)); }; };
  it('changes nothing an older version shows or deletes beside it, also after a kill', async () => {
    const a = await keeper(); const write = older();
    a.write('1'); write('1', '2'); a.write('1', '2', '3'); write('2', '3'); await a.diary.settled();
    expect(a.rows()).toEqual(['2', '3']);
    commit(); kill();
    expect((await keeper()).rows()).toEqual(['2', '3']);
  });
  it('starts, wherever the disk stopped, with the last list this version wrote', async () => {
    let seed = 7; const random = (below: number) => { seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x9e3779b9 | 0; return (seed >>> 0) % below; };
    for (let round = 0; round < 150; round += 1) {
      browser = new Browser(); const a = await keeper(); commit(); const write = older(); let mine: string[] | null = null;
      for (let step = 0; step < 12; step += 1) {
        const [now, isMine] = [a.rows(), random(2) === 0];
        // A row the older version adds and deletes between two writes of this one is unknown here, and stays.
        const seen = now.filter(row => isMine || mine?.includes(row)); const gone = random(3) === 0 ? seen[random(seen.length || 1)] : undefined;
        const next = gone ? now.filter(row => row !== gone) : [...now, `${round}.${step}`];
        if (isMine) { a.write(...next); mine = next; await a.diary.settled(); } else write(...next);
        if (random(3) === 0) { commit(); if (!isMine) mine = null; else mine = next; }
      }
      const disk = JSON.parse(browser.disk.get(LIST) ?? '[]') as string[]; const isLost = browser.disk.get('gimpshop.lastChange') !== browser.memory.get('gimpshop.lastChange');
      kill();
      expect([round, (await keeper()).rows()]).toEqual([round, isLost ? mine : disk]);
    }
  });
  it('puts nothing back that an older version erased, with no window of this one open', async () => {
    await keeper(); commit(); kill();
    const a = await keeper(); a.write('private'); await a.diary.settled(); commit(); kill();
    browser.memory.clear(); commit();
    expect([(await keeper()).rows(), await changes()]).toEqual([[], []]);
  });
  it('counts on after a list was emptied, so that the first new thing is kept', async () => {
    const a = await keeper(); for (const row of ['1', '2', '3']) { a.write(row); await a.diary.settled(); }
    a.storage.removeItem(LIST); await a.diary.settled(); commit(); kill();
    // Started and killed once more: what this start changed in localStorage is not on the disk either.
    await keeper(); kill();
    const b = await keeper(); b.write('new'); await b.diary.settled(); kill();
    expect((await keeper()).rows()).toEqual(['new']);
  });
  it('does not bring back a deleted row with what was written before the diary was read', async () => {
    const a = await keeper(); a.write('kept', 'deleted'); await a.diary.settled(); commit();
    a.write('kept', 'lost'); await a.diary.settled(); kill();
    // Before the keeper runs.
    browser.memory.set(LIST, '["early","kept","deleted"]');
    expect((await keeper()).rows()).toEqual(['early', 'kept', 'lost']);
  });
  it('holds no key, token or yes, and keeps a yes that was taken back taken back', async () => {
    const yes = ['gimpshop.objectModelAllowed.v1', 'gimpshop.fillModelAllowed.v1', 'gimpshop.largeFillAllowed.v1', 'gimpshop.objectFinderAllowed.v1', 'gimpshop:paidImageGeneration', 'gimpshop:localLearnedInpaint'];
    const a = await keeper();
    for (const key of [...yes, 'gimpshop:openaiAutomationApiKey', 'gimpshop.engineToken']) a.storage.setItem(key, key.includes(':') ? 'true' : '1');
    a.write('m1'); await a.diary.settled();
    expect((await changes()).map(diary => diary.key)).toEqual([LIST]);
    close(); await keeper();
    expect((await changes()).map(diary => diary.key)).toEqual([LIST]);
    commit(); const b = browser.windows.at(-1)!;
    b.storage.removeItem(yes[0]!); b.storage.setItem(yes[4]!, 'false'); await b.diary!.settled(); kill();
    const { storage } = await keeper();
    expect([storage.getItem(yes[0]!), storage.getItem(yes[4]!), storage.getItem(yes[1]!)]).toEqual([null, 'false', '1']);
  });
  it('makes changes again in the order they were made, also when a window stored an earlier one later', async () => {
    const [a, b] = [await keeper(), await keeper({ restMs: 40 })]; commit();
    b.write('1'); await b.diary.settled();
    b.write('1', '2'); a.write('1', '2', '3'); await a.diary.settled(); await b.diary.settled(); kill();
    expect((await keeper()).rows()).toEqual(['1', '2', '3']);
  });
  it('does not bring back a deleted row when the disk stopped between changes that were stored in one go', async () => {
    const a = await keeper(); a.write('kept', 'deleted'); commit(); a.write('kept'); a.write('kept', 'new'); await a.diary.settled(); kill();
    expect((await keeper()).rows()).toEqual(['kept', 'new']);
  });
  it('lets no second window put back in the moment the first one is done', async () => {
    // The browser's locks, as far as the diary asks for them. The second window starts the moment the first lock is free.
    let alone = false; let shared = 0; const queue: (() => void)[] = []; let second: ReturnType<typeof keeper> | undefined;
    const locks = { request: (_: string, { mode }: LockOptions, granted: (lock: unknown) => unknown) => new Promise((resolve, reject) => {
      const run = (lock: unknown, done: () => void) => { void Promise.resolve(granted(lock)).finally(done).then(resolve, reject); };
      const share = () => { shared += 1; run({}, () => { shared -= 1; }); };
      if (mode === 'shared') { if (alone) queue.push(share); else share(); return; }
      if (alone || shared) { run(null, () => undefined); return; }
      alone = true;
      run({}, () => { alone = false; for (const next of queue.splice(0)) next(); second ??= keeper({ locks }); });
    }) } as unknown as LockManager;
    const a = await keeper({ locks }); await second;
    // A new profile: nothing of it, the number neither, has reached the disk.
    a.write('new'); await a.diary.settled(); kill();
    expect((await keeper()).rows()).toEqual(['new']);
  });
  it('goes on when the diary cannot be read at the start, tells a change it refuses, and puts nothing older over it', async () => {
    const first = await keeper(); commit(); for (const row of ['1', '2', '3']) { first.write(row); await first.diary.settled(); } kill();
    let isBroken = true;
    const indexedDb = { open: (...args: [string, number]) => { if (isBroken) throw new Error('unreadable'); return browser.indexedDb.open(...args); } } as unknown as IDBFactory;
    const a = await keeper({ indexedDb });
    expect([a.rows(), browser.told]).toEqual([[], []]);
    a.write('new'); await a.diary.settled();
    expect(browser.told).toEqual(['full']);
    isBroken = false; commit(); a.write('new', 'newer'); await a.diary.settled(); kill();
    expect((await keeper()).rows()).toEqual(['new', 'newer']);
  });
  it('stays small under many large changes, and still makes the last one of every key again', async () => {
    const large = 'x'.repeat(400_000);
    const a = await keeper(); a.diary.write('gimpshop:breakSmall', 'small'); a.write(large, 'deleted'); await a.diary.settled(); commit();
    a.diary.write('gimpshop:breakSmall', 'last');
    for (let row = 0; row < 30; row += 1) { a.write(large, `${row}`); await a.diary.settled(); }
    const size = (await changes()).reduce((sum, { before, text }) => sum + (before?.length ?? 0) + (text?.length ?? 0), 0);
    kill();
    const b = await keeper();
    expect([size < 9_000_000, b.rows().slice(1), b.storage.getItem('gimpshop:breakSmall')]).toEqual([true, ['29'], 'last']);
  });
  it('keeps a look saved before the diary of the last visit was read, beside the lost one', async () => {
    browser = new Browser();
    await (await openWindow(row)).save('m1'); kill();
    const target = new EventTarget(); enter({ target, storage: storageOf(() => target) });
    await (await row.open()).save('m2');
    expect([await hasAfterStart(row, 'm1'), await row.has('m2')]).toEqual([true, true]);
  });
});

describe('nothing kept in a database is called saved before it is on the disk', () => {
  type Row = (typeof DATABASE_ROWS)[number];
  const open = async (row: Row) => { vi.resetModules(); return row.open(); };
  const has = async (row: Row, mark: string) => { vi.resetModules(); return row.has(mark); };
  /** Everything stored for this row's table, or one more record put beside it. */
  const records = async (row: Row, add?: unknown): Promise<unknown[]> => new Promise((resolve, reject) => {
    const request = indexedDB.open(row.key);
    request.onerror = () => reject(request.error as Error);
    request.onsuccess = () => {
      const tx = request.result.transaction(row.table, 'readwrite'); const table = tx.objectStore(row.table);
      if (add) table.put(add);
      const all = table.getAll(); tx.oncomplete = () => { request.result.close(); resolve(all.result as unknown[]); };
    };
  });
  for (const row of DATABASE_ROWS) {
    it(row.key, async () => {
      const factory = new FakeIndexedDb();
      vi.stubGlobal('indexedDB', factory); vi.stubGlobal('IDBKeyRange', FakeKeyRange); vi.stubGlobal('window', Object.assign(new EventTarget(), { indexedDB: factory }));
      const running = new Set<IDBTransaction>();
      const begin = vi.spyOn(FDBDatabase.prototype, 'transaction').mockImplementation(function (this: IDBDatabase, ...args: unknown[]) {
        const tx = transaction.apply(this, args as never) as unknown as IDBTransaction;
        if (tx.mode !== 'readonly') { running.add(tx); tx.addEventListener('complete', () => running.delete(tx)); tx.addEventListener('abort', () => running.delete(tx)); }
        return tx as never;
      });
      try {
        // Killed the moment the person is told: what is not complete by then is gone.
        const [a, b] = [await open(row), await open(row)];
        expect(await a.save('m1')).toBe(true);
        expect(running.size).toBe(0);
        expect(await b.save('m2')).toBe(true);
        expect([await has(row, 'm1'), await has(row, 'm2')]).toEqual([true, true]);
        // A full disk is told, and takes nothing along.
        const put = vi.spyOn(FDBObjectStore.prototype, 'put').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
        const add = vi.spyOn(FDBObjectStore.prototype, 'add').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
        const said = await (await open(row)).save('m3'); put.mockRestore(); add.mockRestore();
        expect([said, await has(row, 'm1')]).toEqual([false, true]);
        // A record of a newer version is not read, and stays.
        const newer = { ...(await records(row))[0] as object, v: 99, documents: { newer: true } };
        await records(row, newer);
        await has(row, 'm1'); await (await open(row)).save('m4');
        expect(await records(row)).toContainEqual(newer);
        expect([await has(row, 'm2'), await has(row, 'm4')]).toEqual([true, true]);
      } finally { begin.mockRestore(); }
    });
  }
});
