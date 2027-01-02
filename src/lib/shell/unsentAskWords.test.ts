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
  // From the bar into the box: whoever deletes them there has deleted them.
  (await start()).keepUnsentWords('bar', 'Move the lamp');
  const taken = await start();
  expect(taken.unsentWordsOfLastTime()).toEqual(['Move the lamp']);
  taken.keepTakenWords({ box: 'Move the lamp' });
  expect((await start()).waitingUnsentWords()).toEqual(['Move the lamp']);
  taken.keepUnsentWords('box', '');
  expect((await start()).waitingUnsentWords()).toEqual([]);
  // Other words stood in the box: those of last time went to the bar, and both are still there.
  (await start()).keepUnsentWords('box', 'Move the lamp');
  const busy = await start();
  expect(busy.unsentWordsOfLastTime()).toEqual(['Move the lamp']);
  busy.keepTakenWords({ bar: 'Move the lamp' });
  busy.keepUnsentWords('box', 'Dim the light');
  expect((await start()).waitingUnsentWords()).toEqual(['Dim the light', 'Move the lamp']);
  localStorage.setItem('gimpshop:ask-unsent-words-v1', '{"box":3,"else":"x"');
  expect((await start()).unsentWordsOfLastTime()).toEqual([]);
});
