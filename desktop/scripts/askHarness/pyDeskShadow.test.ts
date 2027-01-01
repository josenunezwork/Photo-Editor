/** cg.shadow with the tool behind it, called by cells in the locked Python on two of the app's sample photos made smaller. Needs the desk's Python, as pyDesk.test.ts does. */
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { DeskTools } from '../pydesk/deskToolsPort';
import { canTestDesk } from '../pydesk/lockedPython';
import { openPyDesk, type CellResult, type PyDesk } from '../pydesk/pyDesk';
import { shadowTool } from './pyDeskShadow';

const SAMPLES = resolve(import.meta.dirname, '../../../src/ui/hub/samples');
const no = (): Promise<never> => Promise.reject(new Error('Not asked here.'));
const tools: DeskTools = { name: 'the shadow alone', find: no, cutout: no, more: { shadow: shadowTool }, close: () => undefined };

/** The bowl is lit from the right and the lamp from the left. `sides`: how much darker the ground got on the left and on the right of a thing's place. */
const BEGIN = `
import json
def small(name): return cv2.resize(cg.open(name), None, fx=0.25, fy=0.25, interpolation=cv2.INTER_AREA)
def thing_of(img):
    tones = cv2.cvtColor(img[..., :3].astype(np.float32) / 255, cv2.COLOR_RGB2LAB)[..., 1:]
    off = np.linalg.norm(tones - np.median(tones[:20].reshape(-1, 2), 0), axis=2) > 14
    many, parts, stats, _ = cv2.connectedComponentsWithStats(off.astype(np.uint8))
    lines, _ = cv2.findContours((parts == 1 + stats[1:, 4].argmax()).astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    return cv2.GaussianBlur(cv2.drawContours(np.zeros(img.shape[:2], np.uint8), lines, -1, 1, -1).astype(np.float32), (3, 3), 0)
def say(**facts): print(json.dumps(facts, default=float))
def page(high=400, wide=640): return np.full((high, wide, 4), (240, 230, 214, 255), np.uint8)
def off(one, other): return np.abs(np.asarray(one).astype(int) - np.asarray(other))[..., :3].max(-1)
def sides(ground, made, place):
    dark = np.asarray(ground)[..., 1].astype(int) - np.asarray(made)[..., 1]
    return [float(np.maximum(part, 0).sum()) for part in (dark[:, max(0, place[0] - 120):place[0]], dark[:, place[2]:place[2] + 120])]
bowl, lamp = small('sample-product-bowl.jpg'), small('sample-product-lamp.jpg')
thing = cg.cutout(bowl, mask=thing_of(bowl)); other = cg.cutout(lamp, mask=thing_of(lamp))
`;

describe.runIf(canTestDesk())('cg.shadow', () => {
  let at = '', desk: PyDesk;
  const run = async (code: string): Promise<CellResult> => desk.run(code);
  const facts = async <T extends Record<string, unknown>>(code: string): Promise<T> => { const { printed, why } = await run(code); expect(why).toBeNull(); return JSON.parse(printed.trim().split('\n').at(-1)!) as T; };
  beforeAll(async () => {
    at = realpathSync(mkdtempSync(join(tmpdir(), 'py-shadow-')));
    desk = await openPyDesk({ folder: at, tools, photos: ['bowl', 'lamp'].map((name) => join(SAMPLES, `sample-product-${name}.jpg`)) });
    const { shares } = await facts<{ shares: number[] }>(`${BEGIN}\nsay(shares=[one.mask.mean() for one in (thing, other)])`);
    for (const share of shares) { expect(share).toBeGreaterThan(0.1); expect(share).toBeLessThan(0.4); }
  });
  afterAll(async () => { await desk.close(); rmSync(at, { recursive: true, force: true }); });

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
def alpha(**how): return np.asarray(cg.shadow(bowl, thing, 'floor', **how))[..., 3].astype(float)
def middle(dark): return (dark.sum(0) * np.arange(dark.shape[1])).sum() / dark.sum()
def steepest(dark): return np.abs(np.diff(dark, axis=1))[thing.mask[:, 1:] == 0].max()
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
    expect(steps.map(({ check, tool }) => [tool, check])).toEqual([['shadow', 'light']]);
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
});
