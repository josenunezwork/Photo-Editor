import { countNoun } from '@/lib/shell/copyFormat';

export const SHEET_COPY = {
  working: (name: string) => `Working on ${name}`, lookAt: 'Please look', tiles: 'Your photos', open: (name: string, state: string) => (state === '' ? name : `${name}, ${state}`), is: { waiting: 'waiting', read: 'in hand', made: 'done', left: 'left out', doubt: 'please look', same: 'not changed' },
  three: 'These three first', threeDone: 'The first three', rest: (count: number) => (count === 1 ? 'One more waits for your yes' : `${countNoun(count, 'more photo')} wait for your yes`), restLater: (count: number) => (count === 1 ? 'One more comes after them' : `${countNoun(count, 'more photo')} come after them`),
  fixThis: 'Fix This One', wrong: 'What is wrong with this one?', notAlone: 'This one cannot be made again by itself. Say More, above, changes all of them.',
  all: 'All Photos', previous: 'Photo before', next: 'Next photo', close: (when: string) => `${when}, close up`, of: (at: number, count: number) => `${String(at)} of ${String(count)} to look at`, others: 'The other photos',
} as const;
/** Without its ending, where that is still its own among them. */
export function sheetNames(names: readonly string[]): ReadonlyMap<string, string> {
  const bare = (name: string): string => name.split('/').at(-1)!.replace(/\.[a-z0-9]{2,5}$/iu, ''), count = new Map<string, number>();
  for (const name of names) count.set(bare(name), (count.get(bare(name)) ?? 0) + 1);
  return new Map(names.map(name => [name, bare(name) !== '' && count.get(bare(name)) === 1 ? bare(name) : name]));
}
