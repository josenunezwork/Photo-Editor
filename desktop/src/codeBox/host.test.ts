import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ProgramBoxError, ProgramBoxResults, checkResultHead, packBoxFrame } from '../../../src/lib/automation/generalImage/capability/programBox';
import { runProgramInBox } from '../../../src/lib/automation/generalImage/capability/programBoxRun';
import { createSection } from '../sections/programBox';
import { ProgramBox, type BoxPageMessage } from './host';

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

  it('does not count the time the app needs to read a layer', async () => {
    const { box, state } = fakePage([packBoxFrame({ say: 'want', layer: 7 }), packBoxFrame({ say: 'done' })]);
    const results = runProgramInBox(box, { folder, program: '', readFile, readLayer: () => new Promise(resolve => { setTimeout(() => resolve(new Uint8Array(8)), 60_000); }) });
    await vi.advanceTimersByTimeAsync(61_000);
    expect(await results).toEqual(nothing);
    expect(state.kills).toBe(0);
  });

  it('counts memory between short steps, too, and says so at the next one', async () => {
    const { box, state } = fakePage([packBoxFrame({ say: 'want', layer: 7 })]);
    const run = runProgramInBox(box, { folder, program: '', readFile, readLayer: () => new Promise(resolve => { state.resident = () => 6000; setTimeout(() => resolve(new Uint8Array(8)), 500); }) }).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await run).toMatchObject({ code: 'memory' });
    expect(state.kills).toBe(1);
  });

  it('gives the next file a new process when the files before it left much behind', async () => {
    const { box, state } = fakePage([packBoxFrame({ say: 'done' }), packBoxFrame({ say: 'done' }), packBoxFrame({ say: 'done' })]);
    const one = async () => { const run = runProgramInBox(box, { folder, program: '', readFile }); await vi.advanceTimersByTimeAsync(10); return run; };
    await one();
    await one();
    expect(state.kills).toBe(0);
    state.resident = () => 2000;
    expect(await one()).toEqual(nothing);
    expect(state.kills).toBe(1);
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

  it('opens nothing while its switch is off', () => {
    const open = vi.fn();
    const { handlers } = createSection({} as never, { on: () => false, box: open });
    expect(handlers['programBox.status']!({})).toEqual({ on: false });
    expect(() => handlers['programBox.start']!({ frame: new Uint8Array(1) })).toThrow('unavailable');
    expect(open).not.toHaveBeenCalled();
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

  it('refuses pieces that do not follow each other', () => {
    const results = new ProgramBoxResults([]);
    results.add({ at: 0, length: 8, result: { kind: 'picture', name: 'a.png', width: 2, height: 1 } }, new Uint8Array(4));
    expect(() => results.add({ at: 0, length: 8 }, new Uint8Array(4))).toThrow(ProgramBoxError);
    expect(() => results.finish()).toThrow(ProgramBoxError);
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
