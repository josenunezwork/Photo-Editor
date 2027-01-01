import { expect, it } from 'vitest';

import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { byteOf, middleOf } from './byColor';
import { inFull, mendedLight, tintOf } from './fixLight';
import { fixLight, measure, partOf } from './ownPlaces';
import { blankPicture, change, fill, type Picture, type Rgb } from './pictures';
import { recolor } from './recolor';

/** 60 by 40, each pixel by its place; or that many times larger. */
const drawn = (paint: (x: number, y: number) => Rgb, by = 1): Picture => { const wide = 60 * by, all = blankPicture(wide, 40 * by); for (let at = 0; at < 2400 * by * by; at += 1) all.data.set([...paint(at % wide, Math.floor(at / wide)), 255], at * 4); return all; };
const at = ({ data, width }: Picture, x: number, y: number): number[] => [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 3)];
const ORANGE: Rgb = [226, 112, 42], CREAM: Rgb = [240, 230, 205], BLACK: Rgb = [34, 32, 30];
/** An orange cloth in light and shade with a cream stripe, whose edges hold half of both, and black letters. */
const cloth = drawn((x, y) => { const light = 0.65 + 0.35 * x / 60, of = (tone: Rgb): Rgb => [tone[0] * light, tone[1] * light, tone[2] * light]; return y === 14 || y === 26 ? of([233, 171, 124]) : y > 14 && y < 26 ? of(CREAM) : x > 20 && x < 26 && y < 6 ? BLACK : of(ORANGE); });

it('measures the colors and the light of a place, in the count of the whole picture', () => {
  const all = measure(cloth), stripe = measure(cloth, [0, 16, 60, 25]);
  expect(all.colors.length).toBeGreaterThanOrEqual(2);
  expect(all.colors[0]!.share).toBeGreaterThan(0.5);
  expect(stripe.box).toEqual({ left: 0, top: 16, right: 60, bottom: 25 });
  expect(stripe.colors).toHaveLength(1);
  expect(measure(drawn((x) => (x < 30 ? [255, 255, 255] : [128, 128, 128]))).colors.map(({ share }) => share)).toEqual([0.5, 0.5]);
  expect(measure(fill(4, 4, 'transparent'))).toMatchObject({ colors: [], light: null });
});

