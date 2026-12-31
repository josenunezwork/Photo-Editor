import { expect, it, vi } from 'vitest';

import { blank } from '@/lib/automation/askChain/picture';
import type { Pixels } from '@/lib/automation/askChain/types';

import { boughtIn } from './boughtOutlines';
import type { ToolPorts } from './contract';
import { cutOut } from './cutOut';
import { FIT_PAGE, readFit } from './fitsWish';

/** What somebody says who looks at a cut. */
const looked = (says: Record<string, unknown> = {}): string => JSON.stringify({ inside: 'it', missing: 'none', along: 'none', is: 'it', clear: false, use: 'good', tell: '', ...says });
/** A free cut that ends at the side of the photo, and what somebody says who looks at it. */
async function asksForAnOutline(is: 'part' | 'more'): Promise<boolean> {
  const photo = blank(200, 200), pixels = blank(120, 100), paint = vi.fn(() => Promise.resolve({ patch: blank(1, 1), usd: 0.06 }));
  photo.data.fill(255); pixels.data.fill(255);
  const free = { ok: true, use: 'look', say: ['x'], thing: 'drum', left: 0, top: 50, pixels, report: { rim: { bitten: 0 }, cutOff: ['left'], unsureInside: 0, foot: null, box: { left: 0, top: 50, right: 120, bottom: 150 } } };
  const ports = { cutout: vi.fn(), cut: () => Promise.resolve(free), paint, ask: () => Promise.resolve({ usd: 0, text: looked({ is, use: 'bad', missing: 'y' }) }) } as unknown as ToolPorts;
  await cutOut({ photo, words: 'the drum', box: { left: 0, top: 40, right: 140, bottom: 160 } }, ports, new AbortController().signal);
  return paint.mock.calls.length > 0;
}

it('pays for no outline where the photo itself ends the thing, but does where something else came along to its end', async () => {
  expect([await asksForAnOutline('part'), await asksForAnOutline('more')]).toEqual([false, true]);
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
  const free = { ok: true, use: 'look', say: ['x'], thing: 'soap', left: 40, top: 50, pixels, report: { rim: { bitten: 0 }, cutOff: [], unsureInside: 0, foot: null, box: { left: 40, top: 50, right: 160, bottom: 150 } } };
  const run = (use: string) => cutOut({ photo, words: 'the soap', box: { left: 30, top: 40, right: 170, bottom: 160 } }, { cutout: vi.fn(), cut: () => Promise.resolve(free), paint, ask: ({ page }: { page: string }) => Promise.resolve({ usd: 0, text: page === FIT_PAGE ? looked({ use, missing: 'a corner' }) : JSON.stringify({ inside: 'soap', is: true, see: 'y', whole: true, only: true, solid: true }) }) } as unknown as ToolPorts, new AbortController().signal);
  const good = await run('good');
  expect([...[inside, speck, speck + 8].map((at) => good.ok && good.made.pixels.data[at]), paint.mock.calls.length]).toEqual([255, 255, 255, 0]);
  await run('bad');
  expect(paint).toHaveBeenCalled();
});

