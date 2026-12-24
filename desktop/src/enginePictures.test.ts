import { EventEmitter } from 'node:events';
import { expect, it } from 'vitest';
import { ENGINE_PICTURES_QUESTION } from '../../src/lib/platform/host/desktopBridgeContract';
import { askEnginePictures } from './enginePictures';

/** An engine that answers each question with `reply`; null never answers. */
function engine(reply: ((id: number) => unknown[]) | null) {
  const asked: unknown[] = [];
  const channel = Object.assign(new EventEmitter(), { postMessage: (message: unknown) => {
    asked.push(message);
    if (reply) queueMicrotask(() => { for (const answer of reply((message as { id: number }).id)) channel.emit('message', answer); });
  } });
  return { channel, asked };
}
const says = (pictures: unknown) => engine(id => [{ answer: ENGINE_PICTURES_QUESTION, id, pictures }]).channel;

it('passes on the answer to its own question, and no other message', async () => {
  const report = { uses: ['gemini'], holds: ['gemini', 'openai'] };
  const { channel, asked } = engine(id => [null, 'x', { answer: 'other', id, pictures: 'checking' }, { answer: ENGINE_PICTURES_QUESTION, id: id - 1, pictures: 'checking' }, { answer: ENGINE_PICTURES_QUESTION, id, pictures: report }]);
  expect(await askEnginePictures(channel)).toEqual(report);
  expect(asked).toEqual([{ ask: ENGINE_PICTURES_QUESTION, id: expect.any(Number) as number }]);
  expect(channel.listenerCount('message')).toBe(0);
});

it('says checking while the engine has not decided, does not answer in time or cannot be reached', async () => {
  expect(await askEnginePictures(says('checking'))).toBe('checking');
  const silent = engine(null).channel;
  expect(await askEnginePictures(silent, 20)).toBe('checking');
  expect(silent.listenerCount('message')).toBe(0);
  expect(await askEnginePictures(Object.assign(new EventEmitter(), { postMessage: () => { throw new Error('gone'); } }))).toBe('checking');
});

it('never guesses from an answer it cannot read, or for an engine it cannot ask', async () => {
  for (const pictures of [undefined, 'unknown', ['gemini'], { uses: ['other'], holds: ['other'] }]) expect(await askEnginePictures(says(pictures))).toBe('unknown');
  expect(await askEnginePictures(null)).toBe('unknown');
});
