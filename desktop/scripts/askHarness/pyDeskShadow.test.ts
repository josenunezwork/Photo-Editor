/** cg.shadow with the tool behind it, called by cells in the locked Python on two of the app's sample photos made smaller. Needs the desk's Python, as pyDesk.test.ts does. */
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { DeskTools } from '../pydesk/deskToolsPort';
import { canTestDesk } from '../pydesk/lockedPython';
import { openPyDesk, type CellResult, type PyDesk } from '../pydesk/pyDesk';
import { thisMac } from './fineEdge/edgeHost';
import { edgeTool } from './pyDeskEdge';
import { shadowTool } from './pyDeskShadow';

const SAMPLES = resolve(import.meta.dirname, '../../../src/ui/hub/samples');
const no = (): Promise<never> => Promise.reject(new Error('Not asked here.'));
const tools: DeskTools = { name: 'the shadow alone', find: no, cutout: no, more: { shadow: shadowTool, edge: edgeTool({ ...thisMac, lacks: () => 'networks' }) }, close: () => undefined };

/** The bowl is lit from the right and the lamp from the left; the shoe floats above its shadow. `sides`: how much darker the ground got on the left and on the right of a thing's place. `rows_below`: how many rows under its foot it is darkest. */
const BEGIN = `
import json
def small(name): return cv2.resize(cg.open(name), None, fx=0.25, fy=0.25, interpolation=cv2.INTER_AREA)
def thing_of(img):
    tones = cv2.cvtColor(img[..., :3].astype(np.float32) / 255, cv2.COLOR_RGB2LAB)[..., 1:]
    off = np.linalg.norm(tones - np.median(tones[:20].reshape(-1, 2), 0), axis=2) > 14
    many, parts, stats, _ = cv2.connectedComponentsWithStats(off.astype(np.uint8))
    lines, _ = cv2.findContours((parts == 1 + stats[1:, 4].argmax()).astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    return cv2.GaussianBlur(cv2.drawContours(np.zeros(img.shape[:2], np.uint8), lines, -1, 1, -1).astype(np.float32), (3, 3), 0)
from cg.asked import made as asked_made
def say(**facts): print(json.dumps(facts, default=float))
def page(high=400, wide=640): return np.full((high, wide, 4), (240, 230, 214, 255), np.uint8)
def off(one, other): return np.abs(np.asarray(one).astype(int) - np.asarray(other))[..., :3].max(-1)
def sides(ground, made, place):
    dark = np.asarray(ground)[..., 1].astype(int) - np.asarray(made)[..., 1]
    return [float(np.maximum(part, 0).sum()) for part in (dark[:, max(0, place[0] - 120):place[0]], dark[:, place[2]:place[2] + 120])]
def flipped(img): return np.asarray(img)[:, ::-1].copy()
def rows_below(ground, made, place, foot):
    dark = np.asarray(ground)[..., 1].astype(int) - np.asarray(made)[..., 1]
    return int(np.maximum(dark[foot + 1:foot + 60, place[0]:place[2]], 0).sum(1).argmax())
bowl, lamp, shoe = (small(f'sample-product-{name}.jpg') for name in ('bowl', 'lamp', 'shoe'))
thing, other, runner = (cg.cutout(img, mask=thing_of(img)) for img in (bowl, lamp, shoe))
`;

