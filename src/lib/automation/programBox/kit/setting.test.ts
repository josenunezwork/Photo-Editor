import { expect, it } from 'vitest';

import { makeCommands } from './commands';
import type { KitFolder } from './folder';
import type { Picture } from './pictures';
import { timesThatFit } from './setting';

type Rgb = readonly [number, number, number];
interface Doc { width: number; add(picture: Picture, how?: { name?: string; left?: number; top?: number }): unknown; draw(): Picture }
interface Names {
  newFile(size: { width: number; height: number }): Doc;
  turn(picture: Picture, degrees: number, how?: { level?: boolean }): Picture;
  cut(picture: Picture, place: readonly number[]): Picture;
  stand(thing: Picture, how?: { centerX?: number; foot?: number; height?: number }): Picture;
  newGround(photo: Picture, things: Picture | readonly Picture[], color: string, how?: { on?: 'wall' | false }): Picture;
  traced(photo: Picture, name: string, points: readonly (readonly [number, number])[]): Picture;
  tallest(thing: Picture): number;
  maskOf(photo: Picture, place: readonly number[]): Picture & { cut(): Picture };
  shadow(thing: Picture, how?: { on?: 'wall' }): Picture;
  arrange(things: readonly Picture[], how: Record<string, unknown>): Picture[];
  straight(photo: Picture, corners: readonly (readonly [number, number])[], size: { width: number; height: number }): Picture;
  recolor(thing: Picture, color: string): Picture;
  recolor(photo: Picture, thing: Picture, color: string, how?: { keep: readonly (Picture | string)[] }): Picture;
}
const kit = (): Names => makeCommands({ names: [], open: null, results: [], letters: () => null, print: () => undefined, read: () => Promise.resolve(null), readLayer: () => Promise.reject(new Error('none')) } as KitFolder).names as unknown as Names;
/** A picture painted by a rule: a color with its cover, 0 to 1. */
const painted = (width: number, height: number, at: (x: number, y: number) => readonly [...Rgb, number], place = { left: 0, top: 0 }): Picture => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const [r, g, b, a] = at(x, y); data.set([r, g, b, a * 255], (y * width + x) * 4); }
  return { width, height, ...place, data };
};
const box = (width: number, height: number, color: Rgb = [200, 40, 40]): Picture => painted(width, height, () => [...color, 1]);
const pixel = ({ data, width }: Picture, x: number, y: number): number[] => [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)];
const near = (one: readonly number[], other: readonly number[], by: number): boolean => one.slice(0, 3).every((value, n) => Math.abs(value - other[n]!) <= by);

it('arranges things on one line, as tall as they really are to each other, none touching and none outside', () => {
  const [a, b, c] = kit().arrange([box(100, 300), box(200, 100), box(120, 200)], { left: 50, top: 40, right: 1150, bottom: 640, heights: [30, 10, 20] }) as [Picture, Picture, Picture], feet = [a, b, c].map((one) => one.top + one.height);
  expect(Math.max(...feet) - Math.min(...feet)).toBeLessThanOrEqual(1);
  expect([a.height / b.height, a.height / c.height].map((one) => Math.round(one * 10) / 10)).toEqual([3, 1.5]);
  expect([a.left + a.width < b.left, b.left + b.width < c.left, a.left >= 50, c.left + c.width <= 1150, a.top >= 40]).toEqual([true, true, true, true, true]);
});

it('arranges in rows, all equally tall, and takes nothing larger than 1.3 times', () => {
  const things = Array.from({ length: 4 }, () => box(100, 100)), set = kit().arrange(things, { left: 0, top: 0, right: 2000, bottom: 2000, columns: 2, same: true });
  expect(set.map(({ height }) => Math.abs(height - 130) <= 1)).toEqual([true, true, true, true]);
  expect([set[0]!.top === set[1]!.top, set[2]!.top >= set[0]!.top + set[0]!.height, set[0]!.left === set[2]!.left]).toEqual([true, true, true]);
});

