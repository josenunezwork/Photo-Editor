import { expect, it } from 'vitest';

import { blankPicture, type Picture } from '@/lib/automation/programBox/kit/pictures';

import type { Letters } from './lettering';
import { sheet } from './sheet';
import { typeset } from './type';
import { pointAt, writeAs } from './ways';

const W = 640, H = 480, GOODS = [220, 140, 420, 400] as const;
/** Every letter is a bar, and what was set is written down. */
const set: string[] = [];
const letters: Letters = (text, { size }) => {
  set.push(text);
  const out = blankPicture(Math.ceil(size * (2 + text.length * 0.6)), Math.ceil(size * 2.25));
  for (let y = Math.ceil(size * 0.55); y < size * 1.25; y += 1) for (let x = Math.floor(size); x < size * (1 + text.length * 0.6); x += 1) out.data[(y * out.width + x) * 4 + 3] = 255;
  return out;
};
const photo = (): Picture => {
  const out = blankPicture(W, H);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) out.data.set(x >= GOODS[0] && x < GOODS[2] && y >= GOODS[1] && y < GOODS[3] ? [180, 60 + (x + y) % 40, 40, 255] : [214, 208, 198, 255], (y * W + x) * 4);
  return out;
};
const changed = (one: Picture, other: Picture, isIn: (x: number, y: number) => boolean): number => { let count = 0; for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) if (isIn(x, y) && [0, 1, 2].some((n) => one.data[(y * W + x) * 4 + n] !== other.data[(y * W + x) * 4 + n])) count += 1; return count; };
const onGoods = (x: number, y: number): boolean => x >= GOODS[0] && x < GOODS[2] && y >= GOODS[1] && y < GOODS[3];

it('lays words, prices, badges and sizes beside the goods, never on them, and leaves the photo as large as it was', () => {
  const from = photo(), before = from.data.slice(), keep = [...GOODS];
  for (const made of [writeAs(letters, from, ['Autumn at home', 'from Monday'], { keep }), writeAs(letters, from, [['Tea', '$3'], ['Coffee', '$4']], { keep }), writeAs(letters, from, 'Now $24', { keep, was: 'Was $30' }), writeAs(letters, from, '$24.00', { as: 'tag', keep }), writeAs(letters, from, '30% off', { as: 'badge', keep }), writeAs(letters, from, 'New', { as: 'badge', keep }), pointAt(letters, from, [{ to: keep, height: '28 cm', width: '12 cm' }], { as: 'sizes' })]) {
    expect([made.width, made.height, changed(from, made, onGoods)]).toEqual([W, H, 0]);
    expect(changed(from, made, () => true)).toBeGreaterThan(100);
  }
  expect(from.data).toEqual(before);
});

it('keeps off what a step before has set', () => {
  const from = photo(), first = writeAs(letters, from, 'New', { as: 'badge', keep: [...GOODS], at: 'top left' }), second = writeAs(letters, first, 'Hello', { at: 'top left' });
  const differ = (one: Picture, other: Picture, p: number): boolean => [0, 1, 2].some((n) => one.data[p * 4 + n] !== other.data[p * 4 + n]), all = [...Array(W * H).keys()], badged = all.filter((p) => differ(from, first, p));
  const touched = badged.filter((p) => differ(first, second, p)).length;
  expect(badged.length).toBeGreaterThan(100);
  expect(all.some((p) => differ(first, second, p))).toBe(true);
  expect(touched).toBe(0);
});

it('keeps a small badge at one size for a set, and goes to another corner where its own is taken', () => {
  const from = photo(), at = (keep: readonly (readonly [number, number, number, number])[]): { readonly left: number; readonly wide: number } => { const made = writeAs(letters, from, '$35', { as: 'badge', small: true, shape: 'round', at: 'top left', keep }), xs = [...Array(W * H).keys()].filter((p) => [0, 1, 2].some((n) => made.data[p * 4 + n] !== from.data[p * 4 + n])).map((p) => p % W), left = xs.reduce((one, x) => Math.min(one, x), W); return { left, wide: xs.reduce((one, x) => Math.max(one, x), 0) - left }; };
  const free = at([[...GOODS]]), other = at([[...GOODS], [0, 0, 210, H]]);
  expect(free.left).toBeLessThan(W / 4);
  expect(other.left).toBeGreaterThan(GOODS[2]);
  expect(Math.abs(other.wide - free.wide)).toBeLessThanOrEqual(free.wide * 0.12);
});

