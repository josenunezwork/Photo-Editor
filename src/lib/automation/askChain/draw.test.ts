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

it('takes all of a photo in the nearest shape, and makes small what was made large', () => {
  expect(wholePart({ width: 1600, height: 1066 })).toMatchObject({ shape: '3:2', by: 1 });
  expect(wholePart({ width: 4000, height: 3000 })).toEqual({ shape: '4:3', by: 0.512, size: { width: 2048, height: 1536 } });
  // A banner is squeezed a little, so that its sides are in it; a ribbon is refused.
  expect([wholePart({ width: 1200, height: 450 }), wholePart({ width: 4000, height: 400 })]).toEqual([{ shape: '21:9', by: 1, size: { width: 1200, height: 514 } }, null]);
  expect(Math.max(...apart(scaled(enlarged(photo(), { width: 600, height: 400 }), 300), photo()))).toBeLessThan(60);
});

it('gives back what should have stayed inside of a place that is wanted', async () => {
  // Spoon and mug go as one place; the mug is named as what stays.
  const wide = ({ part }: PaintAsk): Painted => { const patch = blank(part.width, part.height), by = part.width / W; for (let p = 0; p < part.width * part.height; p += 1) { const x = p % part.width / by, y = Math.floor(p / part.width) / by; if (x >= 50 && x < 250 && y >= 50 && y < 140) patch.data.set([10, 200, 10, 255], p * 4); } return { ...answer({ part } as PaintAsk), patch }; };
  const cutout = (part: Pixels): Promise<Uint8Array> => Promise.resolve(new Uint8Array(part.width * part.height).map((_, p) => (part.data[p * 4 + 1] === 90 ? 255 : 0)));
  const read = readChanges(JSON.stringify({ places: [{ see: 'spoon', wanted: true, but: [{ what: 'the mug', box: [1, 2, 30, 40] }, [5, 5, 9, 9]] }] }), 1)!;
  expect(read[0]!.but.map(({ what }) => what)).toEqual(['the mug', '']);
  // The pair is 300x190 of the photo, shown 420 wide.
  const { end } = await run([DRAW, FINISH], [{ places: [{ see: 'the spoon is gone', wanted: true, but: [{ what: 'the mug', box: [262, 100, 330, 185] }] }] }], { paint: (ask) => Promise.resolve(wide(ask)), cutout }), now = flat(end.picture!), at = (x: number, y: number): number[] => [...now.data.subarray((y * W + x) * 4, (y * W + x) * 4 + 3)];
  expect([at(220, 100), at(75, 75), at(180, 60)]).toEqual([[30, 90, 60], [10, 200, 10], [10, 200, 10]]);
});

it('looks at what was made before it asks or gives up', async () => {
  const right = await run([DRAW, { do: 'ask', say: 'Where is the spoon?' }], [said(true, false)]), none = await run([{ doneWhen: DRAW.doneWhen, do: 'ask', say: 'Which spoon?' }], []);
  expect([right.end.did, right.end.say, none.end.did, none.end.say]).toEqual(['done', 'It is done as you asked.', 'ask', 'Which spoon?']);
});