it('takes something flat out by its corners, upright and without its ground', () => {
  // A card, red above and blue below, leaning over: its sides fall to the right.
  const lean = (y: number): number => 60 + (y - 50) * 0.2, photo = painted(300, 260, (x, y) => (y >= 50 && y < 210 && x >= lean(y) && x < lean(y) + 150 ? (y < 130 ? [200, 30, 30, 1] : [30, 30, 200, 1]) : [240, 240, 230, 1]));
  const card = kit().straight(photo, [[60, 50], [210, 50], [242, 210], [92, 210]], { width: 150, height: 160 });
  expect([card.width, card.height]).toEqual([150, 160]);
  for (const [x, y, color] of [[3, 3, [200, 30, 30]], [146, 3, [200, 30, 30]], [3, 156, [30, 30, 200]], [146, 156, [30, 30, 200]], [75, 40, [200, 30, 30]]] as const) expect([x, y, near(pixel(card, x, y), color, 12)]).toEqual([x, y, true]);
  expect(() => kit().straight(photo, [[60, 50], [210, 50]], { width: 10, height: 10 })).toThrow(/four corners/u);
});

it('colors a thing in its photo without a rim of the old color, and leaves the ground as it is', () => {
  const soft = (x: number, y: number): number => Math.min(1, Math.max(0, 40.5 - Math.hypot(x - 60, y - 60))), clay: Rgb = [190, 90, 60], wall: Rgb = [230, 230, 235];
  const photo = painted(120, 120, (x, y) => { const a = soft(x, y); return [...clay.map((one, n) => one * a + wall[n]! * (1 - a)) as unknown as Rgb, 1]; }), thing = painted(120, 120, (x, y) => [...clay, soft(x, y)]);
  const green = kit().recolor(photo, thing, '#7d8c5a');
  expect([green.width, near(pixel(green, 60, 60), [125, 140, 90], 14), pixel(green, 2, 2)]).toEqual([120, true, pixel(photo, 2, 2)]);
  // Along the edge no pixel is redder than both the wall and the new color are.
  for (let x = 0; x < 120; x += 1) { const [r, g] = pixel(green, x, 60) as [number, number]; expect([x, r - g < 20]).toEqual([x, true]); }
  const alone = kit().recolor(thing, '#7d8c5a');
  expect([near(pixel(alone, 60, 60), [125, 140, 90], 14), pixel(alone, 2, 2)[3]]).toEqual([true, 0]);
});

it('keeps a clay thing clay on its lit side, without an edge where the light begins, and a gleam white', () => {
  const mug = painted(120, 20, (x) => (x > 114 ? [250, 246, 242, 1] : [...[150, 86, 57].map((one) => one * (0.6 + x / 120)) as unknown as Rgb, 1])), made = kit().recolor(mug, '#b8603c'), chroma = (x: number): number => { const [r, , b] = pixel(made, x, 10) as [number, number, number]; return (r - b) / r; };
  expect(chroma(105)).toBeGreaterThan(chroma(48) * 0.85);
  for (let x = 1; x < 114; x += 1) expect([x, Math.abs(chroma(x) - chroma(x - 1)) < 0.05]).toEqual([x, true]);
  expect(chroma(117)).toBeLessThan(0.2);
});

it('takes the old color out of the light around a thing on an even ground, and leaves a grained ground and other things alone', () => {
  const clay: Rgb = [190, 90, 60], wall: Rgb = [230, 226, 218], isThing = (x: number, y: number): boolean => Math.hypot(x - 150, y - 150) < 40, thing = painted(80, 80, (x, y) => [...clay, isThing(x + 110, y + 110) ? 1 : 0], { left: 110, top: 110 });
  // The clay shines faintly on the wall close to it, and another clay thing stands farther right.
  const scene = (grain: number): Picture => painted(300, 300, (x, y) => { const glow = Math.max(0, 1 - (Math.hypot(x - 150, y - 150) - 40) / 14) * 0.12, g = x % 6 < 3 ? grain : -grain; return isThing(x, y) || x > 200 && y > 170 ? [...clay, 1] : [...wall.map((one, n) => one * (1 - glow) + clay[n]! * glow + (n === 0 ? g : n === 2 ? -g : 0)) as unknown as Rgb, 1]; });
  const even = scene(0), wood = scene(14), shine = ([r, , b]: number[]): number => r! - b! - 12, green = kit().recolor(even, thing, '#6b7f4e'), onWood = kit().recolor(wood, thing, '#6b7f4e');
  expect(shine(pixel(even, 150, 193))).toBeGreaterThan(8);
  expect(shine(pixel(green, 150, 193))).toBeLessThan(shine(pixel(even, 150, 193)) / 2);
  expect([pixel(green, 220, 200), pixel(green, 5, 5), pixel(onWood, 150, 193)]).toEqual([pixel(even, 220, 200), pixel(even, 5, 5), pixel(wood, 150, 193)]);
});

