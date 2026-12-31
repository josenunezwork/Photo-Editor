import { expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';
import { newMemory } from '@/lib/automation/askRoad/passes';
import { outName, type KeptFacts } from '@/lib/automation/programBox/keptNames';
import type { Front, ProgramBoxAnswer, ProgramBoxResult } from '@/lib/automation/programBox/programBox';

import { Desk, type DeskFiles, type DeskJob } from './desk';
import { mendHere } from './mendHere';

export const flat = (level: number, width = 40, height = 30): Pixels => { const data = new Uint8ClampedArray(width * height * 4).fill(255); for (let at = 0; at < data.length; at += 4) data.fill(level, at, at + 3); return { width, height, data }; };
export const made = (name: string, one: Pixels, facts: Partial<KeptFacts> = {}): ProgramBoxResult[] => [
  { kind: 'file', name: outName(name, 1, 'json'), bytes: new TextEncoder().encode(JSON.stringify({ is: 'picture', facts: { left: 0, top: 0, ...facts } })) },
  { kind: 'picture', name: outName(name, 1, 'png'), width: one.width, height: one.height, quality: null, bytes: new Uint8Array(one.data) },
];
type Ran = { readonly program: string; readonly front: Front | undefined };
const deskOf = (photo: Pixels, run: (program: string, desk: DeskFiles) => ProgramBoxAnswer | null | void, front?: Front): { readonly desk: Desk; readonly ran: Ran[] } => {
  const ran: Ran[] = [], job = {
    files: ['a.jpg'], photo: (name: string) => Promise.resolve(name === 'a.jpg' ? photo : null), memory: newMemory(), signal: new AbortController().signal, wish: '', ports: {}, facts: { rim: false, outside: false }, things: () => Promise.resolve([]), ...(front ? { front } : {}),
    run: (program: string, _tools: unknown, desk: DeskFiles, its?: Front) => { ran.push({ program, front: its }); const answer = run(program, desk) ?? null; return Promise.resolve({ results: [], answer, printed: '' }); },
  } as unknown as DeskJob;
  return { desk: new Desk(job), ran };
};

it('says which front a program is written for, and hands one of front 4 over as it was written', async () => {
  const four = deskOf(flat(200), () => null, 4), today = deskOf(flat(200), () => null);
  await four.desk.run('photo.light(0.2)');
  await today.desk.run('photo.light(0.2)');
  expect(four.ran).toEqual([{ program: 'photo.light(0.2)', front: 4 }]);
  expect(today.ran).toEqual([{ program: expect.stringMatching(/^await handedBack\(.*photo\.light\(0\.2\)\n/u) as string, front: undefined }]);
});

it('mends a small fault with a program of its own, which is one of front 3 also where the model writes front 4', async () => {
  const { desk, ran } = deskOf(flat(200), (_, files) => { for (const one of made('mended-here', flat(150))) files.onResult(one); }, 4), now = flat(150), doubt = { place: { box: { left: 1, top: 1, right: 9, bottom: 9 } }, why: 'a spot' };
  const tried = { outcome: { results: [{ kind: 'picture', name: 'a.jpg' }] }, looks: [{ name: 'a.jpg', doubts: [doubt] }], told: [], open: '' };
  await mendHere({ desk, tried, finished: [{ name: 'a.jpg', before: flat(200), now }], from: () => ({ kept: 'result', photo: 'a.jpg' }), look: () => Promise.resolve([]), resultsOf: () => [{ kind: 'picture', name: 'a.jpg' }] } as unknown as Parameters<typeof mendHere>[0]);
  expect(ran.map(({ front }) => front)).toEqual([3]);
  expect(ran[0]!.program).toContain('mendedThere(');
});
