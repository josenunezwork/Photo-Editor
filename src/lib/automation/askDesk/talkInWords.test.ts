import { expect, it } from 'vitest';

import { MOST_DESK_PICTURES, MOST_DESK_WORDS } from '@/lib/automation/askChain/types';
import { KEY_PRICES, mostTokensIn, pictureTokens, TALK_LETTERS } from '@/lib/automation/askWay/askWay';
import { MOST_ASK_WAY_IMAGES } from '@/lib/platform/host/desktopBridgeContract';

import { LEFT_PICTURES, MOST_PICTURES, roomFor, withoutOld, type DeskModel, type Turn } from './talk';
import { blocksIn, inWords, talkInWords } from './talkInWords';

const view = (level: number) => ({ width: 1, height: 1, data: new Uint8ClampedArray([level, 0, 0, 255]) });
it('reads a call with its program out of an answer, and leaves what is none as words', () => {
  expect(blocksIn('I take the lid.\n{"tool": "run", "look": [{"of": "a {b} \\" c"}]}\n```js\nconst a = {b: 1};\nkeep("x", a);\n```', 'n')).toEqual([{ type: 'text', text: 'I take the lid.' }, { type: 'tool_use', id: 'n', name: 'run', input: { look: [{ of: 'a {b} " c' }], program: 'const a = {b: 1};\nkeep("x", a);' } }]);
  expect(blocksIn('{"tool": "finish", "pictures": [', 'n')).toEqual([{ type: 'text', text: '{"tool": "finish", "pictures": [' }]);
  expect(blocksIn('I trace it.\n```json\n{"tool": "run"}\n```\n```js\nkeep("x", a);\n```', 'n')).toEqual([{ type: 'text', text: 'I trace it.' }, { type: 'tool_use', id: 'n', name: 'run', input: { program: 'keep("x", a);' } }]);
  expect(blocksIn('{"tool": "run"}\n```\nkeep("x", a);\n```', 'n')).toEqual([{ type: 'tool_use', id: 'n', name: 'run', input: { program: 'keep("x", a);' } }]);
  expect(blocksIn('Done.', 'n')).toEqual([{ type: 'text', text: 'Done.' }]);
  // Written before its call, or with none, a program is not lost.
  const ran = [{ type: 'text', text: 'I trace it.' }, { type: 'tool_use', id: 'n', name: 'run', input: { program: 'const a = [1];\nkeep("x", a);' } }], block = 'I trace it.\n```js\nconst a = [1];\nkeep("x", a);\n```';
  expect([`${block}\n{"tool": "run"}`, `${block}\n\n\`\`\`json\n{"tool": "run"}\n\`\`\``, block].map((one) => blocksIn(one, 'n'))).toEqual([ran, ran, ran]);
  expect(blocksIn(`${block}\n{"tool": "look", "views": []}`, 'n').at(-1)).toEqual({ type: 'tool_use', id: 'n', name: 'look', input: { views: [] } });
});
it('always shows the given photo and the newest views as they come from the desk, never more than the door takes', async () => {
  const turns: Turn[] = [{ by: 'desk', replies: [], said: [{ is: 'words', text: 'Make it red' }, { is: 'picture', pixels: view(0) }] }, ...Array.from({ length: 20 }, (_, n): Turn[] => [{ by: 'model', blocks: [{ type: 'tool_use', id: 'a', name: 'run', input: { program: `// ${n.toString()}\n${'x'.repeat(900)}` } }] }, { by: 'desk', said: [], replies: [{ id: 'a', isError: false, said: [{ is: 'words', text: `view ${n.toString()}` }, { is: 'picture', pixels: view(n + 1) }] }] }]).flat()];
  const { pictures, words } = inWords(turns);
  expect(pictures.map(({ data }) => data[0])).toEqual(Array.from({ length: 21 }, (_, n) => n));
  expect(MOST_ASK_WAY_IMAGES).toBe(MOST_DESK_PICTURES);
  // However much is printed, the engine takes it.
  const loud = turns.map((turn): Turn => (turn.by === 'desk' && turn.replies.length ? { ...turn, replies: [{ id: 'a', isError: false, said: [{ is: 'words', text: 'p'.repeat(8000) }] }] } : turn));
  expect(inWords(loud).words.length).toBeLessThan(MOST_DESK_WORDS);
  expect(inWords(loud).words.endsWith('p'.repeat(8000))).toBe(true);
  expect(words).toContain('Make it red\n[picture 1]');
  expect(words).toContain('view 19\n[picture 21]');
  const { blocks } = await talkInWords((one) => { expect(one.for).toBe('desk'); expect(one.page).toContain('How you call a tool here'); return Promise.resolve({ text: '{"tool":"look","views":[{"of":"result"}]}', usd: 0, ms: 1 }); })({ page: 'page', tools: [{ name: 'look', description: '', input_schema: {} }], turns, model: 'small' }, new AbortController().signal);
  expect(blocks).toMatchObject([{ type: 'tool_use', name: 'look' }]);
  // Whoever only looks at what was made has no tools, and is not asked to think as long as whoever leads.
  const kinds: (boolean | undefined)[] = [], heard = talkInWords((one) => { kinds.push(one.isLook); return Promise.resolve({ text: '{}', usd: 0, ms: 1 }); });
  for (const tools of [[], [{ name: 'look', description: '', input_schema: {} }]]) await heard({ page: 'page', tools, turns, model: 'small' }, new AbortController().signal);
  expect(kinds).toEqual([true, undefined]);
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
  expect(told.length).toBeLessThan(MOST_DESK_WORDS);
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

it('begins each question with the whole one before it, so that all of it is read again and not anew; what is old goes seldom and in one go', () => {
  const words = (text: string) => ({ is: 'words' as const, text }), step = (n: number, views: number): Turn[] => [
    { by: 'model', blocks: [{ type: 'text', text: `I try ${n.toString()}.` }, { type: 'tool_use', id: n.toString(), name: 'run', input: { program: `keep('m', ${n.toString()});\n${'// a line\n'.repeat(60)}` } }] },
    { by: 'desk', said: n % 9 === 8 ? [words('About 70 % of the money or time is used.')] : [], replies: [{ id: n.toString(), isError: false, said: [words('It ran to its end.'), ...Array.from({ length: views }, (_, k) => [words(`view ${k.toString()}`), { is: 'picture' as const, pixels: view(n) }]).flat()] }] },
  ];
  let turns: readonly Turn[] = [{ by: 'desk', replies: [], said: [words('mug.jpg'), { is: 'picture', pixels: view(0) }, words("The owner's words: Make it red")] }], before = '', anew = 0;
  for (let n = 0; n < 40; n += 1) {
    turns = withoutOld([...turns, ...step(n, 1 + (n % 5))]);
    const told = inWords(turns);
    expect(told.pictures.length).toBeLessThanOrEqual(MOST_PICTURES + 1);
    // It ends in a picture: only up to there is it found again.
    expect(told.words).toMatch(/\[picture \d+\]$/u);
    if (!told.words.startsWith(before)) anew += 1;
    before = told.words;
  }
  expect(anew).toBeLessThanOrEqual(6);
  // Another model has read nothing of it: it gets the short one, with the newest views and the last steps whole.
  const short = withoutOld(turns, true), last = inWords(short);
  expect(last.pictures.length).toBeLessThanOrEqual(LEFT_PICTURES + 1);
  expect(last.words).toContain(`keep('m', 39);\n${'// a line\n'.repeat(59)}// a line`);
  expect(last.words.length).toBeLessThan(before.length);
});

it('never lets a question to the small model grow past where all of it costs five times as much', () => {
  const large = (id: number) => ({ is: 'picture' as const, pixels: { ...view(id), width: 1480, height: 1480 } }), words = (text: string) => ({ is: 'words' as const, text }), page = 'x'.repeat(45_000), { past } = KEY_PRICES['claude-haiku-5-5'].long;
  const step = (n: number, model: DeskModel): Turn[] => [{ by: 'model', blocks: [{ type: 'tool_use', id: n.toString(), name: 'look', input: { program: `keep('m', ${n.toString()});` } }] }, { by: 'desk', said: [], replies: [{ id: n.toString(), isError: false, said: [words(model), ...Array.from({ length: 8 }, (_, k) => large(n * 10 + k))] }] }];
  const tokens = (turns: readonly Turn[]): number => { const told = inWords(turns); return mostTokensIn(page + told.words, told.pictures.map(pictureTokens), TALK_LETTERS); };
  const talk = (model: DeskModel): number[] => { let turns: readonly Turn[] = [{ by: 'desk', replies: [], said: [...Array.from({ length: 4 }, (_, k) => large(k)), words("The owner's words: Make it red")] }]; return Array.from({ length: 12 }, (_, n) => { turns = withoutOld([...turns, ...step(n, model)], false, roomFor(model, page, [])); return tokens(turns); }); };
  expect(Math.max(...talk('small'))).toBeLessThanOrEqual(past);
  // The one that costs the same however long it is keeps its pictures, and so what was read before.
  expect(Math.max(...talk('large'))).toBeGreaterThan(past * 0.8);
});

it('a talk may be as long as it was measured, however carefully money is set aside for it', () => {
  // 100,000 tokens, less those of 29,998 letters of the page and the two of no tools: three letters for each.
  expect(roomFor('small', 'x'.repeat(29_998), [])).toBe(90_000);
  const said = (letters: number): Turn => ({ by: 'desk', replies: [], said: [{ is: 'words', text: 'x'.repeat(letters) }] }), long: readonly Turn[] = [said(30_000), { by: 'model', blocks: [{ type: 'text', text: 'x'.repeat(30_000) }] }];
  for (const one of long) { const turns = [said(10), one, said(10)]; expect([withoutOld(turns, false, 10_030) === turns, withoutOld(turns, false, 9_000) === turns]).toEqual([true, false]); }
});
