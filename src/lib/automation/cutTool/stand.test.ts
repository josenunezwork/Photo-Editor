import { expect, it } from 'vitest';

import { blank } from '@/lib/automation/askChain/picture';
import type { Pixels } from '@/lib/automation/askChain/types';
import type { Side } from '@/lib/automation/askChain/wholeness';

import type { CutThing } from './cutOut';
import { stand } from './stand';

const filled = (width: number, height: number, at: (x: number, y: number) => readonly [number, number, number, number]): Pixels => { const out = blank(width, height); for (let p = 0; p < width * height; p += 1) out.data.set(at(p % width, Math.floor(p / width)), p * 4); return out; };
const paper = filled(600, 400, () => [250, 250, 250, 255]);
/** A dark table seen from the front, with boards. */
const table = filled(600, 400, (x, y) => { const v = (x % 40 < 20 ? 60 : 36) + (y % 30 < 15 ? 12 : 0); return [v, Math.round(v * 0.8), Math.round(v * 0.55), 255]; });
function cup(cutOff: readonly Side[] = []): CutThing {
  const pixels = filled(80, 100, (x, y) => [x * 2 + 60, y + 100, 120, x >= 4 && x < 76 && y >= 2 && y < 98 ? 255 : 0]), seen = filled(120, 140, (x, y) => (x >= 24 && x < 96 && y >= 22 && y < 118 ? [150, 150, 120, 255] : [225, 225, 225, 0]));
  return { thing: 'cup', left: 10, top: 10, pixels, seen: { ...seen, data: new Uint8Array(seen.data) }, report: { cutOff } as unknown as CutThing['report'] };
}
const solidBottom = ({ pixels, top }: { pixels: Pixels; top: number }): number => { for (let y = pixels.height - 1; y >= 0; y -= 1) for (let x = 0; x < pixels.width; x += 1) if (pixels.data[(y * pixels.width + x) * 4 + 3]! >= 128) return top + y + 1; return -1; };

it('puts the foot on the line, in the size asked for, with its shadow below it, and leaves ground and cut alone', async () => {
  const before = paper.data.slice(), thing = cup(), own = thing.pixels.data.slice(), made = await stand(paper, thing, { centerX: 300, foot: 330, height: 120 });
  if (!made.ok) throw new Error(made.say);
  expect(made.layers.map(({ name }) => name)).toEqual(['Shadow of cup', 'cup']);
  expect(made.box).toMatchObject({ top: 210, bottom: 330 });
  expect(Math.abs(solidBottom(made.layers[1]!) - 330)).toBeLessThanOrEqual(1);
  expect(paper.data).toEqual(before);
  expect(thing.pixels.data).toEqual(own);
});

it('takes the light of a place, and none from paper', async () => {
  const mean = (made: Awaited<ReturnType<typeof stand>>): number => { if (!made.ok) throw new Error(made.say); const { data } = made.layers.at(-1)!.pixels; let sum = 0, n = 0; for (let p = 0; p < data.length; p += 4) if (data[p + 3]! > 250) { sum += data[p]! + data[p + 1]! + data[p + 2]!; n += 3; } return sum / n; };
  const at = { centerX: 300, foot: 330 }, onPaper = mean(await stand(paper, cup(), at)), own = mean(await stand(table, cup(), { ...at, light: false }));
  expect(onPaper).toBe(own);
  expect(mean(await stand(table, cup(), at))).toBeLessThan(own - 10);
});

it('stands darker on a table than on paper, where the soft shadow would look thin', async () => {
  const darkest = async (ground: Pixels): Promise<number> => { const made = await stand(ground, cup(), { centerX: 300, foot: 330 }); if (!made.ok) throw new Error(made.say); return made.layers[0]!.pixels.data.reduce((most, value, p) => (p % 4 === 3 ? Math.max(most, value) : most), 0); };
  expect(await darkest(table)).toBeGreaterThan(await darkest(paper) * 1.2);
});

it('throws the shadow away from a light whose side is known, and none when none is wanted', async () => {
  const made = await stand(paper, cup(), { centerX: 300, foot: 330, lightFrom: 'left' });
  if (!made.ok) throw new Error(made.say);
  const { left, pixels } = made.layers[0]!;
  let right = 0, sum = 0;
  for (let p = 0; p < pixels.width * pixels.height; p += 1) { const a = pixels.data[p * 4 + 3]!; sum += a; if (left + p % pixels.width > 300) right += a; }
  expect(right / sum).toBeGreaterThan(0.6);
  expect(made.layers.map(({ name }) => name), 'and the one where it touches').toEqual(['Shadow of cup', 'Contact shadow of cup', 'cup']);
  expect(await stand(paper, cup(), { centerX: 300, foot: 330, shadow: 0 })).toMatchObject({ layers: [{ name: 'cup' }] });
});

it('refuses what would look wrong, and names the step that mends it', async () => {
  const say = async (thing: CutThing, at: Parameters<typeof stand>[2]): Promise<string | null> => { const made = await stand(paper, thing, at); return made.ok ? null : made.say; };
  expect(await say(cup(), { centerX: 300, foot: 390, height: 300 })).toMatch(/enlarged 3\.1 times.*at most 125 high/u);
  expect(await say(cup(), { centerX: 10, foot: 330 })).toMatch(/hang 26 pixels over the left edge/u);
  expect(await say(cup(['bottom']), { centerX: 300, foot: 330 })).toMatch(/ends in the middle of “cup” at the bottom.*foot: 400/u);
  expect(await say(cup(['bottom']), { centerX: 300, foot: 400 })).toBeNull();
});
