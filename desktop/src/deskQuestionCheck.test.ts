import { Worker } from 'node:worker_threads';
import { expect, it } from 'vitest';

import type { ToCheck } from '../../scripts/deskHost/questionWorker';
import { openQuestionCheck } from './deskQuestionCheck';

const never = new AbortController().signal, one = (words: string): ToCheck => ({ question: { to: 'eye', about: 'look', page: '', said: [words] }, asked: { wish: '', photos: [], places: ['/'] }, texts: [], handed: '' });
/** Gives the words back; “forever” holds its thread for good, as something that was made to take long would. */
const THREAD = `const { parentPort } = require('node:worker_threads'); parentPort.on('message', ({ question: { said: [words] } }) => { if (words === 'forever') for (;;); if (words === 'broken') process.exit(1); parentPort.postMessage(words === 'no' ? { refused: ['made'] } : { ready: { page: '', words, pictures: [] } }); });`;
const opened = (mostMs: number) => { const threads: Worker[] = [], check = openQuestionCheck(() => { const thread = new Worker(THREAD, { eval: true }); threads.push(thread); return thread; }, mostMs); return { check, threads }; };

it('ends a check that takes too long, in the middle, while main’s own loop goes on; the question does not go, and the next one does', async () => {
  const { check, threads } = opened(300);
  let ticks = 0;
  const clock = setInterval(() => { ticks += 1; }, 5), late = check.ready(one('forever'), never), next = check.ready(one('next'), never);
  await expect(late).rejects.toThrow('What should go to Claude could not be checked in time, so this question was not sent.');
  clearInterval(clock);
  expect([ticks > 10, await next, threads.length]).toEqual([true, { page: '', words: 'next', pictures: [] }, 2]);
  check.close();
});

it('a stop ends it as well, a thread that breaks lets nothing through, and a refusal says so', async () => {
  const { check, threads } = opened(5000), stop = new AbortController(), stopped = check.ready(one('forever'), stop.signal);
  setTimeout(() => { stop.abort(new Error('Stopped.')); }, 20);
  await expect(stopped).rejects.toThrow('Stopped.');
  await expect(check.ready(one('broken'), never)).rejects.toThrow('could not be checked, so this question was not sent');
  await expect(check.ready(one('no'), never)).rejects.toThrow('not on the list');
  expect([(await check.ready(one('same thread'), never)).words, threads.length]).toEqual(['same thread', 3]);
  check.close();
  await expect(check.ready(one('closed'), never)).rejects.toThrow('was not sent');
});
