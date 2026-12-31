import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PROGRAM_BOX_LIMITS, ProgramBoxError, ProgramBoxResults, checkResultHead, packBoxFrame } from '../../../src/lib/automation/programBox/programBox';
import { runProgramInBox } from '../../../src/lib/automation/programBox/programBoxRun';
import { NEXT_PAGE_MS, ProgramBox, type BoxPageMessage } from './host';

const folder = { files: ['a.psd'], open: { name: 'a.jpg', width: 2, height: 1, layers: [{ id: 7, name: 'Photo', groups: [], left: 0, top: 0, width: 2, height: 1, opacity: 1, visible: true }] } } as const;
const nothing = { results: [], answer: null, printed: '' };
const readFile = () => Promise.resolve(null);

/** A page that answers each frame with the next of `replies`, and says every 100 ms that it is there. */
function fakePage(replies: readonly (Uint8Array | 'silence')[]) {
  const state = { kills: 0, resident: () => 1000, beats: true };
  let at = 0;
  const box = new ProgramBox({
    workerSource: () => 'worker',
    limits: { seconds: 2, secondsPerStep: 1, memoryBytes: 5000 },
    openPage: (hear: (message: BoxPageMessage) => void) => {
      const beat = setInterval(() => { if (state.beats) hear({ holds: 1000 }); }, 100);
      return Promise.resolve({
        post: message => { const reply = 'mount' in message ? null : replies[at++]; if (reply !== 'silence') queueMicrotask(() => hear(reply ? { reply } : { mounted: true })); },
        resident: () => state.resident(),
        kill: () => { state.kills += 1; clearInterval(beat); },
      });
    },
  });
  return { box, state };
}