it('takes a part by its color, and gives it a new one without a rim and without touching the rest', () => {
  const part = partOf(cloth, null, '#d86c2c'), made = recolor(cloth, part, '#2f6b46');
  for (const [x, y] of [[5, 20], [55, 20], [23, 3]] as const) expect(at(made, x, y), `${x} ${y}`).toEqual(at(cloth, x, y));
  for (const [x, y] of [[5, 5], [55, 35], [30, 10]] as const) { const [r, g] = at(made, x, y); expect(g!, `${x} ${y}`).toBeGreaterThan(r! * 1.3); }
  // The edge holds half of the new color: no orange is left in it.
  const [r, g] = at(made, 40, 14); expect(r! - g!).toBeLessThan(12);
  // A copper stripe on steel, pale where it gleams.
  const ring = drawn((x, y) => { const pale = Math.max(0, x - 30) / 30; return y > 14 && y < 26 ? [194 + 12 * pale, 127 + 37 * pale, 88 + 58 * pale] : [150, 146, 142]; }), stripe = partOf(ring, null, '#c27f58');
  for (const x of [3, 42, 59]) expect(stripe.data[((20 - stripe.top) * stripe.width + x - stripe.left) * 4 + 3], `at ${x}`).toBeGreaterThan(230);
  expect([stripe.top, stripe.height]).toEqual([15, 11]);
  // Blue leaves on purple cloth: near in color, and yet another one.
  const leaves = drawn((x, y) => (x > 40 && y > 25 ? [66, 80, 150] : [59, 46, 110])), green = recolor(leaves, partOf(leaves, null, '#3b2a8f'), '#2f5a3c');
  expect(at(green, 50, 32)).toEqual([66, 80, 150]); expect(at(green, 10, 10)[1]!).toBeGreaterThan(80);
  expect(() => partOf(cloth, null, '#2050d0')).toThrow(/The colors there are '#/u);
});

it('finds what is meant: past a box that is too small, black writing on brass, and a fur in all its shades', () => {
  const below = partOf(cloth, [[5, 28], [55, 28], [55, 38], [5, 38]], '#d86c2c');
  expect([below.left, below.width, below.top + below.height]).toEqual([0, 60, 40]); expect(below.top).toBeGreaterThan(20);
  expect(() => partOf(cloth, [28, 30, 36, 34], '#d86c2c')).toThrow(/goes on far beyond the box/u);
  // A tube of brass, dark at its rim, with small black letters.
  const isInk = (x: number, y: number): boolean => x % 12 < 4 && x > 100 && x < 150 && y > 76 && y < 84, tube = drawn((x, y) => { const light = 0.4 + 0.75 * Math.sin(Math.PI * (y + 0.5) / 160); return isInk(x, y) ? BLACK : [138 * light, 104 * light, 50 * light]; }, 4);
  const silver = recolor(tube, tube, '#bfc2c5', { keep: [partOf(tube, null, '#1c1c1c')] }), [r, , b] = at(silver, 40, 80);
  expect(Math.abs(r! - b!)).toBeLessThan(16); expect(at(silver, 109, 80)).toEqual(at(tube, 109, 80));
  // Orange, with a few strands of a darker one that lies nearer to what was read off it.
  const fur = drawn((x, y) => { const dark = Math.max(0, (x % 12) - 5) / 6; return y < 4 ? [255, 255, 255] : [224 - 18 * dark, 131 - 32 * dark, 22 + 3 * dark]; }), blue = recolor(fur, partOf(fur, null, '#c9752a'), '#2c3e70');
  for (const x of [2, 8, 11]) expect(at(blue, x, 20)[2]!, `at ${x}`).toBeGreaterThan(at(blue, x, 20)[0]!);
});

it('gives white letters the whole new color, and not the white of a gleam', () => {
  const [r, , b] = at(recolor(drawn((x) => (x % 9 ? [255, 255, 255] : [232, 232, 232])), '#d4af37'), 13, 9);
  expect(r! - b!).toBeGreaterThan(120);
});

it('keeps the lit side of a white candle dark red, and still lets a small gleam on it shine', () => {
  // Light falls from the left: 250 there, 200 on the right, and one small spot is pure white.
  const candle = { width: 100, height: 40, left: 0, top: 0, data: new Uint8ClampedArray(100 * 40 * 4) };
  for (let y = 0; y < 40; y += 1) for (let x = 0; x < 100; x += 1) { const v = x >= 48 && x < 52 && y < 5 ? 255 : 248 - x * 0.5; candle.data.set([v, v, v, 255], (y * 100 + x) * 4); }
  const made = recolor(candle, '#7c1f2b'), at = (x: number, y: number) => [...made.data.slice((y * 100 + x) * 4, (y * 100 + x) * 4 + 3)];
  const [r, g] = at(6, 20);
  expect(r! - g!).toBeGreaterThan(80);
  expect(at(6, 20)[0]).toBeGreaterThan(at(94, 20)[0]!);
  expect(at(50, 2)[1]).toBeGreaterThan(g! + 15);
});
it('makes a photo lighter without burning out, and white by a white place', () => {
  const dark = change(cloth, (r, g, b) => [r * 0.3, g * 0.3, b * 0.3]), lit = fixLight(dark), before = measure(dark).light!, now = measure(lit).light!;
  expect(now.middle).toBeGreaterThan(before.middle * 1.6);
  const [r, g, b] = at(lit, 40, 32), [r0, g0, b0] = at(dark, 40, 32);
  expect(r!).toBeGreaterThan(r0!); expect(r! > g! && g! > b! && r0! > g0! && g0! > b0!).toBe(true);
  const bright = drawn((x) => [180 + x, 170 + x, 160 + x]), more = fixLight(bright, { by: 1 });
  for (let x = 1; x < 60; x += 1) expect(at(more, x, 5)[0]!).toBeGreaterThanOrEqual(at(more, x - 1, 5)[0]!);
  expect(at(more, 59, 5)[0]!).toBeLessThan(255);
  const warm = drawn((x) => (x < 30 ? [220, 200, 160] : [120, 60, 30])), clean = at(fixLight(warm, { white: [2, 2, 28, 38] }), 10, 10);
  expect(Math.max(...clean) - Math.min(...clean)).toBeLessThan(12);
  expect(() => fixLight(warm, { white: [32, 2, 58, 38] })).toThrow(/cannot be white in truth/u);
  expect(() => fixLight(bright)).toThrow(/as light as photos usually are/u);
});

it('mends by itself what lacks light, leaves as it is what is light enough or dark on purpose, and says what it cannot do', () => {
  const dimmed = (of: Picture, by: number): Picture => change(of, (r, g, b) => [r, g, b].map((one) => linearToSrgbChannel(srgbToLinearChannel(one / 255) * by) * 255) as unknown as Rgb);
  const on = (ground: Rgb, thing: Rgb, gleam: Rgb = thing): Picture => drawn((x, y) => (x > 70 && x < 170 && y > 50 && y < 110 ? x < 90 && y < 80 ? gleam : thing : ground), 4);
  const mug = on([205, 200, 192], [120, 60, 40], [236, 232, 224]), dark = mendedLight(dimmed(mug, 0.25));
  expect(dark.word).toBe('pale ground');
  for (const [x, y] of [[5, 5], [120, 80], [75, 60]] as const) at(mug, x, y).forEach((value, c) => { expect(Math.abs(at(dark.made, x, y)[c]! - value), `${x} ${y}`).toBeLessThan(14); });
  const black = on([3, 3, 3], [30, 30, 32], [130, 130, 132]);
  for (const [of, word] of [[mug, 'enough'], [black, 'meant'], [on([128, 128, 128], [40, 40, 44], [180, 180, 180]), 'enough'], [on([128, 128, 128], [40, 40, 44]), 'gray ground'], [on([250, 250, 250], [9, 9, 9]), 'enough']] as const) {
    const { made, word: said } = mendedLight(of);
    expect([said, made === of]).toEqual([word, true]);
  }
  // A colored ground is no gray one, in the dark either.
  for (const ground of [[130, 92, 80], [80, 125, 90], [80, 95, 128]] as const) { const { made, word } = mendedLight(on(ground, [118, 108, 95])); expect([word, Math.max(...at(made, 5, 5)) > 200], ground.join()).toEqual([null, true]); }
  // Without a real light in it nobody means a photo to be dark; before black, or with lamps in it, it is meant.
  for (const top of [88, 75, 58]) expect(at(mendedLight(on([3, 3, 3], [top, top - 2, top - 5])).made, 120, 80)[0]!).toBeGreaterThan(top + 25);
  const lamps = drawn((x, y) => (x % 60 < 3 && y % 40 < 3 ? [255, 240, 200] : y > 80 ? [40, 38, 36] : [18, 18, 20]), 4);
  for (const night of [on([3, 3, 3], [120, 118, 115]), lamps]) expect(mendedLight(night)).toEqual({ made: night, word: 'meant' });
  // A dark gray ground gets the smaller step, and that is said.
  const gray = mendedLight(on([90, 90, 92], [137, 85, 60]));
  expect([gray.word, at(gray.made, 5, 5)[0]! < 140]).toEqual(['gray ground', true]);
  let seed = 1;
  const noise = (): number => { seed = seed * 16807 % 2147483647; return seed / 2147483647 - 0.5; };
  // Grain is named only where grain is the reason: pale paper in bad light and gray paper look alike, and a blue night may be one.
  const told = (of: Picture): unknown[] => { const { isDark, word } = mendedLight(of); return [word, isDark]; };
  expect(told(on([117, 117, 119], [25, 28, 40]))).toEqual(['gray ground', true]);
  expect(told(on([8, 12, 40], [12, 18, 60]))).toEqual(['held back', true]);
  // The `by` that is named gives more light than it got by itself.
  const blue = on([8, 12, 40], [12, 18, 60]), alone = mendedLight(blue);
  expect(at(mendedLight(blue, { by: alone.more! }).made, 120, 80)[2]!).toBeGreaterThan(at(alone.made, 120, 80)[2]!);
  const grained = (of: Picture): ReturnType<typeof mendedLight> => mendedLight(change(of, (r, g, b) => { const by = 1 + noise() * 0.9; return [r * by, g * by, b * by]; }));
  expect([alone.word, grained(blue).word]).toEqual(['held back', 'still dark']);
  expect([alone, { isGrainy: true }].map((one) => inFull('by #BY.', one))).toEqual(['by 1.', expect.stringContaining('grain') as string]);
  // The ground alone cannot tell it, a person can.
  const dim = on([128, 128, 128], [40, 40, 44]);
  expect(at(mendedLight(dim, { white: { left: 2, top: 2, right: 40, bottom: 40 } }).made, 5, 5)[0]!).toBeGreaterThan(230);
  expect(mendedLight(dim, { white: { left: 2, top: 2, right: 40, bottom: 40 } }).word).toBe('made white');
  // Dark gray paper beside something white loses its tint and gets no lighter.
  const paper = mendedLight(on([108, 98, 78], [240, 220, 180]), { white: { left: 2, top: 2, right: 40, bottom: 40 } });
  expect([paper.word, Math.max(...at(paper.made, 5, 5)) < 130]).toEqual(['gray', true]);
  const grainy = mendedLight(change(dimmed(mug, 0.03), (r, g, b) => { const by = 1 + noise() * 0.9; return [r * by, g * by, b * by]; }));
  expect(grainy.word).toBe('still dark');
});

it('gets a white thing white and not only gray, and leaves what is pure white already as it is', () => {
  // A gray-pink wall in dim light, a clay figure before it, and a window that is burnt out.
  const wall = drawn((x, y) => (y < 8 ? [255, 255, 255] : x < 35 ? [205, 192, 186] : [150, 105, 75])), made = fixLight(wall, { white: [2, 12, 30, 38] });
  const ground = at(made, 10, 25), clay = at(made, 50, 25);
  expect(Math.min(...ground)).toBeGreaterThan(222); expect(Math.max(...ground)).toBeLessThan(252);
  expect(at(made, 10, 3)).toEqual([255, 255, 255]);
  expect(clay[0]! - clay[2]!).toBeGreaterThan(60);
  // Said how light, that counts: only the tint goes then.
  expect(Math.max(...at(fixLight(wall, { by: 0, white: [2, 12, 30, 38] }), 10, 25))).toBeLessThan(205);
});

it('takes the color of the lamp off a white thing by its lit side: neither its side in the shade nor what is burnt out tells it', () => {
  const vase = drawn((x) => (x < 4 ? [255, 240, 172] : x < 34 ? [240, 224, 158] : [150, 146, 132])), lit = at(fixLight(vase, { by: 0, white: vase }), 15, 20);
  expect(Math.max(...lit) - Math.min(...lit)).toBeLessThan(12);
});

it('takes all of the cast off what is named as white, and tells of a warm photo only that its light stays', () => {
  const lit = (value: number, times: number): number => Math.round(linearToSrgbChannel(Math.min(1, srgbToLinearChannel(value / 255) * times)) * 255);
  for (const lamp of [[1, 0.82, 0.5], [1, 0.7, 0.35], [0.6, 0.8, 1]] as const) {
    const truth = [[232, 232, 232], [168, 181, 198]] as const, made = fixLight(drawn((x) => truth[x < 30 ? 0 : 1].map((value, c) => lit(value, lamp[c]!)) as unknown as Rgb), { by: 0, white: [2, 2, 28, 38] });
    const off = [10, 50].map((x, n) => { const apart = at(made, x, 20).map((value, c) => value - truth[n]![c]!); return Math.max(...apart) - Math.min(...apart); });
    expect(Math.max(...at(made, 10, 20)) - Math.min(...at(made, 10, 20)), lamp.join()).toBeLessThan(3); expect(off[1]!, lamp.join()).toBeLessThan(8);
  }
  // A beige wall is no lamp: the gray cup before it turned blue, and that is told. Under a lamp nothing was gray.
  const beside = (wall: Rgb, cup: Rgb): unknown => mendedLight(drawn((x) => (x < 30 ? wall : cup)), { white: { left: 2, top: 2, right: 28, bottom: 38 } }).word;
  expect([beside([222, 203, 172], [205, 200, 190]), beside([236, 214, 173], [205, 181, 139])]).toEqual(['other white', null]);
  // What else is to be said is not lost behind it, and the doubt asks for a look: it can be wrong.
  const heard: string[] = [], dim = drawn((x) => (x < 30 ? [111, 101, 86] : [102, 100, 95]));
  fixLight(dim, { white: [2, 2, 28, 38] }, (words) => void heard.push(words));
  expect(heard.map((words) => words.slice(0, 34))).toEqual(['something that was nearly gray has', 'the white place was the lightest i']);
  expect(heard[0]).toMatch(/Look at it: .* all is well/);
  const plain = (color: Rgb): Picture => drawn(() => color);
  expect([[250, 215, 170], [240, 238, 232], [170, 205, 250], [250, 220, 0]].map((color) => tintOf(plain(color as unknown as Rgb)))).toEqual(['warm', null, 'cold', null]);
});

it('sees by the palest thing that a warm lamp and not its own color makes a ground look deep', () => {
  const under = (ground: Rgb, shade: Rgb, lamp: Rgb): Picture => drawn((x, y) => (x > 70 && x < 170 && y > 50 && y < 110 ? shade : ground).map((value, c) => linearToSrgbChannel(srgbToLinearChannel(value / 255) * lamp[c]!) * 255) as unknown as Rgb, 4);
  const salmon = mendedLight(under([228, 160, 140], [226, 214, 196], [0.5, 0.42, 0.3]));
  expect([salmon.word, at(salmon.made, 5, 5)[0]! > 215]).toEqual([null, true]);
  const red = under([170, 30, 30], [165, 163, 160], [0.5, 0.5, 0.5]);
  expect(at(mendedLight(red).made, 5, 5)[0]!).toBeLessThan(215);
});

it('gives a black thing a new color without the blocks of its JPEG', () => {
  // Black, one step of 256 off it, three steps off it: nobody sees a difference, and nobody shall in blue.
  const lid = drawn((x) => (x < 20 ? [0, 0, 0] : x < 40 ? [1, 1, 1] : [3, 3, 3])), blue = recolor(lid, '#1E3A6E');
  expect(at(blue, 50, 9)[2]! - at(blue, 10, 9)[2]!).toBeLessThan(6);
  expect(Math.abs(at(blue, 30, 9)[2]! - 0x6e)).toBeLessThan(12);
});

it('leaves none of the old color where a kept thing ends softly', () => {
  // A white towel on orange, its edge half and half; the orange turns blue.
  const photo = drawn((x) => (x < 30 ? ORANGE : x === 30 ? [240, 183, 148] : [254, 254, 254])), towel = { ...photo, data: photo.data.map((value, n) => { const x = (n >> 2) % 60; return n % 4 < 3 ? value : x < 30 ? 0 : x === 30 ? 128 : 255; }) };
  const [r, , b] = at(recolor(photo, partOf(photo, null, '#e2702a'), '#3060c0', { keep: [towel] }), 30, 20);
  expect(b! - r!).toBeGreaterThan(40);
});

it('takes a wide outline: the ground at its rim gets the new color, a flower of that color in the middle does not', () => {
  // A white towel from x 20 to 40 on orange, with an orange flower; the outline is two pixels too wide on each side.
  const isTowel = (x: number, y: number): boolean => x >= 20 && x < 40 && y >= 8 && y < 32, isFlower = (x: number, y: number): boolean => Math.hypot(x - 30, y - 20) < 5;
  const photo = drawn((x, y) => (isTowel(x, y) && !isFlower(x, y) ? [250, 250, 250] : ORANGE)), towel = { ...photo, data: photo.data.map((value, n) => { const p = n >> 2, x = p % 60, y = Math.floor(p / 60); return n % 4 < 3 || (x >= 18 && x < 42 && y >= 6 && y < 34) ? value : 0; }), byHand: true };
  const made = recolor(photo, partOf(photo, null, '#e2702a'), '#3060c0', { keep: [towel] });
  for (const [x, y] of [[5, 5], [19, 20], [41, 20], [30, 7]] as const) { const [r, , b] = at(made, x, y); expect(b!, `${x} ${y}`).toBeGreaterThan(r! + 60); }
  expect(at(made, 30, 20)).toEqual([...ORANGE]); expect(at(made, 22, 10)).toEqual([250, 250, 250]);
});

it('knows what is meant when `keep` names the thing with the color on it, and says so when only the thing is named', () => {
  const lid = drawn((x) => (x > 20 && x < 30 ? [250, 250, 250] : [20, 20, 22])), plain = recolor(lid, lid, '#1E3A6E', { keep: ['#ffffff'] });
  expect(recolor(lid, lid, '#1E3A6E', { keep: [lid, '#ffffff'] }).data).toEqual(plain.data);
  expect(recolor(lid, lid, '#1E3A6E', { keep: [[lid, '#ffffff']] }).data).toEqual(plain.data);
  expect(() => recolor(lid, lid, '#1E3A6E', { keep: [lid] })).toThrow(/holds the thing itself/u);
});

it('takes light that a red badge throws on white along, and leaves a yellow sun beside it yellow', () => {
  // The badge from x 20 to 40; left of it a faint red light on white, right of it the sun.
  const SUN: Rgb = [252, 186, 32], RED: Rgb = [194, 57, 47], isBadge = (x: number, y: number): boolean => x >= 20 && x < 40 && y >= 10 && y < 30;
  const photo = drawn((x, y) => (isBadge(x, y) ? RED : x >= 40 && y < 20 ? SUN : x > 14 && x < 20 && y >= 10 && y < 30 ? [250, 238, 236] : [250, 250, 250]));
  const badge = { width: 20, height: 20, left: 20, top: 10, data: new Uint8ClampedArray(1600).map((_, n) => [...RED, 255][n % 4]!) }, made = recolor(photo, badge, '#1F4D37');
  expect(at(made, 41, 15)).toEqual([...SUN]); expect(at(made, 44, 12)).toEqual([...SUN]);
  const [r, g] = at(made, 19, 20); expect(r! - g!).toBeLessThan(6);
});

it('takes the four corners of a box for a box, and another outline as a place', () => {
  const card = drawn((x, y) => (x >= 20 && x < 40 && y >= 10 && y < 30 ? ORANGE : [120, 124, 130])), byBox = partOf(card, [14, 6, 46, 34], '#e2702a');
  expect([byBox.left, byBox.top, byBox.width, byBox.height]).toEqual([20, 10, 20, 20]);
  expect(partOf(card, [[14, 6], [46, 6], [46, 34], [14, 34]], '#e2702a').data).toEqual(byBox.data);
  expect(partOf(card, [[14, 6], [46, 6], [50, 20], [46, 34], [14, 34]], '#e2702a').width).toBeGreaterThan(17);
  expect(() => partOf(cloth, [[10, 28], [50, 28], [50, 38], [10, 38]], '#d86c2c')).toThrow(/goes on far beyond the box/u);
});

it('gives a thing with print on it exactly the new color, and leaves colored print and a hand beside it alone', () => {
  const black = drawn((x, y) => (y >= 28 ? [250, 250, 250] : [28, 28, 30])), white = drawn((x, y) => (y >= 28 ? [200, 30, 35] : [235, 235, 235]));
  at(recolor(black, '#c02020'), 5, 5).forEach((value, c) => { expect(Math.abs(value - [192, 32, 32][c]!)).toBeLessThan(3); });
  expect(at(recolor(white, '#1f2a52'), 5, 35)).toEqual([200, 30, 35]);
  const SKIN: Rgb = [225, 172, 148], scene = drawn((x, y) => (x >= 80 && x < 160 && y >= 40 && y < 120 ? [200, 60, 30] : x >= 160 && x < 220 && y > 60 && y < 100 ? SKIN : [225, 224, 220]), 4), mug = { width: 80, height: 80, left: 80, top: 40, data: new Uint8ClampedArray(25_600).map((_, n) => [200, 60, 30, 255][n % 4]!) };
  expect(at(recolor(scene, mug, '#2f6b46'), 172, 80)).toEqual([...SKIN]);
});

it('keeps the light on a thing that turns white, and no glaring patches on a white one that turns dark', () => {
  const red = drawn((x) => [190 * (0.4 + x / 66), 40 * (0.4 + x / 66), 35 * (0.4 + x / 66)]), pale = drawn((x) => { const light = 215 + x * 40 / 59; return [light, light, light]; }), now = recolor(red, '#ffffff'), dark = recolor(pale, '#202020');
  expect(at(now, 58, 5)[1]! - at(now, 32, 5)[1]!).toBeGreaterThan(5); expect(Math.max(...at(now, 3, 5)) - Math.min(...at(now, 3, 5))).toBeLessThan(5);
  expect(at(dark, 59, 5)[0]!).toBeLessThan(60);
});

it('takes a white part with the shade in its folds, and not the gray stripe beside it', () => {
  const light = (x: number): number => 0.7 + 0.3 * Math.cos(x / 40), striped = drawn((x, y) => (y < 50 ? [238, 238, 235] : y < 100 ? [200, 40, 40] : [120, 120, 120]).map((one) => one * (y < 100 ? light(x) : 1)) as unknown as Rgb, 4), made = recolor(striped, partOf(striped, null, '#eeeeeb'), '#2040a0');
  for (const x of [5, 90, 126]) { const [r, , b] = at(made, x, 20); expect(b! - r!, `at ${x}`).toBeGreaterThan(50); }
  expect(at(made, 60, 140)).toEqual([120, 120, 120]);
});

it('says so when a place that was to be white is still gray', () => {
  const said: string[] = [], lit = (light: number): Picture => fixLight(drawn((x) => (x < 30 ? [light, light - 4, light - 10] : x < 45 ? [90, 60, 40] : [236, 230, 220])), { white: [2, 2, 28, 38] }, (words) => { said.push(words); });
  lit(215); expect(said).toEqual([]);
  lit(140); expect(said).toHaveLength(1); expect(said[0]).toMatch(/still gray.*newGround/u);
});

it('gives both sides of a cream box the new color, though the shaded one has the blue of the window', () => {
  const box = drawn((x) => (x < 36 ? [229, 218, 197] : [158, 162, 172])), made = recolor(box, '#1f2a52'), lit = at(made, 10, 20), shaded = at(made, 50, 20);
  expect(lit[0]).toBeLessThan(60);
  expect(shaded[0]).toBeLessThan(lit[0]!);
  expect(shaded[2]! - shaded[0]!).toBeGreaterThan(30);
});

it('gives the half clear rim of a cut-out the new color in full, also when its print is kept', () => {
  const data = new Uint8ClampedArray(60 * 60 * 4);
  for (let p = 0; p < 3600; p += 1) { const x = p % 60, y = Math.floor(p / 60), isPrint = x > 20 && x < 40 && y > 25 && y < 35; data.set(isPrint ? [255, 255, 255, 255] : [210, 35, 35, x < 3 ? 128 : 255], p * 4); }
  const made = recolor({ width: 60, height: 60, left: 0, top: 0, data }, '#1e5aa8', { keep: ['#ffffff'] }), at = (x: number, y: number): number[] => [...made.data.slice((y * 60 + x) * 4, (y * 60 + x) * 4 + 4)];
  expect(at(1, 30).slice(0, 3)).toEqual(at(10, 10).slice(0, 3));
  expect([at(1, 30)[3], at(30, 30)]).toEqual([128, [255, 255, 255, 255]]);
});
it('gives the byte and the middle that reckoning each one gives', () => {
  const shown = (value: number): number => 255 * value ** (1 / 2.4), quick = byteOf(shown), some = Array.from({ length: 4000 }, (_, n) => ((n * 7919) % 4001) / 4000);
  expect(some.map(quick)).toEqual([...Uint8ClampedArray.from(some, shown)]);
  for (const list of [some, [3], [2, 1], [5, 5, 5, 1]]) expect(middleOf(Float64Array.from(list))).toBe([...list].sort((a, b) => a - b)[list.length >> 1]);
});