it('finds the empty corner beside a cut-out thing that slants', () => {
  // It fills the photo from the lower left to the upper right: only its own outline says that the other corners are free.
  const from = photo(), cut = { ...blankPicture(W, H), left: 0, top: 0 }, isIn = (x: number, y: number): boolean => Math.abs(x / W - (1 - y / H)) < 0.18;
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) if (isIn(x, y)) cut.data.set([90, 60, 40, 255], (y * W + x) * 4);
  const made = writeAs(letters, from, '$35', { as: 'badge', small: true, shape: 'round', at: 'top left', keep: cut });
  expect(changed(from, made, (x, y) => x < W / 3 && y < H / 3)).toBeGreaterThan(100);
  expect(changed(from, made, isIn)).toBe(0);
  expect(() => writeAs(letters, from, '$35', { as: 'badge', small: true, shape: 'round', keep: { ...cut, data: cut.data.map(() => 255) } })).toThrow(/no free place/u);
  // Measured is all of it, as if its box had been given.
  const part = { ...blankPicture(200, 200), left: 200, top: 120 };
  for (let y = 0; y < 200; y += 1) for (let x = 0; x < 200; x += 1) if (Math.abs(x - y) < 40) part.data[(y * 200 + x) * 4 + 3] = 255;
  const sized = pointAt(letters, from, [{ to: part, height: '28 cm' }], { as: 'sizes', keep: [] });
  expect(changed(from, sized, (_, y) => y > 122 && y < 140)).toBeGreaterThan(0); expect(changed(from, sized, (_, y) => y > 300 && y < 318)).toBeGreaterThan(0);
});

it('sets every word it was given, with the marks print has, and says why when there is no room', () => {
  set.length = 0;
  pointAt(letters, photo(), [{ to: [300, 200], say: 'Brass arm' }, { to: [360, 350], say: "Potter's mark" }], { keep: [...GOODS] });
  sheet(letters, [photo(), photo()], { labels: ['Before', 'After'] });
  writeAs(letters, photo(), ["It's back", '$32'], { as: 'strip', keep: [...GOODS] });
  const all = set.join(' ');
  for (const word of ['Brass', 'arm', 'Potter’s', 'mark', 'Before', 'After', 'It’s', 'back', '$32']) expect(all).toContain(word);
  expect(['It\'s', '"New"', 'Summer of \'62', '5\'10"', "rock 'n' roll", "'til May", '€18,50'].map(typeset)).toEqual(['It’s', '“New”', 'Summer of ’62', '5\'10"', 'rock ’n’ roll', '’til May', '€18,50']);
  expect(() => writeAs(letters, photo(), 'Hello')).toThrow(/needs keep/u);
  expect(() => writeAs(letters, photo(), 'Hello', { keep: [0, 0, W, H] })).toThrow(/no free place/u);
});

it('shows the goods whole in a post, also when the place read for them is a little too narrow', () => {
  const from = photo(), narrow = [GOODS[0] + 10, GOODS[1] + 10, GOODS[2] - 8, GOODS[3] - 10] as const, isRed = ({ data }: Picture, p: number): boolean => data[p * 4]! - data[p * 4 + 2]! > 80;
  for (const [width, height] of [[1080, 1080], [400, 1000], [1000, 400], [W, undefined]] as const) {
    const made = writeAs(letters, from, ['Back in stock'], { as: 'strip', keep: [...narrow], width, ...(height ? { height } : {}) }), red = [...Array(made.width * made.height).keys()].filter((p) => isRed(made, p)), xs = red.map((p) => p % width), ys = red.map((p) => Math.floor(p / width));
    const wide = xs.reduce((one, other) => Math.max(one, other)) - xs.reduce((one, other) => Math.min(one, other)) + 1, tall = ys.reduce((one, other) => Math.max(one, other)) - ys.reduce((one, other) => Math.min(one, other)) + 1;
    expect(wide / tall).toBeCloseTo((GOODS[2] - GOODS[0]) / (GOODS[3] - GOODS[1]), 1);
  }
});