it('fills pale print close behind a hard edge, and leaves a soft edge soft', async () => {
  const photo = blank(1000, 500), pixels = blank(900, 400), at = (x: number, y: number): number => (y * 900 + x) * 4 + 3;
  photo.data.fill(255); pixels.data.fill(255);
  // Its right edge is soft over eight pixels; its print is half clear six pixels behind the hard top edge.
  for (let y = 0; y < 400; y += 1) for (let x = 892; x < 900; x += 1) pixels.data[at(x, y)] = 30 * (900 - x);
  for (let x = 300; x < 312; x += 1) pixels.data[at(x, 6)] = 150;
  const free = { ok: true, use: 'look', say: ['x'], thing: 'purse', left: 50, top: 50, pixels, report: { rim: { bitten: 0 }, cutOff: [], unsureInside: 0, foot: null, box: { left: 50, top: 50, right: 950, bottom: 450 } } };
  const got = await cutOut({ photo, words: 'the purse', box: { left: 40, top: 40, right: 960, bottom: 460 } }, { cutout: vi.fn(), cut: () => Promise.resolve(free), ask: () => Promise.resolve({ usd: 0, text: looked() }) } as unknown as ToolPorts, new AbortController().signal);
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
  const free = { ok: true, use: 'no', say: ['x'], thing: 'case', left: 300, top: 100, pixels, report: { rim: { bitten: 0 }, cutOff: [], unsureInside: 0, foot: null, box: { left: 300, top: 100, right: 700, bottom: 900 } } };
  const paint = vi.fn(({ part }: { part: { width: number; height: number } }) => { seen.push(part.height / part.width); return Promise.reject(new Error('enough')); });
  const buy = (bottom: number) => cutOut({ photo, words: 'the case', box: { left: 300, top: 100, right: 700, bottom } }, { cutout: vi.fn(), cut: () => Promise.resolve(free), paint, ask: vi.fn() } as unknown as ToolPorts, new AbortController().signal).catch(() => null);
  await buy(500); await buy(880);
  // 100 to 500 with a quarter more would end at 600; the thing goes on to 900. The second box was large enough and stays as it was.
  expect(seen[0]).toBeGreaterThan(1.4);
  expect(paint).toHaveBeenCalledTimes(2);
});

/** A blue case on a white ground that no free cut finds, an image model that clears the ground around it, and a look that answers in turn. */
function shop(looks: readonly { is?: boolean; inside?: string; whole: boolean; only: boolean }[], place = { left: 300, top: 300, right: 700, bottom: 700 }) {
  const photo = blank(1000, 1000), said = [...looks], isIn = (x: number, y: number): boolean => x >= place.left && x < place.right && y >= place.top && y < place.bottom;
  for (let p = 0; p < 1_000_000; p += 1) { const x = p % 1000, y = Math.floor(p / 1000); photo.data.set(isIn(x, y) ? [40, 60, 90 + (x * 7 + y * 3) % 40, 255] : [235, 235, 235, 255], p * 4); }
  const paint = vi.fn(({ part }: { part: { width: number; height: number; data: Uint8ClampedArray } }) => { const patch = { ...part, data: part.data.slice() }; for (let at = 0; at < patch.data.length; at += 4) if (patch.data[at]! > 140) patch.data.set([0, 255, 0, 255], at); return Promise.resolve({ patch, usd: 0.06 }); });
  const ask = vi.fn(() => Promise.resolve({ usd: 0, text: JSON.stringify({ inside: 'the body of the case', is: true, see: 'the tag is outside', solid: true, ...said.shift() }) }));
  const kept = boughtIn([]), ports = { cutout: vi.fn(), cut: () => Promise.resolve({ ok: false, say: 'nothing found' }), paint, ask, bought: kept } as unknown as ToolPorts;
  return { paint, ask, cutIt: (words: string, box = { left: 250, top: 250, right: 750, bottom: 750 }) => cutOut({ photo, words, box }, ports, new AbortController().signal) };
}

it('buys one outline of a thing: asked for in other words and another box it comes back for nothing, and what the look still says goes to the person', async () => {
  const { cutIt, paint } = shop([{ whole: false, only: true }, { whole: false, only: true }]), first = await cutIt('the pouch with its tag'), second = await cutIt('the whole zipper pouch', { left: 270, top: 240, right: 760, bottom: 740 });
  expect([first.ok, first.usd, paint.mock.calls.length]).toEqual([false, 0.06, 1]);
  expect(second).toMatchObject({ ok: true, usd: 0, doubt: expect.stringContaining('the tag is outside'), said: expect.stringContaining('not paid again'), made: { exact: true } });
  expect(second.ok && [second.made.box.left, second.made.box.right].map((x, n) => Math.abs(x - [300, 700][n]!) <= 3)).toEqual([true, true]);
});

