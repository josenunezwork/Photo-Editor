import { expect, it } from 'vitest';

import { AskedBefore } from './askedBefore';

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
