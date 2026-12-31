/** For tests of a set: a shop with nine photos, and somebody who answers for the whole of it. */
import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach } from 'vitest';

import type { ModelAsk } from '@/lib/automation/askChain/types';
import { EYE_PAGE } from '@/lib/automation/projectGist/eye';
import { GLANCE_PAGE } from '@/lib/automation/projectGist/glance';
import { linePage } from '@/lib/automation/projectGist/line';

import type { Asker } from './askAskers';
import type { Hands } from './askHands';
import { standIn, type StandIn } from './askHands.harness';
import type { RunFile } from './askRecord';
import type { Asked } from './askWords';

export const COUNT = 9;
const made: StandIn[] = [];
afterEach(() => { for (const { here } of made.splice(0)) rmSync(here, { recursive: true, force: true }); });
export const WISH = { is: 'wish', front: 3, given: 'photos', out: 'out/set', wish: 'a touch brighter', mend: false, keepAs: null, project: null, json: false, way: 'key', mostUsd: 2, yes: true } as const satisfies Asked;
export const runOf = (here: string): RunFile => JSON.parse(readFileSync(join(here, 'out/set/run.json'), 'utf8')) as RunFile;
export const pictures = (here: string): string[] => readdirSync(join(here, 'out/set')).filter((name) => /\.(?:png|jpg)$/u.test(name)).sort();

/** Nine photos, and somebody who puts all of them into one group, writes its line, and calls the pairs in `wrong` wrong (their numbers in the order they are looked at). */
export function shop({ wrong = [], over = {} }: { readonly wrong?: readonly number[]; readonly over?: Parameters<typeof standIn>[0] } = {}): StandIn & { readonly kinds: string[]; /** All that was asked, as it was asked. */ readonly questions: ModelAsk[]; readonly mostOf: number[]; readonly hands: Hands; /** One that answers a wish over a few photos. */ readonly lineAsker: Hands['askerFor'] } {
  const one = standIn({ photos: COUNT, ...over }), kinds: string[] = [], questions: ModelAsk[] = [], mostOf: number[] = [];
  made.push(one);
  let looked = 0;
  const ask = (question: ModelAsk): ReturnType<Asker['ask']> => {
    const { page, words } = question;
    questions.push(question);
    const kind = page === EYE_PAGE ? 'eye' : page.endsWith(linePage(3)) || page.endsWith(linePage(4)) ? 'line' : page === GLANCE_PAGE ? 'look' : 'other';
    kinds.push(kind);
    const text = kind === 'eye' ? JSON.stringify({ project: 'things', same: '', stay: 'the things', matters: ['light'], groups: [{ name: 'all of them', photos: Array.from({ length: Number(/(\d+) photos/u.exec(words)?.[1] ?? COUNT) }, (_, n) => n + 1), work: 'a touch brighter' }] })
      : kind === 'line' ? '```js\nphoto.light(0.3)\n```' : JSON.stringify({ pairs: Array.from({ length: Number(/(\d+) pair/u.exec(words)?.[1] ?? 1) }, (_, n) => ((looked += 1), wrong.includes(looked) ? { n: n + 1, is: 'wrong', why: 'its foot is gone' } : { n: n + 1, is: 'right' })) });
    return Promise.resolve({ text, usd: 0.01, ms: 1 });
  };
  const hands: Hands = { ...one.hands, askerFor: (_, mostUsd) => { mostOf.push(mostUsd); const before = kinds.length; return { asks: 2, ask, trouble: () => null, cost: () => 'It cost a little.', usd: () => (kinds.length - before) * 0.01 }; } };
  return { ...one, hands, kinds, questions, mostOf, lineAsker: one.hands.askerFor };
}