it('gives it back also to a look that says it is not the thing, and names the thing all the same', async () => {
  const { cutIt } = shop([{ whole: false, only: true }, { is: false, inside: 'the fabric body of the pouch, without the tassel', whole: false, only: true }]);
  await cutIt('the pouch with its tag');
  expect(await cutIt('the whole zipper pouch with its tassel')).toMatchObject({ ok: true, usd: 0, doubt: expect.stringContaining('the tag is outside') });
});

it('says nothing against a bought outline that the second look finds right', async () => {
  const { cutIt } = shop([{ whole: false, only: true }, { whole: true, only: true }]);
  await cutIt('the pouch with its tag');
  const second = await cutIt('the pouch');
  expect([second.ok, second.usd, second.ok && second.doubt]).toEqual([true, 0, undefined]);
});

it('gives no bought outline out for another thing, and does not pay for that place again', async () => {
  const { cutIt, paint } = shop([{ whole: true, only: true }, { is: false, whole: true, only: true }]);
  await cutIt('the pouch');
  expect(await cutIt('the cup')).toMatchObject({ ok: false, usd: 0, say: expect.stringContaining('not bought again') });
  expect(paint).toHaveBeenCalledTimes(1);
});

it('does pay for a thing that lies elsewhere in the photo', async () => {
  const { cutIt, paint } = shop([{ whole: true, only: true }, { whole: true, only: true }]);
  await cutIt('the pouch');
  await cutIt('the cup', { left: 20, top: 20, right: 220, bottom: 220 });
  expect(paint).toHaveBeenCalledTimes(2);
});

it('refuses a free cut of another thing, also where its look calls it good, and one nobody could judge', async () => {
  const photo = blank(200, 200), pixels = blank(120, 100);
  photo.data.fill(255); pixels.data.fill(255);
  const free = { ok: true, use: 'look', say: ['x'], thing: 'drum', left: 40, top: 50, pixels, report: { rim: { bitten: 0 }, cutOff: [], unsureInside: 0, foot: null, box: { left: 40, top: 50, right: 160, bottom: 150 } } };
  const made = async (text: string): Promise<boolean> => (await cutOut({ photo, words: 'the drum', box: { left: 30, top: 40, right: 170, bottom: 160 } }, { cutout: vi.fn(), cut: () => Promise.resolve(free), ask: () => Promise.resolve({ usd: 0, text }) } as unknown as ToolPorts, new AbortController().signal)).ok;
  expect([await made(looked()), await made(looked({ is: 'other' })), await made(looked({ is: 'more', use: 'bad' })), await made('I cannot tell')]).toEqual([true, false, false, false]);
});

it('uses a cut with a gnawed edge that every look passed, and tells the person where to look', async () => {
  const photo = blank(500, 400), pixels = blank(300, 200);
  photo.data.fill(255); pixels.data.fill(255);
  for (let y = 100; y < 300; y += 1) for (let x = 100; x < 400; x += 1) photo.data.set([40, 60, 120], (y * 500 + x) * 4);
  const told = async (isGnawed: boolean) => {
    for (let p = 0; p < 300 * 200; p += 1) pixels.data[p * 4 + 3] = isGnawed && Math.floor(p / 300) > 184 + 9 * Math.sin(p % 300 / 5) ? 0 : 255;
    const free = { ok: true, use: 'yes', say: [], thing: 'card', left: 100, top: 100, pixels, report: { rim: { bitten: 0 }, cutOff: [], unsureInside: 0, foot: null, box: { left: 100, top: 100, right: 400, bottom: 300 } } };
    const got = await cutOut({ photo, words: 'the card', box: { left: 80, top: 80, right: 420, bottom: 320 } }, { cutout: vi.fn(), cut: () => Promise.resolve(free), ask: () => Promise.resolve({ usd: 0, text: looked() }) } as unknown as ToolPorts, new AbortController().signal);
    return got.ok && got.doubt;
  };
  expect([await told(true), await told(false)]).toEqual([expect.stringMatching(/ragged at the bottom/u), undefined]);
});

