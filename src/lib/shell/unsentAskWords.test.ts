// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest';

const start = async () => { vi.resetModules(); return import('./unsentAskWords'); };
beforeEach(() => { localStorage.clear(); });

it('has the unsent words of the last start once, and none that were sent, cleared or turned off', async () => {
  const first = await start();
  expect(first.unsentWordsOfLastTime()).toEqual([]);
  first.keepUnsentWords('box', 'Paint the wall');
  first.keepUnsentWords('bar', 'Move the lamp');
  const second = await start();
  expect(second.waitingUnsentWords()).toEqual(['Paint the wall', 'Move the lamp']);
  // A bar that opens before the panel is empty at first.
  second.keepUnsentWords('bar', '');
  expect(second.unsentWordsOfLastTime()).toEqual(['Paint the wall', 'Move the lamp']);
  expect(second.unsentWordsOfLastTime()).toEqual([]);
  second.keepUnsentWords('bar', '');
  const third = await start();
  expect(third.unsentWordsOfLastTime()).toEqual(['Paint the wall']);
  // Written and finished since this start, before the panel was ever opened: it is no word of last time.
  third.keepUnsentWords('bar', 'Cut the cup out');
  expect(third.waitingUnsentWords()).toEqual([]);
  third.keepUnsentWords('bar', '');
  expect((await start()).waitingUnsentWords()).toEqual(['Paint the wall']);
  third.forgetUnsentWords();
  expect((await start()).unsentWordsOfLastTime()).toEqual([]);
  localStorage.setItem('gimpshop:ask-unsent-words-v1', '{"box":3,"else":"x"');
  expect((await start()).unsentWordsOfLastTime()).toEqual([]);
});
