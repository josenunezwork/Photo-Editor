/** cg.print_on, free_room, shading_of with apply_shading, and sticker, called by cells in the locked Python on the app's sample photos at half their size. Needs the desk's Python, as pyDesk.test.ts does. */
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SEEING } from '@/lib/automation/programBox/pixelKit/pixelSeeing';

import type { DeskTools } from '../pydesk/deskToolsPort';
import { canTestDesk } from '../pydesk/lockedPython';
import { openPyDesk, type CellResult, type PyDesk } from '../pydesk/pyDesk';
import { PRINTING_TOOLS } from './pyDeskPrinting';

const SAMPLES = resolve(import.meta.dirname, '../../../src/ui/hub/samples');
const no = (): Promise<never> => Promise.reject(new Error('Not asked here.'));
const tools: DeskTools = { name: 'the kit', find: no, cutout: no, more: PRINTING_TOOLS, close: () => undefined };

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

  it('prints as wide as it was asked for, with its middle where it was asked for, and says when it had to go elsewhere', async () => {
    const said = await facts<{ wide: number; x: number; y: number; ok: boolean; moved: boolean; why: string }>(`
made = cg.print_on(mug, blue, six, size=120, at=(280, 420), ground='stays')
ys, xs = np.nonzero(off(made, mug) > 8)
moved = cg.print_on(bag, sand, cloth, on='cloth', size=110, at=(280, 235), ground='stays')
say(wide=xs.max() + 1 - xs.min(), x=(xs.max() + xs.min()) / 2, y=(ys.max() + ys.min()) / 2, ok=made.ok, moved=moved.ok, why=moved.why)`);
    expect(Math.abs(said.wide - 120)).toBeLessThan(6);
    expect(Math.hypot(said.x - 280, said.y - 420)).toBeLessThan(8);
    expect([said.ok, said.moved]).toEqual([true, false]);
    expect(said.why).toMatch(/The middle of the print at .* stands \d+ pixels too far right/u);
  });

  it('refuses a print that would not look right, says why, and prints it all the same when told so', async () => {
    const zip = "cg.print_on(bag, sand, [(250, 280), (400, 285), (410, 420), (255, 415)], on='cloth', size=140, at=(325, 312), ground='stays'";
    const calls: readonly (readonly [string, string])[] = [
      [`${zip})`, 'Something else lies where it was laid'], ["cg.print_on(bag, patch((44, 54, 84)), cloth, on='cloth', ground='stays')", 'nearly the color of what it lies on'],
      ['cg.print_on(mug, blue, (20, 20, 130, 130))', 'The edges of that face are not where face says'], ['cg.print_on(mug, blue, six, at=(20, 20))', 'lies beside that face'], ['cg.print_on(mug, blue, six, size=500)', 'only about 293 pixels wide'],
      ["cg.print_on(mug, blue, six, on='flat')", 'on is "flat" or "cloth" with four corners'], ['cg.print_on(mug, blue, six[:5])', 'face must be four points'], ['cg.print_on(mug, blue * 0, six)', 'mark is empty'], ["cg.print_on(mug, blue, six, size='huge')", 'size, where it is none of'],
    ];
    for (const [code, wrong] of calls) { const { why } = await run(code); expect(why).toContain(wrong); expect(why).toContain('anyway=True prints it all the same'); }
    expect((await run(`print(${zip}, anyway=True).shape)`)).printed).toContain('(512, 768, 4)');
  });

  it('leaves what lies over the place in front of the print', async () => {
    const said = await facts<{ over: number; beside: number }>(`
hand = np.zeros(mug.shape[:2], np.float32); hand[430:470, 250:400] = 1
made = cg.print_on(mug, blue, six, in_front=hand, ground='stays')
say(over=off(made, mug)[hand == 1].max(), beside=off(made, mug)[402:425, 280:340].min())`);
    expect(said.over).toBe(0);
    expect(said.beside).toBeGreaterThan(20);
  });

  it('finds free room that never touches what is kept, the calmest first, as the kit has it', async () => {
    const said = await facts<{ rooms: { box: number[]; busy: number; why: string }[]; kept: number; spread: number[]; size: number[]; none: string }>(`
rooms = cg.free_room(beach, keep=dog, size=(300, 90))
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

  it('takes a cut-out wherever it takes a mask, and answers out of the store the second time', async () => {
    const code = "cut = cg.cutout(bowl, mask=thing); cg.print_on(mug, blue, six, in_front=cg.cutout(mug, mask=(off(mug, mug[:1, :1]) > 60).astype(np.float32)), anyway=True); cg.shading_of(bowl, cut); cg.sticker(cut); cg.free_room(bowl, keep=[cut, (0, 0, 60, 60)], size=(80, 40)); cg.apply_shading('teal', cg.shading_of(bowl, cut), bowl, cut)";
    expect((await run(code)).why).toBeNull();
    expect((await run(code)).calls.map(({ isKept, tool }) => [tool, isKept])).toEqual(['print_on', 'shading_of', 'sticker', 'shading_of'].map((tool) => [tool, true]));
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
