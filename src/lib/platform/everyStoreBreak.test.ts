import { appendFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { STORE_ROWS, type StoreRow } from './everyStoreBreak.testing';

/** localStorage as Chromium keeps it: every window sees a write at once, the disk gets it about 5 s later, a kill loses the rest. */
class FakeStorage {
  memory = new Map<string, string>();
  disk = new Map<string, string>();
  full = false;
  get length() { return this.memory.size; }
  key(at: number) { return [...this.memory.keys()][at] ?? null; }
  getItem(key: string) { return this.memory.get(key) ?? null; }
  setItem(key: string, value: string) { if (this.full) throw new DOMException('full', 'QuotaExceededError'); this.memory.set(key, String(value)); }
  removeItem(key: string) { this.memory.delete(key); }
  clear() { this.memory.clear(); }
  commit() { this.disk = new Map(this.memory); }
  kill() { this.memory = new Map(this.disk); }
}
let storage: FakeStorage;
const listed = (target: FakeStorage) => new Proxy(target, {
  ownKeys: t => [...t.memory.keys()], getOwnPropertyDescriptor: (t, key) => t.memory.has(String(key)) ? { configurable: true, enumerable: true, value: t.memory.get(String(key)) } : undefined,
  get: (t, key) => { const value: unknown = Reflect.get(t, key, t); return typeof value === 'function' ? value.bind(t) as unknown : value; },
  set: (t, key, value) => Reflect.set(t, key, value, t),
});
const start = () => { storage = new FakeStorage(); const view = listed(storage); vi.stubGlobal('localStorage', view); vi.stubGlobal('window', Object.assign(new EventTarget(), { localStorage: view })); vi.resetModules(); };
const openWindow = async (row: StoreRow) => { vi.resetModules(); return row.open(); };
const hasFresh = async (row: StoreRow, mark: string) => { vi.resetModules(); return row.has(mark); };
afterEach(() => vi.unstubAllGlobals());

/** Puts a row only a newer version understands into the first list of the stored value; its text, or null when there is no list. */
function addNewerRow(key: string): string | null {
  const name = [...storage.memory.keys()].find(entry => entry.startsWith(key)); if (!name) return null;
  const text = '{"fromNewerVersion":{"a":[1,2]}}'; const value = storage.memory.get(name)!; const at = value.indexOf('[');
  if (at < 0) return null;
  storage.memory.set(name, `${value.slice(0, at + 1)}${text}${value[at + 1] === ']' ? '' : ','}${value.slice(at + 1)}`);
  return text;
}

/** Each gives back what was lost without a word, or null. */
const BREAKS: Readonly<Record<string, (row: StoreRow) => Promise<string | null>>> = {
  'works at all': async row => { const said = await (await openWindow(row)).save('m1'); return said && await hasFresh(row, 'm1') ? null : `said ${said}, not read back`; },
  'killed after 1 s': async row => { const said = await (await openWindow(row)).save('m1'); storage.kill(); return said && !await hasFresh(row, 'm1') ? 'the thing just saved' : null; },
  'second window': async row => {
    const [a, b] = [await openWindow(row), await openWindow(row)];
    const saidB = await b.save('m2'); const saidA = await a.save('m1');
    return saidB && !await hasFresh(row, 'm2') ? 'what the other window saved' : saidA && !await hasFresh(row, 'm1') ? 'what this window saved' : null;
  },
  'disk full': async row => { const a = await openWindow(row); await a.save('m1'); storage.full = true; const said = await a.save('m2'); return said && !await hasFresh(row, 'm2') ? 'said saved, was not' : !await hasFresh(row, 'm1') ? 'the thing before' : null; },
  'unreadable record': async row => {
    await (await openWindow(row)).save('m1'); storage.commit();
    const text = row.single ? null : addNewerRow(row.key); if (text === null) return null;
    const said = await (await openWindow(row)).save('m2');
    return ![...storage.memory.values()].some(value => value.includes(text)) ? 'the record this version cannot read' : said && !await hasFresh(row, 'm2') ? 'said saved, was not' : null;
  },
};

describe('nothing a person saved is lost without a word', () => {
  for (const row of STORE_ROWS) {
    it(row.key, async () => {
      const lost: string[] = [];
      for (const [name, run] of Object.entries(BREAKS)) { start(); const what = await run(row); if (what) lost.push(`${name}: ${what}`); }
      if (process.env.EVERY_STORE_OUT) appendFileSync(process.env.EVERY_STORE_OUT, `${row.key} | ${lost.join(' | ') || 'nothing lost'}\n`);
      expect(lost).toEqual([]);
    });
  }
});
