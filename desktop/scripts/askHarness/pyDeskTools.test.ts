/** The tools behind cg.recolor, match, relight, clear, text and doc, called by cells in the locked Python on the app's sample photos made smaller. Needs the desk's Python, as pyDesk.test.ts does. */
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { cut, type Picture } from '@/lib/automation/programBox/kit/pictures';

import { letters as bars } from '../ask/askKit.harness';
import type { DeskTools } from '../pydesk/deskToolsPort';
import { canTestDesk } from '../pydesk/lockedPython';
import { openPyDesk, type CellResult, type PyDesk } from '../pydesk/pyDesk';
import { thisMac } from './fineEdge/edgeHost';
import { edgeTool } from './pyDeskEdge';
import { deskTools } from './pyDeskTools';
import { moreTools } from './pyDeskToolsMore';
import { deskToolsName } from './pyDeskToolsName';

const SAMPLES = resolve(import.meta.dirname, '../../../src/ui/hub/samples');
const no = (): Promise<never> => Promise.reject(new Error('Not asked here.'));
/** A bar for each word: the real letters are set in Electron (pyDeskLetters.test.ts). */
const letters = { set: ({ text, ...how }: { readonly text: string; readonly size: number; readonly color: string; readonly font: string; readonly bold: boolean }): Promise<{ readonly picture: Picture; readonly text: string }> => Promise.resolve({ picture: cut(bars(text, how)!), text }), close: () => undefined };
const tools: DeskTools = { name: 'the kit', find: no, cutout: no, more: { ...moreTools(letters, { isHere: () => false, draw: no }), edge: edgeTool({ ...thisMac, lacks: () => 'networks' }) }, close: () => undefined };

/** `thing`: what stands out from the color of the photo's rim. `inner`: well inside of it. */
const BEGIN = `
def small(name):
    img = cg.open(name)
    return cv2.resize(img, None, fx=0.25, fy=0.25, interpolation=cv2.INTER_AREA)
def lab(img): return cv2.cvtColor(img[..., :3].astype(np.float32) / 255, cv2.COLOR_RGB2LAB)
def thing_of(img, far=14):
    tones = lab(img)[..., 1:]
    off = np.linalg.norm(tones - np.median(tones[:20].reshape(-1, 2), 0), axis=2) > far
    many, parts, stats, _ = cv2.connectedComponentsWithStats(off.astype(np.uint8))
    solid = (parts == 1 + stats[1:, 4].argmax()).astype(np.uint8)
    lines, _ = cv2.findContours(solid, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    return cv2.GaussianBlur(cv2.drawContours(solid, lines, -1, 1, -1).astype(np.float32), (3, 3), 0)
def off(one, other): return np.abs(one.astype(int) - other)[..., :3].max(-1)
def grown(mask, by): return cv2.dilate(mask, np.ones((by * 2 + 1, by * 2 + 1))) > 0
bowl, lamp = small('sample-product-bowl.jpg'), small('sample-product-lamp.jpg')
thing = thing_of(bowl)
inner, outer = cv2.erode(thing, np.ones((9, 9))) == 1, thing == 0
import json
def say(**facts): print(json.dumps(facts, default=float))
`;

it('has the name that the command line knows before it loads them: under another one it would give out old answers, or none', () => {
  const all = deskTools(join(tmpdir(), 'no-masks'));
  expect(all.name).toBe(deskToolsName());
  all.close();
});

