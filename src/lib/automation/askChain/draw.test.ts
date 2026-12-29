import { expect, it } from 'vitest';

import { placesOf } from './changes';
import { CHAIN_LIMITS, runChain, type ChainEnd } from './conductor';
import { wholePart } from './part';
import { apart, blank, enlarged, flat, scaled } from './picture';
import { readChanges } from './reply';
import type { ChainPorts, ModelAsk, PaintAsk, Painted, Pixels, State } from './types';

const W = 300, H = 200, SPOON = [60, 60, 90, 90] as const, MUG = [200, 80, 240, 130] as const, isIn = ([l, t, r, b]: readonly [number, number, number, number], p: number, w = W): boolean => { const x = p % w, y = Math.floor(p / w); return x >= l && x < r && y >= t && y < b; };
const photo = (w = W, h = H): Pixels => { const out = blank(w, h); for (let p = 0; p < w * h; p += 1) out.data.set(isIn(SPOON, p, w) ? [40, 40, 40, 255] : isIn(MUG, p, w) ? [30, 90, 60, 255] : [200, 180, 150, 255], p * 4); return out; };
const DRAW = { doneWhen: [{ kind: 'gone', words: 'The spoon is gone' }], do: 'draw', of: 'table', words: 'Take the spoon away.', as: 'clear' }, FINISH = { do: 'finish', picture: 'clear', say: 'Gone.' };
/** The model took the spoon away and made the mug red. */
const answer = ({ part }: PaintAsk, more: Partial<Painted> = {}): Painted => { const patch = blank(part.width, part.height), by = part.width / W; for (let p = 0; p < part.width * part.height; p += 1) { const at = Math.floor(Math.floor(p / part.width) / by) * W + Math.floor(p % part.width / by); if (isIn(SPOON, at)) patch.data.set([201, 181, 151, 255], p * 4); else if (isIn(MUG, at)) patch.data.set([200, 20, 20, 255], p * 4); } return { patch, placed: 'known', shift: 0, usd: 0.06, isNew: true, ...more }; };
const said = (...wanted: boolean[]): unknown => ({ places: wanted.map((one) => ({ see: one ? 'the spoon is gone' : 'the mug is red', wanted: one })) });

interface Run { readonly end: ChainEnd; readonly asked: ModelAsk[]; readonly saved: State[]; readonly sent: PaintAsk[] }
async function run(steers: readonly unknown[], changes: readonly unknown[], { given = photo(), paint = (ask) => Promise.resolve(answer(ask)), ...ports }: Partial<ChainPorts> & { given?: Pixels } = {}): Promise<Run> {
  const asked: ModelAsk[] = [], saved: State[] = [], sent: PaintAsk[] = [], left = [...steers], next = [...changes];
  const end = await runChain({ wish: 'Take the spoon away', pictures: [{ name: 'table', pixels: given }, { name: 'lamp', pixels: photo(40, 30) }], texts: new Map() }, {
    ask: (one) => { asked.push(one); const says = one.for === 'steer' ? left.shift() ?? { do: 'stop', say: 'no more' } : one.for === 'changes' ? next.shift() ?? {} : one.for === 'mask' ? { whole: true, only: true, solid: true, shadow: 'none', see: '' } : one.for === 'hunt' ? { faults: [] } : { lines: [{ is: 'yes', see: '' }], other: null }; return Promise.resolve({ text: JSON.stringify(says), usd: 0.001, ms: 1 }); },
    cutout: (part) => Promise.resolve(new Uint8Array(part.width * part.height).map((_, p) => (part.data[p * 4]! < 45 ? 255 : 0))), fill: () => Promise.resolve(null), paint: (ask, signal) => { sent.push(ask); return paint(ask, signal); }, ...ports,
  }, { save: (state) => { saved.push(state); return Promise.resolve(); }, note: () => Promise.resolve() }, { signal: new AbortController().signal, limits: { ...CHAIN_LIMITS, askMs: 60 } });
  return { end, asked, saved, sent };
}
const news = ({ asked }: Run, n: number): string => asked.filter((one) => one.for === 'steer')[n]!.words;

