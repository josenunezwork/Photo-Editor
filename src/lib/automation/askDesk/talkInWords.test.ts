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
  expect(pictures.map(({ data }) => data[0])).toEqual([0, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
  expect(words).toContain('Make it red\n[picture 1]');
  expect(words).toContain('view 19\n[picture 12]');
  expect(words.length).toBeLessThan(15_000);
  const { blocks } = await talkInWords((one) => { expect(one.for).toBe('desk'); expect(one.page).toContain('How you call a tool here'); return Promise.resolve({ text: '{"tool":"look","views":[{"of":"result"}]}', usd: 0, ms: 1 }); })({ page: 'page', tools: [{ name: 'look', description: '', input_schema: {} }], turns, model: 'small' }, new AbortController().signal);
  expect(blocks).toMatchObject([{ type: 'tool_use', name: 'look' }]);
});