describe.runIf(canTestDesk())('cg.shadow', () => {
  let at = '', desk: PyDesk;
  const run = async (code: string): Promise<CellResult> => desk.run(code);
  const facts = async <T extends Record<string, unknown>>(code: string): Promise<T> => { const { printed, why } = await run(code); expect(why).toBeNull(); return JSON.parse(printed.trim().split('\n').at(-1)!) as T; };
  beforeAll(async () => {
    at = realpathSync(mkdtempSync(join(tmpdir(), 'py-shadow-')));
    desk = await openPyDesk({ folder: at, tools, photos: ['bowl', 'lamp', 'shoe'].map((name) => join(SAMPLES, `sample-product-${name}.jpg`)) });
    const { shares } = await facts<{ shares: number[] }>(`${BEGIN}\nsay(shares=[one.mask.mean() for one in (thing, other, runner)])`);
    for (const share of shares) { expect(share).toBeGreaterThan(0.1); expect(share).toBeLessThan(0.4); }
  });
  afterAll(async () => { await desk.close(); rmSync(at, { recursive: true, force: true }); });

  it('takes a cut-out of another size than the page it is to stand on, and where that could mean two things says the call that works', async () => {
    const said = await facts<{ same: number; why: string[] }>(`
ground, why = page(500, 700), []
for call in (lambda: cg.shadow(bowl, cg.lay(thing, np.zeros((500, 700, 4), np.uint8), at=(200, 150)), ground=ground, at=(200, 150)), lambda: cg.shadow(page(300, 300), thing, ground=ground, at=(200, 150)), lambda: cg.shadow(bowl, thing, at=(200, 150))):
    try: call()
    except cg.WrongCall as error: why.append(str(error))
say(same=off(cg.shadow(ground, thing, ground=ground, at=(200, 150), scale=0.8), cg.shadow(thing, ground=ground, at=(200, 150), scale=0.8)).max(), why=why)`);
    expect(said.same).toBe(0);
    expect(said.why).toEqual([expect.stringContaining('cg.shadow(small, ground=ground)'), expect.stringContaining('cg.shadow(cut, ground=ground, at=(x, y), scale=0.5)'), expect.stringContaining('layer = cg.shadow(img, mask=cut)')]);
  });

  it('stands a thing on a new ground where cg.lay lays it, with a shadow that falls away from the light in its photo', async () => {
    const said = await facts<{ of: number[]; mirrored: number[]; thing: number; why: string[]; ok: boolean[]; shape: number[] }>(`
wide, high = thing.box[2] - thing.box[0], thing.box[3] - thing.box[1]
def set_down(img, cut):
    ground = page(); made = cg.shadow(img, cut, ground=ground, at=(200, 150), scale=0.8)
    alone = cg.lay(cut, ground, at=(200, 150), scale=0.8); solid = cg.lay(cut, np.zeros_like(ground), at=(200, 150), scale=0.8)[..., 3] == 255
    return made, sides(ground, made, (200, 150, 200 + round(wide * 0.8), 0)), off(made, alone)[solid].max()
made, of, one = set_down(bowl, thing); turned, mirrored, two = set_down(bowl[:, ::-1].copy(), cg.cutout(bowl[:, ::-1].copy(), mask=thing.mask[:, ::-1]))
say(of=of, mirrored=mirrored, thing=max(one, two), why=[made.why, turned.why], ok=[made.ok, turned.ok], shape=made.shape)`);
    expect(said.of[0]).toBeGreaterThan(said.of[1]! * 1.5);
    expect(said.mirrored[1]).toBeGreaterThan(said.mirrored[0]! * 1.5);
    expect(said.why).toEqual([expect.stringContaining('from the right'), expect.stringContaining('from the left')]);
    expect(said).toMatchObject({ ok: [true, true], shape: [400, 640, 4] });
    expect(said.thing).toBeLessThan(2);
  });

  it('is darkest where the foot touches and gets lighter with every step from there: no bar that stands off the foot', async () => {
    const said = await facts<Record<'contact' | 'floor', number[]>>(`
solid = thing.mask > 0.5; foot = int(np.flatnonzero(solid.any(1)).max())
steps = cv2.distanceTransform((~solid).astype(np.uint8), cv2.DIST_L2, 5)
def below(kind):
    dark = np.asarray(cg.shadow(bowl, thing, kind))[..., 3].astype(float)
    return [dark[foot - 6:][(steps[foot - 6:] > far - 1) & (steps[foot - 6:] <= far)].mean() for far in (1, 3, 6, 12, 24)]
say(contact=below('contact'), floor=below('floor'))`);
    for (const dark of [said.contact, said.floor]) { expect(dark).toEqual([...dark].sort((a, b) => b - a)); expect(dark[0]).toBeGreaterThan(40); expect(dark.at(-1)).toBeLessThan(dark[0]! / 4); }
  });

  it('follows what is asked: to a side, softer, weaker', async () => {
    const said = await facts<Record<'left' | 'right' | 'usual' | 'softer' | 'weaker', number>>(`
free = cg.lay(thing, np.zeros((600, 1000, 4), np.uint8), at=(380, 250)); far = cv2.dilate(np.asarray(free)[..., 3], np.ones((25, 25), np.uint8)) == 0
def alpha(**how): return np.asarray(cg.shadow(free, kind='floor', **how))[..., 3].astype(float)
def middle(dark): return (dark.sum(0) * np.arange(dark.shape[1])).sum() / dark.sum()
def steepest(dark): return np.abs(dark[:, 8:] - dark[:, :-8])[far[:, 8:] & far[:, :-8]].max()
say(left=middle(alpha(to_right=-1.5)), right=middle(alpha(to_right=1.5)), usual=steepest(alpha(to_right=-1)), softer=steepest(alpha(to_right=-1, softer=3)), weaker=alpha(strength=0.3).sum() / alpha().sum())`);
    expect(said.right - said.left).toBeGreaterThan(20);
    expect(said.softer).toBeLessThan(said.usual);
    expect(said.weaker).toBeLessThan(0.7);
  });

  it('lays a thing in the colors that it has now, whether its photo or its cut-out was recolored since', async () => {
    const said = await facts<Record<'photo' | 'cut' | 'plain', number>>(`
blue = bowl[..., [2, 1, 0, 3]].copy(); inner = cv2.erode(thing.mask, np.ones((9, 9))) == 1; own = np.asarray(thing)[..., [2, 1, 0, 3]].copy(); white = page(*bowl.shape[:2])
say(photo=off(cg.shadow(blue, thing, ground=white), blue)[inner].max(), cut=off(cg.shadow(bowl, own, ground=white), blue)[inner].max(), plain=off(cg.shadow(bowl, thing, ground=white), bowl)[inner].max())`);
    expect(said).toEqual({ photo: 0, cut: 0, plain: 0 });
  });

  it('takes a cut-out alone: as cut, cropped to its box, or already laid on a clear page', async () => {
    const said = await facts<{ dark: number[][]; layer: number[]; ok: boolean[] }>(`
x0, y0, x1, y1 = thing.box; place = (200, 0, 200 + x1 - x0, 0)
ways = [cg.shadow(thing, ground=page(), at=(200, 150)), cg.shadow(np.asarray(thing)[y0:y1, x0:x1], page(), at=(200, 150))]
layer = cg.shadow(cg.lay(thing, page() * 0, at=(200, 150)))
say(dark=[sides(page(), one, place) for one in ways], layer=[layer[..., 3][:, 80:200].sum(), layer[..., 3][:, place[2]:place[2] + 120].sum(), layer[..., :3].max()], ok=[one.ok for one in ways])`);
    expect(said.ok).toEqual([true, true]);
    for (const [left, right] of [...said.dark, said.layer]) { expect(right).toBeGreaterThan(0); expect(left).toBeGreaterThan(right! * 1.3); }
    expect(said.layer[2]).toBe(0);
  });

  it('gives a cut-out its shadow however it was cropped, and none to a thing that its photo really cuts off', async () => {
    const said = await facts<{ dark: number[]; why: string[]; cutOff: [boolean, string] }>(`
x0, y0, x1, y1 = thing.box; whole = np.array(thing); parts = {'to its box': np.s_[y0:y1, x0:x1], 'room above': np.s_[y0 - 9:y1, x0:x1], 'room at the sides': np.s_[y0:y1, x0 - 9:x1 + 9], 'room everywhere but below': np.s_[y0 - 9:y1, x0 - 9:x1 + 9]}
made = [cg.shadow(whole[part].copy(), ground=page(500, 700), at=(200, 150)) for part in parts.values()]
half = bowl[:y1 - 40].copy(); cut = cg.cutout(half, mask=thing.mask[:y1 - 40]); below = cg.shadow(np.array(cut), ground=page(500, 700), at=(200, 150))
say(dark=[off(one, page(500, 700))[150 + y1 - y0 + 3:].max() for one in made], why=[one.why for one in made], cutOff=(below.ok, below.why))`);
    for (const dark of said.dark) expect(dark).toBeGreaterThan(10);
    for (const why of said.why) expect(why).not.toContain('ends at the foot');
    expect(said.cutOff).toEqual([false, expect.stringContaining('ends at the foot')]);
  });

  it('checks a cut-out that was made by hand and comes alone', async () => {
    const said = await facts<{ ok: boolean[]; why: string }>(`
mask = cv2.dilate(thing.mask, np.ones((15, 15))); by_hand = np.dstack([bowl[..., :3], np.rint(mask * 255).astype(np.uint8)])
bad, good = cg.shadow(by_hand, ground=page(500, 700), at=(200, 150)), cg.shadow(np.array(thing), ground=page(500, 700), at=(200, 150)); say(ok=[bad.ok, good.ok], why=bad.why)`);
    expect(said.ok).toEqual([false, true]);
    expect(said.why).toContain('edge of the photo');
  });

  it('has nothing against a good cut-out that lies on a clear page of its own, and is told where a mask runs off the edge in a photo', async () => {
    const said = await facts<{ ok: boolean[]; why: string[]; moved: number }>(`
x0, y0, x1, y1 = thing.box; square = np.zeros((500, 500, 4), np.uint8); square[150:150 + y1 - y0, 130:130 + x1 - x0] = np.asarray(thing)[y0:y1, x0:x1]
good = cg.shadow(square, square[..., 3] / 255, ground='#aebca4', at=(0, 0), softer=3)
bad = cg.shadow(bowl, cv2.dilate(thing.mask, np.ones((15, 15))), ground='#aebca4')
say(ok=[good.ok, bad.ok], why=[good.why, bad.why], moved=off(good, square)[square[..., 3] == 255].max())`);
    expect(said.why).toEqual([expect.not.stringContaining('edge of the photo'), expect.stringContaining('edge of the photo')]);
    expect(said.ok).toEqual([true, false]);
    expect(said.moved).toBeLessThan(2);
  });

  it('throws a shadow on a wall that goes by the thing, however large its photo is, and away from the light', async () => {
    const said = await facts<{ sum: number[]; dark: number[] }>(`
x0, y0, x1, y1 = thing.box; tight, far = np.s_[y0 - 9:y1 + 9, x0 - 9:x1 + 9], cv2.copyMakeBorder(bowl, 300, 300, 300, 300, cv2.BORDER_REPLICATE)
inside, outside = cg.shadow(np.asarray(thing)[tight], kind='wall', ground=page(600, 900), at=(300, 200)), cg.shadow(far, cv2.copyMakeBorder(thing.mask, 300, 300, 300, 300, cv2.BORDER_CONSTANT), 'wall', page(600, 900), at=(300, 200))
say(sum=[float(off(one, page(600, 900)).sum()) for one in (inside, outside)], dark=sides(page(600, 900), outside, (300, 200, 300 + x1 - x0, 0)))`);
    expect(Math.abs(said.sum[0]! / said.sum[1]! - 1)).toBeLessThan(0.03);
    expect(said.dark[0]).toBeGreaterThan(said.dark[1]! * 1.3);
  });

  it('needs no more than the cut-out, which remembers its photo', async () => {
    const said = await facts<{ ok: boolean[]; why: string[]; same: number; contact: number }>(`
alone, turned = cg.shadow(thing, ground=page(), at=(200, 100)), cg.shadow(flipped(thing), ground=page(), at=(200, 100))
say(ok=[alone.ok, turned.ok], why=[alone.why, turned.why], same=off(alone, cg.shadow(bowl, thing, ground=page(), at=(200, 100))).max(), contact=cg.shadow(thing, kind='contact')[..., 3].max())`);
    // Under the clear pixels of a cut-out lies the thing's own color, and that is no old ground on its rim.
    expect(said.ok).toEqual([true, true]);
    expect(said.why).toEqual([expect.stringMatching(/from the right, as the shadow in the photo/u), expect.stringMatching(/from the left, as the thing itself/u)]);
    expect(said.same).toBe(0);
    expect(said.contact).toBeGreaterThan(40);
  });

  it('gives each of several things on one clear page a shadow from its own foot, all to one side, in one call', async () => {
    const said = await facts<{ ok: boolean[]; why: string; dark: number[][]; below: number[] }>(`
clear = page(600, 900) * 0; own = flipped(thing); places = [(90, 40, other.box), (480, 380, (bowl.shape[1] - thing.box[2], thing.box[1], bowl.shape[1] - thing.box[0], thing.box[3]))]
both = cg.lay(own, cg.lay(other, clear, at=places[0][:2]), at=places[1][:2]); made = cg.shadow(both, ground=page(600, 900))
spots = [(x, y, x + box[2] - box[0], y + box[3] - box[1]) for x, y, box in places]
split = cg.shadow(cg.lay(thing, cg.lay(other, clear, at=places[0][:2]), at=places[1][:2]), ground=page(600, 900))
say(ok=[made.ok, split.ok], why=split.why, dark=[sides(page(600, 900), made, one) for one in spots], below=[rows_below(page(600, 900), made, one, one[3] - 1) for one in spots])`);
    expect(said.below).toEqual([expect.closeTo(0, -1), expect.closeTo(0, -1)]);
    for (const [left, right] of said.dark) expect(right).toBeGreaterThan(left! * 1.3);
    expect(said.ok).toEqual([true, false]);
    expect(said.why).toMatch(/one of them from the other side/u);
  });

  it('lets a thing float that floats in its photo, but only alone and without a kind: else its shadow begins at its foot', async () => {
    const said = await facts<{ gaps: number[]; ok: boolean[]; why: string }>(`
high, wide = runner.box[3] - runner.box[1], runner.box[2] - runner.box[0]; ground = page(500, 900)
def gap(before, at, **how):
    made = cg.shadow(shoe, runner, ground=before, at=at, **how)
    return rows_below(before, made, (at[0], 0, at[0] + wide, 0), at[1] + high - 1), made
alone, floats = gap(ground, (420, 300)); asked, _ = gap(ground, (420, 300), kind='floor'); beside, stands = gap(cg.shadow(lamp, other, ground=ground, at=(80, 120)), (420, 300))
mixed = cg.shadow(lamp, other, ground=floats, at=(80, 120))
say(gaps=[alone, asked, beside], ok=[floats.ok, stands.ok, mixed.ok], why=mixed.why)`);
    expect(said.gaps[0]).toBeGreaterThan(8);
    expect(Math.max(...said.gaps.slice(1))).toBeLessThan(4);
    expect(said.ok).toEqual([true, true, false]);
    expect(said.why).toMatch(/Two kinds of shadow/u);
  });

  it('says that two things on one ground are lit from two sides, and lets both shadows fall to one', async () => {
    const { printed, steps, why } = await run(`
first = cg.shadow(lamp, other, ground=page(500, 900), at=(80, 120)); x = 460
second = cg.shadow(bowl, thing, ground=first, at=(x, 300)); mirrored = cg.shadow(bowl[:, ::-1].copy(), cg.cutout(bowl[:, ::-1].copy(), mask=thing.mask[:, ::-1]), ground=first, at=(x, 300))
place = (x, 0, x + thing.box[2] - thing.box[0], 0)
say(ok=[first.ok, second.ok, mirrored.ok], why=second.why, dark=[sides(first, one, place) for one in (second, mirrored)])`);
    expect(why).toBeNull();
    const said = JSON.parse(printed.trim().split('\n').at(-1)!) as { ok: boolean[]; why: string; dark: number[][] };
    expect(said.ok).toEqual([true, false, true]);
    expect(said.why).toMatch(/from the right.*from the left.*Mirror one/u);
    for (const [left, right] of said.dark) expect(right).toBeGreaterThan(left! * 1.3);
    expect(steps.map(({ certain, check, tool }) => [tool, check, certain])).toEqual([['shadow', 'light', true]]);
  });

  it('knows from where the light comes on a ground it made whatever a program did with the picture since, and so no two shadows fall apart untold', async () => {
    const said = await facts<{ names: string[]; right: boolean[]; ok: boolean[] }>(`
from PIL import Image, ImageDraw
def worded(img): made = Image.fromarray(np.asarray(img)); ImageDraw.Draw(made).text((300, 20), 'Two', fill=(0, 0, 0, 255)); return np.array(made)
def drawn_on(img): img[10:20, 300:400, :3] = 0; return img
def saved(img): cg.save(img, 'between.png'); return cg.open('between.png')
ways = {'as it came': lambda img: img, 'copied': lambda img: img.copy(), 'an array': np.array, 'a third thing laid on it': lambda img: cg.lay(runner, img, at=(360, 10), scale=0.3), 'words on it': worded, 'drawn on': drawn_on,
        'saved and opened': saved, 'made lighter': lambda img: np.dstack([np.clip(img[..., :3] * 1.03 + 4, 0, 255).astype(np.uint8), img[..., 3]]), 'made warmer': lambda img: np.clip(img * (0.97, 0.9, 0.75, 1), 0, 255).astype(np.uint8)}
wide, right, ok = thing.box[2] - thing.box[0], [], []
for way in ways.values():
    ground = way(cg.shadow(lamp, other, ground=page(500, 1000), at=(120, 90))); made = cg.shadow(bowl, thing, ground=ground, at=(600, 290)); dark = sides(ground, made, (600, 290, 600 + wide, 0)); right.append(dark[1] > dark[0] * 1.5); ok.append(made.ok)
say(names=list(ways), right=right, ok=ok)`);
    expect(Object.fromEntries(said.names.map((name, n) => [name, [said.right[n], said.ok[n]]]))).toEqual(Object.fromEntries(said.names.map((name) => [name, [true, false]])));
  });

  it('does not speak of a shadow that is not there, where only the thing lies on a ground as it lay on another', async () => {
    const said = await facts<{ why: string[]; ok: boolean[] }>(`
first = cg.shadow(other, kind='contact', ground=page(500, 900), at=(80, 120)); alone = cg.lay(other, page(500, 900), at=(80, 120)); dim = np.full((500, 900, 4), (90, 92, 98, 255), np.uint8); faint = cg.shadow(other, kind='contact', ground=dim, at=(80, 120))
made = [cg.shadow(runner, kind='floor', ground=ground, at=(480, 200)) for ground in (first, np.array(first), alone, np.array(faint))]; say(why=[one.why for one in made], ok=[one.ok for one in made])`);
    expect(said.why.map((why) => why.includes('Two kinds of shadow'))).toEqual([true, true, false, true]);
    expect(said.ok[2]).toBe(true);
  });

  it('says it where two shadows that are taken as layers fall to two sides, for they may go into one file', async () => {
    const said = await facts<{ why: string[] }>(`made = [cg.shadow(thing, kind='contact'), cg.shadow(thing), cg.shadow(other), cg.shadow(other), cg.shadow(thing, to_right=0.8), cg.shadow(thing, kind='contact')]; say(why=[one.why for one in made])`);
    expect(said.why.map((why) => why.includes('The layer taken before this one'))).toEqual([false, false, true, false, false, false]);
    expect(said.why[2]).toContain('falls to the left, this one to the right');
  });

  it('says it where the light of the ground is not known, and nothing of it on an empty one', async () => {
    const said = await facts<{ why: string[]; ok: boolean[] }>(`
strange = page(500, 1000); strange[300:440, 120:300, :3] = (60, 90, 120); cv2.ellipse(strange, (330, 436), (90, 14), 0, 0, 360, (150, 140, 130, 255), -1); lighter = np.linspace(200, 250, 1000).astype(np.uint8)[None, :, None] * np.ones((500, 1, 3), np.uint8)
made = [cg.shadow(thing, ground=ground, at=(600, 290), **how) for ground, how in ((strange, {}), (strange, dict(kind='contact')), (page(500, 1000), {}), (lighter, {}))]
say(why=[one.why for one in made], ok=[one.ok for one in made])`);
    expect(said.why.map((why) => why.includes('light of the ground itself is not known'))).toEqual([true, false, false, false]);
    expect(said.ok).toEqual([true, true, true, true]);
  });

  it('is not certain of two lights where only the look of a thing tells its own, for that may have two colors', async () => {
    const { steps, why } = await run('cg.shadow(thing, ground=cg.shadow(flipped(thing), ground=page(500, 900), at=(80, 120)), at=(480, 200)); cg.shadow(np.asarray(thing).copy(), ground=cg.shadow(other, ground=page(500, 900), at=(80, 120)), at=(460, 300))');
    expect(why).toBeNull();
    expect(steps.map(({ certain, check }) => [check, certain])).toEqual([['light', false], ['light', false]]);
  });

  it('gives the very shadow of the photo when asked, and says it where there is none', async () => {
    const { printed, why } = await run(`
flat = np.full((200, 200, 4), 255, np.uint8); flat[60:140, 60:140, :3] = (200, 30, 30); spot = np.zeros((200, 200)); spot[60:140, 60:140] = 1
try: cg.shadow(flat, spot, 'own')
except cg.NothingFound as error: print('none:', error)
print(cg.shadow(bowl, thing, 'own')[..., 3].max() > 10, cg.shadow(flat, spot).ok)`);
    expect(why).toBeNull();
    expect(printed).toMatch(/^none: No shadow of it/u);
    expect(printed.trim().split('\n').at(-1)).toBe('True True');
  });

  it('ends no program where the photo cuts the thing off at its foot: it lays it without a shadow, which is right at the lower edge', async () => {
    const said = await facts<{ ok: boolean[]; why: string[]; now: number[]; dark: number }>(`
half = np.full((200, 200, 4), 255, np.uint8); half[60:, 60:140, :3] = (200, 30, 30); low = np.zeros((200, 200)); low[60:, 60:140] = 1
inside, at_edge = cg.shadow(half, low, ground=page(), at=(100, 100)), cg.shadow(half, low, ground=page(), at=(100, 260))
say(ok=[inside.ok, at_edge.ok], why=[inside.why, at_edge.why], now=inside[150, 140].tolist(), dark=off(inside, page())[:, :90].max())`);
    expect(said).toMatchObject({ ok: [false, true], now: [200, 30, 30, 255], dark: 0 });
    expect(said.why).toEqual([expect.stringMatching(/ends at the foot.*lower edge/u), '']);
  });

  it('lets a shadow die out before its picture ends, as a layer and on any ground, so that no line is seen where it lies on a larger page', async () => {
    const said = await facts<{ last: number[]; steps: number[]; inside: number[]; low: number; apart: number; kept: boolean }>(`
wide, high = thing.box[2] - thing.box[0], thing.box[3] - thing.box[1]; clear = np.zeros((400, 640, 4), np.uint8); white = np.full_like(clear, 255); laid = cg.lay(thing, clear, at=(600 - wide, 150))
layers = [np.asarray(one)[..., 3].astype(float) for one in (cg.shadow(thing, kind='floor', to_right=2), cg.shadow(bowl, thing, 'floor', to_right=2), cg.shadow(laid, kind='floor', to_right=0.8), cg.shadow(thing, kind='floor', to_right=-2)[:, ::-1])]
one = cg.shadow(laid, kind='floor', ground=white, to_right=0.8); pictures = [255 - np.asarray(one)[..., 1].astype(float) for one in (one, cg.shadow(thing, kind='floor', ground='white', to_right=2), cg.shadow(thing, kind='floor', ground=white, at=(600 - wide, 150), to_right=2))]
apart = np.abs(layers[2] - pictures[0])[np.asarray(laid)[..., 3] == 0].max(); low = np.asarray(cg.shadow(cg.lay(thing, clear, at=(200, 394 - high)), kind='floor'))[-1, :, 3].max()
yy, xx = np.mgrid[:60, :200]; spot = np.clip(0.5 - np.hypot((xx - 100) / 190, (yy - 30) / 55), 0, 1).astype(np.float32); kept = np.array_equal(cg.shadows._inside(spot, 10, 20, (60, 0, 160, 50), (80, 210))[0], spot)
say(last=[one[:, -1].max() for one in layers + pictures], steps=[np.abs(np.diff(one[:, -24:], axis=1)).max() for one in layers + pictures], inside=[one[:, -60].max() for one in layers], low=low, apart=apart, kept=kept)`);
    for (const last of said.last) expect(last).toBeLessThan(2);
    for (const step of said.steps) expect(step).toBeLessThan(4);
    for (const inside of said.inside) expect(inside).toBeGreaterThan(8);
    expect(said.low).toBeLessThan(3);
    expect(said.apart).toBeLessThan(3);
    // One that ends by itself, and be it just at the border, stays as it is.
    expect(said.kept).toBe(true);
  });

  it('keeps the dark line under every foot, also under a wheel that ends higher and stands close to the border', async () => {
    const { free, near } = await facts<{ free: number; near: number }>(`
yy, xx = np.mgrid[:120, :200]; car = (yy >= 20) & (yy < 62) | (np.hypot(xx - 30, yy - 90) < 30) | (np.hypot(xx - 168, yy - 65) < 28)
def under_rear(wide):
    drawn = np.zeros((300, wide, 4), np.uint8); drawn[100:220, 30:230][car] = (150, 40, 30, 255)
    return np.asarray(cg.shadow(drawn, kind='floor', to_right=0.8))[193, 190:206, 3].max()
say(near=under_rear(240), free=under_rear(900))`);
    expect(near).toBeGreaterThan(40);
    expect(near).toBeGreaterThan(free * 0.9);
  });

  it('takes the thing as its photo shows it now, also painted in place, half clear or made smaller', async () => {
    const said = await facts<Record<string, [number, boolean]>>(`
def small_of(img): return cv2.resize(np.array(img), None, fx=0.5, fy=0.5, interpolation=cv2.INTER_AREA)
def far(img, cut, want): made = cg.shadow(img, cut, ground=page(600, 900), at=(200, 150)); return [int(off(made, cg.lay(want, page(600, 900), at=(200, 150)))[np.asarray(cg.lay(want, page(600, 900) * 0, at=(200, 150)))[..., 3] == 255].max()), made.ok]
own = bowl.copy(); cut = cg.cutout(own, mask=thing.mask); cv2.circle(own, tuple(int(one) for one in np.add(thing.box[:2], thing.box[2:]) // 2), 30, (10, 200, 10, 255), -1)
cap = thing.mask * np.where(np.arange(bowl.shape[0])[:, None] < thing.box[1] + 20, 1, 0.7).astype(np.float32); glass = cg.cutout(bowl, mask=cap); tinted = bowl.copy(); tinted[(cap > 0) & (cap < 1), :3] = (30, 60, 160)
tinted = asked_made(tinted, True, '', 'recolor', bowl); spotted = bowl.copy(); spotted[thing.box[3] - 30:thing.box[3] - 24, 100:106, :3] = 200; spotted = asked_made(spotted, True, '', 'clear', bowl, np.abs(spotted.astype(int) - bowl).max(-1) > 0)
word = np.array(thing); cv2.putText(word, 'NEW', (thing.box[0] + 30, sum(thing.box[1::2]) // 2), cv2.FONT_HERSHEY_SIMPLEX, 0.8, (250, 250, 250, 255), 3); word[..., 3] = np.asarray(thing)[..., 3]
say(written=[far(small_of(bowl), small_of(word), small_of(word))[0], True], inPlace=far(own, cut, cg.cutout(own, mask=thing.mask)), halfClear=far(tinted, glass, cg.cutout(tinted, mask=cap)), halfClearOk=[off(cg.shadow(tinted, glass, ground=page(600, 900), at=(200, 150)), cg.shadow(cg.cutout(tinted, mask=cap), ground=page(600, 900), at=(200, 150))).max(), True], spotCleared=far(spotted, thing, cg.cutout(spotted, mask=thing.mask)), twice=far(np.asarray(thing), thing, thing), smaller=far(small_of(bowl), small_of(thing), small_of(thing)))`);
    for (const [name, [away, ok]] of Object.entries(said)) expect([name, away <= 4, ok]).toEqual([name, true, true]);
  });

  it('knows which of photo and cut-out was changed also when both were made smaller, and doubts where both were', async () => {
    expect(await facts<Record<string, unknown[]>>(`
import contextlib, io
from PIL import Image
from cg import changes as files
yy, xx = np.mgrid[0:200, 0:200]; on = (xx - 100) ** 2 + (yy - 100) ** 2 < 2500; rng = np.random.default_rng(1)
photo = np.dstack([rng.integers(225, 240, (200, 200, 3)), np.full((200, 200), 255)]).astype(np.uint8); photo[on, :3] = (np.dstack([190 - yy // 2, 40 + xx // 4, 40 + yy // 4]) + (xx // 12 % 2 * 40)[..., None])[on]; files.remember_file(photo)
cut = cg.cutout(photo, mask=cv2.GaussianBlur(on.astype(np.float32), (5, 5), 0))
def word(img, tone): img = np.array(img); img[98:104, 90:110, :3] = tone; return img
def told(img, cut, to):
    img, cut = to(np.array(img)), to(np.array(cut)); x, y, wide, high = cv2.boundingRect((cut[..., 3] > 127).astype(np.uint8)); page = np.full((240, 240, 4), (190, 200, 180, 255), np.uint8)
    with contextlib.redirect_stdout(io.StringIO()): out = cg.shadow(img, cut, ground=page, at=(60, 60))
    return [name for name, one in (('cut', cut), ('img', img)) if (out[60 + high // 2, 60 + wide // 2, :3] == one[y + high // 2, x + wide // 2, :3]).all()] + [out.ok]
ways = dict(area=lambda a: cv2.resize(a, None, fx=0.5, fy=0.5, interpolation=cv2.INTER_AREA), linear=lambda a: cv2.resize(a, (130, 130)), lanczos=lambda a: np.asarray(Image.fromarray(a).resize((90, 90), Image.Resampling.LANCZOS)))
blue, green = (40, 60, 200), (40, 160, 60)
said = {name: [told(photo, word(cut, blue), to), told(word(photo, blue), cut, to), told(word(photo, blue), word(cut, green), to)[-1:]] for name, to in ways.items()}
dyed = photo.copy(); dyed[on, :3] = photo[on][:, [2, 1, 0]]; late = cg.cutout(asked_made(dyed, True, '', 'recolor', photo), mask=on.astype(np.float32)); said['cutAfterATool'] = told(photo, late, ways['area'])
cg.cutout(word(photo, blue), mask=cut.mask); say(**said, cutTwice=told(word(photo, blue), cut, ways['area'])[-1:])`))
      .toEqual({ ...Object.fromEntries(['area', 'linear', 'lanczos'].map((way) => [way, [['cut', true], ['img', true], [false]]])), cutAfterATool: ['cut', false], cutTwice: [false] });
  });

  it('lays a cut-out as it is, also a plain copy, that was cut after a tool changed the photo, where the photo from before is given', async () => {
    expect(await facts<Record<string, boolean[]>>(`
yy, xx = np.mgrid[0:200, 0:200]; on = (xx - 100) ** 2 + (yy - 100) ** 2 < 2500; rng = np.random.default_rng(1)
photo = np.dstack([rng.integers(225, 240, (200, 200, 3)), np.full((200, 200), 255)]).astype(np.uint8); photo[on, :3] = (np.dstack([190 - yy // 2, 40 + xx // 4, 40 + yy // 4]) + (xx // 12 % 2 * 40)[..., None])[on]
from cg import changes as files
files.remember_file(photo); dyed = photo.copy(); dyed[on, :3] = photo[on][:, [2, 1, 0]]; cut = np.array(cg.cutout(asked_made(dyed, True, '', 'recolor', photo), mask=on.astype(np.float32)))
def told(img):
    out = cg.shadow(img, cut, ground=np.full((240, 240, 4), (190, 200, 180, 255), np.uint8), at=(50, 50)); return [bool((out[100, 100, :3] == cut[100, 100, :3]).all()), out.ok]
darker = photo.copy(); darker[..., :3] = photo[..., :3] * 0.9
say(before=told(photo), changedOtherwise=told(darker)[1:])`)).toEqual({ before: [true, true], changedOtherwise: [false] });
  });

  // Last, for it makes so many notes that later cells get no steps. A row is an img, a column a mask: a cut-out, a plain copy of it, one that was recolored, and a bare mask.
  // In each cell: what is laid, and why it is not ok, with img itself as the ground, the same with the thing moved, and with another ground.
  it('decides once whose pixels are laid, and is not ok where nothing tells it', async () => {
    const said = await facts<Record<string, string[]>>(`
import contextlib, io
from cg import changes as files
yy, xx = np.mgrid[0:160, 0:160]; on = (xx - 80) ** 2 + (yy - 80) ** 2 < 1600; full = np.full((160, 160), 255); rng = np.random.default_rng(1)
photo = np.dstack([rng.integers(225, 240, (160, 160, 3)), full]).astype(np.uint8); photo[on, :3] = np.dstack([180 - yy // 2, 40 + xx // 4, 40 + yy // 4])[on] + (xx // 9 % 2 * 40)[on][:, None]; files.remember_file(photo)
cut, core = cg.cutout(photo, mask=on.astype(np.float32)), cv2.erode(on.astype(np.uint8), np.ones((7, 7))) > 0
def dyed(img, order): img = np.array(img); img[on, :3] = img[on][:, order]; return img
def dotted(img, tone): img = np.array(img); img[3:9, 3:9, :3] = tone; return img
blue, spot, plate = asked_made(dyed(photo, [2, 1, 0]), True, '', 'recolor', photo), (xx < 9) & (yy < 9), np.where(on[..., None], photo[1:2], photo)
imgs = {'its photo': photo, 'recolored': blue, 'recolored, plain array': np.array(blue), 'recolored, then a spot cleared': asked_made(dotted(blue, 230), True, '', 'clear', blue, spot), 'the thing cleared away': asked_made(plate.copy(), True, '', 'clear', photo, on),
        'recolored, then painted beside it': dotted(blue, 90), 'dyed by hand': dyed(photo, [1, 2, 0]), 'lighter by hand': np.dstack([np.minimum(255, photo[..., :3] * 1.07), full]).astype(np.uint8), 'painted over by hand': np.where(on[..., None], np.array([30, 60, 160, 255], np.uint8), photo), 'painted away by hand': np.where(on[..., None], photo[:1], photo),
        'an even page': np.full((160, 160, 4), (200, 215, 225, 255), np.uint8), 'a sloped page': np.dstack([240 - 80 * xx / 160] * 3 + [full]).astype(np.uint8), 'another photo': np.roll(photo, (70, 90), (0, 1))}
masks = [cut, np.array(cut), asked_made(dyed(cut, [0, 2, 1]), True, '', 'recolor', np.asarray(cut)), cut.mask]
def told(img, mask, ground, at):
    with contextlib.redirect_stdout(io.StringIO()): out = cg.shadow(img, mask, ground=ground, at=at)
    x, y = at or cut.box[:2]; got = np.roll(np.asarray(out), (cut.box[1] - y, cut.box[0] - x), (0, 1))[:160, :160][core]
    laid = [name for name, one in (('cut', mask), ('img', img)) if one.ndim == 3 and (got == np.asarray(one)[core]).all()]
    return f"{laid[0] if laid else '?'}{'' if out.ok else ' guessed' if f'laid as {dict(img="img", cut="the cut-out").get(laid[0])} shows it' in out.why else ' no colors' if 'not what it looks like' in out.why else ' lost' if 'not to be seen' in out.why else ' not ok'}"
say(**{name: [', '.join(told(img, mask, *to) for to in ((img, None), (img, (45, 38)), (np.full((200, 220, 4), (190, 200, 180, 255), np.uint8), (60, 70)))) for mask in masks] for name, img in imgs.items()})`);
    const cut = 'cut, cut, cut', img = 'img, img, img', cutGuessed = 'cut guessed, cut guessed, cut guessed', bare = 'img no colors, img no colors, img', bareLost = `${bare} not ok`;
    expect(said).toEqual({
      'its photo': [cut, cut, cut, bare],
      recolored: [img, img, cutGuessed, bare],
      'recolored, plain array': [img, img, cutGuessed, bare],
      'recolored, then a spot cleared': [img, img, cutGuessed, bare],
      'the thing cleared away': [cut, cut, cut, bareLost],
      'recolored, then painted beside it': [img, img, cutGuessed, bare],
      'dyed by hand': [img, img, cutGuessed, bare],
      'lighter by hand': [img, img, cutGuessed, bare],
      'painted over by hand': ['cut guessed, cut guessed, img guessed', 'cut guessed, cut guessed, img guessed', cutGuessed, bare],
      'painted away by hand': [cut, cut, cut, bareLost],
      'an even page': [cut, cut, cut, bareLost],
      'a sloped page': [cut, cut, cut, bareLost],
      'another photo': [cut, cut, cut, bareLost],
    });
  });
});
