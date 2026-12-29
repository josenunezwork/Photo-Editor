/** What goes from one part to the next, on its own: places, answers, distances, money. */
import { expect, it } from 'vitest';

import { CHAIN_LIMITS, runChain, type ChainEnd, type ChainLimits } from './conductor';
import { grown } from './maskReport';
import { remembered, type AnswerMemory } from './memory';
import { blank, cut } from './picture';
import { readHunt, readReply, readResultLook, type FindView } from './reply';
import { placeIn, view } from './shown';
import type { ChainPorts, ModelAnswer, ModelAsk, PaintAsk, Painted, Pixels } from './types';

const W = 160, H = 120, on = new AbortController().signal;
type Dark = readonly [number, number, number, number];
const THING: Dark = [60, 40, 90, 70];
const scene = (...things: readonly Dark[]): Pixels => { const out = blank(W, H); for (let p = 0; p < W * H; p += 1) { const x = p % W, y = (p - x) / W; out.data.set(things.some(([l, t, r, b]) => x >= l && x < r && y >= t && y < b) ? [30, 30, 40, 255] : [190, 170, 140, 255], p * 4); } return out; };
const CUT = { from: 's0', doneWhen: [{ kind: 'gone', words: 'The thing is gone' }], do: 'cutout', of: 'photo', box: [40, 20, 93, 90], thing: 'the thing', as: 'thing' }, FILL = { do: 'fill', of: 'photo', masks: ['thing'], as: 'without' }, FINISH = { do: 'finish', picture: 'without', say: 'Done.' };
const SAYS = { changes: { places: [] }, steer: { do: 'stop', say: 'no more' }, mask: { whole: true, only: true, solid: true, shadow: 'none', see: '' }, result: { lines: [{ is: 'yes', see: '' }], other: null }, hunt: { pairs: [], faults: [] } };

interface Run { readonly end: ChainEnd; readonly asked: ModelAsk[]; readonly paints: PaintAsk[] }
async function run(steers: readonly unknown[], { ask, hunts = [], limits, paint, photos = [{ name: 'photo', pixels: scene(THING) }], usd = 0.001 }: { ask?: ChainPorts['ask']; hunts?: unknown[]; limits?: Partial<ChainLimits>; paint?: (one: PaintAsk, n: number) => Promise<Painted>; photos?: { name: string; pixels: Pixels }[]; usd?: number } = {}): Promise<Run> {
  const asked: ModelAsk[] = [], paints: PaintAsk[] = [], left = { steer: [...steers], hunt: [...hunts], mask: [], changes: [], result: [] as unknown[] };
  const end = await runChain({ wish: 'Take it away', pictures: photos, texts: new Map() }, {
    ask: ask ?? ((one) => { asked.push(one); return Promise.resolve({ text: JSON.stringify(left[one.for].shift() ?? SAYS[one.for]), usd, ms: 1 }); }),
    cutout: (part) => Promise.resolve(new Uint8Array(part.width * part.height).map((_, p) => (part.data[p * 4]! < 100 ? 255 : 0))),
    fill: (whole, roles) => { const data = whole.data.slice(); roles.forEach((role, p) => { if (role === 1) data.set([200, 180, 150, 255], p * 4); }); return Promise.resolve({ ...whole, data }); },
    paint: (one) => { paints.push(one); return paint ? paint(one, paints.length) : Promise.resolve({ patch: { ...one.part, data: one.part.data.map((_, at) => (one.hole[at >> 2] ? [200, 180, 150, 255][at & 3]! : 0)) }, placed: 'known', shift: 0, usd: 0.06, isNew: true }); },
  }, { save: () => Promise.resolve(), note: () => Promise.resolve() }, { signal: on, limits: { ...CHAIN_LIMITS, askMs: 5000, ...limits } });
  return { end, asked, paints };
}
const steer = ({ asked }: Run, n: number): ModelAsk => asked.filter((one) => one.for === 'steer')[n]!;
const line = (l: number, t: number, r: number, b: number): number[][] => [[l, t], [r, t], [r, b], [l, b]];

