import { expect, it } from 'vitest';

import { nextAskFace, NOTHING_ASKED, type AskFaceEvent } from './askFace';
import { moneyText } from './moneyText';

const read = (...events: (AskFaceEvent | { readonly kind: 'agreed' })[]) => events.reduce(nextAskFace, NOTHING_ASKED);
const plan = { words: 'Take five things away.', aboutUsd: 0.12, mostUsd: 0.5, gets: 'Google gets the photo.' };

it('waits at a plan until the person agrees, whatever else arrives, and nothing late moves it after Stop', () => {
  const waiting = read({ kind: 'started', who: 'Claude' }, { kind: 'plans', plan }, { kind: 'touching', places: [{ layer: 'Logo' }] }, { kind: 'saying', words: 'Still reading' });
  expect(waiting.phase).toBe('plans');
  expect(nextAskFace(waiting, { kind: 'agreed' }).phase).toBe('works');
  const stopped = nextAskFace(waiting, { kind: 'done', how: 'stopped' });
  expect(nextAskFace(stopped, { kind: 'plans', plan }).phase).toBe('ended');
  expect(nextAskFace(stopped, { kind: 'agreed' }).phase).toBe('ended');
});

it('keeps what was paid through “Still wrong?” and after Stop, and shows doubts with the result', () => {
  const done = read({ kind: 'started', who: 'Claude' }, { kind: 'spent', usd: 0.11 }, { kind: 'did', lines: ['Five things are gone.'], doubts: [{ why: 'A brown shade.', box: { left: 1, top: 2, width: 3, height: 4 } }] }, { kind: 'done', how: 'finished' });
  expect(done).toMatchObject({ phase: 'done', did: ['Five things are gone.'], doubts: [{ why: 'A brown shade.' }], spentUsd: 0.11 });
  const again = nextAskFace(done, { kind: 'started', who: 'Claude' });
  expect(again).toMatchObject({ phase: 'works', did: [], doubts: [], spentUsd: 0.11 });
  expect(nextAskFace(nextAskFace(again, { kind: 'done', how: 'stopped' }), { kind: 'spent', usd: 0.16 }).spentUsd).toBe(0.16);
});

it('never says less than is paid', () => {
  expect([0, 0.0004, 0.113, 0.99, 0.995, 1.8, 18].map(moneyText)).toEqual(['nothing', '1 cent', '12 cents', '99 cents', '$1', '$1.80', '$18']);
});