it('turns by any angle about the middle, and by quarters to the pixel', () => {
  const bar = { ...box(100, 20), left: 10, top: 50 }, turned = kit().turn(bar, 45), quarter = kit().turn(bar, 90);
  expect([quarter.width, quarter.height]).toEqual([20, 100]);
  expect(turned.width).toBeGreaterThan(80);
  expect([turned.left + turned.width / 2, turned.top + turned.height / 2].map(Math.round)).toEqual([60, 60]);
  expect([pixel(turned, 1, turned.height - 2)[3], pixel(turned, Math.round(turned.width / 2), Math.round(turned.height / 2))[3]]).toEqual([0, 255]);
});

it('gives a thing on a wall a shadow of its own shape, and not one on the floor', () => {
  const frame = { ...box(200, 300), left: 100, top: 100 }, shade = kit().shadow(frame, { on: 'wall' }), alpha = (x: number, y: number): number => pixel(shade, x - shade.left, y - shade.top)[3]!;
  // Below and to the right it shows, beside the frame, all along; far away there is none.
  expect([alpha(200, 404) > 20, alpha(304, 250) > 20, alpha(304, 390) > 20, alpha(200, 460) < 6]).toEqual([true, true, true, true]);
});

it('reckons a place on the small picture into the photo, and leaves real pixels as they are', () => {
  const { seen } = makeCommands({ names: [], ask: () => Promise.reject(new Error('none')) } as unknown as KitFolder).names as unknown as { seen(photo: Picture, at: number[]): number[] }, photo = box(1280, 960);
  expect([seen(photo, [100, 50, 300, 200]), seen(photo, [320, 240]), seen(photo, [900, 100, 1200, 800]), seen(photo, [20, 10, 460, 520])]).toEqual([[200, 100, 600, 400], [640, 480], [900, 100, 1200, 800], [40, 20, 920, 960]]);
});

it('knows after a quarter turn on which side the photo cut a thing off', () => {
  const { turn } = kit(), drum: Picture & { cutOff: string[] } = { ...box(20, 10), cutOff: ['bottom', 'left'] };
  expect([90, 180, 270, 360].map((degrees) => (turn(drum, degrees) as typeof drum).cutOff)).toEqual([['left', 'top'], ['top', 'right'], ['right', 'bottom'], ['bottom', 'left']]);
});

it('stands no thing free that the photo itself cuts off, and says what is to be done', () => {
  const names = kit(), doc = names.newFile({ width: 400, height: 400 }), pouch = { ...box(100, 200), name: 'the pouch', cutOff: ['bottom'] };
  doc.add(names.stand(pouch, { centerX: 200, foot: 300 }), { name: 'Pouch' });
  expect(() => doc.draw()).toThrow(/bottom.*imagine/su);
  const other = names.newFile({ width: 400, height: 400 });
  other.add(names.stand(pouch, { centerX: 200, foot: 400 }), { name: 'Pouch' });
  expect(other.draw().width).toBe(400);
});

it('tells with a saved picture where things were laid on it, and not of its ground or their shadows', () => {
  const results: { laid?: unknown }[] = [], names = makeCommands({ names: [], open: null, results, letters: () => null, print: () => undefined } as unknown as KitFolder).names as unknown as Names & { fill(width: number, height: number, color: string): Picture; savePicture(picture: Picture, name: string): void };
  const doc = names.newFile({ width: 400, height: 400 }), jar = names.stand(box(100, 200), { centerX: 200, foot: 300 });
  for (const one of [names.fill(400, 400, '#CFE3EE'), names.shadow(jar), jar]) doc.add(one, { name: 'One' });
  names.savePicture(doc.draw(), 'jar.png');
  names.savePicture(names.fill(400, 400, '#CFE3EE'), 'plain.png');
  expect(results.map(({ laid }) => laid)).toEqual([[{ left: 150, top: 100, right: 250, bottom: 300 }], undefined]);
});

