import { expect, it, vi } from 'vitest';

import { blank } from '@/lib/automation/askChain/picture';

import type { ToolPorts } from './contract';
import { cutOut } from './cutOut';

/** A free cut that ends at the side of the photo, and what somebody says who looks at it. */
async function asksForAnOutline(look: { whole: boolean; only: boolean }): Promise<boolean> {
  const photo = blank(200, 200), pixels = blank(120, 100), paint = vi.fn(() => Promise.resolve({ patch: blank(1, 1), usd: 0.06 }));
  photo.data.fill(255); pixels.data.fill(255);
  const free = { ok: true, use: 'look', say: ['x'], thing: 'drum', left: 0, top: 50, pixels, report: { cutOff: ['left'], unsureInside: 0, foot: null, box: { left: 0, top: 50, right: 120, bottom: 150 } } };
  const ports = { cutout: vi.fn(), cut: () => Promise.resolve(free), paint, ask: ({ page }: { page: string }) => Promise.resolve({ usd: 0, text: JSON.stringify(page.startsWith('You check') ? { why: 'y', whole: look.whole ? 'yes' : 'no', only: look.only ? 'yes' : 'no' } : { inside: 'a drum', is: 'it', clear: false }) }) } as unknown as ToolPorts;
  await cutOut({ photo, words: 'the drum', box: { left: 0, top: 40, right: 140, bottom: 160 } }, ports, new AbortController().signal);
  return paint.mock.calls.length > 0;
}

it('pays for no outline where the photo itself ends the thing, but does where something else came along to its end', async () => {
  expect([await asksForAnOutline({ whole: false, only: true }), await asksForAnOutline({ whole: true, only: false })]).toEqual([false, true]);
});

it('looks for no outline of a reflection, and pays for none, but cuts out a thing that only has the word in its name', async () => {
  const photo = blank(200, 200), paint = vi.fn(), cutout = vi.fn(), cut = vi.fn(() => Promise.resolve({ ok: false, say: 'x' })), ask = (words: string) => cutOut({ photo, words, box: { left: 0, top: 40, right: 140, bottom: 160 } }, { cutout, cut, ask: vi.fn(), paint } as unknown as ToolPorts, new AbortController().signal).catch(() => null);
  expect(await ask('the soft reflection of the bar on the table')).toMatchObject({ ok: false, usd: 0 });
  expect([cut.mock.calls.length, paint.mock.calls.length]).toEqual([0, 0]);
  await ask('the shadow box with its frame');
  expect(cut).toHaveBeenCalled();
});

it('fills what is half there in a solid thing before it is looked at part by part, and pays where that look finds a fault', async () => {
  const photo = blank(200, 200), pixels = blank(120, 100), paint = vi.fn(() => Promise.resolve({ patch: blank(1, 1), usd: 0.06 }));
  photo.data.fill(255); pixels.data.fill(255);
  const inside = (50 * 120 + 60) * 4 + 3; pixels.data[inside] = 210;
  // A speck of its print that was taken for ground, and what is half there beside it.
  const speck = (30 * 120 + 60) * 4 + 3; pixels.data[speck] = 0; pixels.data[speck + 8] = 120;
  const free = { ok: true, use: 'look', say: ['x'], thing: 'soap', left: 40, top: 50, pixels, report: { cutOff: [], unsureInside: 0, foot: null, box: { left: 40, top: 50, right: 160, bottom: 150 } } };
  const run = (whole: string) => cutOut({ photo, words: 'the soap', box: { left: 30, top: 40, right: 170, bottom: 160 } }, { cutout: vi.fn(), cut: () => Promise.resolve(free), paint, ask: ({ page }: { page: string }) => Promise.resolve({ usd: 0, text: JSON.stringify(page.includes('"whole": "yes"') ? { why: 'a corner is missing', whole, only: 'yes' } : { inside: 'soap', is: page.includes('"larger"') ? 'it' : true, see: 'y', whole: true, only: true, solid: true, clear: false }) }) } as unknown as ToolPorts, new AbortController().signal);
  const good = await run('yes');
  expect([...[inside, speck, speck + 8].map((at) => good.ok && good.made.pixels.data[at]), paint.mock.calls.length]).toEqual([255, 255, 255, 0]);
  await run('no');
  expect(paint).toHaveBeenCalled();
});