describe('the program box', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it.each([
    ['time', (_state: ReturnType<typeof fakePage>['state']) => undefined],
    ['memory', (state: ReturnType<typeof fakePage>['state']) => { state.resident = () => 6000; }],
    ['crashed', (state: ReturnType<typeof fakePage>['state']) => { state.resident = () => { throw new Error('gone'); }; }],
  ])('ends the process itself: %s', async (failed, change) => {
    const { box, state } = fakePage(['silence']);
    const answer = box.start(packBoxFrame({ op: 'start' }));
    await vi.advanceTimersByTimeAsync(50);
    change(state);
    await vi.advanceTimersByTimeAsync(3000);
    expect(await answer).toEqual({ frame: null, failed });
    expect(state.kills).toBe(1);
  });

  it('lets a page that fails to open late, after its run was stopped, take nothing from the run after it', async () => {
    const fails: (() => void)[] = [], kill = vi.fn();
    let hear: (message: BoxPageMessage) => void = () => undefined;
    const box = new ProgramBox({ workerSource: () => 'worker', openPage: (hears) => (fails.length ? (hear = hears, Promise.resolve({ post: message => { queueMicrotask(() => { hear('mount' in message ? { mounted: true } : { reply: packBoxFrame({ say: 'done' }) }); }); }, resident: () => 1000, kill })) : new Promise((_, no) => { fails.push(() => { no(new Error('ten seconds')); }); })) });
    const first = box.start(packBoxFrame({ op: 'start' }));
    box.end();
    expect((await box.start(packBoxFrame({ op: 'start' }))).failed).toBeNull();
    fails[0]!();
    expect([await first, kill.mock.calls.length]).toEqual([{ frame: null, failed: 'cancelled' }, 0]);
    box.end();
  });

  it('opens a second page when the first does not open, and says so after that', async () => {
    const opens = (fails: number) => { let tries = 0; const box = new ProgramBox({ workerSource: () => 'worker', openPage: (hear) => ((tries += 1) <= fails ? Promise.reject(new Error('ten seconds')) : Promise.resolve({ post: message => { queueMicrotask(() => { hear('mount' in message ? { mounted: true } : { reply: packBoxFrame({ say: 'done' }) }); }); }, resident: () => 1000, kill: () => undefined })) }); return { box, tried: () => tries }; };
    const once = opens(1), never = opens(9);
    expect([(await once.box.start(packBoxFrame({ op: 'start' }))).failed, once.tried()]).toEqual([null, 2]);
    expect([(await never.box.start(packBoxFrame({ op: 'start' }))).failed, never.tried()]).toEqual(['unavailable', 2]);
    once.box.end();
  });

  it('does not count the time the app needs to read a layer', async () => {
    const { box } = fakePage([packBoxFrame({ say: 'want', layer: 7 }), packBoxFrame({ say: 'done' })]);
    const results = runProgramInBox(box, { folder, program: '', readFile, readLayer: () => new Promise(resolve => { setTimeout(() => resolve(new Uint8Array(8)), 60_000); }) });
    await vi.advanceTimersByTimeAsync(61_000);
    expect(await results).toEqual(nothing);
  });

  it('counts memory between short steps, too, and says so at the next one', async () => {
    const { box, state } = fakePage([packBoxFrame({ say: 'want', layer: 7 })]);
    const run = runProgramInBox(box, { folder, program: '', readFile, readLayer: () => new Promise(resolve => { state.resident = () => 6000; setTimeout(() => resolve(new Uint8Array(8)), 500); }) }).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await run).toMatchObject({ code: 'memory' });
    expect(state.kills).toBe(1);
  });

  it('ends the process with its program, whatever that left working there, and gives none to two programs', async () => {
    const { box, state } = fakePage([packBoxFrame({ say: 'done' }), packBoxFrame({ say: 'done' })]);
    for (const kills of [1, 2]) {
      const run = runProgramInBox(box, { folder, program: '', readFile });
      await vi.advanceTimersByTimeAsync(10);
      expect(await run).toEqual(nothing);
      expect(state.kills).toBe(kills);
    }
  });

  it('has a page ready for the next program, gives it to that one only, and closes it when none comes', async () => {
    const pages: { mounts: number; sends: number; kills: number }[] = [];
    const box = new ProgramBox({ workerSource: () => 'worker', openPage: (hear) => {
      const page = { mounts: 0, sends: 0, kills: 0 };
      pages.push(page);
      return Promise.resolve({ resident: () => 1000, kill: () => { page.kills += 1; }, post: message => { if ('mount' in message) page.mounts += 1; else page.sends += 1; queueMicrotask(() => { hear('mount' in message ? { mounted: true } : { reply: packBoxFrame({ say: 'done' }) }); }); } });
    } });
    box.getReady(); box.getReady();
    await vi.advanceTimersByTimeAsync(10);
    expect(pages).toEqual([{ mounts: 1, sends: 0, kills: 0 }]);
    expect((await box.start(packBoxFrame({ op: 'start' }))).failed).toBeNull();
    box.getReady();
    expect(pages).toEqual([{ mounts: 1, sends: 1, kills: 0 }]);
    box.end(); box.getReady();
    // One that is not done yet is not waited for.
    expect((await box.start(packBoxFrame({ op: 'start' }))).failed).toBeNull();
    box.end(); box.getReady();
    await vi.advanceTimersByTimeAsync(NEXT_PAGE_MS + 10);
    expect(pages.map(({ kills, sends }) => [sends, kills])).toEqual([[1, 1], [0, 1], [1, 1], [0, 1]]);
    box.getReady(); box.end();
    await vi.advanceTimersByTimeAsync(10);
    expect(pages.at(-1)).toMatchObject({ sends: 0, kills: 1 });
  });

  it('leaves a box alone that works for another program', async () => {
    const { box, state } = fakePage(['silence']);
    const first = runProgramInBox(box, { folder, program: '', readFile }).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(10);
    await expect(runProgramInBox(box, { folder, program: '', readFile })).rejects.toMatchObject({ code: 'busy' });
    expect(state.kills).toBe(0);
    box.end();
    expect(await first).toMatchObject({ code: 'cancelled' });
  });

  it.each([
    ['the same file again and again', Array.from({ length: 30 }, () => packBoxFrame({ say: 'want', file: 'a.psd' }))],
    ['facts', Array.from({ length: 30 }, () => packBoxFrame({ say: 'want', facts: 'a.psd' }))],
    ['results', Array.from({ length: 30 }, (_, at) => packBoxFrame({ say: 'result', at: 0, length: 0, result: { kind: 'file', name: `${String(at)}.txt` } }))],
  ])('gives more time for each file it hands over, and none for %s', async (_what, replies) => {
    const { box } = fakePage([...replies, 'silence']);
    const run = runProgramInBox(box, { folder, program: '', readFile: () => Promise.resolve({ bytes: new Uint8Array(1) }), readFacts: () => Promise.resolve(null) }).catch((error: unknown) => error);
    let ended: unknown = null;
    void run.then((error) => { ended = error; });
    await vi.advanceTimersByTimeAsync(4000);
    expect(ended).toMatchObject({ code: 'time' });
    box.end();
  });

  it('ends the box when the person cancels', async () => {
    const { box, state } = fakePage(['silence']);
    const abort = new AbortController();
    const run = runProgramInBox(box, { folder, program: '', readFile }, abort.signal).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(200);
    abort.abort();
    await vi.advanceTimersByTimeAsync(200);
    expect(await run).toMatchObject({ code: 'cancelled' });
    expect(state.kills).toBeGreaterThan(0);
  });

  it('does not count a night with the lid closed', async () => {
    const { box, state } = fakePage(['silence']);
    const answer = box.start(packBoxFrame({ op: 'start' }));
    await vi.advanceTimersByTimeAsync(500);
    vi.setSystemTime(Date.now() + 8 * 3_600_000);
    await vi.advanceTimersByTimeAsync(1000);
    expect(state.kills).toBe(0);
    await vi.advanceTimersByTimeAsync(1500);
    expect(await answer).toEqual({ frame: null, failed: 'time' });
  });
});