it('sets a thing by what one sees of it: a faint haze round its cut makes it neither smaller nor moves it', () => {
  // A jar of 60 by 100 with haze 20 wide on its left and its top; and glass that is clear all through.
  const jar = painted(80, 120, (x, y) => [200, 40, 40, x >= 20 && y >= 20 ? 1 : 0.05]), clear = painted(60, 100, () => [90, 160, 120, 0.4]);
  const seen = (one: Picture): number[] => { let left = Infinity, right = 0, top = Infinity, bottom = 0; for (let p = 0; p < one.width * one.height; p += 1) if (one.data[p * 4 + 3]! >= 64) { const x = p % one.width, y = (p - x) / one.width; left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1); } return [one.left + left, one.top + top, one.left + right, one.top + bottom]; };
  expect(seen(kit().stand(jar, { centerX: 200, foot: 300, height: 100 }))).toEqual([170, 200, 230, 300]);
  expect(seen(kit().stand(clear, { centerX: 200, foot: 300, height: 100 }))).toEqual([170, 200, 230, 300]);
  const [a, b] = kit().arrange([jar, box(60, 100)], { left: 0, top: 0, right: 400, bottom: 100, gap: 20 }).map(seen) as [number[], number[]];
  expect([a[3]! - a[1]!, b[3]! - b[1]!, a[2]! - a[0]!]).toEqual([100, 100, 60]);
});

it('sets a white thing into the light of a dim warm photo, leaves it alone in its own light, and says when it lies nowhere on it', () => {
  const { inLight, stand } = makeCommands({ names: [], open: null, results: [], letters: () => null, print: () => undefined, read: () => Promise.resolve(null), readLayer: () => Promise.reject(new Error('none')) } as unknown as KitFolder).names as unknown as Names & { inLight(thing: Picture, photo: Picture): Picture };
  const table = (r: number, g: number, b: number): Picture => painted(400, 300, (x, y) => { const by = ((x >> 3) + (y >> 3)) % 2 ? 1 : 0.7; return [r * by, g * by, b * by, 1]; }), white = stand(box(80, 100, [235, 235, 235]), { centerX: 200, foot: 220 });
  const [r, g, b] = pixel(inLight(white, table(110, 80, 50)), 40, 50) as [number, number, number];
  expect(r).toBeLessThan(225); expect(r).toBeGreaterThan(170); expect(r).toBeGreaterThan(b); expect(g).toBeGreaterThan(b);
  expect(inLight(white, table(235, 235, 235))).toBe(white);
  expect(() => inLight({ ...white, left: 900 }, table(110, 80, 50))).toThrow('Set it first');
});

it('leaves white print white in a new color, and turns the light of the thing on the table with it', () => {
  const isPrint = (x: number, y: number): boolean => x > 24 && x < 36 && y > 14 && y < 26, thing = painted(60, 40, (x, y) => (isPrint(x, y) ? [250, 250, 250, 1] : [190, 60, 50, 1]), { left: 70, top: 30 });
  const photo = painted(200, 200, (x, y) => (x >= 70 && x < 130 && y >= 30 && y < 70 ? (isPrint(x - 70, y - 30) ? [250, 250, 250, 1] : [190, 60, 50, 1]) : y >= 72 && y < 84 && x >= 70 && x < 130 ? [244, 228, 226, 1] : [240, 240, 240, 1]));
  const green = kit().recolor(photo, thing, '#4f8a50'), [r, g] = pixel(green, 100, 76) as [number, number];
  expect(near(pixel(green, 100, 50), [250, 250, 250], 2)).toBe(true);
  expect(near(pixel(green, 80, 40), [79, 138, 80], 12)).toBe(true);
  // It was 16 redder than green.
  expect(r - g).toBeLessThan(3);
});