it('sends the whole photo with the person’s words, lays over it what was wanted, and gives the rest back', async () => {
  const done = await run([{ ...DRAW, see: ['lamp'] }, FINISH], [said(false, true)]), now = flat(done.end.picture!), by = apart(photo(), now);
  expect([done.end.did, done.sent[0]!.whole, done.sent[0]!.others!.length, done.sent[0]!.words.includes('Take the spoon away') && done.sent[0]!.words.includes('first photo')]).toEqual(['done', true, 1, true]);
  expect([by[75 * W + 75]! > 100, by.every((one, p) => !one || isIn(SPOON, p))]).toEqual([true, true]);
  expect(done.asked.find((one) => one.for === 'changes')!.pictures).toHaveLength(2);
  expect(news(done, 1)).toContain('not wanted and was given back');
});

it('changes nothing when nobody can say what was wanted, when nothing was, or when it drew another picture', async () => {
  const doubt = await run([DRAW], [said(true), said(true)]), none = await run([DRAW], [said(false, false)]), other = await run([DRAW], [], { paint: (ask) => Promise.resolve(answer(ask, { placed: 'other' })) }), small = await run([DRAW], [], { paint: (ask) => Promise.resolve(answer(ask, { patch: blank(20, 20) })) });
  expect([doubt, none, other, small].map((one) => [one.saved.length, news(one, 1)])).toEqual([[1, expect.stringContaining('Nobody could say')], [1, expect.stringContaining('None of what it changed was wanted')], [1, expect.stringContaining('drew another picture')], [1, expect.stringContaining('another size')]]);
  expect(doubt.end.usd).toBeCloseTo(0.064, 3);
});

it('never touches what a mask keeps, and asks for nothing twice', async () => {
  const kept = await run([{ doneWhen: DRAW.doneWhen, do: 'cutout', of: 'table', box: [180, 60, 260, 150], on: 1, thing: 'the mug', as: 'mug' }, { ...DRAW, keep: ['mug'] }, { ...DRAW, as: 'again', keep: ['mug'] }], [said(true)]);
  const by = apart(photo(), flat(kept.saved.at(-1)!.pictures.get('clear')!));
  expect([kept.sent.length, by[105 * W + 220], news(kept, 3).includes('was drawn before')]).toEqual([1, 0, true]);
});

it('sends a large photo smaller, says so, and lays what comes back over the large one', async () => {
  const large = await run([DRAW, FINISH], [said(false, true)], { given: enlarged(photo(), { width: 3000, height: 2000 }) });
  expect([Math.max(large.sent[0]!.part.width, large.sent[0]!.part.height), large.end.did, large.end.picture!.width]).toEqual([2048, 'done', 3000]);
  expect(news(large, 1)).toContain('68 % as sharp');
  expect(flat(large.end.picture!).data[(750 * 3000 + 750) * 4]).toBeGreaterThan(190);
}, 20_000);

it('tells the places apart, small ones with their neighbor, and reads no answer that leaves one out', () => {
  const is = new Uint8Array(400 * 300);
  for (let p = 0; p < is.length; p += 1) if (isIn([20, 20, 80, 80], p, 400) || isIn([84, 40, 88, 44], p, 400) || isIn([300, 200, 340, 260], p, 400) || isIn([380, 10, 383, 13], p, 400)) is[p] = 1;
  const { at, boxes } = placesOf(is, 400, 10);
  expect(boxes).toEqual([{ left: 20, top: 20, right: 88, bottom: 80 }, { left: 300, top: 200, right: 340, bottom: 260 }, { left: 380, top: 10, right: 383, bottom: 13 }]);
  expect([at[42 * 400 + 86], at[11 * 400 + 381], at[0], placesOf(is, 400, 2).boxes.length]).toEqual([1, 3, 0, 2]);
  expect([readChanges(JSON.stringify(said(true)), 2), readChanges('{"places": [{"see": "x", "wanted": "maybe"}]}', 1)]).toEqual([null, null]);
});

it('takes the largest part that has one of the shapes, and makes small what was made large', () => {
  expect(wholePart({ width: 1600, height: 1066 })).toMatchObject({ shape: '3:2', by: 1 });
  expect(wholePart({ width: 4000, height: 3000 })).toEqual({ shape: '4:3', by: 0.512, box: { left: 0, top: 0, right: 4000, bottom: 3000 } });
  expect(Math.max(...apart(scaled(enlarged(photo(), { width: 600, height: 400 }), 300), photo()))).toBeLessThan(60);
});
