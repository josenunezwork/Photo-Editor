import { describe, expect, it, vi } from 'vitest';

import { packBoxFrame } from '@/lib/automation/generalImage/capability/programBox';
import { runProgramInBox, type ProgramBoxPort } from '@/lib/automation/generalImage/capability/programBoxRun';

import { filesWords } from './programBoxCopy';
import { runOnFiles, saveResults } from './programBoxResults';

const downloads = vi.hoisted(() => ({ open: 0, most: 0, names: [] as string[] }));
vi.mock('@/lib/export/saveToDownloads', () => ({
  saveToDownloads: async (_blob: Blob, name: string) => {
    downloads.most = Math.max(downloads.most, downloads.open += 1);
    await Promise.resolve();
    if (name === 'lost.psd') throw new Error('not there');
    downloads.open -= 1;
    downloads.names.push(name);
  },
}));

type Reply = { readonly head: Record<string, unknown>; readonly bytes?: Uint8Array } | { readonly fails: string } | { readonly failed: 'time' };
const files = (count: number): File[] => Array.from({ length: count }, (_, at) => new File([new Uint8Array(4)], `${String(at + 1)}.psd`));

/** A box whose program answers file n with `reply(n)`. */
function fakePort(reply: (at: number) => Reply): ProgramBoxPort & { ends: number } {
  let at = -1;
  const port = {
    ends: 0,
    start: () => {
      const answer = reply(at += 1);
      if ('failed' in answer) return Promise.resolve({ frame: null, failed: answer.failed });
      if ('fails' in answer) return Promise.resolve({ frame: packBoxFrame({ say: 'failed', detail: answer.fails }), failed: null });
      return Promise.resolve({ frame: packBoxFrame({ say: 'result', at: 0, length: answer.bytes?.byteLength ?? 0, result: answer.head }, answer.bytes), failed: null });
    },
    step: () => Promise.resolve({ frame: packBoxFrame({ say: 'done' }), failed: null }),
    end: () => { port.ends += 1; },
  };
  return port as ProgramBoxPort & { ends: number };
}
const picture = (name: string): Reply => ({ head: { kind: 'picture', name, width: 1, height: 1 }, bytes: new Uint8Array(4) });
const run = async (port: ProgramBoxPort, count: number, most?: Parameters<typeof runOnFiles>[6]) => {
  const found: Parameters<typeof runOnFiles>[3] = [];
  const outcome = await runOnFiles(port, files(count), 'program', found, new AbortController().signal, () => undefined, most).catch((error: unknown) => error as Error);
  return { found, outcome, names: found.map(one => ('name' in one ? one.name : one.kind)) };
};

describe('a program over many files', () => {
  it('leaves out a bad file in the middle, names it, and runs the others', async () => {
    const { names, outcome } = await run(fakePort(at => (at === 100 ? { fails: 'no such layer' } : at === 101 ? { failed: 'time' } : picture(`p${String(at)}`))), 200);
    expect(names).toHaveLength(198);
    expect(filesWords(outcome as never, 200)).toBe('Left out: 101.psd (The program has a mistake: no such layer), 102.psd (The program took too long and was stopped).');
  });

  it('stops after three when no file was right', async () => {
    let tried = 0;
    const { outcome } = await run(fakePort(() => { tried += 1; return { fails: 'x' }; }), 200);
    expect(outcome).toMatchObject({ code: 'program' });
    expect(tried).toBe(3);
  });

  it('gives equal names numbers, and never the name of a file that was handed in, in any spelling', async () => {
    expect((await run(fakePort(() => picture('Cut out')), 200)).names.slice(-2)).toEqual(['Cut out 199', 'Cut out 200']);
    const psd = new Uint8Array(30);
    psd.set([0x38, 0x42, 0x50, 0x53, 0, 1]);
    const own: Parameters<typeof runOnFiles>[3] = [];
    await runOnFiles(fakePort(() => ({ head: { kind: 'photoshop', name: 'caf\u00e9.PSD' }, bytes: psd })), [new File([psd], 'Cafe\u0301.psd')], '', own, new AbortController().signal, () => undefined);
    expect(own).toMatchObject([{ name: 'caf\u00e9 2.PSD' }]);
  });

  it('stops when the results are full, words of tables counted, and says which file was the last', async () => {
    const table: Reply = { head: { kind: 'table', columns: ['a'], rows: Array.from({ length: 10 }, () => ['x'.repeat(100)]) } };
    const tables = await run(fakePort(() => table), 200, { bytes: 20_000, results: 9, files: 200 });
    expect(tables.outcome).toEqual({ skipped: [], fullAfter: { name: '9.psd', done: 9 } });
    expect(tables.found).toMatchObject([{ rows: { length: 90 } }]);
    expect((await run(fakePort(() => picture('p')), 200, { bytes: 20_000, results: 9, files: 200 })).outcome).toMatchObject({ fullAfter: { done: 9 } });
    expect((await run(fakePort(() => picture('p')), 200, { bytes: 10, results: 9, files: 200 })).outcome).toEqual({ skipped: [], fullAfter: { name: '2.psd', done: 2 } });
    expect((await run(fakePort(() => picture('p')), 250)).outcome).toEqual({ skipped: [], fullAfter: { name: '200.psd', done: 200 } });
  });
});

it('saves many files one after the other, and says when one did not arrive', async () => {
  const file = (name: string) => ({ kind: 'photoshop', name, bytes: new Uint8Array(4) }) as const;
  await saveResults(Array.from({ length: 30 }, (_, at) => file(`${String(at)}.psd`)), () => undefined);
  expect(downloads).toMatchObject({ most: 1, names: { length: 30 } });
  await expect(saveResults([file('lost.psd'), file('after.psd')], () => undefined)).rejects.toThrow('not there');
});

describe('a program on the open photo', () => {
  const layer = { id: 7, name: 'Photo', kind: 'raster', groups: [], left: 0, top: 0, width: 2, height: 1, opacity: 1, visible: true };
  const runWith = (header: Record<string, unknown>) => {
    const answer = () => Promise.resolve({ frame: packBoxFrame(header), failed: null });
    let ends = 0;
    const port: ProgramBoxPort = { start: answer, step: answer, end: () => { ends += 1; } };
    return runProgramInBox(port, { file: { name: 'a.jpg', kind: 'layers', width: 2, height: 1, layers: [layer] }, bytes: null, program: 'one\ntwo', readLayer: () => Promise.resolve(new Uint8Array(8)) })
      .catch((error: unknown) => ({ ...error as Error, ends }));
  };

  it('ends one that asks for layers without end: the clock stands still while the app reads', async () => {
    expect(await runWith({ say: 'want', layer: 7 })).toMatchObject({ code: 'program', ends: 1 });
  });

  it('shows no signs that write over the window, and no line the program does not have', async () => {
    expect(await runWith({ say: 'failed', line: 123_456, detail: '\u202ea\n\nb' })).toMatchObject({ line: null, detail: 'a b' });
    expect(await runWith({ say: 'failed', line: 2, detail: '' })).toMatchObject({ line: 2 });
  });
});
