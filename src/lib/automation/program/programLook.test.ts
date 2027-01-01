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

it('shows files made from one layered file once each, with their pattern, and the rest as always', async () => {
  const programs: string[] = [], answer = (frame: Uint8Array) => { programs.push(String(readBoxFrame(frame).header.program)); return Promise.resolve({ frame: packBoxFrame({ say: 'done', printed: 'told' }), failed: null }); };
  const one = { width: 4, height: 4, quality: null, bytes: new Uint8Array(64) }, variant = { of: 'card.psd', places: [{ left: 0, top: 0, right: 2, bottom: 2 }] };
  const results: ProgramBoxResult[] = [
    { kind: 'photoshop', name: 'v/a.psd', notes: [], variant, bytes: new Uint8Array(4) }, { kind: 'picture', name: 'v/a.jpg', variant, ...one }, { kind: 'picture', name: 'v/b.jpg', variant, ...one },
    { kind: 'picture', name: 'v/overview.jpg', variant: { of: 'card.psd', places: null }, ...one }, { kind: 'picture', name: 'other.jpg', ...one },
  ];
  const { words } = await lookAtOutcome({ port: { start: answer, step: answer, end: () => undefined }, readFile: () => Promise.resolve(null), jpeg: () => Promise.resolve(new Uint8Array()) }, ['card.psd', 'list.csv'], { results, printed: '', answer: { did: 'done', say: 'x', value: null } });
  const [variants, others] = [programs.find((text) => text.includes('showVariants'))!, programs.find((text) => text.includes('showCameOut'))!];
  expect([...variants.matchAll(/"name":"([^"]+)"/gu)].map(([, name]) => name)).toEqual(['card.psd', 'v/a', 'v/b']);
  expect(others).toContain('other.jpg');
  expect(others).not.toMatch(/v\/|overview/u);
  expect(words).not.toContain('Nothing new was made of: card.psd');
});

it('tells no writer what stands in a file that its program only called a list', async () => {
  const answer = () => Promise.reject(new Error('Nothing to look at.')), bytes = Uint8Array.from('\u00ff\u00d8\u00ff\u00e1\0 at Hollow Lane', (letter) => letter.charCodeAt(0));
  const { words } = await lookAtOutcome({ port: { start: answer, step: answer, end: () => undefined }, readFile: () => Promise.resolve(null), jpeg: () => Promise.resolve(new Uint8Array()) }, [], { results: [{ kind: 'file', name: 'about.txt', bytes }], printed: '', answer: { did: 'done', say: 'x', value: null } });
  expect(words).toContain('not shown here');
  expect(words).not.toContain('Hollow Lane');
});