it('pays one question once, however late its answer comes, and counts it', async () => {
  let sent = 0;
  const kept = new Map<string, ModelAnswer>(), memory: AnswerMemory = { get: (key) => Promise.resolve(kept.get(key) ?? null), put: (key, answer) => { kept.set(key, answer); return Promise.resolve(); } };
  const slow: ChainPorts['ask'] = () => { sent += 1; return new Promise((done) => { setTimeout(() => { done({ text: JSON.stringify(SAYS.steer), usd: 0.1, ms: 30 }); }, 60); }); };
  const { end } = await run([], { ask: remembered(slow, memory), limits: { askMs: 40 } });
  expect([end.did, sent, end.usd, kept.size]).toEqual(['stop', 1, 0.1, 1]);
});

it('spends nothing past the limit of a job: no last look, no further step of a row', async () => {
  const over = await run([CUT, FILL, FINISH], { limits: { usd: 0.0031 } });
  expect(over.end.usd).toBeLessThanOrEqual(0.0041);
  const outline = (n: number): unknown => ({ do: 'paint', of: 'photo', outline: line(10 + n, 80, 40 + n, 100), words: 'Clean it.', as: `p${n.toString()}` });
  const row = await run([{ doneWhen: CUT.doneWhen, do: 'several', steps: [outline(0), outline(5), outline(9)] }], { limits: { usd: 0.18 } });
  expect([row.paints.length, row.end.usd <= 0.18]).toEqual([2, true]);
});

it.each([['of another size', blank(120, 160)], ['of the same size', scene([20, 20, 50, 50])]])('judges a second photo %s against itself', async (_, other) => {
  const photos = [{ name: 'a', pixels: scene(THING) }, { name: 'b', pixels: other.width === W ? other : { ...other, data: other.data.map((_value, at) => ((at & 3) === 3 ? 255 : 170)) } }];
  const as = await run([{ from: 's0', doneWhen: CUT.doneWhen, do: 'finish', picture: 'b', say: 'Done.' }], { photos });
  expect([as.end.did, as.end.refusals]).toEqual(['stop', { 'picture to looker': 1 }]);
  const wiped = await run([{ from: 's0', doneWhen: CUT.doneWhen, do: 'fill', of: 'b', outline: line(20, 20, 50, 50), as: 'clean' }, { do: 'finish', picture: 'clean', say: 'Done.' }], { photos }), look = wiped.asked.find((one) => one.for === 'result')!;
  expect([look.pictures[0]!.data[(30 * look.pictures[0]!.width + 30) * 4], look.pictures.length > 2, wiped.asked.some((one) => one.for === 'hunt')]).toEqual([view(photos[1]!.pixels, '').pixels.data[(30 * look.pictures[0]!.width + 30) * 4], true, true]);
});

it('takes a complaint it cannot read for a complaint', () => {
  expect(readHunt('{"pairs":["a"],"faults":["smudge left on the table"]}')).toEqual([{ see: 'smudge left on the table', at: null }]);
  expect(readHunt('{"pairs":["a"],"faults":[{"issue":"a sliver of finger","on":3,"box":[1,1,9,9],"shows":true}]}')).toMatchObject([{ see: 'a sliver of finger' }]);
  expect(readHunt('{"faults":[7]}')).toBeNull();
  expect([readHunt('{"faults":[]}'), readHunt('{"faults":["none"]}'), readHunt('{"faults":[{"see":"a speck","shows":false}]}')]).toEqual([[], [], []]);
  const other = (value: unknown): unknown => readResultLook(JSON.stringify({ lines: [{ is: 'yes', see: 'ok' }], other: value }), 1)?.other?.see;
  expect([other([{ see: 'a hard seam' }]), other({ issue: 'a hard seam' }), other(null), other([]), other('None')]).toEqual(['a hard seam', 'a hard seam', undefined, undefined, undefined]);
  expect(readResultLook('{"lines":[{"is":"yes"}],"other":7}', 1)).toBeNull();
});

it('grows a mask by more than a byte holds', () => {
  const cover = new Uint8Array(3000 * 10);
  cover[5 * 3000 + 5] = 255;
  for (const by of [254, 255, 260, 600]) { const out = grown(cover, 3000, by); expect([out[5 * 3000 + 5 + by], out[5 * 3000 + 6 + by], out[5 * 3000 + 2999]]).toEqual([255, 0, 0]); }
});