describe('what a program gives back', () => {
  it.each([
    [{ kind: 'layer', name: 'a', left: 0, top: 0, width: 4, height: 4 }, 16],
    [{ kind: 'picture', name: 'a.png', width: 30_000, height: 30_000 }, 0],
    [{ kind: 'picture', name: '../a.png', width: 1, height: 1 }, 4],
    [{ kind: 'photoshop', name: '/a.psd' }, 0],
    [{ kind: 'layer', name: 'a', left: 1e9, top: 0, width: 1, height: 1 }, 4],
    [{ kind: 'file', name: 'a.command' }, 0],
    [{ kind: 'script', name: 'a' }, 0],
  ])('refuses %j', (head, bytes) => { expect(() => checkResultHead(head, bytes)).toThrow(ProgramBoxError); });

  it('lets no file change what it is by a new name, whatever the program says of it', () => {
    const named = (from: string, name: string) => () => new ProgramBoxResults([from]).add({ at: 0, length: 0, result: { kind: 'move', from, name } }, new Uint8Array());
    for (const [from, name] of [['notes.txt', 'open-me.command'], ['notes.txt', 'page.html'], ['notes.txt', 'notes'], ['README', 'README.command'], ['a.jpg', 'x/a.jpg.scpt']]) expect(named(from!, name!)).toThrow(ProgramBoxError);
    for (const [from, name] of [['a.JPG', 'x/b.jpg'], ['README', 'LICENSE'], ['a.b.txt', 'c.txt']]) expect(named(from!, name!)).not.toThrow();
  });

  it('refuses pieces that do not follow each other', () => {
    const length = 4 * 4096 * 2048, picture = { kind: 'picture', name: 'a.png', width: 4096, height: 2048 }, results = new ProgramBoxResults([]);
    results.add({ at: 0, length, result: picture }, new Uint8Array(PROGRAM_BOX_LIMITS.pieceBytes));
    expect(() => results.add({ at: 0, length }, new Uint8Array(length - PROGRAM_BOX_LIMITS.pieceBytes))).toThrow(ProgramBoxError);
    expect(() => results.finish()).toThrow(ProgramBoxError);
    // Each piece costs the app a turn: a program that cuts them small would keep it busy.
    expect(() => new ProgramBoxResults([]).add({ at: 0, length, result: picture }, new Uint8Array(1))).toThrow(ProgramBoxError);
  });

  it('never puts a result where a file that was handed in lies, but lets two files change names', () => {
    const over = new ProgramBoxResults(['a.csv']), swap = new ProgramBoxResults(['a.csv', 'b.csv']);
    over.add({ at: 0, length: 0, result: { kind: 'file', name: 'A.csv' } }, new Uint8Array());
    expect(() => over.finish()).toThrow(ProgramBoxError);
    for (const [from, name] of [['a.csv', 'b.csv'], ['b.csv', 'a.csv']]) swap.add({ at: 0, length: 0, result: { kind: 'move', from, name } }, new Uint8Array());
    expect(swap.finish()).toHaveLength(2);
    const within = new ProgramBoxResults(['a.csv', 'b.csv']);
    within.add({ at: 0, length: 0, result: { kind: 'move', from: 'a.csv', name: 'b.csv/a.csv' } }, new Uint8Array());
    expect(() => within.finish()).toThrow(ProgramBoxError);
  });
});