describe.runIf(canTestDesk())('the tools behind cg', () => {
  let at = '', desk: PyDesk;
  const run = async (code: string): Promise<CellResult> => desk.run(code);
  const facts = async <T extends Record<string, unknown>>(code: string): Promise<T> => { const { printed, why } = await run(code); expect(why).toBeNull(); return JSON.parse(printed.trim().split('\n').at(-1)!) as T; };
  beforeAll(async () => {
    at = realpathSync(mkdtempSync(join(tmpdir(), 'py-tools-')));
    desk = await openPyDesk({ folder: at, tools, photos: ['product-bowl', 'product-lamp', 'photo-dog'].map((name) => join(SAMPLES, `sample-${name}.jpg`)) });
    const { share } = await facts<{ share: number }>(`${BEGIN}\nsay(share=thing.mean())`);
    expect(share).toBeGreaterThan(0.1);
    expect(share).toBeLessThan(0.3);
  });
  afterAll(async () => { await desk.close(); rmSync(at, { recursive: true, force: true }); });

  it('takes a mask with a box that goes round all of it, and asks which is meant where the box cuts it', async () => {
    const said = await facts<{ same: boolean; why: string; within: number[] }>(`
cut = cg.cutout(bowl, mask=thing); x0, y0, x1, y1 = cut.box; half = (x0, y0, (x0 + x1) // 2, y1)
try: cg.cutout(bowl, mask=thing, box=half)
except cg.WrongCall as error: why = str(error).split('\\n')[0]
mask = thing; exec(why.split('alone: ')[1].replace('cg.cutout(img', 'made = cg.cutout(bowl').rstrip('.'))
say(same=np.array_equal(cg.cutout(bowl, mask=thing, box=cut.box), cut), why=why, within=[int(half[2]) - made.box[2], made.box[0] - int(x0)])`);
    expect(said).toEqual({ same: true, why: expect.stringContaining('leave the box out: cg.cutout(img, mask=mask)') as string, within: [0, 0] });
  });

  it('recolors a part: near the color, with its light, and nothing outside the mask', async () => {
    const said = await facts<{ was: number; now: number; light: number; outside: number; glow: number }>(`
made, goal = cg.recolor(bowl, thing, '#2f6fb0'), lab(np.full((1, 1, 3), (0x2f, 0x6f, 0xb0), np.uint8))[0, 0, 1:]
def apart(img): return np.linalg.norm(np.median(lab(img)[inner][:, 1:], 0) - goal)
say(was=apart(bowl), now=apart(made), light=np.corrcoef(lab(bowl)[inner][:, 0], lab(made)[inner][:, 0])[0, 1],
    outside=off(made, bowl)[outer].max(), glow=off(cg.recolor(bowl, thing, '#2f6fb0', around=True), bowl)[outer].max())`);
    expect(said.was).toBeGreaterThan(50);
    expect(said.now).toBeLessThan(12);
    expect(said.light).toBeGreaterThan(0.95);
    expect(said.outside).toBe(0);
    expect(said.glow).toBeGreaterThan(0);
  });

  it('takes a strong tint off where the same photo is there without it, also with its thing named and in another size', async () => {
    const { off, ok } = await facts<{ ok: boolean[]; off: number[] }>(`
yellow = bowl.copy(); yellow[..., :3] = (bowl[..., :3] * np.float32((0.9, 0.75, 0.4))).round().astype(np.uint8)
half = cv2.resize(bowl, None, fx=0.5, fy=0.5, interpolation=cv2.INTER_AREA)
made = [cg.match(yellow, bowl), cg.match(yellow, bowl, thing=thing), cg.match(yellow, half, thing=thing)]
say(ok=[bool(one.ok) for one in made], off=[np.abs(one[..., :3].astype(int) - bowl[..., :3]).mean() for one in made])`);
    expect(ok).toEqual([true, true, true]);
    for (const one of off) expect(one).toBeLessThan(5);
  });

  it('brings a photo to the light and tint of another, and with its thing named to its ground', async () => {
    const said = await facts<Record<'was' | 'now' | 'ground' | 'groundNow' | 'kept', number>>(`
other = np.dstack([np.clip(bowl[..., :3] * [0.92, 0.84, 0.74], 0, 255).astype(np.uint8), bowl[..., 3]])
def apart(one, two): return np.linalg.norm(lab(one)[outer].mean(0) - lab(two)[outer].mean(0))
free = lamp[:40, :40].reshape(-1, 4)[:, :3].mean(0)
laid = cg.match(bowl, lamp, thing=thing)
say(was=apart(bowl, other), now=apart(cg.match(bowl, other), other), ground=np.abs(bowl[:40, :40, :3].mean((0, 1)) - free).max(), groundNow=np.abs(laid[:40, :40, :3].mean((0, 1)) - free).max(),
    kept=np.linalg.norm(np.median(lab(laid)[inner][:, 1:] - lab(bowl)[inner][:, 1:], 0)))`);
    expect(said.now).toBeLessThan(said.was / 3);
    expect(said.groundNow).toBeLessThan(said.ground / 5);
    expect(said.kept).toBeLessThan(8);
  });

  it('mends the light: a dark photo gets light, and what is white in truth gets white, by a place or by its mask', async () => {
    const said = await facts<Record<'dark' | 'light' | 'cast' | 'byPlace' | 'byMask', number> & { readonly stays: string; readonly named: string; readonly kept: number }>(`
def lit(by): return np.dstack([(bowl[..., :3] * by).astype(np.uint8), bowl[..., 3]])
dark, lamplit = lit(0.4), lit([0.92, 0.84, 0.74])
def cast(img): return np.ptp(img[:60, :60, :3].mean((0, 1)))
wall = np.zeros(thing.shape); wall[:60] = 1
evening = lit([1, 0.85, 0.7]); own = cg.relight(evening)
say(dark=dark[..., :3].mean(), light=cg.relight(dark)[..., :3].mean(), cast=cast(lamplit), byPlace=cast(cg.relight(lamplit, by=0, white=(0, 0, 60, 60))), byMask=cast(cg.relight(lamplit, by=0, white=wall)), stays=own.why, kept=off(own, evening).max(), named=cg.relight(evening, white=wall).why)`);
    expect(said.light).toBeGreaterThan(said.dark * 1.3);
    expect(said.cast).toBeGreaterThan(20);
    expect(said.byPlace).toBeLessThan(4);
    expect(said.byMask).toBeLessThan(4);
    expect(said.stays).toContain('look warm, and that was left on purpose'); expect(said.kept).toBe(0); expect(said.named).not.toContain('on purpose');
  });

  it('gives a photo back whose light cannot be mended, says why, and does what else was asked', async () => {
    const said = await facts<Record<'enough' | 'black' | 'red', { readonly ok: boolean; readonly why: string; readonly off: number }> & { readonly lighter: number }>(`
def told(img): return dict(ok=img.ok, why=img.why, off=off(img, bowl).max())
shade = bowl.copy(); shade[:60, :60, :3] = 9
black = cg.relight(shade, white=(0, 0, 60, 60))
say(enough=told(cg.relight(bowl)), black=dict(ok=black.ok, why=black.why, off=off(black, shade).max()), red=told(cg.relight(bowl, white=inner)), lighter=cg.relight(shade, by=0.3, white=(0, 0, 60, 60)).mean() - shade.mean())`);
    expect(said.enough).toEqual({ ok: true, off: 0, why: expect.stringContaining('as light as photos usually are') as string });
    expect(said.black).toEqual({ ok: false, off: 0, why: expect.stringContaining('too dark to be white') as string });
    expect(said.red).toEqual({ ok: false, off: 0, why: expect.stringContaining('a color of its own') as string });
    expect(said.lighter).toBeGreaterThan(5);
  });

  it('opens its own layered file with clear ground in the colors that it has: no white in a soft edge', async () => {
    const said = await facts<{ colors: number; alpha: number }>(`
soft = np.dstack([bowl[..., :3], np.rint(cv2.GaussianBlur(thing, (0, 0), 4) * 255).astype(np.uint8)])
page = cg.doc(soft.shape[1], soft.shape[0]); page.add(soft, 'Bowl'); page.save('soft.psd'); back = cg.open('soft.psd')
import os; os.remove('soft.psd')
say(colors=off(back, soft)[soft[..., 3] >= 64].max(), alpha=np.abs(back[..., 3].astype(int) - soft[..., 3]).max())`);
    expect(said.colors).toBeLessThanOrEqual(4);
    expect(said.alpha).toBe(0);
  });

  it('clears a thing: its place is ground, with no seam, and all else stays', async () => {
    const said = await facts<{ ok: boolean; left: number; seam: number; far: number; stays: boolean; near: number }>(`
made, only = cg.clear(bowl, thing), cg.clear(bowl, thing, shadow=False)
rim = grown(thing, 3) & ~(cv2.erode(thing, np.ones((7, 7))) > 0)
steps = np.abs(np.diff(cv2.GaussianBlur(made, (5, 5), 0)[..., :3].astype(int), axis=1)).max(-1)
rows = lab(made)[..., 1:][inner] - np.median(lab(bowl)[:20].reshape(-1, 3)[:, 1:], 0)
say(ok=made.ok, left=np.abs(rows).max(), seam=steps[rim[:, 1:]].max(), far=off(made, bowl)[:100].max(), stays=only.ok, near=off(only, bowl)[~grown(thing, 4)].max())`);
    expect(said).toMatchObject({ ok: true, far: 0, stays: false, near: 0 });
    expect(said.left).toBeLessThan(6);
    expect(said.seam).toBeLessThan(6);
  });

  it('changes nothing farther than four pixels from the mask where the shadow is to stay, also on a wall that is filled with its light alone', async () => {
    const said = await facts<{ beside: number; ok: boolean; why: string }>(`
whole = cv2.resize(cg.open('sample-product-lamp.jpg'), None, fx=0.5, fy=0.5, interpolation=cv2.INTER_AREA)
# An outline that lies a little inside of the thing.
its = cv2.erode((cv2.resize(thing_of(lamp), whole.shape[1::-1]) > 0.5).astype(np.float32), np.ones((13, 13)))
only = cg.clear(whole, its, shadow=False)
say(beside=int((only.changed & ~grown(its, 4)).sum()), ok=only.ok, why=only.why)`);
    expect(said).toMatchObject({ beside: 0, ok: false, why: expect.stringContaining('The shadow of the thing lies beside the mask and stays') as string });
  });

  it('goes on with an uneven ground, says how, and what to do where it cannot', async () => {
    const said = await facts<{ ok: boolean; why: string; near: number; plain: number; none: string }>(`
ys, xs = np.mgrid[0:400, 0:400]
boards = np.dstack([np.where((xs // 23 + ys // 31) % 2, 205, 90)] * 3 + [np.full((400, 400), 255)]).astype(np.uint8)
spot = np.zeros((400, 400)); cv2.circle(spot, (200, 200), 70, 1, -1); boards[spot > 0, :3] = (200, 20, 20)
made, truth = cg.clear(boards, spot), np.where((xs // 23 + ys // 31) % 2, 205, 90)
few = boards.copy(); few[20:-20, 20:-20, :3] = (200, 20, 20)
all_but = np.zeros((400, 400)); all_but[20:-20, 20:-20] = 1
say(ok=made.ok, why=made.why, near=np.abs(made[..., 0].astype(int) - truth)[spot > 0].mean(), plain=np.abs(148 - truth)[spot > 0].mean(), none=cg.clear(few, all_but).why)`);
    expect(said.ok).toBe(true);
    expect(said.near).toBeLessThan(said.plain / 4);
    expect(said.why).toMatch(/^The ground there is not even/u);
    expect(said.none).toMatch(/^Only the light of the ground was laid there\..* Where \.ok is False the place shows\. Lay a piece of the same ground from beside it there, .* larger than a speck\.$/u);
  });

  it('leaves a dark shadow and the phone that stands in it as they are and says so, and the ground round a flat mark, too', async () => {
    const said = await facts<{ ok: boolean[]; why: string; mark: string; told: boolean; beside: number[]; phone: number }>(`
ys, xs = np.mgrid[0:260, 0:340].astype(np.float32)
rough = cv2.GaussianBlur(np.random.default_rng(3).normal(0, 1, (260, 340)).astype(np.float32), (0, 0), 1.3)
tone = np.where(ys % 36 < 2, 95, 150 + 10 * np.sin(ys // 36 * 2.1)) + 7 * rough / rough.std()
floor = np.dstack([tone, tone * 0.85, tone * 0.7, np.full((260, 340), 255)]).clip(0, 255).astype(np.uint8)
box = ((np.abs(xs - 155) < 36) & (np.abs(ys - 120) < 42)).astype(np.float32)
phone = (np.abs(xs - 222) < 19) & (np.abs(ys - 166) < 10)
cast = np.exp(-(((xs - 174) / 44) ** 2 + ((ys - 165) / 13) ** 2) ** 2)
dark, flat = floor.copy(), floor.copy()
dark[..., :3] = dark[..., :3] * np.exp(-0.6 * cast)[..., None]; dark[phone, :3] = (28, 28, 30)
dark[box > 0, :3] = flat[box > 0, :3] = (40, 70, 160)
made, mark = cg.clear(dark, box), cg.clear(flat, box)
around, its = ~grown(box, 4), phone & ~grown(box, 4)
say(ok=[made.ok, mark.ok], why=made.why, mark=mark.why, told=bool((made.changed == (np.asarray(made) != dark).any(-1)).all()), beside=[int((made.changed & around).sum()), int((mark.changed & around).sum())],
    phone=int(off(np.asarray(made), dark)[its].max()))`);
    expect(said, said.mark).toMatchObject({ ok: [false, true], told: true, beside: [0, 0], phone: 0 });
    expect(said.why).toMatch(/shadow still stands at \(\d+, \d+, \d+, \d+\): mark it, too/u);
  });

  it('leaves no patch of light where the sea and the sand pass for the shadow of somebody far off', async () => {
    // She is marked by an ellipse, as a program marks somebody it sees. The low sky and the sea go on from side to side.
    const said = await facts<{ beside: number; rows: number[] }>(`
beach = cv2.resize(cg.open('sample-photo-dog.jpg')[290:680, 340:870], None, fx=0.6, fy=0.6, interpolation=cv2.INTER_AREA)
her = np.zeros(beach.shape[:2], np.float32); cv2.ellipse(her, (157, 116), (30, 75), 0, 0, 360, 1, -1)
made = cg.clear(beach, her)
light = np.asarray(made)[..., :3].mean(-1)
say(beside=int((made.changed & ~grown(her, 4)).sum()), rows=[abs(light[y, 138:176].mean() - (light[y, 84:114].mean() + light[y, 201:231].mean()) / 2) for y in range(66, 120, 3)])`);
    expect(said.beside).toBe(0);
    expect(Math.max(...said.rows)).toBeLessThan(9);
  });

  it('saves a layered file in which words are text, with its groups, places and blends', async () => {
    const said = await facts<{ layers: unknown[]; same: number }>(`
page = cg.doc(320, 400)
page.add(lamp, 'Ground')
cut = bowl.copy(); cut[..., 3] = np.rint(thing * 255)
under = page.add(cg.shadow(bowl, thing, 'floor'), 'Shadow', blend='multiply', opacity=0.5)
page.group([under, page.add(cut, 'Bowl')], 'The bowl')
words = cg.text('Fresh today', 24, 'white', font='Georgia', bold=True)
page.add(words, 'Title', at=(20, 30))
painted = cg.text('Fresh today', 24); painted[0, 0] = 9
page.add(painted, 'Painted')
name = page.save('page.psd')
from psd_tools import PSDImage
file = PSDImage.open(name)
def told(one): return [one.kind, one.name, getattr(one, 'text', None), one.opacity, one.blend_mode.name, one.parent.name, one.left, one.top]
flat = np.array(file.topil().convert('RGBA'))
say(layers=[told(one) for one in file.descendants()][::-1], same=off(flat, cut)[inner].max())`);
    expect(said.layers).toEqual([
      ['pixel', 'Painted', null, 255, 'NORMAL', 'Root', 0, 0],
      ['type', 'Title', 'Fresh today', 255, 'NORMAL', 'Root', 20, 30],
      ['pixel', 'Bowl', null, 255, 'NORMAL', 'The bowl', expect.any(Number), expect.any(Number)],
      ['pixel', 'Shadow', null, 128, 'MULTIPLY', 'The bowl', expect.any(Number), expect.any(Number)],
      ['group', 'The bowl', null, 255, 'PASS_THROUGH', 'Root', expect.any(Number), expect.any(Number)],
      ['pixel', 'Ground', null, 255, 'NORMAL', 'Root', 0, 0],
    ]);
    expect(said.same).toBeLessThan(2);
    expect((await run("cg.finish('page.psd', 'Done.')")).finished).toEqual({ files: ['page.psd'], note: 'Done.' });
  });

  it('opens a layered file again that is only a few pixels wide', async () => {
    const said = await facts<{ same: boolean[] }>(`
def same(width, height):
    img = np.random.default_rng(5).integers(0, 255, (height, width, 4), np.uint8); img[..., 3] = 255
    page = cg.doc(width, height); page.add(img, 'All')
    return bool((cg.open(page.save('thin.psd')) == img).all())
say(same=[same(width, height) for width in (1, 2, 3, 5) for height in (1, 40)])`);
    expect(said.same).toEqual(Array.from({ length: 8 }, () => true));
  });

  it('keeps several lines of words aligned as they were drawn, wherever they lie', async () => {
    const said = await facts<Record<'lines' | 'one', number[][]>>(`
from psd_tools import PSDImage
def aligned(words, left):
    page = cg.doc(600, 200); page.add(words, 'Text', at=(left, 40))
    return [int(run['ParagraphSheet']['Properties'].get('Justification', 0)) for run in PSDImage.open(page.save('lines.psd'))[0].engine_dict['ParagraphRun']['RunArray']]
def everywhere(words): return [aligned(words, left) for left in (30, (600 - words.shape[1]) // 2, 590 - words.shape[1])]
say(lines=everywhere(cg.text('Fired twice\\nby hand', 24)), one=everywhere(cg.text('Fired twice', 24)))`);
    // 0 left, 1 right, 2 centered: one line grows from where it lies, as a title does.
    expect(said).toEqual({ lines: [[0, 0], [0, 0], [0, 0]], one: [[0], [2], [1]] });
  });

  it('takes words on a plate as a group of the two, in which the words are text, and what was painted on since as a picture', async () => {
    const { printed, why } = await run(`
import glance
from cg.layers import Words, _print
plate, words = np.full((60, 200, 4), (200, 40, 40, 255), np.uint8), cg.text('New', 24, 'white')
high, wide = words.shape[:2]
both = plate.copy(); both[20:20 + high, 30:30 + wide] = words
both = both.view(Words); both.print, both.parts = _print(both), [('Plate', plate, (0, 0)), ('New', words, (30, 20))]
def kinds(img, **how):
    page = cg.doc(300, 200); page.add(img, 'Badge', at=(50, 40), **how); page.save('badge.psd')
    return [[one.kind, one.name, one.parent.name, one.left, one.top] for one in PSDImage.open('badge.psd').descendants()]
print(json.dumps(kinds(both)))
glance.file_words('badge.psd', ['a badge with the word New'], True, [])
kinds(both, opacity=0.5); painted = both.copy(); painted[0, 0] = 9; print(json.dumps(kinds(painted)))`);
    expect(why).toBeNull();
    const [group, finding, shared, changed, picture] = printed.trim().split('\n');
    expect(JSON.parse(group!)).toEqual([['group', 'Badge', 'Root', 50, 40], ['pixel', 'Plate', 'Badge', 50, 40], ['type', 'New', 'Badge', 80, 60]]);
    expect(finding).toBe('null');
    expect([shared, changed]).toEqual([expect.stringContaining('cannot share an opacity'), expect.stringContaining('was changed after')]);
    expect(JSON.parse(picture!)).toEqual([['pixel', 'Badge', 'Root', 50, 40]]);
  });

  it('takes a cut-out wherever it takes a mask, and gives the same', async () => {
    const said = await facts<{ same: boolean[] }>(`
cut = cg.cutout(bowl, mask=thing); by = cut.mask
def same(work): return bool((np.asarray(work(cut)) == np.asarray(work(by))).all())
say(same=[same(lambda m: cg.recolor(bowl, m, 'teal')), same(lambda m: cg.clear(bowl, m)), same(lambda m: cg.shadow(bowl, m)), same(lambda m: cg.shadow(bowl, np.array(m), 'floor', ground='white')),
    same(lambda m: cg.match(bowl, lamp, thing=m)), same(lambda m: cg.cutout(bowl, mask=m)), same(lambda m: cg.shadow(bowl, cut[..., 3], 'floor')) and cg.check.rim(bowl, cut) == cg.check.rim(bowl, by)])
cg.show(bowl, over=cut)`);
    expect(said.same).toEqual(Array(7).fill(true));
  });

  it('says of its own work where it is not right, with the place, and the desk keeps that', async () => {
    const { printed, steps, why } = await run(`
half = thing.copy(); half[:, :int(np.flatnonzero((thing > 0.5).any(0)).mean())] = 0
good, part, left = cg.recolor(bowl, thing, 'teal'), cg.recolor(bowl, half, 'teal'), cg.clear(bowl, thing, shadow=False)
say(ok=[good.ok, part.ok, left.ok, cg.clear(bowl, thing).ok], why=[good.why, part.why, left.why])`);
    expect(why).toBeNull();
    const said = JSON.parse(printed.trim().split('\n').at(-1)!) as { ok: boolean[]; why: string[] };
    expect(said.ok).toEqual([true, false, false, true]);
    expect(said.why).toEqual(['', expect.stringMatching(/still has the old color/u), expect.stringMatching(/shadow/u)]);
    // Of a shadow that stays is told that it lies there, and that it breaks off at the rim where that shows.
    const [recolored, ...cleared] = steps.map(({ certain, line, tool }) => [tool, line, certain]);
    expect(recolored).toEqual(['recolor', 3, false]);
    expect(cleared.length).toBeGreaterThan(0);
    expect(cleared).toEqual(cleared.map(() => ['clear', 3, true]));
    expect(steps[0]!.at).toHaveLength(4);
    expect(desk.record.steps.slice(-steps.length).map(({ tool }) => tool)).toEqual(steps.map(({ tool }) => tool));
  });

  it('answers each call out of the store the second time', async () => {
    const code = "cg.recolor(bowl, thing, 'teal'); cg.match(bowl, lamp); cg.relight(bowl, by=0.2); cg.shadow(bowl, thing, 'wall'); cg.clear(bowl, thing); cg.text('Once', 20)\nagain = cg.doc(9, 9); again.add(bowl, 'One'); again.save('again.psd')";
    await run(code);
    expect((await run(code)).calls.map(({ isKept, tool }) => [tool, isKept])).toEqual(['recolor', 'match', 'relight', 'edge', 'shadow', 'clear', 'text', 'doc'].map((tool) => [tool, true]));
  });

  it('answers a wrong call with the few lines of help of that function', async () => {
    const calls: readonly (readonly [string, string, string])[] = [
      ["cg.recolor(bowl, thing, 'no color')", 'color must be', 'Outside the mask nothing changes'],
      ["cg.recolor(bowl, thing[:9], 'red')", 'as large as the picture', 'Outside the mask nothing changes'],
      ['cg.match(bowl, bowl)', 'the same picture', 'in the light and tint'],
      ['cg.relight(bowl, by=3)', 'by must be', 'white in truth'],
      ["cg.shadow(bowl, thing, 'under')", 'kind must be one of', 'drawn by hand looks pasted'],
      ['cg.clear(bowl, thing * 0)', 'mask is empty', 'Lay a piece of the same ground from beside it there'],
      ["cg.text('', 20)", 'words must be', 'the words stay text'],
      ['cg.doc(0, 10)', 'whole numbers', 'lies lowest'],
      ["cg.doc(9, 9).add(bowl, 'x', blend='burn it')", 'blend must be one of', 'becomes a text layer'],
      ["cg.doc(9, 9).save('../x.psd')", 'a plain name', 'words as text'],
    ];
    for (const [code, wrong, help] of calls) { const { why } = await run(code); expect(why).toContain(wrong); expect(why).toContain(help); }
  });
});