it('turns until the lines of the thing itself stand level, and takes a place as seen gives it', () => {
  const card = painted(300, 200, (x, y) => (x > 40 && x < 260 && y > 40 && y < 160 ? [180, 40, 40, 1] : [240, 240, 240, 1])), { cut, turn } = kit(), askew = turn(card, -17);
  // The left edge of the card stands in one column, far up and far down; also where the named angle was read more than ten degrees wrong.
  const edge = (level: Picture, y: number): number => { for (let x = 0; x < level.width; x += 1) { const [r, g, , a] = pixel(level, x, y); if (a! > 200 && r! - g! > 70) return x; } return -1; };
  for (const named of [22, 31]) { const level = turn(askew, named, { level: true }), middle = level.height >> 1; expect(Math.abs(edge(level, middle - 45) - edge(level, middle + 45)), named.toString()).toBeLessThanOrEqual(1); }
  expect(cut(card, [40, 40, 90, 100])).toMatchObject({ width: 50, height: 60 });
});

it('lets each foot touch its own shadow, the one farther back too, with no gray band below it', () => {
  // A hind foot that ends at 350, a belly at 200, and the front foot at 400.
  const animal = painted(300, 400, (x, y) => [200, 140, 140, Number(y < (x < 100 ? 350 : x < 200 ? 200 : 400))]), shade = kit().shadow(animal), alpha = (x: number, y: number): number => pixel(shade, x - shade.left, y - shade.top)[3]!;
  expect([alpha(40, 350) > 40, alpha(250, 400) > 40]).toEqual([true, true]);
  expect(alpha(40, 390)).toBeLessThan(alpha(40, 350) / 5);
  // It fades out inside of its own picture and is cut off nowhere.
  expect(Math.max(...Array.from({ length: shade.width }, (_, x) => Math.max(pixel(shade, x, 0)[3]!, pixel(shade, x, shade.height - 1)[3]!)))).toBeLessThan(3);
});

it('takes the side of a thing that widens upward for no foot: its shadow stays down at the floor', () => {
  // A pouch, 100 wide at its foot and 200 at its top.
  const pouch = painted(200, 400, (x, y) => [240, 200, 90, Number(Math.abs(x - 100) < 100 - y / 8)]), shade = kit().shadow(pouch), alpha = (x: number, y: number): number => pixel(shade, x - shade.left, y - shade.top)[3]!;
  // Beside its right corner the shadow lies on the floor, and none rises along its side.
  expect(alpha(158, 392)).toBeGreaterThan(25);
  expect(Math.max(...Array.from({ length: 60 }, (_, n) => alpha(200 + n, 300)))).toBeLessThan(5);
});

it('leaves the shadow of a round thing on the floor, below where it curves up', () => {
  const ball = painted(300, 300, (x, y) => [200, 90, 60, Number(Math.hypot(x - 150, y - 150) < 149)]), shade = kit().shadow(ball), alpha = (x: number, y: number): number => pixel(shade, x - shade.left, y - shade.top)[3]!;
  expect([alpha(70, 285) > 20, alpha(240, 285) > 20]).toEqual([true, true]);
  // None rises beside it.
  expect(Math.max(...[180, 200, 220].flatMap((y) => [alpha(2, y), alpha(297, y)]))).toBeLessThan(12);
});

it('leaves the leather on a navy bag brown and its black black, and lights a dark new color no more than the old one', () => {
  const bag = painted(60, 60, (x, y) => (y < 10 ? [190, 120, 70, 1] : y < 14 ? [0, 0, 0, 1] : x < 30 ? [46, 56, 84, 1] : [52, 63, 94, 1])), green = kit().recolor(bag, '#2F5A3C');
  expect([near(pixel(green, 10, 4), [190, 120, 70], 2), near(pixel(green, 10, 12), [0, 0, 0], 6), near(pixel(green, 10, 40), [47, 90, 60], 14)]).toEqual([true, true, true]);
  const cream = painted(60, 60, (x) => (x < 40 ? [205, 198, 180, 1] : [230, 224, 208, 1])), red = kit().recolor(cream, '#7A2E2E');
  expect(pixel(red, 50, 30)[0]! - pixel(red, 10, 30)[0]!).toBeLessThan(40);
});