/** A dark block of 80 by 120 in a photo of 300 by 200, and what a look at a cut of it costs. */
function block(cutOf: (way: 'far' | 'close') => { left: number; width: number }, says: (width: number) => string, more: Record<string, unknown> = {}) {
  const photo = blank(300, 200), cutout = vi.fn();
  photo.data.fill(255);
  for (let y = 40; y < 160; y += 1) for (let x = 100; x < 180; x += 1) photo.data.set([40, 40, 50], (y * 300 + x) * 4);
  const cut = vi.fn(({ isClose }: { isClose?: boolean }) => { const { left, width } = cutOf(isClose ? 'close' : 'far'), pixels = blank(width, 120); pixels.data.fill(255); return Promise.resolve({ ok: true, use: 'look', say: ['x'], thing: 'block', left, top: 40, pixels, report: { rim: { bitten: 0 }, doubt: 0.2, cutOff: [], foot: null, box: { left, top: 40, right: left + width, bottom: 160 } } }); });
  /** The outline is drawn on the second picture; how wide the thing is tells the third: what is not magenta. */
  const ask = vi.fn(({ pictures }: { pictures: readonly { width: number; height: number; data: Uint8ClampedArray }[] }) => { const { data, height, width } = pictures[2]!, row = Math.floor(height / 2) * width; let wide = 0; for (let x = 0; x < width; x += 1) if (data[(row + x) * 4 + 1]! > 20) wide += 1; return Promise.resolve({ usd: 0.001, text: says(wide) }); });
  return { cut, ask, cutIt: (also: Record<string, unknown> = {}) => cutOut({ photo, words: 'the block', box: { left: 90, top: 30, right: 200, bottom: 170 }, wish: 'The block on white.', ...also }, { cutout, cut, ask, isSharp: () => Promise.resolve(true), ...more } as unknown as ToolPorts, new AbortController().signal) };
}

it('looks from close by, too, where the finder can, asks once about each way that differs, and takes the one without the strip of its neighbor', async () => {
  const { ask, cut, cutIt } = block((way) => ({ left: way === 'far' ? 92 : 100, width: way === 'far' ? 88 : 80 }), (wide) => looked(wide > 84 ? { use: 'small', along: 'a strip of the next block', tell: 'A strip of the next block came along' } : {})), got = await cutIt();
  expect([cut.mock.calls.length, ask.mock.calls.length, got.ok && got.made.box.left, got.ok && got.doubt]).toEqual([2, 2, 100, undefined]);
  expect((ask.mock.calls[0]![0] as unknown as { words: string }).words).toContain('The block on white.');
});

it('asks one question where both ways are alike, and hands a small fault on to the person', async () => {
  const { ask, cutIt } = block(() => ({ left: 100, width: 80 }), () => looked({ use: 'small', tell: 'A thin strip of the shelf is left at its foot.' })), got = await cutIt();
  expect([ask.mock.calls.length, got.ok && got.doubt]).toEqual([1, 'Please look close: A thin strip of the shelf is left at its foot.']);
});

it('does not count a close look that is only loose pieces: the print of a pale label', async () => {
  const { cut, ask, cutIt } = block(() => ({ left: 100, width: 80 }), () => looked()), far = await cut({}), torn = structuredClone(far.pixels);
  for (let y = 0; y < 120; y += 1) for (let x = 0; x < 80; x += 1) if (x % 20 < 8) torn.data[(y * 80 + x) * 4 + 3] = 0;
  cut.mockImplementation(({ isClose }) => Promise.resolve(isClose ? { ...far, pixels: torn } : far));
  const got = await cutIt();
  expect([ask.mock.calls.length, got.ok && got.made.pixels.data[3]]).toEqual([1, 255]);
});

