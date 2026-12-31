import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { NoAnswer } from '@/lib/automation/askChain/types';
import { Unanswered, type SetAsk } from '@/lib/automation/askSet/types';
import type { LibraryDocumentRef } from '@/lib/library/types';

const held = vi.hoisted(() => ({ runSet: vi.fn(), once: vi.fn() }));
vi.mock('@/lib/automation/askSet/onceForAll', () => ({ onceForAll: held.once }));
vi.mock('./onceHands', () => ({ onceHands: (hands: unknown) => Promise.resolve(hands) }));
vi.mock('@/lib/automation/askSet/runSet', async (original) => ({ ...await original<object>(), runSet: held.runSet }));

import { mostCentsFor, SET_RUN_COPY } from './setRunCopy';
import { createSetRun, type SetTools, type SetWork } from './setRunJob';
import { findSet, forgetOldSets, saveSet, SET_RUN_DB_NAME, setRunStore } from './setRunStore';
import { hardKind } from '@/lib/automation/askDesk/whoGoes';
import { asksForOneLook, workFor } from './setRunWords';

/** The browser's locks as one page after the other sees them. */
function locks() {
  const busy = new Map<string, Promise<unknown>>();
  return { request: async (name: string, how: unknown, work?: (lock: object | null) => Promise<unknown>) => {
    const go = (work ?? how) as (lock: object | null) => Promise<unknown>;
    if (busy.has(name)) { if ((how as { ifAvailable?: boolean }).ifAvailable) return go(null); await busy.get(name)!.catch(() => undefined); }
    const mine = go({});
    busy.set(name, mine);
    try { return await mine; } finally { busy.delete(name); }
  } };
}
const ref = (id: string): LibraryDocumentRef => ({ id, title: id, source: { kind: 'snapshot', tileDocumentId: `tile-${id}`, fidelity: 'editable' } }) as unknown as LibraryDocumentRef;
const question = (words: string): SetAsk => ({ for: 'look', page: 'page', words, pictures: [] });
let count = 0;
function job(ask: SetTools['ask'], projectId = `project-${(count += 1).toString()}`, words = 'one look', second = 'b', work: SetWork = 'look') {
  return createSetRun({ work, projectId, leftOut: 0, words, photos: [{ name: '001.jpg', ref: ref('a') }, { name: '002.jpg', ref: ref(second) }] }, () => Promise.resolve({ asks: 4, boxes: [] as SetTools['boxes'], page: '', ask }));
}
const end = { program: '', three: [], rows: [], say: 'Done.' };

