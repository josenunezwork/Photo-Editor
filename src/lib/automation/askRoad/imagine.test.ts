import { expect, it, vi } from 'vitest';

import { blank, cut, sized } from '@/lib/automation/askChain/picture';
import { NoAnswer, type Box, type Pixels } from '@/lib/automation/askChain/types';

import type { Thing, ToolPorts } from './contract';
import { sentOf } from '@/lib/automation/askChain/shown';
import { imagine } from './imagine';

type Rgb = readonly [number, number, number];
const GREEN: Rgb = [60, 140, 70], SKIN: Rgb = [220, 170, 140], JAR: Rgb = [40, 40, 70];
/** A wall with a grain, and flat things on it. */
function scene(width: number, height: number, things: readonly (readonly [Box, Rgb])[]): Pixels {
  const out = blank(width, height);
  for (let p = 0; p < width * height; p += 1) {
    const x = p % width, y = (p - x) / width, on = [...things].reverse().find(([{ bottom, left, right, top }]) => x >= left && x < right && y >= top && y < bottom)?.[1], grain = Math.sin(x * 0.7) * 9 + Math.sin(y * 0.9 + x * 0.2) * 9;
    out.data.set([...(on ?? GREEN).map((one) => one + grain), 255], p * 4);
  }
  return out;
}
const jar: Box = { left: 150, top: 80, right: 270, bottom: 230 }, finger: Box = { left: 118, top: 134, right: 152, bottom: 156 };
const held = scene(400, 300, [[jar, JAR], [finger, SKIN]]), alone = scene(400, 300, [[jar, JAR]]);
const at = ({ data, width }: Pixels, x: number, y: number): number[] => [...data.slice((y * width + x) * 4, (y * width + x) * 4 + 4)];
const near = (one: readonly number[], other: readonly number[]): number => Math.max(...one.map((value, n) => Math.abs(value - other[n]!)));
const ports = (drawn: Pixels): ToolPorts => ({ paint: vi.fn(() => Promise.resolve({ patch: drawn, usd: 0.06 })), ask: vi.fn(() => Promise.resolve({ text: '', usd: 0 })) }) as never;

it('lays nothing back that came along with a kept thing, and keeps its inside to the pixel', async () => {
  // The cut-out took a piece of the finger with it.
  const box: Box = { ...jar, left: 130 }, pixels = cut(held, box), thing: Thing = { box, pixels, foot: jar.bottom, cutOff: [], exact: false };
  for (let p = 0; p < pixels.width * pixels.height; p += 1) { const x = p % pixels.width + box.left, y = Math.floor(p / pixels.width) + box.top; if (x < jar.left && (y < finger.top || y >= finger.bottom)) pixels.data[p * 4 + 3] = 0; }
  const made = await imagine({ photo: held, words: 'Take the finger away. The jar stays as it is.', see: [], keep: [thing], at: null }, ports(alone), new AbortController().signal);
  if (!made.ok) throw new Error(made.say);
  for (const [x, y] of [[124, 145], [135, 145], [146, 145]] as const) expect(near(at(made.made, x, y), at(alone, x, y))).toBeLessThan(14);
  for (const [x, y] of [[200, 150], [210, 100], [250, 200]] as const) expect(at(made.made, x, y)).toEqual(at(held, x, y));
  expect(at(made.made, 20, 20)).toEqual(at(held, 20, 20));
});

it('keeps the inside of frosted glass, too, whose cover is not quite full everywhere', async () => {
  const pixels = cut(held, jar), thing: Thing = { box: jar, pixels, foot: jar.bottom, cutOff: [], exact: false };
  for (let p = 0; p < pixels.width * pixels.height; p += 1) if (p % 7 === 0) pixels.data[p * 4 + 3] = 246;
  // Drawn anew, the glass came out paler in its middle.
  const paler = scene(400, 300, [[jar, JAR], [{ left: 175, top: 110, right: 235, bottom: 200 }, [120, 122, 150]]]);
  const made = await imagine({ photo: held, words: 'Take the finger away. The jar stays as it is.', see: [], keep: [thing], at: null }, ports(paler), new AbortController().signal);
  if (!made.ok) throw new Error(made.say);
  for (const [x, y] of [[180, 115], [200, 150], [230, 195]] as const) expect(at(made.made, x, y)).toEqual(at(held, x, y));
  expect(near(at(made.made, 130, 145), at(alone, 130, 145))).toBeLessThan(14);
});

