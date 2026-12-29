import { expect, it } from 'vitest';

import { placesOf } from './changes';
import { CHAIN_LIMITS, runChain, type ChainEnd } from './conductor';
import { coverFrom, keyFor } from './keyed';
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

/** What an image model gives when it is to clear the ground: the thing where `is` says so, moved by some pixels, and one color around it. */
const cleared = (from: Pixels, is: (p: number) => boolean, by = 0, color: readonly number[] = [0, 255, 0]): Pixels => { const out = blank(from.width, from.height); for (let p = 0; p < from.width * from.height; p += 1) { const x = p % from.width - by, y = Math.floor(p / from.width) - by, q = y * from.width + x; out.data.set(x >= 0 && y >= 0 && is(q) ? [...from.data.subarray(q * 4, q * 4 + 3), 255] : [...color, 255], p * 4); } return out; };

it('finds a thing by the ground an image model cleared, also when it came back some pixels off', () => {
  // With a grain, so that its place can be told.
  const one = photo(), isMug = (p: number): boolean => isIn(MUG, p);
  for (let p = 0; p < W * H; p += 1) if (isMug(p)) one.data.fill(10 + p * 7919 % 997 % 200, p * 4, p * 4 + 3);
  const cover = coverFrom(one, cleared(one, isMug, 3), 'green')!;
  expect(cover.reduce((off, value, p) => off + ((value >= 128) === isMug(p) ? 0 : 1), 0)).toBe(0);
  // Nothing cleared, all cleared, and another thing than the photo has there.
  expect([coverFrom(one, one, 'green'), coverFrom(one, cleared(one, () => false), 'green'), coverFrom(one, cleared({ ...one, data: one.data.map((value, at) => (at % 4 === 3 ? 255 : 255 - value * 7 % 256)) }, isMug), 'green')]).toEqual([null, null, null]);
  const green = blank(100, 100); for (let p = 0; p < 10_000; p += 1) green.data.set([20, 200, 30, 255], p * 4);
  expect([keyFor(green), keyFor(photo())]).toEqual(['magenta', 'green']);
});

it('has an image model find the edge when the free cut-out is judged wrong, once, and says so', async () => {
  const CUT = { doneWhen: DRAW.doneWhen, do: 'cutout', of: 'table', box: [180, 60, 260, 150], on: 1, thing: 'the green mug', as: 'mug' };
  let looks = 0;
  const paint = ({ part }: PaintAsk): Promise<Painted> => Promise.resolve({ patch: cleared(part, (p) => part.data[p * 4 + 1] === 90), placed: 'other', shift: 0, usd: 0.06, isNew: true });
  const go = async (isRight: (n: number) => boolean, more: Partial<ChainPorts> = {}): Promise<{ saved: State[]; sent: PaintAsk[]; asked: number }> => {
    const saved: State[] = [], sent: PaintAsk[] = [], steers: unknown[] = [CUT]; let asked = 0; looks = 0;
    await runChain({ wish: 'x', pictures: [{ name: 'table', pixels: photo() }], texts: new Map() }, {
      ask: (one) => { asked += 1; if (one.for === 'mask') looks += 1; return Promise.resolve({ text: JSON.stringify(one.for === 'mask' ? { whole: isRight(looks), only: true, solid: true, shadow: 'none', see: 'a piece is missing' } : steers.shift() ?? { do: 'stop', say: 'no more' }), usd: 0, ms: 1 }); },
      cutout: (part) => Promise.resolve(new Uint8Array(part.width * part.height).map((_, p) => (p % part.width > 20 && p % part.width < 40 && p > part.width * 20 && p < part.width * 40 ? 255 : 0))), fill: () => Promise.resolve(null), paint: (ask) => { sent.push(ask); return paint(ask); }, ...more,
    }, { save: (state) => { saved.push(state); return Promise.resolve(); }, note: () => Promise.resolve() }, { signal: new AbortController().signal });
    return { saved, sent, asked };
  };
  const mended = await go((n) => n === 2), mask = mended.saved[1]!.masks.get('mug')!;
  expect([mended.sent.length, mended.sent[0]!.whole, mended.sent[0]!.words.includes('Keep the green mug') && mended.sent[0]!.words.includes('#00FF00'), mask.seen]).toEqual([1, true, true, 'right']);
  expect(mask.cover.reduce((off, value, p) => off + ((value >= 128) === isIn(MUG, p) ? 0 : 1), 0)).toBeLessThan(30);
  expect(mended.saved[1]!.facts[0]).toContain('cleared the ground');
  // Right at once: nothing is paid. Wrong again: it stays wrong, and is paid once. No reply: the free one, wrong.
  const free = await go(() => true), wrong = await go(() => false), none = await go(() => false, { paint: () => Promise.reject(new Error('No.')) });
  expect([free.sent.length, wrong.sent.length, wrong.saved[1]!.masks.get('mug')!.seen, none.saved[1]!.masks.get('mug')!.seen, none.saved[1]!.facts[0]!.includes('cleared')]).toEqual([0, 1, 'wrong', 'wrong', false]);
});

it('gives a later drawing only its own words, so that the wish is not done twice', async () => {
  const done = await run([DRAW, { do: 'draw', of: 'clear', words: 'Take the scratch away.', as: 'clean' }], [said(true, false), said(true, false)]);
  expect(done.sent.map(({ words }) => [words.includes('Take the spoon away'), words.includes('Do only this')])).toEqual([[true, false], [false, true]]);
});

it('gives nothing back as a box when the ground around it is another one than before', async () => {
  const over = (color: readonly number[]) => ({ part }: PaintAsk): Promise<Painted> => { const patch = blank(part.width, part.height), by = part.width / W; for (let p = 0; p < part.width * part.height; p += 1) { const x = p % part.width / by, y = Math.floor(p / part.width) / by; if (x >= 50 && x < 250 && y >= 50 && y < 140) patch.data.set([...color, 255], p * 4); } return Promise.resolve({ ...answer({ part } as PaintAsk), patch }); };
  // Nothing stands out for the cut-out model, so all there is of the mug is its box.
  const go = async (color: readonly number[]): Promise<number> => { const { end } = await run([DRAW, FINISH], [{ places: [{ see: 'the wall is new', wanted: true, but: [{ what: 'the mug', box: [262, 100, 330, 185] }] }] }], { paint: over(color), cutout: (part) => Promise.resolve(new Uint8Array(part.width * part.height)) }); return flat(end.picture!).data[(105 * W + 215) * 4 + 1]!; };
  expect([await go([10, 200, 10]), await go([205, 185, 150])]).toEqual([200, 90]);
});

it('keeps a thing at its place also in a picture that was changed there since', async () => {
  const CUP = { doneWhen: DRAW.doneWhen, do: 'cutout', of: 'table', box: [180, 60, 260, 150], on: 1, thing: 'the mug', as: 'mug' };
  // The first drawing makes the mug red, and that is wanted; the second one has to leave it alone.
  const done = await run([CUP, DRAW, { do: 'draw', of: 'clear', keep: ['mug'], words: 'Take the scratch away.', as: 'clean' }], [said(true, true), said(true)]);
  expect([done.sent.length, done.end.refusals]).toEqual([2, {}]);
  expect([...flat(done.saved.at(-1)!.pictures.get('clean')!).data.subarray((105 * W + 220) * 4, (105 * W + 220) * 4 + 3)]).toEqual([200, 20, 20]);
});
