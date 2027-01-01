import { expect, it } from 'vitest';

import { AskedBefore, hadTooManyMarks, takesMarks } from './askedBefore';

const PAGE = 'You write. '.repeat(400), MARK = { cache_control: { type: 'ephemeral' } };
const text = (words: string) => ({ type: 'text' as const, text: words }), picture = (data: string) => ({ type: 'image' as const, source: { type: 'base64', data } });
const FIRST = [text('Given: cup.jpg (4 wide, 4 high):'), picture('cup'), text('The wish:\nblue')];
const after = (...question: readonly (ReturnType<typeof picture> | ReturnType<typeof text>)[]) => { const before = new AskedBefore(); before.laid(PAGE, FIRST); return before.laid(PAGE, question); };

it('the first question goes as it is, and a later one ends a piece where that ended: no letter more or less', () => {
  expect(new AskedBefore().laid(PAGE, FIRST)).toEqual(FIRST);
  const views = [picture('view'), text('You wanted to see: the rim')];
  expect(after(FIRST[0]!, FIRST[1]!, text('The wish:\nblue\nYou wrote this'), ...views)).toEqual([FIRST[0], FIRST[1], { ...text('The wish:\nblue'), ...MARK }, text('\nYou wrote this'), ...views]);
  expect(after(...FIRST, ...views)).toEqual([FIRST[0], FIRST[1], { ...FIRST[2], ...MARK }, ...views]);
});

it.each([
  ['the same question once more', FIRST],
  ['another photo', [FIRST[0]!, picture('bowl'), text('The wish:\nblue\nYou wrote this')]],
  ['another wish', [FIRST[0]!, FIRST[1]!, text('The wish:\nred\nYou wrote this')]],
  ['a wish that only begins alike', [FIRST[0]!, FIRST[1]!, text('The wish:\nblueish\nYou wrote this')]],
  ['fewer pieces', [text('The stages of the program')]],
])('goes as it is: %s', (_, question) => { expect(after(...question)).toEqual(question); });

it('nothing is marked where the page itself is not kept, as in a look', () => {
  const before = new AskedBefore(), later = [FIRST[0]!, FIRST[1]!, text('The wish:\nblue\nLook')];
  before.laid('You look.', FIRST);
  expect(before.laid('You look.', later)).toEqual(later);
});

it('only a claude that knows the five minutes gets a mark of ours', () => {
  expect(['2.1.108', '2.1.346 (Claude Code)', '2.2.0', '3.0.0'].map(takesMarks)).toEqual([true, true, true, true]);
  expect(['2.1.107', '2.0.999', '1.0.200', '2.1', 'claude', ''].map(takesMarks)).toEqual([false, false, false, false, false, false]);
});

it('too many marks are told by the failure of the command alone, and never where something was written', () => {
  const MANY = 'API Error: 400 {"type":"error","error":{"type":"invalid_request_error","message":"A maximum of 4 blocks with cache_control may be provided. Found 5."}}';
  const ends = (more: object): string => `{"type":"system"}\n${JSON.stringify({ type: 'result', subtype: 'success', is_error: true, result: MANY, usage: { output_tokens: 0 }, ...more })}\n`;
  expect([{}, { usage: undefined }, { result: 'API Error: 400 messages: A maximum of 4 blocks with cache_control may be provided. Found 5.' }].map((more) => hadTooManyMarks(ends(more)))).toEqual([true, true, true]);
  expect([{ is_error: false }, { usage: { output_tokens: 7 } }, { type: 'assistant' }, { result: `I read: ${MANY}` }, { result: 'API Error: 400 cache_control: a ttl of 1h must not come after 5m' }, { result: MANY.replace('400', '529') }].map((more) => hadTooManyMarks(ends(more)))).toEqual([false, false, false, false, false, false]);
});
