import { expect, it, vi } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';
import type { cutOut } from '@/lib/automation/cutTool/cutOut';

import { knowCut, type KnowAsk } from './knowCut';
import { packCut, unpackCut } from './keptCuts';
import type { KnownPhoto } from './photoFacts';
import { setPorts, type SetHands } from './setPorts';

const WIDE = 320, TALL = 240, box = { left: 30, top: 60, right: 90, bottom: 150 };
const isIn = (p: number): boolean => { const x = p % WIDE, y = Math.floor(p / WIDE); return x >= box.left && x < box.right && y >= box.top && y < box.bottom; };
const photo = (isClear = false): Pixels => ({ width: WIDE, height: TALL, data: Uint8ClampedArray.from({ length: WIDE * TALL * 4 }, (_, i) => (i % 4 === 3 ? (isClear && !isIn(i >> 2) ? 0 : 255) : isIn(i >> 2) ? [170, 40, 40][i % 4]! : 228)) });
const cover = Uint8Array.from({ length: WIDE * TALL }, (_, p) => (isIn(p) ? 255 : 0)), signal = new AbortController().signal;
type Cut = Awaited<ReturnType<typeof cutOut>>;
const made = (use: 'yes' | 'look' | 'no', say: readonly string[]): Cut => { const width = box.right - box.left, height = box.bottom - box.top; return { ok: true, use, say, report: { by: 'finder' }, thing: 'the product', left: box.left, top: box.top, pixels: { width, height, data: new Uint8ClampedArray(width * height * 4).fill(255) } } as unknown as Cut; };
function desk(said: Cut, isClear = false) {
  const cut = vi.fn<typeof cutOut>(() => Promise.resolve(said));
  return { cut, ports: setPorts({ box: {}, know: async (ask: KnowAsk, load: () => Promise<Pixels>) => knowCut(await load(), ask, { cover: () => Promise.resolve(cover), cut }, signal), print: () => Promise.resolve('p'), load: () => Promise.resolve(photo(isClear)), timed: (_step: string, work: () => Promise<unknown>) => work() } as unknown as SetHands) };
}

it('looks for a small product where it stands, not in the whole photo, and tells what speaks against the cut', async () => {
  const { cut, ports } = desk(made('look', ['One place in it has the color of the ground.', 'With SAM 3.1 set up on this Mac a better cut is possible.']));
  expect(await ports.know('a.jpg', {}, signal)).toMatchObject({ not: null, doubt: 'One place in it has the color of the ground.', product: { width: 60, height: 90 } });
  expect(cut.mock.calls[0]![0].box).toEqual(box);
});
it('takes no cut that the tool itself refuses', async () => {
  expect(await desk(made('no', ['It is half see-through.'])).ports.know('a.jpg', {}, signal)).toMatchObject({ not: 'unsure' });
});
it('leaves a photo alone that came cut out', async () => {
  const { cut, ports } = desk(made('yes', []), true);
  expect(await ports.know('a.png', {}, signal)).toMatchObject({ not: null, product: { width: 60, height: 90 } }); expect(cut).not.toHaveBeenCalled();
});
it('cuts a photo once, and has the same product again after another photo came between', async () => {
  const { cut, ports } = desk(made('yes', [])), first = await ports.know('a.jpg', {}, signal);
  await ports.know('a.jpg', { box }, signal);
  expect(await ports.know('a.jpg', {}, signal)).toEqual(first); expect(cut).toHaveBeenCalledTimes(2);
});
it('keeps a cut small and gives it back to the pixel', () => {
  const whole = photo(), pixels = { width: 60, height: 90, data: Uint8ClampedArray.from({ length: 60 * 90 * 4 }, (_, i) => (i % 4 === 3 ? (i >> 2) % 60 === 0 ? 90 : 255 : (i >> 2) % 60 === 0 ? 12 : [170, 40, 40][i % 4]!)) };
  const soft = Uint8Array.from(cover, (value, p) => (value && p % WIDE === box.left ? 90 : value)), one = { cover: soft, light: [1, 1, 1] as const, left: null, facts: { name: 'a.jpg' } as KnownPhoto['facts'], product: { left: box.left, top: box.top, ...pixels } }, kept = packCut(whole, one);
  expect(unpackCut(whole, kept)).toEqual(one); expect(kept.product!.at).toHaveLength(90);
});