it('levels a whole photo by its faint table edge, not by the leaning side of a lampshade', () => {
  const lamp = painted(600, 600, (x, y) => (Math.abs(y - 260) < 80 - ((x - 300) / 22) ** 2 && Math.abs(x - 300) < 70 + (y - 180) * 0.1 ? [120, 90, 70, 1] : y > 390 ? [186, 176, 166, 1] : [200, 190, 180, 1])), { cut, turn } = kit();
  const askew = turn(lamp, 5), from = (askew.width - 400) >> 1, crooked = cut(askew, [from, from, from + 400, from + 400]), level = turn(crooked, -4, { level: true }), middle = level.width >> 1;
  const edge = (x: number): number => { let y = (level.height >> 1) + 60; while (y < level.height - 1 && pixel(level, x, y)[0]! > 193) y += 1; return y; };
  expect(Math.abs(edge(middle - 120) - edge(middle + 120))).toBeLessThanOrEqual(2);
});

it('gives a thing that bulges out above its foot no dark wing beside it', () => {
  // A ball of yarn, 300 wide in the middle and 200 at its foot.
  const yarn = painted(300, 300, (x, y) => [40, 110, 130, Number(Math.abs(x - 150) < 150 - Math.max(0, y - 200) / 2)]), shade = kit().shadow(yarn), alpha = (x: number, y: number): number => pixel(shade, x - shade.left, y - shade.top)[3]!;
  expect([alpha(150, 300) > 40, Math.max(...[240, 250, 260].flatMap((y) => [alpha(2, y), alpha(306, y)])) < 30]).toEqual([true, true]);
});

it('says how tall a thing may be and stay sharp, sets it taller where that is asked, three times at most, and tells it', () => {
  const said: string[] = [], { stand, tallest } = makeCommands({ names: [], open: null, results: [], letters: () => null, print: (...all: readonly unknown[]) => { said.push(all.join(' ')); }, read: () => Promise.resolve(null), readLayer: () => Promise.reject(new Error('none')) } as unknown as KitFolder).names as unknown as Names, pot = { ...painted(140, 200, (x, y) => (x >= 20 && x < 120 && y >= 10 && y < 190 ? [180, 90, 60, 1] : [0, 0, 0, 0])), name: 'the pot' }, most = tallest(pot);
  const at = stand(pot, { centerX: 500, foot: 900, height: most });
  expect([most, at.height, at.top + at.height]).toEqual([288, 288, 900]);
  expect(said).toEqual([]);
  const large = stand(pot, { centerX: 500, foot: 900, height: 450 }), most3 = stand(pot, { centerX: 500, foot: 900, height: 800 });
  expect([large.height, large.top + large.height, most3.height, most3.top + most3.height]).toEqual([450, 900, 540, 900]);
  expect(said).toEqual([expect.stringMatching(/“the pot” is enlarged 2\.5 times.*a little soft/u), expect.stringMatching(/“the pot” is enlarged 3 times and not 4\.4/u)]);
});

it('enlarges past 1.3 times with edges as sharp as the plain way has at 1.3, upright, and clear where it was clear', () => {
  const { stand } = kit(), step = painted(200, 200, (x, y) => (y >= 20 && y < 180 && x >= 20 && x < 180 ? (x < 100 ? [40, 40, 40, 1] : y < 100 ? [220, 220, 220, 1] : [220, 160, 160, 1]) : [0, 0, 0, 0]));
  /** So many pixels the edge from dark to light takes. */
  const soft = (one: Picture): number => { const y = Math.round(one.height / 4); let n = 0; for (let x = Math.round(one.width * 0.4); x < one.width * 0.6; x += 1) { const v = pixel(one, x, y)[0]!; if (v > 60 && v < 200) n += 1; } return n; };
  const plain = stand(step, { centerX: 300, foot: 400, height: 208 }), large = stand(step, { centerX: 300, foot: 400, height: 256 });
  expect([large.width, large.height, soft(large) <= soft(plain)]).toEqual([256, 256, true]);
  expect([near(pixel(large, 200, 60), [220, 220, 220], 6), near(pixel(large, 200, 200), [220, 160, 160], 6), pixel(large, 128, 128)[3]]).toEqual([true, true, 255]);
});

