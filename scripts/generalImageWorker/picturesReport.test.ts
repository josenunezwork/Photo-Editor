import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import { ENGINE_PICTURES_QUESTION } from '@/lib/platform/host/desktopBridgeContract';
import { answerPicturesQuestion, createPicturesReport } from './picturesReport';

const yes = async () => true, no = async () => false;

it('names what would make a picture now, in the order it is tried', async () => {
  expect(await createPicturesReport([{ provider: 'gemini', usable: yes }, { provider: 'openai', usable: yes }])()).toEqual({ uses: ['gemini', 'openai'], holds: ['gemini', 'openai'] });
  expect(await createPicturesReport([{ provider: 'gemini', usable: no }])()).toEqual({ uses: [], holds: [] });
  expect(await createPicturesReport([])()).toEqual({ uses: [], holds: [] });
});

it('goes on naming a service it had as held once it may not be used, and as used when it may again', async () => {
  let usable = true;
  const report = createPicturesReport([{ provider: 'agy', usable: async () => usable }]);
  expect(await report()).toEqual({ uses: ['agy'], holds: ['agy'] });
  usable = false;
  expect(await report()).toEqual({ uses: [], holds: ['agy'] });
  usable = true;
  expect(await report()).toEqual({ uses: ['agy'], holds: ['agy'] });
});

it('says checking until it knows, checks once however often it is asked, and takes a failed check for a no', async () => {
  let answer = (_value: boolean) => undefined as void, fail = (_error: Error) => undefined as void;
  const usable = vi.fn(() => new Promise<boolean>((resolve, reject) => { answer = resolve; fail = reject; }));
  const report = createPicturesReport([{ provider: 'agy', usable }], 5);
  expect(await Promise.all([report(), report()])).toEqual(['checking', 'checking']);
  expect(await report()).toBe('checking');
  expect(usable).toHaveBeenCalledTimes(1);
  answer(true);
  expect(await report()).not.toBe('unknown');
  usable.mockImplementation(yes);
  await vi.waitFor(async () => { expect(await report()).toEqual({ uses: ['agy'], holds: ['agy'] }); });
  usable.mockImplementation(() => new Promise<boolean>((_resolve, reject) => { fail = reject; }));
  const asked = report();
  fail(new Error('no'));
  expect(await asked).toEqual({ uses: [], holds: ['agy'] });
});

it('answers the app’s one question with the number it came with, ignores every other message, and is silent in an engine nobody can ask', async () => {
  const port = Object.assign(new EventEmitter(), { postMessage: vi.fn() });
  answerPicturesQuestion(port, createPicturesReport([{ provider: 'agy', usable: yes }]));
  for (const data of [null, 'pictures-in-use', { ask: 'keys', id: 1 }, { ask: ENGINE_PICTURES_QUESTION }, { ask: ENGINE_PICTURES_QUESTION, id: 'x' }]) port.emit('message', { data });
  port.emit('message', { data: { ask: ENGINE_PICTURES_QUESTION, id: 7 } });
  await vi.waitFor(() => { expect(port.postMessage).toHaveBeenCalled(); });
  expect(port.postMessage.mock.calls).toEqual([[{ answer: ENGINE_PICTURES_QUESTION, id: 7, pictures: { uses: ['agy'], holds: ['agy'] } }]]);
  expect(() => { answerPicturesQuestion(undefined, async () => 'checking'); answerPicturesQuestion(port, undefined); }).not.toThrow();
});