it('finds a place in a narrow view across and down, each by its own scale', () => {
  const strip = view(blank(16, 3000), 'strip'), part = view(blank(1100, 1300), 'photo', { left: 1000, top: 0, right: 1017, bottom: 1280 });
  expect(Math.abs(placeIn(strip, [[1.5, 600]])![0]![1] - 2812.5)).toBeLessThan(1);
  expect(placeIn(part, [[part.pixels.width, part.pixels.height]])![0]!.map(Math.round)).toEqual([1017, 1280]);
});

it('takes the number of a picture in any form, and never another picture for it', () => {
  const full = view(blank(1280, 960), 'photo'), part = view(blank(1280, 960), 'photo', { left: 800, top: 500, right: 1000, bottom: 700 }), find: FindView = (n) => (n === null ? full : n === 2 ? part : 'No such picture.');
  const box = (value: unknown): unknown => { const read = readReply(JSON.stringify({ do: 'cutout', of: 'photo', on: value, box: [50, 50, 150, 150], thing: 'x', as: 'x' }), find); return read.ok && read.value.steps[0]!.do === 'cutout' ? read.value.steps[0]!.box!.left > 800 : 'refused'; };
  expect([box(2), box('2'), box('Picture 2'), box('the close one'), box(2.5), box(9)]).toEqual([true, true, true, 'refused', 'refused', 'refused']);
  expect(readHunt('{"faults":[{"see":"a rim","on":"3","box":[1,2,3,4]}]}')![0]!.at!.on).toBe(3);
});

it('goes on from an earlier state with the pictures of that state, and shows their faults', async () => {
  const two = { from: 's0', do: 'fill', of: 'photo', outline: line(10, 80, 30, 100), as: 'v2' }, fault = { pairs: [''], faults: [{ see: 'a rest', on: 3, box: [20, 20, 40, 40], shows: true }] };
  const mended = await run([CUT, FILL, two, { from: 's2', do: 'fill', of: 'without', outline: line(100, 80, 120, 100), as: 'fixed' }]);
  expect([mended.end.refusals, mended.end.states.at(-1)!.pictures.has('fixed')]).toEqual([{}, true]);
  const seen = await run([CUT, FILL, two, { ...FINISH, from: 's2' }], { hunts: [fault] });
  expect(steer(seen, 4).words).toMatch(/Picture \d+: without, closer/u);
});

it('closes a way only after it failed twice at the same place, and not for a wrong name', async () => {
  const again = await run([CUT, FILL, FILL, { ...FILL, of: 'photos' }, { from: 's1', ...FILL, as: 'third' }]);
  expect(steer(again, 5).words).not.toContain('failed twice');
  const at = (l: number, as: string): unknown => ({ doneWhen: CUT.doneWhen, do: 'paint', of: 'photo', outline: line(l, 80, l + 20, 100), words: 'Clean it.', as }), empty = (one: PaintAsk, n: number): Promise<Painted> => Promise.resolve({ patch: n < 3 ? blank(one.part.width, one.part.height) : { ...one.part, data: one.part.data.map((_, p) => (one.hole[p >> 2] ? 255 : 0)) }, placed: 'known', shift: 0, usd: 0.01, isNew: true });
  const elsewhere = await run([at(5, 'a'), CUT, at(50, 'b'), { ...CUT, as: 'again' }, at(110, 'c')], { paint: empty });
  expect([elsewhere.paints.length, elsewhere.end.states.at(-1)!.pictures.has('c')]).toEqual([3, true]);
});

it('keeps what stands beside a patch that is taken off, and says again only what went there', async () => {
  const photos = [{ name: 'photo', pixels: scene(THING, [97, 20, 150, 90]) }], mend = { do: 'paint', of: 'without', outline: line(58, 45, 68, 65), words: 'Mend it.', as: 'mended' };
  const { paints: [first] } = await run([CUT, FILL, mend], { photos }), reach = Math.max(...Array.from(first!.hole.keys()).filter((p) => first!.hole[p]).map((p) => p % first!.part.width));
  // The product begins right of the hole: its inside is to stay.
  expect([first!.keep!.some(Boolean), first!.keep![40 * first!.part.width + reach + 15]]).toEqual([true, 1]);
  const bits = await run([CUT, { ...FILL, bits: [line(5, 90, 25, 110)] }, mend]);
  expect([bits.paints[0]!.words.includes('the thing'), bits.paints[0]!.words.includes('small bits')]).toEqual([true, false]);
  expect(cut(photos[0]!.pixels, { left: 0, top: 0, right: 2, bottom: 2 }).width).toBe(2);
});
