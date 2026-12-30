import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import jpeg from 'jpeg-js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { NoAnswer, type PaintAsk, type Painted, type Pixels } from '@/lib/automation/askChain/types';
import { encodeRgba8PngFastBytes } from '@/lib/export/pngWriter';
import { chainPainter, type SendPicture } from './chainPaint';

type Color = readonly [number, number, number];
type Scene = (x: number, y: number) => Color;
const W = 320, H = 256, on = new AbortController().signal;
/** A surface with grain, waves and edges that repeat nowhere. */
const wall: Scene = (x, y) => {
  const v = 125 + 26 * Math.sin(x / 11 + y / 23) + 18 * Math.sin(y / 8 - x / 31) + ((Math.floor(x / 23) * 3 + Math.floor(y / 17) * 2) % 7 < 2 ? -38 : 0);
  return [v + 12, v, v - 14];
};
const isThing = (x: number, y: number): boolean => Math.hypot((x - 170) / 34, (y - 120) / 26) < 1;
const withThing: Scene = (x, y) => (isThing(x, y) ? [30, 60, 190] : wall(x, y));

function draw(scene: Scene, width = W, height = H): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const sum = [0, 0, 0];
    for (const j of [0.25, 0.75]) for (const i of [0.25, 0.75]) scene(x + i, y + j).forEach((v, c) => { sum[c]! += v / 4; });
    data.set([...sum, 255], (y * width + x) * 4);
  }
  return { width, height, data };
}
const png = ({ data, height, width }: Pixels) => ({ bytes: encodeRgba8PngFastBytes({ width, height, data: new Uint8Array(data) }), mimeType: 'image/png' });
const jpg = ({ data, height, width }: Pixels) => ({ bytes: new Uint8Array(jpeg.encode({ data, width, height }, 92).data), mimeType: 'image/jpeg' });
const hole = Uint8Array.from({ length: W * H }, (_, p) => { const x = p % W, y = Math.floor(p / W); return x >= 124 && x < 216 && y >= 84 && y < 156 ? 1 : 0; });
const part = draw(withThing), truth = draw(wall);
const ask = (more: Partial<PaintAsk> = {}): PaintAsk => ({ part, hole, words: 'Take the blue disc away.', shape: '1:1', attempt: 1, ...more });
const raw = new TextEncoder().encode('{"steps":[]}');
const answers = (picture: Pixels, as = png) => vi.fn<SendPicture>(() => Promise.resolve({ raw, image: as(picture), usd: 0.067 }));
/** The scene as a model would give it back: `dx`, `dy` pixels of the part off, `scale` as large about the middle, `size` as many pixels. */
const moved = (scene: Scene, dx: number, dy: number, scale = 1, size = 1, tone: Color = [0, 0, 0]): Pixels =>
  draw((x, y) => { const c = scene((x / size - W / 2 - dx) / scale + W / 2, (y / size - H / 2 - dy) / scale + H / 2); return [c[0] + tone[0], c[1] + tone[1], c[2] + tone[2]]; }, W * size, H * size);

let root = '', folders = 0;
beforeAll(async () => { root = await mkdtemp(join(tmpdir(), 'chain-paint-')); });
afterAll(async () => { await rm(root, { recursive: true, force: true }); });
const newFolder = () => join(root, (folders += 1).toString(), 'journal');
const paint = (send: SendPicture, folder = newFolder()) => chainPainter({ folder, send });

/** Mean difference to the truth where the patch is whole; fails when anything lies outside of the hole. */
function offBy({ patch }: Painted, to = truth): number {
  let sum = 0, count = 0, outside = 0, partial = 0;
  for (let p = 0; p < W * H; p += 1) {
    const at = p * 4, alpha = patch.data[at + 3]!;
    if (!hole[p]) { if (patch.data[at] || patch.data[at + 1] || patch.data[at + 2] || alpha) outside += 1; continue; }
    if (alpha < 255) { partial += 1; continue; }
    for (let c = 0; c < 3; c += 1) sum += Math.abs(patch.data[at + c]! - to.data[at + c]!) / 3;
    count += 1;
  }
  expect([patch.width, patch.height, outside]).toEqual([W, H, 0]);
  // Two soft pixels inside a rim of 92 x 72.
  expect(partial).toBe(92 * 72 - 88 * 68);
  return sum / count;
}