it('keeps a paid drawing when nobody can say which of its changes were wanted', async () => {
  const other = scene(400, 300, [[jar, JAR], [{ left: 20, top: 20, right: 70, bottom: 70 }, [230, 230, 60]]]), silent = { ...ports(other), ask: vi.fn(() => Promise.reject(new NoAnswer('The Claude plan is used up for now.'))) };
  const made = await imagine({ photo: held, words: 'Take the finger away, and lay a yellow card in the corner.', see: [], keep: [], at: null }, silent, new AbortController().signal);
  if (!made.ok) throw new Error(made.say);
  expect([silent.ask.mock.calls.length > 0, near(at(made.made, 45, 45), at(other, 45, 45)) < 20, near(at(made.made, 135, 145), at(other, 135, 145)) < 20]).toEqual([true, true, true]);
});

it('draws all that is clear, and leaves the photo beside it as it is', async () => {
  const wide = scene(400, 300, [[jar, JAR]]);
  for (let p = 0; p < 400 * 300; p += 1) if (p % 400 >= 330) wide.data.fill(0, p * 4, p * 4 + 4);
  const made = await imagine({ photo: wide, words: 'Fill the clear strip on the right with more of the wall.', see: [], keep: [], at: null }, ports(alone), new AbortController().signal);
  if (!made.ok) throw new Error(made.say);
  let clear = 0;
  for (let p = 3; p < made.made.data.length; p += 4) if (made.made.data[p]! < 255) clear += 1;
  expect(clear).toBe(0);
  expect(near(at(made.made, 380, 150), at(alone, 380, 150))).toBeLessThan(14);
  expect(at(made.made, 200, 150)).toEqual(at(wide, 200, 150));
});

it('names what changed and what was left as it was in the same small pixels that its writer reads places off', async () => {
  const large = ({ bottom, left, right, top }: Box): Box => ({ left: left * 4, top: top * 4, right: right * 4, bottom: bottom * 4 }), other: Box = { left: 104, top: 119, right: 112, bottom: 127 };
  const photo = scene(1600, 1200, [[large(jar), JAR], [large(finger), SKIN]]), drawn = scene(1600, 1200, [[large(jar), JAR], [large(other), SKIN]]);
  const made = await imagine({ photo, words: 'Take the finger away.', see: [], keep: [], at: large(finger) }, ports(cut(drawn, sentOf(large(finger), photo))), new AbortController().signal);
  if (!made.ok) throw new Error(made.say);
  const [, left] = /Left as it was[^[]*\[(\d+),/u.exec(made.said) ?? [], [, changed] = /changed \[(\d+),/u.exec(made.said) ?? [], by = 640 / 1600;
  expect(Math.abs(Number(left) - other.left * 4 * by)).toBeLessThan(12);
  expect(Math.abs(Number(changed) - finger.left * 4 * by)).toBeLessThan(12);
});

it('lays a drawing of a picture that has none of the shapes the model draws, and was squeezed for it', async () => {
  // 8:3 goes out as 21:9; what comes back is that shape, and larger.
  const wide = (things: Parameters<typeof scene>[2]): Pixels => scene(800, 300, things), given = wide([[jar, JAR], [finger, SKIN]]), paint = vi.fn(({ part }: { part: Pixels }) => Promise.resolve({ patch: sized(wide([[jar, JAR]]), { width: part.width * 2, height: part.height * 2 }), usd: 0.06 }));
  const made = await imagine({ photo: given, words: 'Take the finger away.', see: [], keep: [], at: null }, { ...ports(given), paint } as never, new AbortController().signal);
  if (!made.ok) throw new Error(made.say);
  expect([made.made.width, made.made.height]).toEqual([800, 300]);
  expect(near(at(made.made, 130, 145), at(wide([[jar, JAR]]), 130, 145))).toBeLessThan(20);
  expect(at(made.made, 700, 40)).toEqual(at(given, 700, 40));
});

it('lets new light run out over a kept thing without a line, and holds its middle to the pixel', async () => {
  const lit = { ...alone, data: alone.data.map((value, n) => (n % 4 === 3 ? value : value * (Math.floor(n / 4) % 400 < 150 ? 0.75 : 1))) }, box: Box = { left: 40, top: 40, right: 290, bottom: 260 }, thing: Thing = { box, pixels: cut(alone, box), foot: box.bottom, cutOff: [], exact: false };
  const made = await imagine({ photo: alone, words: 'Less light on the left.', see: [], keep: [thing], at: null }, ports(lit), new AbortController().signal);
  if (!made.ok) throw new Error(made.say);
  // How much of the photo's light is left, from the thing's left side to its middle.
  const share = Array.from({ length: 125 }, (_, n) => { const x = 40 + n, sum = (of: Pixels): number => Array.from({ length: 40 }, (_row, y) => at(of, x, 100 + y)[1]!).reduce((all, one) => all + one, 0); return sum(made.made) / sum(alone); });
  expect(share[0]!).toBeLessThan(0.9);
  expect(Math.max(...share.slice(1).map((one, n) => Math.abs(one - share[n]!)))).toBeLessThan(0.02);
  expect(at(made.made, 165, 150)).toEqual(at(alone, 165, 150));
});