it('hands a cut out before it was looked at when that is wanted, and says afterwards what it comes to', async () => {
  let say = (_: string): void => {}; const gate = new Promise<string>((done) => { say = done; }), { cut, cutIt } = block(() => ({ left: 100, width: 80 }), () => looked()), ask = vi.fn(() => gate.then((text) => ({ usd: 0.001, text }))), slow = block(() => ({ left: 100, width: 80 }), () => '', { ask });
  const got = await slow.cutIt({ isEarly: true });
  // One close look of the finder, and nobody was asked yet.
  expect([got.ok, got.usd, got.ok && got.sure instanceof Promise, slow.cut.mock.calls.map(([one]) => one.isClose)[0], cut.mock.calls.length]).toEqual([true, 0, true, true, 0]);
  say(looked({ use: 'bad', is: 'part', missing: 'its lid' }));
  expect(got.ok && await got.sure).toMatchObject({ ok: false, isRefused: true, say: expect.stringContaining('its lid') });
  const fine = await cutIt({ isEarly: true }), sure = fine.ok ? await fine.sure : null;
  expect(sure?.ok && fine.ok && sure.made.pixels === fine.made.pixels).toBe(true);
});

it('hands a cut out before its question about holes is answered, asks that once, and opens the hole afterwards', async () => {
  let say = (): void => {}; const gate = new Promise<void>((done) => { say = done; }), photo = blank(300, 200), pixels = blank(80, 120), end = new AbortController().signal, places: unknown[] = [];
  photo.data.fill(255); pixels.data.fill(255);
  const open = { ...pixels, data: pixels.data.slice() };
  for (let y = 40; y < 80; y += 1) for (let x = 20; x < 60; x += 1) open.data[(y * 80 + x) * 4 + 3] = 0;
  const cut = vi.fn(async ({ eye, isClose }: { eye: ((ask: unknown, stop: AbortSignal) => Promise<string | null>) | null; isClose?: boolean }) => (isClose ? { ok: false, say: 'nothing' } : { ok: true, use: 'look', say: [], thing: 'ring', left: 100, top: 40, pixels: await eye!({ page: 'places', words: 'here?', pictures: [] }, end) === 'open' ? open : pixels, report: { doubt: 0, rim: { bitten: 0 }, cutOff: [], unsureInside: 0, foot: null, box: { left: 100, top: 40, right: 180, bottom: 160 } } }));
  const ports = { cutout: vi.fn(), cut, isSharp: () => Promise.resolve(true), ask: async ({ page }: { page: string }) => { if (page === FIT_PAGE) return { usd: 0, text: looked() }; places.push(page); await gate; return { usd: 0.001, text: 'open' }; } } as unknown as ToolPorts;
  const got = await cutOut({ photo, words: 'the ring', box: { left: 90, top: 30, right: 200, bottom: 170 }, isEarly: true }, ports, end), hole = (60 * 80 + 40) * 4 + 3;
  expect([got.ok && got.made.pixels.data[hole], got.usd, places.length]).toEqual([255, 0, 1]);
  say();
  const sure = got.ok ? await got.sure : null;
  expect([sure?.ok && sure.made.pixels.data[hole], sure?.usd, places.length, cut.mock.calls.length]).toEqual([0, 0.001, 1, 3]);
});

