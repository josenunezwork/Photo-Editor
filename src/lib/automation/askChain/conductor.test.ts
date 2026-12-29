import { expect, it } from 'vitest';

import { runChain, type ChainEnd, type ChainJob } from './conductor';
import { apart, blank, flat } from './picture';
import type { ChainPorts, ModelAsk, Pixels, State } from './types';

const W = 160, H = 120, inThing = (x: number, y: number): boolean => x >= 60 && x < 90 && y >= 40 && y < 70;
/** Ground with a grain, so that a shift shows, and a dark thing on it. */
const photo = (): Pixels => { const out = blank(W, H); for (let p = 0; p < W * H; p += 1) { const grain = (p * 7 + Math.floor(p / W) * 13) % 23; out.data.set(inThing(p % W, Math.floor(p / W)) ? [30, 30, 40, 255] : [190 + grain, 170 + grain, 140 + grain, 255], p * 4); } return out; };
const CUT = { from: 's0', doneWhen: [{ kind: 'gone', words: 'The thing is gone' }, { kind: 'unchanged', words: 'The rest is as before' }], do: 'cutout', of: 'photo', box: [40, 20, 110, 90], thing: 'the thing', as: 'thing' };
const FILL = { do: 'fill', of: 'photo', masks: ['thing'], as: 'without' }, FINISH = { do: 'finish', picture: 'without', say: 'It is gone.' };
const RIGHT = { whole: true, only: true, solid: true, shadow: 'none', see: '' }, PASSED = { lines: [{ is: 'yes', see: '' }, { is: 'yes', see: '' }], other: '' };

const cutout = (part: Pixels): Uint8Array => { const cover = new Uint8Array(part.width * part.height); for (let p = 0; p < cover.length; p += 1) cover[p] = part.data[p * 4]! < 100 ? 255 : 0; return cover; };
const fill = (whole: Pixels, hole: Uint8Array): Pixels => { const out = { ...whole, data: new Uint8ClampedArray(whole.data) }; hole.forEach((is, p) => { if (is) out.data.set([200, 180, 150, 255], p * 4); }); return out; };

interface Run { readonly end: ChainEnd; readonly asked: ModelAsk[]; readonly saved: State[]; readonly given: Pixels }
async function run(steers: readonly unknown[], { looks = [], masks = [], ports = {}, signal = new AbortController().signal, job }: { looks?: unknown[]; masks?: unknown[]; ports?: Partial<ChainPorts>; signal?: AbortSignal; job?: Partial<ChainJob> } = {}): Promise<Run> {
  const asked: ModelAsk[] = [], saved: State[] = [], left = { steer: [...steers], mask: [...masks], result: [...looks] }, given = photo();
  const end = await runChain({ wish: 'Take the thing away', pictures: [{ name: 'photo', pixels: given }], texts: new Map(), ...job }, {
    ask: (one) => { asked.push(one); const said = left[one.for].shift() ?? { steer: { do: 'stop', say: 'no more' }, mask: RIGHT, result: PASSED }[one.for]; return Promise.resolve({ text: typeof said === 'string' ? said : JSON.stringify(said), usd: 0.001, ms: 1 }); },
    cutout: (part) => Promise.resolve(cutout(part)), fill: (whole, hole) => Promise.resolve(fill(whole, hole)), ...ports,
  }, { save: (state) => { saved.push(state); return Promise.resolve(); }, note: () => Promise.resolve() }, { signal });
  return { end, asked, saved, given };
}
const news = ({ asked }: Run, n: number): string => asked.filter((one) => one.for === 'steer')[n]!.words;
const isUntouched = ({ given }: Run): boolean => { const { data } = photo(); return given.data.every((value, at) => value === data[at]); };

it('takes a thing away: the photo stays, the change is a named piece over it, and nothing else changes', async () => {
  const done = await run([CUT, FILL, FINISH]), picture = done.end.picture!, by = apart(done.given, flat(picture));
  expect([done.end.did, done.saved.length, picture.stack.map(({ name, origin }) => [name, origin])]).toEqual(['done', 3, [['photo', 'photo'], ['Without the thing', 'filled']]]);
  expect(flat(picture).data[(50 * W + 70) * 4]).toBe(200);
  expect(by.every((one, p) => !one || (p % W >= 54 && p % W < 96 && p >= 34 * W && p < 76 * W))).toBe(true);
  expect(isUntouched(done)).toBe(true);
});

it('does not take its own word for it: what the looker finds goes back, and it is not called done', async () => {
  const wrong = { lines: [{ is: 'no', see: 'a dark rest at 70, 50' }, { is: 'yes', see: '' }], other: '' }, done = await run([CUT, FILL, FINISH, { do: 'stop', say: 'I cannot.' }], { looks: [wrong] });
  expect([done.end.did, done.end.wrong]).toEqual(['stop', ['Line 1 is not true yet: a dark rest at 70, 50']]);
  expect(news(done, 3)).toContain('a dark rest at 70, 50');
  const doubt = await run([CUT, FILL, FINISH], { looks: [{ lines: [{ is: 'cannot tell', see: '' }], other: '' }] });
  expect(doubt.end.did).toBe('stop');
  expect(doubt.end.wrong).toHaveLength(2);
});

