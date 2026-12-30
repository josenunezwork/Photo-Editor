import { expect, it } from 'vitest';

import type { Turn } from './talk';
import { blocksIn, inWords, talkInWords } from './talkInWords';

const view = (level: number) => ({ width: 1, height: 1, data: new Uint8ClampedArray([level, 0, 0, 255]) });
it('reads a call with its program out of an answer, and leaves what is none as words', () => {
  expect(blocksIn('I take the lid.\n{"tool": "run", "look": [{"of": "a {b} \\" c"}]}\n```js\nconst a = {b: 1};\nkeep("x", a);\n```', 'n')).toEqual([{ type: 'text', text: 'I take the lid.' }, { type: 'tool_use', id: 'n', name: 'run', input: { look: [{ of: 'a {b} " c' }], program: 'const a = {b: 1};\nkeep("x", a);' } }]);
  expect(blocksIn('{"tool": "finish", "pictures": [', 'n')).toEqual([{ type: 'text', text: '{"tool": "finish", "pictures": [' }]);
  expect(blocksIn('Done.', 'n')).toEqual([{ type: 'text', text: 'Done.' }]);
});
it('always shows the given photo and the newest views, never more than the door takes', async () => {
  const turns: Turn[] = [{ by: 'desk', replies: [], said: [{ is: 'words', text: 'Make it red' }, { is: 'picture', pixels: view(0) }] }, ...Array.from({ length: 20 }, (_, n): Turn[] => [{ by: 'model', blocks: [{ type: 'tool_use', id: 'a', name: 'run', input: { program: `// ${n.toString()}\n${'x'.repeat(900)}` } }] }, { by: 'desk', said: [], replies: [{ id: 'a', isError: false, said: [{ is: 'words', text: `view ${n.toString()}` }, { is: 'picture', pixels: view(n + 1) }] }] }]).flat()];
  const { pictures, words } = inWords(turns);
  expect(pictures.map(({ data }) => data[0])).toEqual([0, 13, 14, 15, 16, 17, 18, 19, 20]);
  // However much is printed, the engine takes it: 60,000 letters are its most.
  const loud = turns.map((turn): Turn => (turn.by === 'desk' && turn.replies.length ? { ...turn, replies: [{ id: 'a', isError: false, said: [{ is: 'words', text: 'p'.repeat(8000) }] }] } : turn));
  expect(inWords(loud).words.length).toBeLessThan(57_000);
  expect(inWords(loud).words.endsWith('p'.repeat(8000))).toBe(true);
  expect(words).toContain('Make it red\n[picture 1]');
  expect(words).toContain('view 19\n[picture 9]');
  expect(words.length).toBeLessThan(15_000);
  const { blocks } = await talkInWords((one) => { expect(one.for).toBe('desk'); expect(one.page).toContain('How you call a tool here'); return Promise.resolve({ text: '{"tool":"look","views":[{"of":"result"}]}', usd: 0, ms: 1 }); })({ page: 'page', tools: [{ name: 'look', description: '', input_schema: {} }], turns, model: 'small' }, new AbortController().signal);
  expect(blocks).toMatchObject([{ type: 'tool_use', name: 'look' }]);
});
it('tells the desk that an answer was too long, and lets every other failure through', async () => {
  const ask = { page: '', tools: [{ name: 'look', description: '', input_schema: {} }], turns: [{ by: 'desk' as const, said: [{ is: 'words' as const, text: 'x' }], replies: [] }], model: 'large' as const }, { signal } = new AbortController();
  expect(await talkInWords(() => Promise.reject(Object.assign(new Error('cut'), { isCut: true, usd: 0.2 })))(ask, signal)).toEqual({ blocks: [], usd: 0.2, ms: 0, isCut: true });
  await expect(talkInWords(() => Promise.reject(new Error('busy')))(ask, signal)).rejects.toThrow('busy');
});
it('stays under what the engine takes after forty long steps and with long lists, and keeps the wish and the newest step whole', () => {
  const words = (text: string) => ({ is: 'words' as const, text }), program = 'const a = 1; // point by point\n'.repeat(120);
  const turns: Turn[] = [{ by: 'desk', replies: [], said: [words(`${'a;b;c\n'.repeat(12_000)}The owner's words: Make it red`)] }];
  for (let n = 0; n < 40; n += 1) turns.push({ by: 'model', blocks: [{ type: 'text', text: 'I look once more. '.repeat(90) }, { type: 'tool_use', id: n.toString(), name: 'run', input: { program: `${program}// ${n.toString()}` } }] }, { by: 'desk', said: [], replies: [{ id: n.toString(), isError: false, said: [words(`It printed ${n.toString()}: ${'p'.repeat(1200)}!`)] }] });
  const told = inWords(turns).words;
  expect(told.length).toBeLessThan(60_000);
  for (const one of ["The owner's words: Make it red", '// 39', `It printed 39: ${'p'.repeat(1200)}!`]) expect(told).toContain(one);
});
it('runs the call that stands on a line of its own, not one that is spoken of, and one with a line break in its words', () => {
  expect(blocksIn('I could use {"tool": "ask", "question": "x"} but no.\n{"tool": "finish", "say": "Done.\nRed."}', 'n').at(-1)).toMatchObject({ name: 'finish', input: { say: 'Done.\nRed.' } });
});

it('tells of a tool that only one kind of work has, and takes its program out of the block', async () => {
  let page = '';
  const talk = talkInWords((one) => { page = one.page; return Promise.resolve({ text: '{"tool": "forAll", "note": "gray"}\n```js\nconst a = 1;\n```', usd: 0, ms: 1 }); }), tools = [{ name: 'run', description: 'Runs.', input_schema: {} }, { name: 'forAll', description: 'Runs it over each.', input_schema: { type: 'object', properties: { program: { type: 'string' }, mends: { type: 'array' }, note: { type: 'string' } } } }];
  const { blocks } = await talk({ page: 'The desk', tools, turns: [{ by: 'desk', said: [{ is: 'words', text: 'red' }], replies: [] }], model: 'large' }, new AbortController().signal);
  expect(blocks.at(-1)).toMatchObject({ name: 'forAll', input: { note: 'gray', program: 'const a = 1;' } });
  expect(page).toContain('{"tool": "forAll", "mends": …, "note": …} and after it, for `program`, the program in a js block');
  expect(page).not.toContain('one tool more, `run`');
  expect(blocksIn('{"tool": "forAll", "note": "gray"}\n```program\nconst a = 1;\n```', 'n').at(-1)).toMatchObject({ input: { program: 'const a = 1;' } });
  expect(blocksIn('{"tool": "forAll", "mends": [{"old": "a = 1;\nb", "new": "{a} = 2;"}]}\n```js\nold\n```', 'n').at(-1)).toMatchObject({ input: { mends: [{ old: 'a = 1;\nb', new: '{a} = 2;' }] } });
  expect(blocksIn('{"tool": "forAll", "mends": [{"old": "a", "new": "b"}]}\n```js\nold\n```', 'n').at(-1)).not.toMatchObject({ input: { program: 'old' } });
});
