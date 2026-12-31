import { expect, it, vi } from 'vitest';

import { blank } from '@/lib/automation/askChain/picture';

import { boughtIn } from './boughtOutlines';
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

it('refuses a free cut of another thing, and one nobody could compare part by part', async () => {
  const photo = blank(200, 200), pixels = blank(120, 100);
  photo.data.fill(255); pixels.data.fill(255);
  const free = { ok: true, use: 'look', say: ['x'], thing: 'drum', left: 40, top: 50, pixels, report: { cutOff: [], unsureInside: 0, foot: null, box: { left: 40, top: 50, right: 160, bottom: 150 } } };
  const made = async (is: string, second: string): Promise<boolean> => (await cutOut({ photo, words: 'the drum', box: { left: 30, top: 40, right: 170, bottom: 160 } }, { cutout: vi.fn(), cut: () => Promise.resolve(free), ask: ({ page }: { page: string }) => Promise.resolve({ usd: 0, text: page.startsWith('You check') ? second : JSON.stringify({ inside: 'a drum', is, clear: false }) }) } as unknown as ToolPorts, new AbortController().signal)).ok;
  const yes = '{"why":"nothing","whole":"yes","only":"yes"}';
  expect([await made('it', yes), await made('other', yes), await made('larger', yes), await made('it', 'I cannot tell')]).toEqual([true, false, false, false]);
});

it('uses a cut with a gnawed edge that every look passed, and tells the person where to look', async () => {
  const photo = blank(500, 400), pixels = blank(300, 200);
  photo.data.fill(255); pixels.data.fill(255);
  for (let y = 100; y < 300; y += 1) for (let x = 100; x < 400; x += 1) photo.data.set([40, 60, 120], (y * 500 + x) * 4);
  const told = async (isGnawed: boolean) => {
    for (let p = 0; p < 300 * 200; p += 1) pixels.data[p * 4 + 3] = isGnawed && Math.floor(p / 300) > 184 + 9 * Math.sin(p % 300 / 5) ? 0 : 255;
    const free = { ok: true, use: 'yes', say: [], thing: 'card', left: 100, top: 100, pixels, report: { cutOff: [], unsureInside: 0, foot: null, box: { left: 100, top: 100, right: 400, bottom: 300 } } };
    const got = await cutOut({ photo, words: 'the card', box: { left: 80, top: 80, right: 420, bottom: 320 } }, { cutout: vi.fn(), cut: () => Promise.resolve(free), ask: ({ page }: { page: string }) => Promise.resolve({ usd: 0, text: JSON.stringify(page.startsWith('You check') ? { why: 'nothing', whole: 'yes', only: 'yes' } : { inside: 'a card', is: 'it', clear: false }) }) } as unknown as ToolPorts, new AbortController().signal);
    return got.ok && got.doubt;
  };
  expect([await told(true), await told(false)]).toEqual([expect.stringMatching(/ragged at the bottom/u), undefined]);
});

it('asks which thing it is and whether it is whole side by side, and once more only when a hole was filled in between', async () => {
  const photo = blank(200, 200);
  photo.data.fill(255);
  const looks = async (hole: number): Promise<number> => {
    const pixels = blank(120, 100), wholes = vi.fn();
    pixels.data.fill(255);
    for (let y = 40; y < 40 + hole; y += 1) for (let x = 50; x < 50 + hole; x += 1) pixels.data[(y * 120 + x) * 4 + 3] = 90;
    const free = { ok: true, use: 'look', say: ['x'], thing: 'soap', left: 40, top: 50, pixels, report: { cutOff: [], unsureInside: 0, foot: null, box: { left: 40, top: 50, right: 160, bottom: 150 } } };
    const ask = ({ page }: { page: string }) => { const isWhole = page.includes('"whole": "yes"'); if (isWhole) wholes(); return Promise.resolve({ usd: 0, text: JSON.stringify(isWhole ? { why: 'nothing', whole: 'yes', only: 'yes' } : { inside: 'a soap', is: 'it', clear: false }) }); };
    const got = await cutOut({ photo, words: 'the soap', box: { left: 30, top: 40, right: 170, bottom: 160 } }, { cutout: vi.fn(), cut: () => Promise.resolve(free), ask } as unknown as ToolPorts, new AbortController().signal);
    expect(got.ok).toBe(true);
    return wholes.mock.calls.length;
  };
  expect([await looks(0), await looks(20)]).toEqual([1, 2]);
});

it('asks the other finder only where the cut of the first one is refused, and before anything is paid', async () => {
  const photo = blank(200, 200), pixels = blank(120, 100), first = vi.fn(), other = vi.fn(), paint = vi.fn();
  photo.data.fill(255); pixels.data.fill(255);
  const made = { ok: true, use: 'yes', say: [], thing: 'drum', left: 40, top: 50, pixels, report: { cutOff: [], unsureInside: 0, foot: null, box: { left: 40, top: 50, right: 160, bottom: 150 } } };
  const asked = async (good: unknown) => {
    const by: unknown[] = [], cut = ({ find }: { find: unknown }) => { by.push(find); return Promise.resolve(find === good ? made : { ok: false, say: 'x' }); };
    const got = await cutOut({ photo, words: 'the drum', box: { left: 30, top: 40, right: 170, bottom: 160 } }, { cutout: first, cutoutElse: other, cut, paint, ask: vi.fn() } as unknown as ToolPorts, new AbortController().signal);
    return [got.ok, by.length];
  };
  expect([await asked(first), await asked(other), paint.mock.calls.length]).toEqual([[true, 1], [true, 2], 0]);
});

it('takes what the other finder drew for a missing part only when it is the same thing', async () => {
  const photo = blank(300, 200), first = vi.fn(), other = vi.fn(); photo.data.fill(255);
  const jar = (left: number) => { const pixels = blank(80, 120); pixels.data.fill(255); return { ok: true, use: 'look', say: ['x'], thing: 'jar', left, top: 40, pixels, report: { cutOff: [], unsureInside: 0, foot: null, box: { left, top: 40, right: left + 80, bottom: 160 } } }; };
  const told = async (left: number, second: string) => {
    let which = 0;
    const ask = ({ page }: { page: string }) => Promise.resolve({ usd: 0, text: page.startsWith('You check') ? '{"why":"a bite at the top","whole":"no","only":"yes"}' : JSON.stringify({ inside: 'a jar', is: (which += 1) === 1 ? 'it' : second, clear: false }) });
    const got = await cutOut({ photo, words: 'the blue jar', box: { left: 10, top: 20, right: 290, bottom: 180 } }, { cutout: first, cutoutElse: other, cut: ({ find }: { find: unknown }) => Promise.resolve(jar(find === first ? 20 : left)), ask } as unknown as ToolPorts, new AbortController().signal);
    return got.ok ? null : (got.nearly?.wrong ?? []).filter(({ what }) => what === 'missing').length;
  };
  expect([await told(200, 'other'), await told(50, 'it')]).toEqual([0, 1]);
});