it('uses no mask that a fresh look found wrong, and no mask of a place that has changed since', async () => {
  const wrong = await run([CUT, FILL], { masks: [{ ...RIGHT, only: false, see: 'the mug is in it, too' }] });
  expect([wrong.saved.length, news(wrong, 2)]).toEqual([2, expect.stringContaining('is not right')]);
  const old = await run([CUT, FILL, { do: 'fill', of: 'without', masks: ['thing'], as: 'again' }]);
  expect(news(old, 3)).toContain('has changed where');
});

it('fills nothing while nobody knows whether there is a shadow, and fills the shadow with the thing', async () => {
  const unknown = await run([CUT, FILL], { masks: [{ ...RIGHT, shadow: 'cannot tell' }] });
  expect(news(unknown, 2)).toContain('shadow');
  const shaded = await run([CUT, FILL, FINISH], { masks: [{ ...RIGHT, shadow: [[88, 60], [120, 60], [120, 72], [88, 72]] }] });
  expect(shaded.end.picture!.stack[1]!.pixels.width).toBeGreaterThan(60);
});

it('makes a solid thing that came out half see-through solid, and keeps its edge', async () => {
  const ghost = (part: Pixels): Promise<Uint8Array> => Promise.resolve(cutout(part).map((value, p) => (value && p % 3 ? 140 : value)));
  const solid = await run([CUT], { ports: { cutout: ghost } }), glass = await run([CUT], { ports: { cutout: ghost }, masks: [{ ...RIGHT, solid: false }] });
  const middle = ({ saved }: Run): number[] => [70, 71, 72].map((x) => saved[1]!.masks.get('thing')!.cover[55 * W + x]!);
  expect([middle(solid), Math.min(...middle(glass))]).toEqual([[255, 255, 255], 140]);
});

/** One hand-over broken at a time. What is wrong is noticed, said, and makes no state. */
const shifted = (whole: Pixels, hole: Uint8Array): Pixels => { const made = fill(whole, hole); return { ...made, data: new Uint8ClampedArray([...made.data.slice(12), ...made.data.slice(0, 12)]) }; };
const broken: readonly [string, Partial<ChainPorts>, string][] = [
  ['a mask of another size', { cutout: () => Promise.resolve(new Uint8Array(1024 * 1024).fill(255)) }, 'another size'],
  ['an empty mask', { cutout: (part) => Promise.resolve(new Uint8Array(part.width * part.height)) }, 'Nothing stands out'],
  ['a mask of everything', { cutout: (part) => Promise.resolve(new Uint8Array(part.width * part.height).fill(255)) }, 'Everything there'],
  ['a fill of another size', { fill: () => Promise.resolve({ ...blank(W * 2, H * 2) }) }, 'not 160x120'],
  ['a fill whose bytes do not fit its size', { fill: () => Promise.resolve({ width: W, height: H, data: new Uint8ClampedArray(12) }) }, 'fewer or more pixels'],
  ['a fill that is shifted', { fill: (whole, hole) => Promise.resolve(shifted(whole, hole)) }, 'outside the hole'],
  ['a fill in linear light', { fill: (whole, hole) => { const made = fill(whole, hole); return Promise.resolve({ ...made, data: made.data.map((value, at) => (at % 4 === 3 ? value : (value / 255) ** 2.2 * 255)) as Uint8ClampedArray<ArrayBuffer> }); } }, 'outside the hole'],
  ['a fill that left holes', { fill: (whole, hole) => { const made = fill(whole, hole); hole.forEach((is, p) => { if (is) made.data[p * 4 + 3] = 0; }); return Promise.resolve(made); } }, 'not filled everywhere'],
  ['a fill that did nothing', { fill: (whole) => Promise.resolve(whole) }, 'nothing was filled'],
  ['no fill at all', { fill: () => Promise.resolve(null) }, 'too little around'],
];
it.each(broken)('notices %s', async (_, ports, words) => {
  const done = await run([CUT, FILL, FINISH], { ports }), all = done.asked.filter((one) => one.for === 'steer').map((one) => one.words).join('\n');
  expect(all).toContain(words);
  expect(done.saved.every(({ shows }) => shows === null)).toBe(true);
  expect(done.end.did).not.toBe('done');
  expect(isUntouched(done)).toBe(true);
});

it('sends back what is no step, a name that is not there, and the same step twice', async () => {
  const done = await run(['I would begin with the thing.', { ...CUT, of: 'foto' }, CUT, { ...CUT, as: 'thing2' }, { from: 's9', do: 'stop', say: 'x' }]);
  expect([1, 2, 3, 4, 5].map((n) => /one JSON object|no picture “foto”|s1: |done on just this picture before|There is no s9/u.exec(news(done, n))?.[0])).toEqual(['one JSON object', 'no picture “foto”', 's1: ', 'done on just this picture before', 'There is no s9']);
  expect(done.end.refusals).toEqual({ 'model to step': 4 });
});

it('keeps the last good state when it is stopped in the middle, and takes nothing that comes later', async () => {
  const stop = new AbortController(), done = await run([CUT, FILL, FINISH], { signal: stop.signal, ports: { fill: (whole, hole) => { stop.abort(); return Promise.resolve(fill(whole, hole)); } } });
  expect([done.end.did, done.saved.length <= 3, isUntouched(done)]).toEqual(['stopped', true, true]);
});

it('ends when it goes round in circles', async () => {
  const done = await run(Array.from({ length: 40 }, () => ({ ...CUT, of: 'nowhere' })));
  expect([done.end.did, done.asked.length]).toEqual(['limit', 14]);
});
