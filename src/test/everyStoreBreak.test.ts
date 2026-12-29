import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { IDBDatabase as FDBDatabase, IDBFactory as FakeIndexedDb, IDBKeyRange as FakeKeyRange, IDBObjectStore as FDBObjectStore } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DATABASE_ROWS, STORE_ROWS, type StoreRow, type StoreWindow } from './everyStoreBreak.testing';
import { startLocalStorageCopy, type StorageCopy } from '@/lib/platform/localStorageCopy';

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
interface Window { readonly target: EventTarget; readonly storage: Storage; copy: StorageCopy | null; saves: StoreWindow }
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
  const opened: Window = { target, storage: storageOf(() => target, memory), copy: null, saves: { save: () => false } };
  enter(opened);
  opened.copy = KEEPER ? await startLocalStorageCopy({ storage: opened.storage, indexedDb: browser.indexedDb, restMs: 0, onFull: () => { browser.told.push('full'); } }) : null;
  opened.saves = await row.open();
  browser.windows.push(opened);
  return Object.assign(opened, { save: async (mark: string) => { enter(opened); const said = await opened.saves.save(mark); await opened.copy?.settled(); await new Promise(resolve => { setTimeout(resolve, 0); }); return said; } });
}
const close = () => { for (const { copy } of browser.windows) copy?.stop(); browser.windows = []; };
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

/** Files that call `setItem` on localStorage without a row above. The keeper copies their values too. */
const LEFT_OUT: Readonly<Record<string, RegExp>> = {
  'a choice, a place or a size on the screen, made again with one click; nothing says "saved"': /\/(?:aiMark|maskTint|appearance|agentWorkspaceLayout|experienceMode|localInpaintPreference|nextStepsStrip|paidImageGenerationPreference|panelDock|modelYes|headStartChoice|workspaceSlice|replaceContentsCutOut|sizeLineStyle|useCanvasNavigator|fillIdea|screenshotPlan|exportMoreOptions|PhotoDragOut|AdjustmentDisclosure|colorPanelMoreState|layerFindToggle|ProjectDetail|objectModelAsk|projectGridScrollState|projectGridViewState|catalogueLookProposalMemory|GeneralImageTaskHost|generalImageConnection|askAreaState|batchExportSettings|printLayout|sizeExports|projectsHomePrefs)\.tsx?$/,
  'a list or a marker the app fills again by itself': /\/(?:recent\w+|hiddenRecentWork|storagePersistence|safetyCopiesStart|SafetyCopies|programMemoryStorage|generalImageEstimate|toolHintMemory|hubFirstRun|hubOpeningPhotoStore|whatsNewStore|sampleTourSteps|quitMarker|since|askPhotoEditMemory|askSetKeepAllBatch|contextForgetStore|deleteProjectRecord|deliveryStore|projectLeftovers|photoSceneLog|localRecordList|engineOffer|editorGuardSuppressionStore|contextPreselectSetting|roleProgramMemory)\.tsx?$/,
  'a person\'s own, copied by the keeper, not driven by a row yet': /\/(?:hotFolderRun|runSchedule|recordedAutomationStorage|projectBackupLooks|calendarProject|projectMethodFixRecords|groupDecisionRecords|reviewLedgerStore|agentAssignmentStore|colorSamplers|reshot|keptFileRecords|useLookScope|projectMethodGroupDecisions)\.tsx?$/,
  'kept in sessionStorage, for this tab only': /\/(?:recoveryDeparture|GeneralImageTaskPanel|generalImageSessionSetup|HostedAccessGateImpl|endedRecording|ProjectMethodRecoveredReceipt|projectMethodTeachStepFlow)\.tsx?$/,
  'the keeper itself': /\/localStorageCopy\.ts$/,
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
  it('keeps both looks when two windows save in the same moment, neither having seen the other', async () => {
    browser = new Browser();
    const a = await openWindow(row); await a.save('m0');
    // Each window's process holds its own view of localStorage, and what the other writes arrives a little later.
    const viewOfB = new Map(browser.memory); const b = await openWindow(row, viewOfB);
    await a.save('m1'); await b.save('m2');
    browser.memory = viewOfB;
    expect([await hasAfterStart(row, 'm1'), await row.has('m2')]).toEqual([true, true]);
  });
  it('does not bring back what was removed, nor what was erased', async () => {
    browser = new Browser();
    const a = await openWindow(row); await a.save('m1'); commit();
    enter(a); a.storage.removeItem(KEY); await a.copy!.settled(); kill();
    expect(await hasAfterStart(row, 'm1')).toBe(false);
    const b = await openWindow(row); await b.save('m2');
    vi.stubGlobal('addEventListener', undefined);
    browser.memory.clear(); browser.indexedDb = new FakeIndexedDb();
    expect(await hasAfterStart(row, 'm2')).toBe(false);
  });
  it('keeps a look saved before the copies of the last visit were read, beside the lost one', async () => {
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