it('cuts another way only where the look has something against what is seen, keeps that where the other is no better, and takes the other where it is', async () => {
  const cutOf = (way: 'far' | 'close') => ({ left: way === 'far' ? 92 : 100, width: way === 'far' ? 88 : 80 });
  const comesTo = async (says: (width: number) => string): Promise<readonly unknown[]> => { const one = block(cutOf, says), got = await one.cutIt({ isEarly: true }), sure = got.ok ? await got.sure : null; if (!got.ok || !sure?.ok) throw new Error('refused'); return [sure.made.pixels === got.made.pixels, sure.made.box.left, one.cut.mock.calls.length, one.ask.mock.calls.length]; };
  expect(await comesTo(() => looked())).toEqual([true, 100, 1, 1]);
  expect(await comesTo(() => looked({ use: 'small', tell: 'A nick.' }))).toEqual([true, 100, 2, 2]);
  expect(await comesTo((wide) => looked(wide > 84 ? {} : { use: 'bad', is: 'part', missing: 'its left side' }))).toEqual([false, 92, 2, 2]);
});

it('lets no cut through that is measured to leave a piece behind, whatever a look says of it', async () => {
  const comesTo = async (bitten: number): Promise<boolean> => { const one = block(() => ({ left: 100, width: 80 }), () => looked()), free = await one.cut({}); one.cut.mockImplementation(() => Promise.resolve({ ...free, report: { ...free.report, rim: { bitten } } })); return (await one.cutIt()).ok; };
  expect([await comesTo(0.036), await comesTo(0.12)]).toEqual([true, false]);
});

it('says that a cut is measured as good only when little speaks against it, and not of one that was found by its colors alone', async () => {
  const comesTo = async (more: Record<string, unknown>): Promise<unknown> => { const one = block(() => ({ left: 100, width: 80 }), () => looked()), free = await one.cut({}); one.cut.mockImplementation(() => Promise.resolve({ ...free, report: { ...free.report, ...more } })); const got = await one.cutIt({ isEarly: true }); return got.ok && got.isClean; };
  expect([await comesTo({ by: 'finder' }), await comesTo({ by: 'finder', doubt: 0.4 }), await comesTo({ by: 'colors' })]).toEqual([true, undefined, undefined]);
});

it('fills a hole where the look saw one, and asks about that once more', async () => {
  const photo = blank(200, 200), pixels = blank(120, 100), answers = [looked({ use: 'bad', missing: 'a hole in its label' }), looked()], ask = vi.fn(() => Promise.resolve({ usd: 0, text: answers.shift() ?? '' }));
  photo.data.fill(255); pixels.data.fill(255);
  for (let y = 40; y < 60; y += 1) for (let x = 50; x < 70; x += 1) pixels.data[(y * 120 + x) * 4 + 3] = 0;
  const free = { ok: true, use: 'look', say: ['x'], thing: 'soap', left: 40, top: 50, pixels, report: { rim: { bitten: 0 }, cutOff: [], unsureInside: 0, foot: null, box: { left: 40, top: 50, right: 160, bottom: 150 } } };
  const got = await cutOut({ photo, words: 'the soap', box: { left: 30, top: 40, right: 170, bottom: 160 } }, { cutout: vi.fn(), cut: () => Promise.resolve(free), ask } as unknown as ToolPorts, new AbortController().signal);
  expect([ask.mock.calls.length, got.ok && got.made.pixels.data[(50 * 120 + 60) * 4 + 3]]).toEqual([2, 255]);
});

it('asks the other finder only where the cut of the first one is refused, and before anything is paid', async () => {
  const photo = blank(200, 200), pixels = blank(120, 100), first = vi.fn(), other = vi.fn(), paint = vi.fn();
  photo.data.fill(255); pixels.data.fill(255);
  const made = { ok: true, use: 'yes', say: [], thing: 'drum', left: 40, top: 50, pixels, report: { rim: { bitten: 0 }, cutOff: [], unsureInside: 0, foot: null, box: { left: 40, top: 50, right: 160, bottom: 150 } } };
  const asked = async (good: unknown) => {
    const by: unknown[] = [], cut = ({ find }: { find: unknown }) => { by.push(find); return Promise.resolve(find === good ? made : { ok: false, say: 'x' }); };
    const got = await cutOut({ photo, words: 'the drum', box: { left: 30, top: 40, right: 170, bottom: 160 } }, { cutout: first, cutoutElse: other, cut, paint, ask: () => Promise.resolve({ usd: 0, text: looked() }) } as unknown as ToolPorts, new AbortController().signal);
    return [got.ok, by.length];
  };
  expect([await asked(first), await asked(other), paint.mock.calls.length]).toEqual([[true, 1], [true, 2], 0]);
});