it('puts a new ground behind a thing that keeps its size, its place and its pixels, also at the edge of the photo', () => {
  const photo = painted(400, 300, (x) => [90 + x % 7, 80, 70, 1]), jar = painted(80, 120, (x, y) => [150 + x % 9, 40 + y % 5, 30, 1], { left: 60, top: 100 }), cutOff = { ...painted(50, 90, () => [20, 60, 90, 1], { left: 350, top: 210 }), cutOff: ['right', 'bottom'] };
  const now = kit().newGround(photo, [jar, cutOff], '#f0f0ee');
  expect([now.width, now.height, pixel(now, 60, 100), pixel(now, 139, 219), pixel(now, 399, 299), pixel(now, 5, 5)]).toEqual([400, 300, pixel(jar, 0, 0), pixel(jar, 79, 119), [20, 60, 90, 255], [240, 240, 238, 255]]);
  expect(pixel(now, 100, 220)[0]).toBeLessThan(225);
  expect(pixel(kit().newGround(photo, jar, '#f0f0ee', { on: false }), 100, 220)).toEqual([240, 240, 238, 255]);
  expect(() => kit().newGround(photo, { ...jar, left: 390 }, '#f0f0ee')).toThrow(/does not lie in that photo/u);
});

it('leaves a thing where and as large as it is when no number is given', () => {
  const { height, left, top, width } = kit().stand(painted(80, 120, () => [150, 40, 30, 1], { left: 60, top: 100 }));
  expect([left, top, width, height]).toEqual([60, 100, 80, 120]);
});

it('finds the edge of a thing near an outline that is a few pixels off', () => {
  const photo = painted(300, 300, (x, y) => (Math.hypot(x - 150, y - 150) < 80 ? [190 + (x + y) % 5, 150, 60, 1] : [120, 80, 70 + x % 4, 1])), points = Array.from({ length: 24 }, (_, n): readonly [number, number] => { const by = n / 24 * Math.PI * 2, far = 80 + (n % 2 ? 2 : -2); return [150 + Math.cos(by) * far, 150 + Math.sin(by) * far]; });
  const one = kit().traced(photo, 'the disk', points), wrong = one.data.filter((_, at) => at % 4 === 3).reduce((sum, cover, p) => { const x = p % one.width + one.left, y = Math.floor(p / one.width) + one.top, far = Math.hypot(x - 150, y - 150); return sum + Number(far < 78.5 ? cover < 200 : far > 81.5 && cover > 55); }, 0);
  expect([Math.abs(one.width - 160) <= 4, wrong < 40]).toEqual([true, true]);
});

it('gives a thing a new color and leaves what is to stay on it to the pixel', () => {
  const isPatch = (x: number, y: number): boolean => x >= 90 && x < 130 && y >= 80 && y < 110, cap = (x: number, y: number): Rgb => (isPatch(x, y) ? (x + y) % 9 < 3 ? [60, 58, 55] : [240, 238, 232] : [96 + x % 5, 90, 70]);
  const photo = painted(220, 180, (x, y) => (x >= 50 && x < 170 && y >= 40 && y < 150 ? [...cap(x, y), 1] : [250, 250, 250, 1])), thing = painted(120, 110, (x, y) => [...cap(x + 50, y + 40), 1], { left: 50, top: 40 }), patch = painted(40, 30, (x, y) => [...cap(x + 90, y + 80), 1], { left: 90, top: 80 });
  const now = kit().recolor(photo, thing, '#27375A', { keep: [patch] });
  for (const [x, y] of [[90, 80], [100, 95], [129, 109]] as const) expect(pixel(now, x, y)).toEqual(pixel(photo, x, y));
  expect(near(pixel(now, 60, 60), [39, 55, 90], 14)).toBe(true);
});

