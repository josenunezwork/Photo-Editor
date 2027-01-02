/** cg.print_on, free_room, shading_of with apply_shading, and sticker, called by cells in the locked Python on the app's sample photos at half their size. Needs the desk's Python, as pyDesk.test.ts does. */
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SEEING } from '@/lib/automation/programBox/pixelKit/pixelSeeing';

import type { DeskTools } from '../pydesk/deskToolsPort';
import { canTestDesk } from '../pydesk/lockedPython';
import { openPyDesk, type CellResult, type PyDesk } from '../pydesk/pyDesk';
import { thisMac } from './fineEdge/edgeHost';
import { edgeTool } from './pyDeskEdge';
import { clearTool } from './pyDeskFill';
import { PRINTING_TOOLS } from './pyDeskPrinting';

const SAMPLES = resolve(import.meta.dirname, '../../../src/ui/hub/samples');
const no = (): Promise<never> => Promise.reject(new Error('Not asked here.'));
const tools: DeskTools = { name: 'the kit', find: no, cutout: no, more: { ...PRINTING_TOOLS, clear: clearTool({ isHere: () => false, draw: no }), edge: edgeTool({ ...thisMac, lacks: () => 'networks' }) }, close: () => undefined };

/** `six`: the body of the mug without its handle. `beach` stands on its head, so that its calm sky is not what is looked at first; `dog`: a box around the dog, who is no ground. `thing`: the bowl, by its color. */
const BEGIN = `
import json
def half(name): return cv2.resize(cg.open(f'sample-{name}.jpg'), None, fx=0.5, fy=0.5, interpolation=cv2.INTER_AREA)
def light(img): return cv2.cvtColor(img[..., :3].astype(np.float32) / 255, cv2.COLOR_RGB2LAB)[..., 0]
def off(one, other): return np.abs(one.astype(int) - other).max(-1)
def say(**facts): print(json.dumps(facts, default=float))
mug, bag, beach, bowl = half('product-mug'), half('product-backpack'), half('photo-dog'), half('product-bowl')
six = [(161, 281), (315, 300), (467, 281), (452, 582), (320, 631), (172, 582)]
cloth = [(270, 165), (425, 165), (430, 245), (265, 245)]
def patch(color): return np.full((160, 200, 4), (*color, 255), np.uint8)
blue, sand = patch((30, 90, 140)), patch((235, 225, 200))
dog = np.zeros(beach.shape[:2]); dog[185:560, 560:945] = 1
beach, dog = beach[::-1].copy(), dog[::-1].copy()
thing = cv2.morphologyEx((bowl[..., 0].astype(int) - bowl[..., 2] > 30).astype(np.uint8), cv2.MORPH_CLOSE, np.ones((25, 25))).astype(np.float32)
`;