describe('from the reply to the patch', () => {
  it.each([
    ['as large, moved', moved(wall, 5, -3), png, Math.hypot(5, 3)],
    ['larger, moved and scaled, as JPEG', moved(wall, -4, 2.5, 1.02, 2), jpg, 5.6],
  ] as const)('puts a reply back in place: %s', async (_, reply, as, shift) => {
    const painted = await paint(answers(reply, as))(ask(), on);
    const off = offBy(painted);
    console.info('put back', { off, shift: painted.shift });
    expect(painted).toMatchObject({ placed: 'known', usd: 0.067, isNew: true });
    expect(Math.abs(painted.shift - shift)).toBeLessThan(0.5);
    expect(off).toBeLessThan(2);
  });

  it('puts a tone that is off right', async () => {
    const off = offBy(await paint(answers(moved(wall, 2, 0, 1, 1, [18, 10, 14])))(ask(), on));
    console.info('tone', { left: off });
    expect(off).toBeLessThan(1.5);
  });

  it('takes the step at the rim away where a tone is too far off to be put right as a whole', async () => {
    const { patch } = await paint(answers(moved(wall, 0, 0, 1, 1, [34, 30, 22])))(ask(), on);
    let rim = 0, count = 0;
    for (let y = 88; y < 152; y += 1) for (const x of [126, 127, 212, 213]) for (let c = 0; c < 3; c += 1) { const at = (y * W + x) * 4 + c; rim += patch.data[at]! - truth.data[at]!; count += 1; }
    console.info('step at the rim', { left: rim / count, was: 86 / 3 });
    expect(Math.abs(rim / count)).toBeLessThan(86 / 9);
  });

  it('says that the place is unknown where nothing tells it, and lays the reply stretched', async () => {
    const plain: Scene = () => [200, 198, 190], disc: Scene = (x, y) => (isThing(x, y) ? [30, 60, 190] : plain(x, y)), to = draw(plain);
    const painted = await paint(answers(draw((x, y) => (Math.hypot(x - 340, y - 240) < 30 ? [90, 90, 90] : plain(x, y)), W * 2, H * 2)))(ask({ part: draw(disc) }), on);
    expect(painted).toMatchObject({ placed: 'unknown', shift: 0 });
    const at = (120 * W + 170) * 4;
    expect(Math.abs(painted.patch.data[at]! - 90)).toBeLessThan(4);
    expect(Math.abs(painted.patch.data[(90 * W + 130) * 4]! - to.data[0]!)).toBeLessThan(3);
    // Another scene altogether has points enough, and none of them fits.
    const other = await paint(answers(draw((x, y) => { const v = 128 + 90 * Math.sin(x / 5) * Math.cos(y / 6); return [v, 255 - v, v]; })))(ask(), on);
    expect(other.placed).toBe('unknown');
  });

  it.each([
    ['blank', draw(() => [255, 255, 255]), png, /blank/u],
    ['unchanged', part, png, /Nothing was done/u],
    ['unchanged, moved, as JPEG', moved(withThing, 3, 2, 1, 2), jpg, /Nothing was done/u],
    ['of another shape', draw(wall, 300, 300), png, /another shape/u],
  ] as const)('refuses a reply that is %s, and tells its cost once', async (_, reply, as, say) => {
    const send = answers(reply, as), painter = paint(send);
    const error: unknown = await painter(ask(), on).catch((one: unknown) => one);
    expect(error).toMatchObject({ message: expect.stringMatching(say) as string, usd: 0.067 });
    expect(error).not.toBeInstanceOf(NoAnswer);
    await expect(painter(ask(), on)).rejects.not.toHaveProperty('usd');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('takes a thin, faint thing gone from a large hole for a change', async () => {
    const wire: Scene = (x, y) => { const [r, g, b] = wall(x, y), less = x > 168 && x < 170 && y > 90 && y < 150 ? 30 : 0; return [r - less, g - less, b - less]; };
    expect(offBy(await paint(answers(moved(wall, 0, 0, 1, 2), jpg))(ask({ part: draw(wire) }), on))).toBeLessThan(2);
  });
});

describe('never paid twice', () => {
  // Small: these ask about the disk, not about the place.
  const part = draw(withThing, 200, 160), truth = draw(wall, 200, 160), hole = Uint8Array.from({ length: 200 * 160 }, (_, p) => (Math.hypot(p % 200 - 160, Math.floor(p / 200) - 110) < 36 ? 1 : 0));
  const ask = (more: Partial<PaintAsk> = {}): PaintAsk => ({ part, hole, words: 'Take the blue disc away.', shape: '1:1', attempt: 1, ...more });
  const recordIn = async (folder: string): Promise<string> => join(folder, (await readdir(folder)).find((name) => name.endsWith('.json'))!);

  it('sends once for two who ask at the same time, and gives it from the disk after that', async () => {
    const folder = newFolder(), send = answers(truth);
    const [a, b] = await Promise.all([paint(send, folder)(ask(), on), paint(send, folder)(ask(), on)]);
    const c = await paint(send, folder)(ask(), on);
    expect(send).toHaveBeenCalledTimes(1);
    expect([a, b, c].map(({ isNew, usd }) => [isNew, usd])).toEqual([[true, 0.067], [false, 0], [false, 0]]);
    expect(b.patch.data).toEqual(a.patch.data);
    expect(c.patch.data).toEqual(a.patch.data);
    // Other words, another hole or another attempt is another question.
    await paint(send, folder)(ask({ attempt: 2 }), on);
    await paint(send, folder)(ask({ words: 'Other words.' }), on);
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('has `asked` on disk before it sends, and the raw reply before anything is made of it', async () => {
    const folder = newFolder();
    let seen = '';
    const body = new TextEncoder().encode('the whole body, as it came');
    const send = vi.fn<SendPicture>(async ({ key }) => { seen = await readFile(join(folder, `${key}.json`), 'utf8'); return { raw: body, image: { bytes: new Uint8Array([1, 2, 3]), mimeType: 'image/png' }, usd: 0.067 }; });
    await expect(paint(send, folder)(ask(), on)).rejects.toThrow('cannot be read');
    expect(JSON.parse(seen)).toMatchObject({ state: 'asked', attempt: 1 });
    expect(JSON.parse(await readFile(await recordIn(folder), 'utf8'))).toMatchObject({ state: 'answered', usd: 0.067 });
    const files = await readdir(folder);
    expect(files).toHaveLength(2);
    expect(await readFile(join(folder, files.find((name) => name.endsWith('.reply'))!), 'utf8')).toContain('the whole body, as it came');
  });

  it.each(['whole', 'damaged'])('does not send again after a kill between asked and answered, the record %s; another attempt it does', async (record) => {
    const folder = newFolder(), gone = vi.fn<SendPicture>(() => Promise.reject(new Error('The net is gone.')));
    await expect(paint(gone, folder)(ask(), on)).rejects.toThrow(/may have reached the model.*The net is gone/u);
    if (record === 'damaged') await writeFile(await recordIn(folder), '{"state":"as');
    const send = answers(truth), again = paint(send, folder)(ask(), on);
    await expect(again).rejects.toBeInstanceOf(NoAnswer);
    await expect(again).rejects.toThrow('counts as paid');
    expect(send).not.toHaveBeenCalled();
    expect((await paint(send, folder)(ask({ attempt: 2 }), on)).isNew).toBe(true);
  });

  it('uses a reply that was on disk when it was killed, whatever the record says; a damaged reply was asked', async () => {
    const folder = newFolder(), send = answers(truth);
    await paint(send, folder)(ask(), on);
    const record = await recordIn(folder), reply = record.replace('.json', '.reply');
    for (const left of ['{"state":"asked"}', '']) {
      await writeFile(record, left);
      // Nobody was told its cost before the kill: the next is, once.
      expect(await paint(send, folder)(ask(), on)).toMatchObject({ isNew: true, usd: 0.067, placed: 'known' });
      expect(await paint(send, folder)(ask(), on)).toMatchObject({ isNew: false, usd: 0 });
      expect(JSON.parse(await readFile(record, 'utf8'))).toMatchObject({ state: 'answered', usd: 0.067 });
    }
    await writeFile(reply, (await readFile(reply)).subarray(0, 5000));
    await rm(record);
    await expect(paint(send, folder)(ask(), on)).rejects.toBeInstanceOf(NoAnswer);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('keeps a reply that comes after Stop', async () => {
    const folder = newFolder(), stop = new AbortController();
    let come = (): void => undefined, theirs: AbortSignal | undefined;
    const send = vi.fn<SendPicture>((_, signal) => { theirs = signal; return new Promise((done) => { come = () => { done({ raw, image: png(truth), usd: 0.067 }); }; }); });
    const waits = paint(send, folder)(ask(), stop.signal);
    await vi.waitFor(() => { expect(send).toHaveBeenCalled(); });
    stop.abort();
    await expect(waits).rejects.toThrow(/abort/u);
    expect(theirs?.aborted).toBe(false);
    come();
    await vi.waitFor(async () => { expect(JSON.parse(await readFile(await recordIn(folder), 'utf8'))).toMatchObject({ state: 'answered' }); });
    expect((await paint(send, folder)(ask(), on)).placed).toBe('known');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('keeps a refusal and tells its words; what surely never left may be sent again', async () => {
    const folder = newFolder(), refusal = vi.fn<SendPicture>(() => Promise.resolve({ raw: new TextEncoder().encode('{"steps":[{"content":[{"type":"text","text":"I cannot edit this."}]}]}'), image: null, usd: 0.01 }));
    for (let n = 0; n < 2; n += 1) {
      const said = paint(refusal, folder)(ask(), on);
      await expect(said).rejects.toBeInstanceOf(NoAnswer);
      await expect(said).rejects.toThrow('I cannot edit this.');
    }
    expect(refusal).toHaveBeenCalledTimes(1);
    const never = vi.fn<SendPicture>(() => Promise.reject(Object.assign(new Error('The key is refused.'), { notSent: true })));
    await expect(paint(never, folder)(ask({ attempt: 2 }), on)).rejects.toThrow('was not sent: The key is refused.');
    expect((await paint(answers(truth), folder)(ask({ attempt: 2 }), on)).isNew).toBe(true);
  });

  it('asks nothing for a part that is too large', async () => {
    const send = answers(truth), large = { width: 2100, height: 2, data: new Uint8ClampedArray(2100 * 8) };
    await expect(paint(send)(ask({ part: large, hole: new Uint8Array(4200).fill(1) }), on)).rejects.toThrow('2048');
    expect(send).not.toHaveBeenCalled();
  });
});

describe('Stop', () => {
  const wait = (ms: number): Promise<void> => new Promise((done) => { setTimeout(done, ms); });
  it('sends nothing after it, leaves no trace, and the same question can be asked again', async () => {
    const folder = newFolder(), stop = new AbortController(), send = answers(truth), first = paint(send, folder)(ask(), stop.signal);
    stop.abort();
    await expect(first).rejects.toThrow(/abort/iu);
    await wait(200);
    expect([send.mock.calls.length, (await readdir(folder).catch(() => [])).filter((name) => !name.endsWith('.tmp'))]).toEqual([0, []]);
    expect((await paint(send, folder)(ask(), on)).usd).toBe(0.067);
  });
  it('sends when only one of two who ask has stopped', async () => {
    const folder = newFolder(), stop = new AbortController(), send = answers(truth), painter = paint(send, folder), first = painter(ask(), stop.signal), second = painter(ask(), on);
    stop.abort();
    await expect(first).rejects.toThrow(/abort/iu);
    expect([(await second).usd, send.mock.calls.length]).toEqual([0.067, 1]);
  });
  it('does not lose what was paid when it comes after the sending: who asks next is told the price, once', async () => {
    const folder = newFolder(), stop = new AbortController(), send = vi.fn<SendPicture>(async () => { stop.abort(); await wait(20); return { raw, image: png(truth), usd: 0.067 }; });
    await expect(paint(send, folder)(ask(), stop.signal)).rejects.toThrow(/abort/iu);
    await wait(300);
    const next = await paint(send, folder)(ask(), on), last = await paint(send, folder)(ask(), on);
    expect([send.mock.calls.length, next.usd, last.usd]).toEqual([1, 0.067, 0]);
  });
});

describe('a hole that was drawn too small', () => {
  const half = hole.map((is, p) => (is && p % W < 170 ? 1 : 0)), rest = (p: number): boolean => { const x = p % W, y = Math.floor(p / W); return x >= 176 && isThing(x + 0.5, y + 0.5) && Math.hypot((x - 170) / 34, (y - 120) / 26) < 0.9; };
  const clear = ({ patch }: Painted, where: (p: number) => boolean): number => { let sum = 0, all = 0; for (let p = 0; p < W * H; p += 1) if (where(p)) { all += 1; if (patch.data[p * 4 + 3]! < 255) sum += 1; } return sum / all; };
  it('takes the rest of the thing with it, and never what is kept', async () => {
    const send = answers(truth), got = await paint(send)(ask({ hole: half }), on), keep = Uint8Array.from(half, (_, p) => (rest(p) ? 1 : 0)), held = await paint(send)(ask({ hole: half, keep }), on);
    expect(clear(got, rest)).toBe(0);
    expect(held.patch.data.some((value, at) => (at & 3) === 3 && value > 0 && keep[at >> 2] === 1)).toBe(false);
    // Far from the thing nothing changes, although the whole reply is another file.
    expect(clear(got, (p) => p % W < 100 || p % W > 240)).toBe(1);
  });
  it('takes a crumb beside the outline that the model took away, and nothing that it put there', async () => {
    const crumb = (x: number, y: number): boolean => Math.hypot(x - 235, y - 120) < 4, isIn = (p: number): boolean => crumb(p % W + 0.5, Math.floor(p / W) + 0.5);
    const gone = await paint(answers(truth))(ask({ part: draw((x, y) => (crumb(x, y) ? [250, 245, 230] : withThing(x, y))) }), on), added = await paint(answers(draw((x, y) => (crumb(x, y) ? [250, 245, 230] : wall(x, y)))))(ask(), on);
    expect([clear(gone, isIn), clear(added, isIn)]).toEqual([0, 1]);
  });
  it('stays with the hole when the model drew another picture', async () => {
    const other: Scene = (x, y) => (x > 60 ? [60, 160, 70] : wall(x, y)), got = await paint(answers(draw(other)))(ask({ hole: half }), on).catch(() => null);
    expect(got === null || clear(got, (p) => !half[p]) === 1).toBe(true);
  });
});

it('takes the light of a lamp with the lamp, past the hole and without a line where the hole ends', async () => {
  // A smooth wall with a glow from the lamp on it; the wall has its grain further off.
  const bare: Scene = (x, y) => (x < 70 || y > 215 ? wall(x, y) : [170, 166, 160]), lit: Scene = (x, y) => { const glow = 34 * Math.exp(-((x - 205) ** 2 + (y - 120) ** 2) / 2 / 30 ** 2); return isThing(x, y) ? [30, 60, 190] : x < 70 || y > 215 ? wall(x, y) : [170 + glow, 166 + glow * 0.7, 160 + glow * 0.3]; };
  const from = draw(lit), { patch } = await paint(answers(draw(bare)))(ask({ part: from }), on), red = (x: number, y: number): number => { const at = (y * W + x) * 4, a = patch.data[at + 3]! / 255; return patch.data[at]! * a + from.data[at]! * (1 - a); };
  expect(Math.abs(red(213, 120) - red(218, 120))).toBeLessThan(5);
  expect(Math.abs(from.data[(120 * W + 213) * 4]! - 170)).toBeGreaterThan(20);
  const past = hole.reduce((sum, is, p) => sum + (!is && patch.data[p * 4 + 3]! > 0 ? 1 : 0), 0);
  // As much as the conductor takes, and never far from there.
  expect(past).toBeLessThanOrEqual(hole.reduce((sum, is) => sum + is, 0) * 2);
  expect(patch.data[(30 * W + 20) * 4 + 3]).toBe(0);
});

describe('a photo that was sent whole', () => {
  const whole = (more: Partial<PaintAsk> = {}): PaintAsk => ask({ hole: new Uint8Array(W * H).fill(1), whole: true, ...more });
  it('takes what the model really changed for the hole, wherever that is, also when it lies a little off', async () => {
    for (const [reply, off] of [[truth, 0], [moved(wall, 2, -1), 3]] as const) {
      const { patch, placed } = await paint(answers(reply), newFolder())(whole(), on), at = (x: number, y: number): number => patch.data[(y * W + x) * 4 + 3]!;
      expect([placed, at(170, 120), at(20, 20), at(300, 230)]).toEqual(['known', 255, 0, 0]);
      expect(Math.abs(patch.data[(120 * W + 170) * 4]! - truth.data[(120 * W + 170) * 4]!)).toBeLessThan(24 + off);
    }
  });
  it('says when it is another picture, and when nothing was done', async () => {
    const other = await paint(answers(draw((x, y) => [20 + x % 60, 200 - y % 90, 240])), newFolder())(whole(), on);
    expect([other.placed, other.patch.data[3]]).toEqual(['other', 255]);
    await expect(paint(answers(part), newFolder())(whole(), on)).rejects.toThrow('Nothing was done');
  });
  it('is given as the model drew it, in its own size, from the same paid reply', async () => {
    const large = moved(wall, 0, 0, 1, 2), send = answers(large), folder = newFolder();
    await paint(send, folder)(whole(), on);
    const { patch, usd } = await paint(send, folder)(whole({ asDrawn: true }), on);
    expect([patch.width, patch.height, usd, send.mock.calls.length]).toEqual([W * 2, H * 2, 0, 1]);
    expect(patch.data).toEqual(large.data);
  });
  it('is another question with another photo beside it, and sends that photo', async () => {
    const send = answers(truth), folder = newFolder(), small = draw(wall, 40, 30);
    await paint(send, folder)(whole({ others: [small] }), on);
    await paint(send, folder)(whole(), on);
    await paint(send, folder)(whole({ others: [small] }), on);
    expect(send.mock.calls.map(([one]) => one.others.length)).toEqual([1, 0]);
  });
});
