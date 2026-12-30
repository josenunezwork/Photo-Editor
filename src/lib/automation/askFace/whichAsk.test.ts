import { expect, it } from 'vitest';

import { whichAsk, type AskSentenceFacts } from './whichAsk';

const plain: AskSentenceFacts = { isOn: true, wantsEarlier: false, isPicked: false, isFollowUp: false, hasMarkOrImage: false, isServedHere: false, namesItsOwnWay: false, hasPhoto: true, isBarBusy: false };

it('gives a plain sentence to the new Ask, and to the panel for each one reason alone', () => {
  expect(whichAsk(plain)).toBe('new');
  for (const one of ['wantsEarlier', 'isPicked', 'isFollowUp', 'hasMarkOrImage', 'isServedHere', 'namesItsOwnWay'] as const) expect(whichAsk({ ...plain, [one]: true }), one).toBe('earlier');
  expect(whichAsk({ ...plain, hasPhoto: false })).toBe('earlier');
});

it('never starts a second work beside one in the bar, and is out of the way when it is off', () => {
  for (const facts of [plain, { ...plain, isServedHere: true }, { ...plain, isPicked: true }]) expect(whichAsk({ ...facts, isBarBusy: true })).toBe('wait');
  expect(whichAsk({ ...plain, isBarBusy: true, isFollowUp: true })).toBe('earlier');
  expect(whichAsk({ ...plain, isOn: false, isBarBusy: true })).toBe('earlier');
});