it('fills pale print close behind a hard edge, and leaves a soft edge soft', async () => {
  const photo = blank(1000, 500), pixels = blank(900, 400), at = (x: number, y: number): number => (y * 900 + x) * 4 + 3;
  photo.data.fill(255); pixels.data.fill(255);
  // Its right edge is soft over eight pixels; its print is half clear six pixels behind the hard top edge.
  for (let y = 0; y < 400; y += 1) for (let x = 892; x < 900; x += 1) pixels.data[at(x, y)] = 30 * (900 - x);
  for (let x = 300; x < 312; x += 1) pixels.data[at(x, 6)] = 150;
  const free = { ok: true, use: 'look', say: ['x'], thing: 'purse', left: 50, top: 50, pixels, report: { cutOff: [], unsureInside: 0, foot: null, box: { left: 50, top: 50, right: 950, bottom: 450 } } };
  const got = await cutOut({ photo, words: 'the purse', box: { left: 40, top: 40, right: 960, bottom: 460 } }, { cutout: vi.fn(), cut: () => Promise.resolve(free), ask: ({ page }: { page: string }) => Promise.resolve({ usd: 0, text: JSON.stringify(page.startsWith('You check') ? { why: 'nothing', whole: 'yes', only: 'yes' } : { inside: 'a purse', is: 'it', clear: false }) }) } as unknown as ToolPorts, new AbortController().signal);
  expect([at(305, 6), at(894, 200)].map((one) => got.ok && got.made.pixels.data[one])).toEqual([255, 180]);
});

it.each([
  ['the pink bar on the right together with its faint reflection on the table below it', 'the pink bar on the right'],
  ['the mug and its soft shadow', 'the mug'],
  ['the oak frame with its shadow box', 'the oak frame with its shadow box'],
  ['the jar with its lid', 'the jar with its lid'],
])('cuts “%s” out as “%s”', async (words, thing) => {
  const cut = vi.fn(() => Promise.resolve({ ok: false, say: 'x' }));
  await cutOut({ photo: blank(200, 200), words, box: { left: 0, top: 40, right: 140, bottom: 160 } }, { cutout: vi.fn(), cut, ask: vi.fn() } as unknown as ToolPorts, new AbortController().signal);
  expect(cut).toHaveBeenCalledWith(expect.objectContaining({ thing }), expect.anything());
});

it('buys an outline of all that the free look saw, also where the box that was asked for ends inside of the thing', async () => {
  const photo = blank(1000, 1000), pixels = blank(400, 800), seen: number[] = [];
  photo.data.fill(255); pixels.data.fill(255);
  const free = { ok: true, use: 'no', say: ['x'], thing: 'case', left: 300, top: 100, pixels, report: { cutOff: [], unsureInside: 0, foot: null, box: { left: 300, top: 100, right: 700, bottom: 900 } } };
  const paint = vi.fn(({ part }: { part: { width: number; height: number } }) => { seen.push(part.height / part.width); return Promise.reject(new Error('enough')); });
  const buy = (bottom: number) => cutOut({ photo, words: 'the case', box: { left: 300, top: 100, right: 700, bottom } }, { cutout: vi.fn(), cut: () => Promise.resolve(free), paint, ask: vi.fn() } as unknown as ToolPorts, new AbortController().signal).catch(() => null);
  await buy(500); await buy(880);
  // 100 to 500 with a quarter more would end at 600; the thing goes on to 900. The second box was large enough and stays as it was.
  expect(seen[0]).toBeGreaterThan(1.4);
  expect(paint).toHaveBeenCalledTimes(2);
});

it('refuses a free cut of another thing, and one nobody could compare part by part', async () => {
  const photo = blank(200, 200), pixels = blank(120, 100);
  photo.data.fill(255); pixels.data.fill(255);
  const free = { ok: true, use: 'look', say: ['x'], thing: 'drum', left: 40, top: 50, pixels, report: { cutOff: [], unsureInside: 0, foot: null, box: { left: 40, top: 50, right: 160, bottom: 150 } } };
  const made = async (is: string, second: string): Promise<boolean> => (await cutOut({ photo, words: 'the drum', box: { left: 30, top: 40, right: 170, bottom: 160 } }, { cutout: vi.fn(), cut: () => Promise.resolve(free), ask: ({ page }: { page: string }) => Promise.resolve({ usd: 0, text: page.startsWith('You check') ? second : JSON.stringify({ inside: 'a drum', is, clear: false }) }) } as unknown as ToolPorts, new AbortController().signal)).ok;
  const yes = '{"why":"nothing","whole":"yes","only":"yes"}';
  expect([await made('it', yes), await made('other', yes), await made('larger', yes), await made('it', 'I cannot tell')]).toEqual([true, false, false, false]);
});