it('puts a strip below a photo that stays whole when no size is named, and says how to call it when the call is wrong', () => {
  const from = photo(), made = writeAs(letters, from, 'Sale ends Sunday', { as: 'strip', keep: [...GOODS] });
  expect([made.width, made.height > H, changed(from, { ...made, height: H }, onGoods)]).toEqual([W, true, 0]);
  expect(() => writeAs(letters, from, 'New', { as: 'label' as never, keep: [] })).toThrow(/as is 'title', 'caption', 'badge'/u);
  expect(() => pointAt(letters, from, [{ to: [300, 200], say: 'Arm' }], { as: 'sizes', keep: [] })).toThrow(/height: '28 cm'/u);
});

it('sets the words of a tag all as large, and a price with its currency in one piece', () => {
  const sizes = new Map<string, number>(), sized: Letters = (text, how) => { for (const word of text.split(' ')) sizes.set(word, how.size); return letters(text, how); }, of = (...words: string[]): number[] => words.map((word) => sizes.get(word)!);
  for (const text of ['Organic cotton', 'Free returns within 30 days', '100 % cotton']) { sizes.clear(); writeAs(sized, photo(), text, { as: 'tag', keep: [...GOODS] }); expect(new Set(of(...text.split(' '))).size).toBe(1); }
  for (const text of ['€ 24', 'CHF 24', '€24']) { set.length = 0; writeAs(letters, photo(), text, { as: 'tag', keep: [...GOODS] }); expect(set).toContain(text); }
  sizes.clear(); writeAs(sized, photo(), 'Now € 24', { as: 'tag', keep: [...GOODS] });
  const [now, sign, amount] = of('Now', '€', '24');
  expect(sign).toBe(amount); expect(now).toBeLessThan(amount!);
});

it('sets words in the middle where they are asked for there, and says so when something that stays free is in the way or lies under them', () => {
  const plain = { ...photo(), data: photo().data.map((_, p) => [214, 208, 198, 255][p % 4]!) }, made = writeAs(letters, plain, 'HELLO', { keep: [], at: 'middle' }), at = [...Array(W * H).keys()].filter((p) => made.data[p * 4] !== plain.data[p * 4]), xs = at.map((p) => p % W), ys = at.map((p) => Math.floor(p / W));
  const middleOf = (all: readonly number[]): number => (all.reduce((one, other) => Math.min(one, other)) + all.reduce((one, other) => Math.max(one, other))) / 2;
  expect(Math.abs(middleOf(xs) - W / 2)).toBeLessThan(6); expect(Math.abs(middleOf(ys) - H / 2)).toBeLessThan(6);
  expect(made.misfits).toBeUndefined();
  const beside = writeAs(letters, photo(), 'HI', { keep: [...GOODS], at: 'middle' });
  expect(changed(photo(), beside, onGoods)).toBe(0);
  expect(beside.misfits?.join()).toMatch(/do not stand in the middle/u);
  const busy = photo();
  for (let p = 0; p < W * H; p += 1) if (onGoods(p % W, Math.floor(p / W)) && (p % W >> 3) % 2) busy.data.set([20, 20, 20, 255], p * 4);
  expect(writeAs(letters, busy, 'HELLO', { keep: [], at: 'middle' }).misfits?.join()).toMatch(/look whether they read/u);
});

it('keeps the line below a long title large enough to read', () => {
  const sizes = new Map<string, number>(), sized: Letters = (text, how) => { sizes.set(text, how.size); return letters(text, how); }, second = 'Handmade since 1974';
  for (const [title, at] of [['Tea', 'bottom'], ['The mug that keeps your coffee warm all morning', 'bottom'], ['The mug that keeps your coffee warm', 'top']] as const) { const made = writeAs(sized, photo(), [title, second], { keep: [...GOODS.slice(0, 3), 330], at }); expect(sizes.get(second)).toBeGreaterThan(Math.sqrt(W * H) * 0.025); expect(made.misfits).toBeUndefined(); }
  expect(writeAs(sized, photo(), ['The mug that keeps your coffee warm all morning', second], { keep: [...GOODS.slice(0, 3), 380], at: 'bottom' }).misfits?.join()).toMatch(/very small/u);
});