describe.runIf(canTestDesk())('what makes things look right', () => {
  let at = '', desk: PyDesk;
  const run = async (code: string): Promise<CellResult> => desk.run(code);
  const facts = async <T extends Record<string, unknown>>(code: string): Promise<T> => { const { printed, why } = await run(code); expect(why).toBeNull(); return JSON.parse(printed.trim().split('\n').at(-1)!) as T; };
  beforeAll(async () => {
    at = realpathSync(mkdtempSync(join(tmpdir(), 'py-printing-')));
    desk = await openPyDesk({ folder: at, tools, photos: ['product-mug', 'product-backpack', 'photo-dog', 'product-bowl'].map((name) => join(SAMPLES, `sample-${name}.jpg`)) });
    expect((await run(BEGIN)).why).toBeNull();
  });
  afterAll(async () => { await desk.close(); rmSync(at, { recursive: true, force: true }); });

  it('prints on a round body and on cloth: inside the face, in the light that lies there, and nothing else changes', async () => {
    // The mark has one color, so whatever is light or dark in the print is the light of the thing: it must go with the photo under it.
    const said = await facts<Record<'mug' | 'bag', { ok: boolean; inside: number; outside: number; follows: number }>>(`
def told(img, made, corners):
    face, changed = cv2.fillPoly(np.zeros(img.shape[:2], np.uint8), [np.int32(corners)], 1) > 0, off(made, img) > 0
    core = cv2.erode((off(made, img) > 8).astype(np.uint8), np.ones((5, 5))) > 0
    return dict(ok=made.ok, inside=int(core.sum()), outside=int((changed & ~face).sum()), follows=np.corrcoef(light(img)[core], light(made)[core])[0, 1])
say(mug=told(mug, cg.print_on(mug, blue, six, ground='stays'), six), bag=told(bag, cg.print_on(bag, sand, cloth, on='cloth', ground='stays'), cloth))`);
    for (const { follows, inside, ok, outside } of Object.values(said)) { expect([ok, outside]).toEqual([true, 0]); expect(inside).toBeGreaterThan(1000); expect(follows).toBeGreaterThan(0.95); }
  });

  it('prints no mirror picture by the order of the corners, says that it turned them, and prints one that was asked for', async () => {
    const said = await facts<{ same: boolean[]; ok: boolean[]; why: string[]; mirrored: number[] }>(`
half = blue.copy(); half[:, 100:, :3] = (240, 240, 240)
right = cg.print_on(bag, half, cloth, on='cloth', ground='stays'); other = cg.print_on(bag, half, [cloth[n] for n in (0, 3, 2, 1)], on='cloth', ground='stays')
round_, turned = cg.print_on(mug, half, six, ground='stays'), cg.print_on(mug, half, [six[n] for n in (2, 1, 0, 5, 4, 3)], ground='stays')
mirror = cg.print_on(mug, half[:, ::-1], six, ground='stays')
def sides(one): on = off(one, mug) > 8; xs = np.flatnonzero(on.any(0)); middle = (xs.min() + xs.max()) // 2; return float(light(one)[:, :middle][on[:, :middle]].mean() - light(one)[:, middle:][on[:, middle:]].mean())
say(same=[bool((right == other).all()), bool((round_ == turned).all())], ok=[right.ok, other.ok, turned.ok], why=[right.why, other.why, turned.why], mirrored=[sides(round_), sides(mirror)])`);
    expect([said.same, said.ok]).toEqual([[true, true], [true, true, true]]);
    expect(said.why.map((one) => one.includes('mirror picture'))).toEqual([false, true, true]);
    expect(said.mirrored[0]).toBeLessThan(-10);
    expect(said.mirrored[1]).toBeGreaterThan(10);
  });

  it('prints on a place without edges of its own when that is meant', async () => {
    const said = await facts<{ at: number[]; ok: boolean }>(`
made = cg.print_on(mug, blue, (40, 20, 300, 200), size=100, at=(150, 110), ground='stays', anyway=True)
ys, xs = np.nonzero(off(made, mug) > 8); say(at=[(xs.min() + xs.max()) / 2, (ys.min() + ys.max()) / 2, xs.max() + 1 - xs.min()], ok=made.ok)`);
    expect(said.ok).toBe(true);
    [150, 110, 100].forEach((one, n) => { expect(Math.abs(said.at[n]! - one)).toBeLessThan(4); });
  });

  it('prints as wide as it was asked for, with its middle where it was asked for, and says when it had to go elsewhere', async () => {
    const { printed, steps } = await run(`
made = cg.print_on(mug, blue, six, size=120, at=(280, 420), ground='stays')
ys, xs = np.nonzero(off(made, mug) > 8)
moved = cg.print_on(bag, sand, cloth, on='cloth', size=110, at=(280, 235), ground='stays')
say(wide=xs.max() + 1 - xs.min(), x=(xs.max() + xs.min()) / 2, y=(ys.max() + ys.min()) / 2, ok=made.ok, moved=moved.ok, why=moved.why)`), said = JSON.parse(printed.trim().split('\n').at(-1)!) as { wide: number; x: number; y: number; ok: boolean; moved: boolean; why: string };
    expect(Math.abs(said.wide - 120)).toBeLessThan(6);
    expect(Math.hypot(said.x - 280, said.y - 420)).toBeLessThan(8);
    expect([said.ok, said.moved]).toEqual([true, false]);
    expect(said.why).toMatch(/The middle of the print at .* stands \d+ pixels too far right/u);
    // The desk keeps it, as of every tool that looks at its own work.
    expect(steps.map(({ certain, check, tool }) => [tool, check, certain])).toEqual([['print_on', 'print_place', true]]);
  });

  it('prints in the place of an old print as large as that was, and says what nobody asked for', async () => {
    const said = await facts<{ old: number[]; at: number[]; ok: boolean; why: string; again: string; plain: string }>(`
gone = cv2.putText(np.zeros(mug.shape[:2], np.uint8), 'GOOD', (210, 440), cv2.FONT_HERSHEY_DUPLEX, 2.6, 1, 9)
word = mug.copy(); word[gone > 0] = (40, 70, 90, 255)
free = cg.clear(word, cv2.dilate(gone, np.ones((5, 5), np.uint8)), shadow=False)
x, y, w, h = cv2.boundingRect(gone)
made = cg.print_on(free, blue, gone, ground='stays')
ys, xs = np.nonzero(off(made, free) > 8)
say(old=[x + w / 2, y + h / 2, h], at=[(xs.min() + xs.max()) / 2, (ys.min() + ys.max()) / 2, ys.max() + 1 - ys.min()], ok=made.ok, why=made.why, again=cg.print_on(free, blue, six, at=(300, 430), ground='stays').why, plain=cg.print_on(mug, blue, six, ground='stays').why)`);
    said.old.forEach((one, n) => { expect(Math.abs(said.at[n]! - one)).toBeLessThan(6); });
    expect(said.why).toMatch(/In the place of the old print: \d+ pixels wide/u);
    expect(said.again).toMatch(/No size was given, so it is "medium": .*names its middle.*The old print that was cleared there was \d+ pixels wide/u);
    expect(said.plain).toMatch(/^No size was given, so it is "medium": \d+ pixels wide, its middle at \(\d+, \d+\)\.$/u);
  });

  it('says of a print that will not look right why, and that is right when it is meant so', async () => {
    const { printed, steps, why } = await run(`
over = dict(face=[(250, 220), (400, 225), (410, 420), (255, 415)], on='cloth', size=110, at=(325, 312), ground='stays')
dark = dict(mark=patch((44, 54, 84)), face=cloth, on='cloth', ground='stays')
zip, meant, faint = cg.print_on(bag, sand, **over), cg.print_on(bag, sand, **over, anyway=True), cg.print_on(bag, **dark)
cg.print_on(bag, **dark, anyway=True)
say(ok=[zip.ok, meant.ok, faint.ok], why=[zip.why, meant.why, faint.why], same=bool((zip == meant).all()))`);
    expect(why).toBeNull();
    expect(JSON.parse(printed.trim().split('\n').at(-1)!)).toEqual({ ok: [false, true, false], why: [expect.stringContaining('Something else lies where it was laid'), expect.stringContaining('115 pixels wide, its middle at (325, 312). at names its middle, not its corner.'), expect.stringContaining('nearly the color of what it lies on')], same: true });
    // Each reason is a step that the desk keeps: two for the zip, and for the faint one the kit's and that of the check. Of the faint one that was wanted so the check is not certain.
    expect(steps.map(({ certain, check, tool }) => [tool, check, certain])).toEqual([['print_on', 'way', true], ['print_on', 'way', true], ['print_on', 'way', true], ['print_on', 'print_place', true], ['print_on', 'print_place', false]]);
  });

  it('refuses a face that is not there, and answers a wrong call with the few lines of help', async () => {
    const calls: readonly (readonly [string, string])[] = [
      ['cg.print_on(mug, blue, (20, 20, 130, 130))', 'The edges of that face are not where face says'], ['cg.print_on(mug, blue, six, at=(20, 20))', 'lies beside that face'], ['cg.print_on(mug, blue, six, size=500)', 'only about 293 pixels wide'],
      ["cg.print_on(mug, blue, six, on='flat')", 'on is "flat" or "cloth" with four corners'], ['cg.print_on(mug, blue, six[:5])', 'face must be four points'], ['cg.print_on(mug, blue * 0, six)', 'mark is empty'], ['cg.print_on(mug, blue * 0, np.ones(mug.shape[:2], np.uint8))', 'mark is empty'], ['cg.print_on(mug, blue, np.zeros(mug.shape[:2], np.uint8))', 'face is an empty mask'], ["cg.print_on(mug, blue, six, size='huge')", 'size, where it is none of'],
    ];
    for (const [code, wrong] of calls) { const { why } = await run(code); expect(why).toContain(wrong); expect(why).toContain('anyway=True says that it is meant so'); }
  });

  it('leaves what lies over the place in front of the print', async () => {
    const said = await facts<{ over: number; beside: number; why: string[] }>(`
strap = mug.copy(); strap[430:470, 250:400, :3] = (170, 60, 40)
hand = np.zeros(mug.shape[:2], np.float32); hand[430:470, 250:400] = 1
bare, made = (cg.print_on(strap, blue, six, in_front=one, ground='stays') for one in (None, hand))
say(over=off(made, strap)[hand == 1].max(), beside=off(made, strap)[402:425, 280:340].min(), why=[bare.why, made.why])`);
    expect(said.over).toBe(0);
    expect(said.beside).toBeGreaterThan(20);
    expect(said.why).toEqual([expect.stringContaining('Something else lies where it was laid'), expect.stringContaining('No size was given, so it is "medium":')]);
  });

  it('finds free room that never touches what is kept, the calmest first, as the kit has it', async () => {
    const said = await facts<{ rooms: { box: number[]; busy: number; why: string }[]; kept: number; spread: number[]; size: number[]; none: string }>(`
# As much air as the kit leaves.
rooms = cg.free_room(beach, keep=dog, size=(300, 90), margin=int(min(beach.shape[:2]) * 0.03 + 0.5))
beach.tofile('beach.bin')
def part(img, box): return img[box[1]:box[3], box[0]:box[2]]
try: cg.free_room(beach, keep=dog, size=(900, 500))
except cg.NothingFound as error: none = str(error)
say(rooms=[vars(one) for one in rooms], kept=max(part(dog, one.box).max() for one in rooms), spread=[light(part(beach, one.box)).std() for one in (rooms[0], rooms[-1])], size=beach.shape[1::-1], none=none)`);
    const [width, height] = said.size as [number, number], data = new Uint8ClampedArray(readFileSync(join(at, 'work/beach.bin')));
    expect(said.rooms.length).toBeGreaterThan(3);
    expect(said.kept).toBe(0);
    for (const { box: [x0, y0, x1, y1], why } of said.rooms) { expect([x1! - x0!, y1! - y0!]).toEqual([300, 90]); expect(why).toMatch(/^At the .*\.$/u); }
    // By the measure of the tool, and by how far the light of the photo goes apart there.
    expect(said.rooms[0]!.busy).toBeLessThan(said.rooms.at(-1)!.busy / 2);
    expect(said.spread[0]).toBeLessThan(said.spread[1]! / 2);
    const { bottom, left, right, top } = SEEING.calmest({ width, height, left: 0, top: 0, data }, { width: 300, height: 90 }, { keep: [560, height - 560, 945, height - 185] });
    expect(said.rooms[0]!.box).toEqual([left, top, right, bottom]);
    expect(said.none).toMatch(/No place of 900 by 500 pixels.* One of \d+ by \d+ would be\./u);
  });

  it('keeps the light of a surface on a flat color, and lays it back without touching anything beside the mask', async () => {
    const said = await facts<Record<'follows' | 'spread' | 'usual' | 'print' | 'outside', number>>(`
inner = cv2.erode(thing, np.ones((9, 9))) == 1
shade = cg.shading_of(bowl, thing)
flat, made = cg.apply_shading('#2f6fb0', shade), cg.apply_shading('#2f6fb0', shade, bowl, thing)
say(follows=np.corrcoef(light(bowl)[inner], light(flat)[inner])[0, 1], spread=light(flat)[inner].std() / light(bowl)[inner].std(), usual=np.median(shade[inner]), print=np.abs(shade[thing == 0] - 1).max(), outside=off(made, bowl)[thing == 0].max())`);
    expect(said.follows).toBeGreaterThan(0.95);
    expect(said.spread).toBeGreaterThan(0.6);
    expect(Math.abs(said.usual - 1)).toBeLessThan(0.05);
    expect([said.print, said.outside]).toEqual([0, 0]);
  });

  it('draws no line on a light cloth where the light is just the usual one, and leaves the ground as it is', async () => {
    const said = await facts<{ jump: number; ground: number; share: number }>(`
shade, on = cg.shading_of(bowl, thing), thing == 1
laid = np.where(on[..., None], np.uint8([233, 223, 200, 255]), bowl); made = cg.apply_shading(laid, shade)
usual, near = on & (np.abs(shade - 1) < 0.001), on & (np.abs(shade - 1) > 0.005) & (np.abs(shade - 1) < 0.012)
say(jump=abs(made[usual, 0].mean() - made[near, 0].mean()), ground=off(made, laid)[thing == 0].max(), share=usual.sum() / on.sum())`);
    expect(said.share).toBeGreaterThan(0.002);
    expect(said.jump).toBeLessThan(2);
    expect(said.ground).toBe(0);
  });

  it('puts an even rim around a thing', async () => {
    const said = await facts<{ grown: number[]; rim: number[]; kept: number }>(`
disc = np.zeros((200, 240, 4), np.uint8); cv2.circle(disc, (120, 100), 60, (200, 40, 30, 255), -1, cv2.LINE_AA)
made = cg.sticker(disc, rim=12)
ys, xs = np.nonzero(made[..., 3] > 127); middle = ys.min() + 72, xs.min() + 72
say(grown=[ys.max() + 1 - ys.min(), xs.max() + 1 - xs.min()], rim=made[middle[0], xs.min() + 6].tolist(), kept=off(made[middle[0] - 40:middle[0] + 40, middle[1] - 40:middle[1] + 40], disc[60:140, 80:160]).max())`);
    for (const side of said.grown) expect(Math.abs(side - 145)).toBeLessThanOrEqual(2);
    expect(said.rim).toEqual([255, 255, 255, 255]);
    expect(said.kept).toBe(0);
  });

  it('says as a doubt where a mask lies beside the thing, and where a cut-out made by hand still has its old ground', async () => {
    const { printed, steps, why } = await run(`
moved, wide = np.roll(thing, 14, 1), cv2.dilate(thing.astype(np.uint8), np.ones((9, 9), np.uint8))
by_hand = bowl.copy(); by_hand[..., 3] = wide * 255
cloth, made = cg.apply_shading('teal', cg.shading_of(bowl, moved), bowl, moved), cg.sticker(by_hand)
x, y, w, h = cv2.boundingRect(wide)
say(ok=[cloth.ok, made.ok], why=[cloth.why, made.why], box=[x, y, x + w, y + h])`);
    expect(why).toBeNull();
    const said = JSON.parse(printed.trim().split('\n').at(-1)!) as { box: [number, number, number, number]; ok: boolean[]; why: string[] };
    expect([said.ok, said.why]).toEqual([[false, false], [expect.stringMatching(/rim at/u), expect.stringMatching(/color of the old ground/u)]]);
    expect([...new Set(steps.map(({ certain, check, tool }) => `${tool} ${check} ${certain}`))]).toEqual(['apply_shading rim false', 'sticker pasted true']);
    // In the pixels of the cut-out, not of the smaller sticker, and in whole cells of the check.
    const places = steps.filter(({ tool }) => tool === 'sticker').map(({ at }) => at!), around = [0, 1, 2, 3].map((side) => (side < 2 ? Math.min : Math.max)(...places.map((one) => one[side]!)));
    for (const [side, value] of around.entries()) expect(Math.abs(value - said.box[side]!)).toBeLessThan(20);
  });

  it('takes a cut-out wherever it takes a mask, and gives the same', async () => {
    const said = await facts<{ same: boolean[]; ok: boolean[] }>(`
cut = cg.cutout(bowl, mask=thing)
def same(work): return bool((np.asarray(work(cut)) == np.asarray(work(cut.mask))).all())
def cloth(m): return cg.apply_shading('teal', cg.shading_of(bowl, m), bowl, m)
def rooms(m): return [one.box for one in cg.free_room(bowl, keep=[m, (0, 0, 60, 60)], size=(80, 40))]
say(same=[same(cloth), same(rooms), same(lambda m: cg.print_on(mug, blue, six, in_front=m, anyway=True))], ok=[cloth(cut).ok, cg.sticker(cut).ok])`);
    expect(said).toEqual({ same: [true, true, true], ok: [true, true] });
  });

  it('answers out of the store the second time', async () => {
    const code = 'cg.print_on(mug, blue, six, size=90); cg.shading_of(bowl, thing); cg.sticker(cg.cutout(bowl, mask=thing), rim=5)';
    await run(code);
    expect((await run(code)).calls.map(({ isKept, tool }) => [tool, isKept])).toEqual(['print_on', 'shading_of', 'edge', 'sticker'].map((tool) => [tool, true]));
  });

  it('answers a wrong call with the few lines of help of that function', async () => {
    const calls: readonly (readonly [string, string, string])[] = [
      ['cg.free_room(beach, size=(0, 20))', 'does not fit into a picture', 'cg.text_size tells it of words'], ["cg.free_room(beach, keep='dog', size=(20, 20))", 'keep must be', 'corners=True'],
      ['cg.shading_of(bowl, thing * 0)', 'mask is empty', 'Outside the mask it is 1'], ["cg.apply_shading('red', bowl)", 'shading must be what cg.shading_of gave', 'a new cloth has the old folds'], ["cg.apply_shading('red', np.ones((9, 9)), bowl)", 'go together', 'a new cloth has the old folds'],
      ['cg.sticker(thing)', 'only a mask', 'one closed line'],
    ];
    for (const [code, wrong, help] of calls) { const { why } = await run(code); expect(why).toContain(wrong); expect(why).toContain(help); }
  });
});
