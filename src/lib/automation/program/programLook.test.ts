import { expect, it } from 'vitest';

import { packBoxFrame, readBoxFrame, type ProgramBoxResult } from '@/lib/automation/programBox/programBox';

import { lookAtOutcome } from './programLook';

it('compares any number of results, in lots the box can take, and loses no sign of the later ones', async () => {
  const names = Array.from({ length: 501 }, (_, at) => `${String(at)}.png`), handed: number[] = [];
  const results = names.map((_, at): ProgramBoxResult => ({ kind: 'picture', name: `${String(at)}-new.png`, width: 1, height: 1, quality: null, bytes: new Uint8Array(4) }));
  const answer = (frame: Uint8Array) => { handed.push((readBoxFrame(frame).header.folder as { files: string[] }).files.length); return Promise.resolve({ frame: packBoxFrame({ say: 'done', printed: `told ${String(handed.length)}\nCareful: sign ${String(handed.length)}.` }), failed: null }); };
  const { words } = await lookAtOutcome({ port: { start: answer, step: answer, end: () => undefined }, readFile: () => Promise.resolve(null), jpeg: () => Promise.resolve(new Uint8Array()) }, names, { results, printed: '', answer: { did: 'done', say: 'Done.', value: null } });
  expect(Math.max(...handed)).toBeLessThanOrEqual(1000);
  expect(words).toContain('told 1\nCareful: sign 1.\nCareful: sign 2.');
  expect(words).not.toContain('told 2');
});