beforeEach(() => { vi.stubGlobal('navigator', { ...navigator, locks: locks() }); held.runSet.mockReset(); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('one look for a set', () => {
  it('asks nothing before Send', async () => {
    const ask = vi.fn(), one = job(ask);
    await new Promise((done) => { setTimeout(done, 20); });
    expect(one.useView.getState().show).toBe('card');
    expect(ask).not.toHaveBeenCalled();
    expect(held.runSet).not.toHaveBeenCalled();
  });

  it('pays an answer once that was on its way at Stop', async () => {
    let answer!: (text: { text: string; usd: number }) => void;
    const ask = vi.fn(() => new Promise<{ text: string; usd: number }>((done) => { answer = done; })), one = job(ask), heard: string[] = [];
    held.runSet.mockImplementation(async (_job, _page, ports, signal) => { heard.push(await ports.ask(question('what is this?'), signal)); return end; });
    const first = one.send();
    await vi.waitFor(() => { expect(ask).toHaveBeenCalledTimes(1); });
    one.stop();
    await vi.waitFor(() => { expect(one.useView.getState().show).toBe('stopped'); });
    const second = one.send();
    answer({ text: 'a ring', usd: 0.01 });
    await Promise.all([first, second]);
    expect(heard).toEqual(['a ring']);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(one.useView.getState()).toMatchObject({ show: 'ended', usd: 0.01 });
  });

  it('stops at its price also for the many looks that wait for their turn', async () => {
    const ask = vi.fn(async () => { await new Promise((done) => { setTimeout(done, 5); }); return { text: 'fine', usd: 0.05 }; }), one = job(ask);
    held.runSet.mockImplementation(async (_job, _page, ports, signal) => { await Promise.all(Array.from({ length: 30 }, (_, n) => ports.ask(question(`look ${n.toString()}`), signal))); return end; });
    await one.send();
    await new Promise((done) => { setTimeout(done, 60); });
    expect(one.useView.getState()).toMatchObject({ show: 'stopped', trouble: SET_RUN_COPY.tooMuch }); expect(ask).toHaveBeenCalledTimes(4);
  });

  it('asks four desks at once, and near the most a set may cost no more than two', async () => {
    let going = 0, most = 0, usd = 0;
    const open: number[] = [], ask = vi.fn(async () => { going += 1; most = Math.max(most, going); await new Promise((done) => { setTimeout(done, 5); }); going -= 1; return { text: 'fine', usd }; }), one = job(ask, undefined, 'red handles', 'b', 'once');
    held.once.mockImplementation(async (_job, hands: Pick<SetTools, 'ask'>, signal: AbortSignal) => {
      const four = async (round: string): Promise<void> => { most = 0; await Promise.all(Array.from({ length: 4 }, (_, n) => hands.ask({ ...question(`${round} ${n.toString()}`), for: 'desk', model: 'large' }, signal))); open.push(most); };
      await four('far from it');
      usd = mostCentsFor(2, 'once') / 100 - 0.6;
      await hands.ask({ ...question('one that costs much'), for: 'desk', model: 'large' }, signal);
      usd = 0.01;
      await four('near it');
      return end;
    });
    await one.send();
    expect(open).toEqual([4, 2]);
    expect(one.useView.getState()).toMatchObject({ show: 'ended' });
  });

  it('waits for the person when Claude answers nothing more, and goes on after one question without an answer', async () => {
    const busy = new NoAnswer('One line broke.'), ask = vi.fn<SetTools['ask']>().mockRejectedValueOnce(new Unanswered('One line broke.', { cause: busy })).mockRejectedValueOnce(new NoAnswer('Your Claude plan is used up until 3 p.m.')).mockResolvedValue({ text: 'fine', usd: 0 }), one = job(ask, undefined, 'red handles', 'b', 'once'), heard: unknown[] = [];
    held.once.mockImplementation(async (_job, hands: Pick<SetTools, 'ask'>, signal: AbortSignal) => { for (const words of ['one', 'two']) heard.push(await hands.ask({ ...question(words), for: 'desk', model: 'large' }, signal).then(({ text }) => text, (error: unknown) => error)); signal.throwIfAborted(); return end; });
    await one.send();
    expect(heard[0]).toBe(busy);
    expect(one.useView.getState()).toMatchObject({ show: 'stopped', trouble: 'Your Claude plan is used up until 3 p.m.' });
    await one.send();
    expect(one.useView.getState()).toMatchObject({ show: 'ended', trouble: null });
  });

  it('lets only one window make a set, and the other finds every answer', async () => {
    let answer!: (text: { text: string; usd: number }) => void;
    const ask = vi.fn(() => new Promise<{ text: string; usd: number }>((done) => { answer = done; })), here = job(ask, 'shared'), there = job(ask, 'shared');
    held.runSet.mockImplementation(async (_job, _page, ports, signal) => { await ports.ask(question('what is this?'), signal); return end; });
    const first = here.send();
    await vi.waitFor(() => { expect(ask).toHaveBeenCalledTimes(1); });
    await there.send();
    expect(there.useView.getState()).toMatchObject({ show: 'card', isUnderWay: true });
    answer({ text: 'a ring', usd: 0.01 });
    await first;
    await there.send();
    // It is one set: what the other window paid is told here, and counts for the limit.
    expect(there.useView.getState()).toMatchObject({ show: 'ended', usd: 0.01 });
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('says before Send that a set with other words goes, and takes what is known along when only a photo changed', async () => {
    const ask = vi.fn(async () => ({ text: 'a ring', usd: 0.01 }));
    held.runSet.mockImplementation(async (_job, _page, ports, signal) => { await ports.ask(question('what is this?'), signal); return end; });
    await job(ask, 'again').send();
    const changed = job(ask, 'again', 'one look', 'another version');
    await changed.send();
    expect(changed.useView.getState()).toMatchObject({ show: 'ended', replaces: null });
    expect(ask).toHaveBeenCalledTimes(1);
    await saveSet({ ...(await findSet('again'))!, usd: 0.01 });
    const other = job(ask, 'again', 'all on blue');
    await vi.waitFor(() => { expect(other.useView.getState().replaces).toBe('one look'); });
    expect(await findSet('again')).toMatchObject({ usd: 0.01 });
    await other.send();
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('forgets a set that nobody kept for seven days, and no younger one', async () => {
    // The hook that every start of Ask runs looks for the database by this name, to load nothing where there is none.
    expect(SET_RUN_DB_NAME).toBe('gimpshop-ask-set');
    const day = 24 * 60 * 60 * 1000, now = Date.now();
    await saveSet({ id: 'old', words: '[]', at: now - 8 * day, usd: 0.02 });
    await setRunStore('old').putAnswer('key', 'an answer');
    await saveSet({ id: 'young', words: '[]', at: now - 6 * day, usd: 0.02 });
    await setRunStore('young').putAnswer('key', 'an answer');
    await forgetOldSets(now);
    expect([await setRunStore('old').answer('key'), await setRunStore('young').answer('key')]).toEqual([null, 'an answer']);
  });

  it('says in plain words why it stopped, and never in those of the code', async () => {
    const one = job(vi.fn());
    held.runSet.mockRejectedValueOnce(new TypeError("Cannot read properties of undefined (reading 'width')"));
    await one.send();
    expect(one.useView.getState()).toMatchObject({ show: 'stopped', trouble: SET_RUN_COPY.broke });
    held.runSet.mockRejectedValueOnce(new Error('The engine is busy. Try again in a moment.'));
    await one.send();
    expect(one.useView.getState().trouble).toBe('The engine is busy. Try again in a moment.');
  });

  it('stops when it takes far more than was said', async () => {
    const one = job(() => Promise.resolve({ text: 'more', usd: 0.2 }));
    held.runSet.mockImplementation(async (_job, _page, ports, signal) => { for (let n = 0; n < 9; n += 1) await ports.ask(question(n.toString()), signal); return end; });
    await one.send();
    expect(one.useView.getState()).toMatchObject({ show: 'stopped', usd: 0.2 });
  });
});

describe('which sentence asks for one look', () => {
  it.each(['Make these one set: every product alone on the same light gray background', 'same white background for all, products as big as possible', 'They should all look like they were photographed together', 'Can you make all of them match?', 'All on the same white background in the same bright light'])('takes: %s', (words) => { expect(asksForOneLook(words)).toBe(true); });
  it.each(['Make them all warmer', 'Put all on a white background', 'Make all photos the same size', 'Same background as #3 for all', 'Match the light to the first one', 'Make them look like the first photo', 'Make them all a bit brighter in the same way, the backgrounds stay', 'The light should match each other in all of them, a little warmer', 'Same contrast and brightness for all so they look alike'])('leaves to the device: %s', (words) => { expect(asksForOneLook(words)).toBe(false); });
});

describe('which work on a set the words ask for', () => {
  it('works out once what is hard on many photos, and leaves few of them and plain light to the usual way', () => {
    const isHard = (words: string): boolean => hardKind(words) !== null, rope = 'The rope handle in deep red on all the bags, everything else stays as it is.';
    expect(workFor(rope, 20, isHard)).toBe('once');
    expect(workFor(rope, 8, isHard)).toBeNull();
    expect(workFor('Make them all a little brighter', 20, isHard)).toBeNull();
    expect(workFor('Put all products on the same light gray background', 20, isHard)).toBe('look');
  });
});