it('keeps a print by its color, about as somebody sees it, and refuses one that has the color of the thing', () => {
  const isPrint = (x: number, y: number): boolean => x % 12 < 4 && y > 40 && y < 80, shirt = painted(140, 120, (x, y) => (isPrint(x, y) ? [30, 58, 138, 1] : [140 - y % 20, 124 - y % 20, 170 - y % 20, 1])), now = kit().recolor(shirt, shirt, '#5B6B3A', { keep: ['#2b4680'] });
  expect([pixel(now, 24, 60), pixel(now, 29, 60)[1]! > pixel(now, 29, 60)[2]! + 20]).toEqual([[30, 58, 138, 255], true]);
  expect(() => kit().recolor(shirt, shirt, '#5B6B3A', { keep: ['#80709a'] })).toThrow(/cannot be told apart/u);
  // The pink cheek of a red berry stays, the same pink where the light runs along its edge does not.
  const berry = painted(180, 180, (x, y) => (Math.hypot(x - 110, y - 110) < 12 || x < 2 ? [248, 128, 140, 1] : [222, 34, 40, 1])), pink = kit().recolor(berry, berry, '#4F8FB0', { keep: ['#f8808c'] });
  expect([pixel(pink, 110, 110), pixel(pink, 1, 60)[0]! < 190]).toEqual([[248, 128, 140, 255], true]);
});

it('gives a pixel that print and cloth share only the share of the cloth in the new color, and takes no gleam away from the print for one', () => {
  // Stripes of three pixels with half a pixel on both sides; far below them a gleam, which is as much a mixture by its color.
  const cloth: Rgb = [240, 120, 70], print: Rgb = [250, 238, 226], mixed = (share: number): Rgb => [0, 1, 2].map((c) => Math.round(print[c]! * share + cloth[c]! * (1 - share))) as unknown as Rgb;
  const scarf = (x: number, y: number): Rgb => (y >= 50 ? mixed(x > 40 && x < 80 && y > 70 && y < 90 ? 0.4 : 0) : mixed([1, 1, 1, 0.5][x % 12] ?? (x % 12 === 11 ? 0.5 : 0)));
  const photo = painted(200, 160, (x, y) => (x >= 40 && x < 160 && y >= 30 && y < 130 ? [...scarf(x - 40, y - 30), 1] : [250, 250, 250, 1])), thing = painted(120, 100, (x, y) => [...scarf(x, y), 1], { left: 40, top: 30 });
  const now = kit().recolor(photo, thing, '#2F7F83', { keep: ['#f8ecdf'] }), at = (x: number, y: number): readonly number[] => pixel(now, x + 40, y + 30), teal = at(7, 20);
  expect([near(at(1, 20), print, 2), near(teal, [47, 127, 131], 14)]).toEqual([true, true]);
  expect(near(at(3, 20), [0, 1, 2].map((c) => (print[c]! + teal[c]!) / 2), 14)).toBe(true);
  expect(at(60, 80)[0]! < at(60, 80)[2]! + 10).toBe(true);
});

it('takes a mask wherever a thing goes, also in a program that is not at the desk', () => {
  const photo = painted(80, 80, (x, y) => (x > 19 && x < 60 && y > 19 && y < 60 ? [200, 40, 40, 1] : [235, 235, 235, 1])), names = kit(), mask = names.maskOf(photo, [20, 20, 60, 60]), thing = mask.cut();
  expect(names.recolor(photo, mask, '#1f3a5f').data).toEqual(names.recolor(photo, thing, '#1f3a5f').data);
  expect(names.newGround(photo, mask, '#e5d6c0').data).toEqual(names.newGround(photo, thing, '#e5d6c0').data);
  expect(names.newGround(photo, [mask], '#e5d6c0').data).toEqual(names.newGround(photo, thing, '#e5d6c0').data);
  expect(names.stand(mask, { centerX: 40, foot: 70, height: 30 })).toMatchObject({ height: 30 });
  expect(names.shadow(mask).data).toEqual(names.shadow(thing).data);
});

it('knows before it makes anything how large a thing may become, so that no picture past the limit is ever begun', () => {
  const large = { width: 6000, height: 4500 }, by = timesThatFit(large);
  expect([by > 2 && by < 2.2, large.width * by * large.height * by <= 120_000_000, timesThatFit({ width: 12_000, height: 11_000 }), timesThatFit({ width: 800, height: 600 }) > 3]).toEqual([true, true, 1, true]);
});