it('takes what the other finder drew for a missing part only when it is the same thing', async () => {
  const photo = blank(300, 200), first = vi.fn(), other = vi.fn(); photo.data.fill(255);
  const jar = (left: number) => { const pixels = blank(80, 120); pixels.data.fill(255); return { ok: true, use: 'look', say: ['x'], thing: 'jar', left, top: 40, pixels, report: { rim: { bitten: 0 }, cutOff: [], unsureInside: 0, foot: null, box: { left, top: 40, right: left + 80, bottom: 160 } } }; };
  const told = async (left: number, second: string) => {
    let which = 0;
    const ask = () => Promise.resolve({ usd: 0, text: looked({ missing: 'a bite at the top', use: 'bad', is: (which += 1) === 1 ? 'it' : second }) });
    const got = await cutOut({ photo, words: 'the blue jar', box: { left: 10, top: 20, right: 290, bottom: 180 } }, { cutout: first, cutoutElse: other, cut: ({ find }: { find: unknown }) => Promise.resolve(jar(find === first ? 20 : left)), ask } as unknown as ToolPorts, new AbortController().signal);
    return got.ok ? null : (got.nearly?.wrong ?? []).filter(({ what }) => what === 'missing').length;
  };
  expect([await told(200, 'other'), await told(50, 'it')]).toEqual([0, 1]);
});

it('reads what a look says of a cut, and nothing into an answer that does not say what it is good for', () => {
  expect(readFit(looked({ use: 'small', tell: 'A nick at the top.', clear: true }))).toMatchObject({ use: 'small', is: 'it', isClear: true, tell: 'A nick at the top.' });
  // Whatever else it says: another thing will not do, and what is good has nothing to tell.
  expect([readFit(looked({ is: 'other', use: 'good' }))?.use, readFit(looked({ use: 'good', tell: 'Fine.' }))?.tell]).toEqual(['bad', '']);
  expect([readFit('{"is":"it"}'), readFit('It looks good'), readFit('{"use":"perhaps"}')]).toEqual([null, null, null]);
  expect(readFit(looked({ use: 'bad', missing: 'None.', along: 'a hand at the left' }))?.why).toBe('a hand at the left');
});

it('has a whole thing in a roomy box looked at: it is given where the look says so, and refused where the look sees a part, or where nobody looks', async () => {
  const photo = blank(320, 240), isIn = (x: number, y: number): boolean => x >= 110 && x < 200 && y >= 70 && y < 170;
  for (let p = 0; p < 320 * 240; p += 1) photo.data.set(isIn(p % 320, Math.floor(p / 320)) ? [150, 30, 40, 255] : [190, 190, 186, 255], p * 4);
  const cutout = (part: Pixels): Promise<Uint8Array> => Promise.resolve(Uint8Array.from({ length: part.width * part.height }, (_, p) => (part.data[p * 4 + 1]! < 60 ? 255 : 0)));
  const cut = (text: string) => cutOut({ photo, words: 'the box', box: { left: 0, top: 0, right: 320, bottom: 240 } }, { cutout, ask: () => Promise.resolve({ usd: 0, text }) } as unknown as ToolPorts, new AbortController().signal);
  expect(await cut(looked())).toMatchObject({ ok: true });
  expect(await cut(looked({ is: 'part', use: 'bad', missing: 'all but the print' }))).toMatchObject({ ok: false, nearly: { is: 'part' } });
  expect(await cut('I cannot say')).toMatchObject({ ok: false, nearly: { is: null, sure: 0 } });
});
