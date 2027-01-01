import { expect, it, vi } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';
import type { cutOut } from '@/lib/automation/cutTool/cutOut';

import { knowCut, type KnowAsk } from './knowCut';
import { packCut, unpackCut } from './keptCuts';
import type { KnownPhoto } from './photoFacts';
import { CUT, TOLD, wrapped } from './kit';
import { setPorts, type SetHands } from './setPorts';
import { Unanswered, type SetAsk } from './types';

const WIDE = 320, TALL = 240, box = { left: 30, top: 60, right: 90, bottom: 150 };
const isIn = (p: number): boolean => { const x = p % WIDE, y = Math.floor(p / WIDE); return x >= box.left && x < box.right && y >= box.top && y < box.bottom; };
const photo = (isClear = false): Pixels => ({ width: WIDE, height: TALL, data: Uint8ClampedArray.from({ length: WIDE * TALL * 4 }, (_, i) => (i % 4 === 3 ? (isClear && !isIn(i >> 2) ? 0 : 255) : isIn(i >> 2) ? [170, 40, 40][i % 4]! : 228)) });
const cover = Uint8Array.from({ length: WIDE * TALL }, (_, p) => (isIn(p) ? 255 : 0)), signal = new AbortController().signal;
type Cut = Awaited<ReturnType<typeof cutOut>>;
const made = (use: 'yes' | 'look' | 'no', say: readonly string[]): Cut => { const width = box.right - box.left, height = box.bottom - box.top; return { ok: true, use, say, report: { by: 'finder', agrees: null, empty: { side: 'top', share: 0 } }, thing: 'the product', left: box.left, top: box.top, pixels: { width, height, data: new Uint8ClampedArray(width * height * 4).fill(255) } } as unknown as Cut; };
function desk(said: Cut, isClear = false) {
  const cut = vi.fn<typeof cutOut>(() => Promise.resolve(said));
  return { cut, ports: setPorts({ boxes: [{}], know: async (ask: KnowAsk, load: () => Promise<Pixels>) => knowCut(await load(), ask, { cover: () => Promise.resolve(cover), cut }, signal), print: () => Promise.resolve('p'), load: () => Promise.resolve(photo(isClear)), timed: (_step: string, work: () => Promise<unknown>) => work() } as unknown as SetHands) };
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
it('clears an opening that still shows the old ground, and asks the very same when the set is begun again', async () => {
  const isHole = (p: number): boolean => Math.hypot(p % WIDE - 60, Math.floor(p / WIDE) - 105) < 15, plate = photo(), cut = made('yes', []) as Cut & { pixels: Pixels };
  for (let p = 0; p < WIDE * TALL; p += 1) if (isHole(p)) plate.data.set([228, 228, 228], p * 4);
  for (let p = 0; p < 60 * 90; p += 1) cut.pixels.data.set(plate.data.subarray(((Math.floor(p / 60) + box.top) * WIDE + p % 60 + box.left) * 4).subarray(0, 4), p * 4);
  const cuts = new Map(), round = async (): Promise<{ asked: string[]; looks: unknown; after: unknown; before: unknown }> => {
    const asked: string[] = [], ports = setPorts({ cuts, boxes: [{}], know: async (ask: KnowAsk, load: () => Promise<Pixels>) => knowCut(await load(), ask, { cover: () => Promise.resolve(cover), cut: () => Promise.resolve(cut) }, signal), print: () => Promise.resolve('p'), load: () => Promise.resolve(plate), timed: (_step: string, work: () => Promise<unknown>) => work(), ask: ({ page, pictures, words }: Parameters<SetHands['ask']>[0]) => { asked.push(JSON.stringify([words, pictures.map(({ data }) => data.reduce((sum, value) => sum + value, 0))])); return Promise.resolve(page.includes('"places"') ? '{"places": [{"see": "paper", "is": "background"}]}' : '{"why": "nothing", "whole": "yes", "only": "yes"}'); } } as unknown as SetHands);
    const before = await ports.know('a.jpg', {}, signal), looks = await ports.look([{ name: 'a.jpg', own: null, thing: 'a plate' }], signal);
    return { asked, before, looks, after: await ports.know('a.jpg', {}, signal) };
  }, first = await round();
  expect(first.looks).toEqual([{ wrong: null, isMended: true }]); expect(first.before).not.toHaveProperty('isMended'); expect(first.after).toMatchObject({ isMended: true, product: { width: 60, height: 90 } });
  expect(first.asked).toHaveLength(3); expect(await round()).toEqual(first);
});
it('tells a cutter that breaks off from a photo that cannot be read, and tries it once more', async () => {
  const kept = await knowCut(photo(), { name: 'a.jpg', print: 'p', how: {} }, { cover: () => Promise.resolve(cover), cut: () => Promise.resolve(made('yes', [])) }, signal);
  const know = async (fails: number, load = (): Promise<Pixels> => Promise.resolve(photo())): Promise<{ not: unknown; cuts: number }> => {
    let cuts = 0;
    const ports = setPorts({ boxes: [{}], know: async (_ask: KnowAsk, read: () => Promise<Pixels>) => { await read(); cuts += 1; if (cuts <= fails) throw new Error('Cutting it out broke off.'); return kept; }, print: () => Promise.resolve('p'), load, timed: (_step: string, work: () => Promise<unknown>) => work() } as unknown as SetHands);
    return { not: (await ports.know('a.jpg', {}, signal)).not, cuts };
  };
  expect([await know(1), await know(9), await know(0, () => Promise.reject(new Error('gone')))]).toEqual([{ not: null, cuts: 2 }, { not: 'busy', cuts: 2 }, { not: 'unread', cuts: 0 }]);
});
it('opens two whole photos at once for small pictures, however many are asked for, and each photo once', async () => {
  let open = 0, most = 0, loads = 0;
  const ports = setPorts({ boxes: [{}], load: async () => { open += 1; loads += 1; most = Math.max(most, open); await new Promise((done) => { setTimeout(done, 0); }); open -= 1; return photo(); }, timed: (_step: string, work: () => Promise<unknown>) => work() } as unknown as SetHands), names = Array.from({ length: 40 }, (_, n) => `${n.toString()}.jpg`);
  const small = await Promise.all(names.map((name) => ports.small({ name }, 250))), large = await Promise.all(names.map((name) => ports.small({ name }, 640)));
  expect([most, loads, small[0]!.width, large[0]!.width]).toEqual([2, 40, 250, WIDE]);
});
it('asks a question that got no answer once more, and ends when nothing is answered any more', async () => {
  const none = new Unanswered('Claude did not answer in time.'), says = (ask: SetHands['ask']) => setPorts({ boxes: [{}], ask, timed: (_step: string, work: () => Promise<unknown>) => work() } as unknown as SetHands), one: SetAsk = { for: 'look', page: '', words: '', pictures: [] };
  let asks = 0;
  expect(await says(() => ((asks += 1) === 1 ? Promise.reject(none) : Promise.resolve('fine'))).ask(one, signal)).toBe('fine');
  const silent = says(() => Promise.reject(none)), said: unknown[] = [];
  for (let n = 0; n < 6; n += 1) said.push(await silent.ask(one, signal).catch((error: unknown) => error instanceof Unanswered));
  expect(said).toEqual([true, true, true, true, true, false]);
  asks = 0;
  await expect(says(() => { asks += 1; return Promise.reject(new Error('The Claude plan is used up for now.')); }).ask(one, signal)).rejects.toThrow('used up'); expect(asks).toBe(1);
});
it('shows a program of a set its photo alone, and not what the app lays beside it for its own helpers', async () => {
  const files = Object.assign(['photo/mug.jpg', CUT, TOLD], { photos: ['photo/mug.jpg', CUT] }), seen: unknown[] = [];
  const program = new Function('files', 'readText', 'newFile', 'answer', 'saveFile', 'savePicture', 'show', `return (async () => { ${wrapped('show([...files], [...files.photos]);')} })();`) as (...given: unknown[]) => Promise<void>;
  await program(files, () => Promise.resolve('{}'), () => null, () => undefined, () => undefined, () => undefined, (...all: unknown[]) => { seen.push(...all); });
  expect(seen).toEqual([['photo/mug.jpg'], ['photo/mug.jpg']]);
});
