/**
 * What cg.photos, usual, same and sheet make of the app's seven samples, made small, in the locked Python. What the trained finder would see is
 * replaced (seenByColor.harness.ts), for the dog on its beach by an outline.
 */
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';

import type { NamedTool } from '../pydesk/deskToolsPort';
import { canTestDesk } from '../pydesk/lockedPython';
import { openPyDesk, type PyDesk } from '../pydesk/pyDesk';
import { asPicture, maskIn } from './pyDeskPictures';
import { inRounds } from './pyDeskRounds';
import { setTools, type SetHands } from './pyDeskSets';
import { moreTools } from './pyDeskToolsMore';
import { knowBy, standsOut } from './seenByColor.harness';

const SAMPLES = resolve(import.meta.dirname, '../../../src/ui/hub/samples'), DOG_WIDE = 374;
/** In thousandths of its photo. */
const DOG = [[745, 248], [677, 247], [636, 269], [634, 312], [654, 303], [653, 331], [594, 348], [552, 353], [525, 318], [483, 304], [454, 347], [478, 362], [488, 404], [512, 422], [510, 440], [528, 446], [544, 448], [540, 526], [550, 598], [568, 607], [590, 731], [621, 734], [609, 654], [623, 610], [642, 652], [640, 692], [650, 702], [672, 654], [658, 602], [700, 569], [721, 626], [712, 708], [722, 726], [734, 715], [745, 636], [736, 534], [759, 301], [777, 325], [776, 276]] as const;
const isInDog = (x: number, y: number): boolean => DOG.reduce((isIn, [x1, y1], n) => { const [x0, y0] = DOG.at(n - 1)!; return (y1 > y) !== (y0 > y) && x < (x0 - x1) * (y - y1) / (y0 - y1) + x1 ? !isIn : isIn; }, false);

const seenIn = (photo: Pixels): Uint8Array => (photo.width === DOG_WIDE ? Uint8Array.from({ length: photo.width * photo.height }, (_, p) => (isInDog(p % photo.width / photo.width * 1000, Math.floor(p / photo.width) / photo.height * 1000) ? 255 : 0)) : standsOut(photo));

const BEGIN = `
import json
def say(**facts): print(json.dumps(facts, default=float))
def small(name): return cv2.resize(cg.open(name), None, fx=0.15, fy=0.15, interpolation=cv2.INTER_AREA)
names = ['photo-dog', 'product-backpack', 'product-bowl', 'product-lamp', 'product-mug', 'product-shoe', 'product-vase']
seven = {name: small(f'sample-{name}.jpg') for name in names}
soled = np.full((300, 300, 4), (214, 214, 214, 255), np.uint8); soled[90:180, 60:240, :3] = (190, 40, 40); soled[180:215, 60:240, :3] = (240, 240, 240)
how = dict(ground='#2f9e6e', size=(240, 240), fills=0.6, foot=0.8, shadow=0)
def stands(img, by=40):
    "The place of what differs from the color in the corner: the page is one flat color."
    off = (np.abs(img[..., :3].astype(int) - img[0, 0, :3]).max(-1) > by).astype(np.uint8)
    x, y, wide, high = cv2.boundingRect(off)
    return dict(fills=max(wide / img.shape[1], high / img.shape[0]), foot=y + high, middle=x + wide / 2, ground=img[0, 0].tolist(), rest=float((off == 0).mean()))
`;

describe.runIf(canTestDesk())('a set of photos', () => {
  // By color alone the pale parts of the lamp and the shoe are lost; a second finder would have seen them.
  const byColor = knowBy(seenIn), know = vi.fn<SetHands['know']>(async (...given) => ({ ...await byColor(...given), isSeenTwice: true }));
  /** The networks draw nothing but where a test lets them, and then a little less of all. */
  const drawn = vi.fn((_isSettled: unknown): boolean | string => false), edge: NamedTool = (args, [photo]) => ({
    args,
    make: ([of, cover]) => {
      const outcome = drawn(args.settled), draws = outcome === true, why = typeof outcome === 'string' ? outcome : '';
      return Promise.resolve({ value: { by: draws ? 'networks' : 'mask', why, isPassing: Boolean(why), isSame: false, still: [] }, blocks: draws ? [maskIn(asPicture(of!), cover!).data.map((value) => Math.min(value, 250))] : [], isPassing: Boolean(why) });
    },
    sizes: ({ by }) => (by === 'networks' ? [photo!.width * photo!.height] : []),
  });
  let at = '', desk: PyDesk;
  const facts = async <T>(code: string): Promise<T> => { const { printed, why } = await desk.run(code); expect(why).toBeNull(); return JSON.parse(printed.trim().split('\n').at(-1)!) as T; };
  beforeAll(async () => {
    at = realpathSync(mkdtempSync(join(tmpdir(), 'py-sets-')));
    const no = (): Promise<never> => Promise.reject(new Error('Not asked here.')), close = (): void => undefined;
    desk = await openPyDesk({ folder: at, tools: { name: 'a set', find: no, cutout: no, more: { ...moreTools({ set: no, close }), ...setTools({ know, close }, inRounds()), edge }, close }, photos: readdirSync(SAMPLES).filter((name) => name.endsWith('.jpg')).map((name) => join(SAMPLES, name)) });
    expect((await desk.run(BEGIN)).why).toBeNull();
  });
  afterAll(async () => { await desk.close(); rmSync(at, { recursive: true, force: true }); });

  it('hands over what was finished where the work stops at one photo, names that one, and ends at once at a wrong program', async () => {
    const all = '{name: seven[name] for name in names}';
    const { finished, why } = await desk.run(`
def work(one):
    cg.save(one.img[:30, :30], f'step-{one.name}.png')
    assert one.name != 'product-lamp', 'the lamp is too tall'
    return one.img[:40, :40]
cg.finish(cg.each(${all}, work), 'Done.')`);
    expect(why).toBeNull();
    expect(finished?.files).toEqual(['photo-dog.png', 'product-backpack.png', 'product-bowl.png', 'product-mug.png', 'product-shoe.png', 'product-vase.png']);
    expect(finished?.note).toMatch(/Left out: product-lamp: .*the lamp is too tall/u);
    const wrong = await desk.run(`cg.finish(cg.each(${all}, lambda one: one.img[:40, :40] + nothing), 'Done.')`);
    expect([wrong.finished, wrong.why]).toEqual([null, expect.stringContaining("name 'nothing' is not defined")]);
  });

  it('brings seven unlike photos to one ground, one size and one foot line, and leaves the one whose photo cuts it off', async () => {
    const { left, made } = await facts<{ made: { name: string; size: number[]; fills: number; foot: number; middle: number; ground: number[]; rest: number }[]; left: [string, string][] }>(`
look = cg.same({**seven, 'half a mug': seven['product-mug'][:, 78:]}, ground='#2f9e6e', size=(240, 300), fills=0.7, foot=0.86, shadow=0)
say(made=[dict(name=one.name, size=one.size, **stands(one.img)) for one in look], left=[(one.name, one.why) for one in look.left])`);
    expect(made.map(({ name }) => name)).toEqual(['photo-dog', 'product-backpack', 'product-bowl', 'product-lamp', 'product-mug', 'product-shoe', 'product-vase']);
    for (const { fills, foot, ground, middle, size } of made) {
      expect([size, ground]).toEqual([[240, 300], [0x2f, 0x9e, 0x6e, 255]]);
      expect(Math.abs(fills - 0.7)).toBeLessThan(0.014);
      expect(Math.abs(foot - 258)).toBeLessThanOrEqual(2);
      expect(Math.abs(middle - 120)).toBeLessThanOrEqual(2);
    }
    expect(left).toEqual([['half a mug', expect.stringContaining('ends in the middle')]]);
  });

  it('keeps every name in a long note, and says what was left out where the program stops after it', async () => {
    const some = `
def work(one):
    assert one.name != 'product-shoe', 'the sole is cut'
    return one.img[:50]
made = cg.each(seven, work)
for one in made: one.doubt = f'a part of the thing in {one.name} seems to be left out of the mask, ' + 'and it was seen in a photo that is dark at this place ' * 20
`, { finished, why } = await desk.run(`${some}cg.finish(made, 'Done. ' + 'word ' * 380)`);
    expect([why, finished?.files.length]).toEqual([null, 6]);
    for (const name of ['photo-dog', 'product-backpack', 'product-bowl', 'product-lamp', 'product-mug', 'product-vase']) expect(finished?.note).toMatch(new RegExp(`Look at: .*${name}.*Left out: .*product-shoe: .*sole is cut`, 'u'));
    for (const stop of ['assert len(made) == len(seven)', 'assert made[0].size == (1, 1)', "{one.name: one for one in made}['product-shoe']"]) expect((await desk.run(`${some}${stop}`)).why).toMatch(/had left out .*product-shoe: what came back is without/u);
  });

  it('lets the shadows of a set fall to one side, that of most photos, and names the thing that is lit from the other', async () => {
    const { doubts, right, voted } = await facts<{ right: boolean[][]; doubts: string[]; voted: string }>(`
def to_right(one):
    light, thing = one.img[..., :3].astype(float).sum(2), one.mask() > 0.02
    dark, on = np.clip(light[2, 2] - light, 0, None) * ~thing, np.flatnonzero(thing.any(0))
    return bool(dark[:, on[-1]:].sum() >= dark[:, :on[0]].sum())
four = {name: seven[name] for name in ('product-lamp', 'product-bowl', 'product-vase', 'product-mug')}
framed, kept = cg.same(four, ground='#f4f1ec', size=(240, 240), fills=0.6, foot=0.8, shadow=0.6), cg.same(four, ground='#f4f1ec')
import cg.one_look as by
def stops(img, mask, read=by.lit_in_photo): return read(img, mask) if img.shape != four['product-bowl'].shape else 1 / 0
by.lit_in_photo, kept_by = stops, by.lit_in_photo
voted = by._one_light(cg.photos(four)); by.lit_in_photo = kept_by
say(voted=voted[None], right=[[to_right(one) for one in look] for look in (framed, kept)], doubts=[one.name for one in framed if 'lit from the right' in (one.doubt or '')])`);
    expect(right).toEqual([[true, true, true, true], [true, true, true, true]]);
    expect(doubts).toEqual(['product-bowl']);
    // A photo on which the tool stops has no vote, and the others have theirs.
    expect(voted).toBe('left');
  });

  it('leaves a thing that its photo cuts off on the edge where it was, among others whose shadows fall to one side, also of two photos of one name', async () => {
    const { cut, twins } = await facts<{ cut: unknown[]; twins: number }>(`
half = np.ascontiguousarray(seven['product-mug'][:, 78:]); look = cg.same({**seven, 'half a mug': half}, ground='#f4f1ec')
of = {one.name: one for one in look}['half a mug']
import cg.one_look as by
twice = cg.photos(seven); twice[1].name = twice[0].name
say(cut=[len(look), len(look.left), list(of.size), bool((of.mask()[:, :2] > 0.5).any())], twins=len(by._one_light(twice)))`);
    expect(cut).toEqual([8, 0, [114, 240], true]);
    expect(twins).toBe(8);
  });

  it('stands a thing on its body and not on a loose thread', async () => {
    const { body, thread } = await facts<{ body: number; thread: number }>(`
drawn = np.full((200, 200, 4), (214, 214, 214, 255), np.uint8); drawn[50:150, 40:160, :3] = (190, 40, 40); drawn[150:162, 99:101, :3] = (190, 40, 40)
rows = (np.abs(cg.same({'block': drawn}, ground='#2f9e6e', size=(240, 240), fills=0.5, foot=0.8, shadow=0)[0].img[..., :3].astype(int) - (0x2f, 0x9e, 0x6e)).max(-1) > 40).sum(1)
say(body=np.flatnonzero(rows > 20)[-1] + 1, thread=np.flatnonzero(rows)[-1] + 1)`);
    expect(Math.abs(body - 192)).toBeLessThanOrEqual(1);
    expect(thread).toBeGreaterThan(198);
  });

  it('leaves a photo of whose thing a part was lost, says where, and takes a better cut-out in its place', async () => {
    know.mockImplementationOnce(byColor);
    const { cut, lost, mended } = await facts<{ cut: unknown[]; lost: string[][]; mended: { doubt: string; foot: number } }>(`
some = cg.photos({'shoe': soled, 'product-mug': seven['product-mug']})
lost = [(one.name, one.why) for one in cg.same(some, **how).left]
cut = some[0].cut
whole = np.zeros((300, 300), np.float32); whole[90:215, 60:240] = 1
some[0].img = cg.cutout(some[0].img, mask=whole)
shoe = cg.same(some, **how)[0]
say(cut=[cut.ok, cut.sure, cut.why[:25]], lost=lost, mended=dict(doubt=shoe.doubt, foot=stands(shoe.img)['foot'], white=bool((shoe.img[170:190, 120, :3] > 230).all())))`);
    expect(lost).toEqual([['shoe', expect.stringMatching(/seems to be left out of the mask at the bottom at \(6\d, 18\d, 2[34]\d, 21\d\)/u)]]);
    // Who takes the cut-out by itself hears of it as well.
    expect(cut).toEqual([false, false, 'A part of the thing seems']);
    expect(mended).toEqual({ doubt: '', foot: 192, white: true });
  });

  it('takes a cut-out that a second finder saw in spite of such a part, unless the app is in doubt about it, too, and believes whoever looked', async () => {
    const said: unknown[] = [];
    for (const [from, doubt, isPassing] of [[20, '', false], [21, 'It may be ragged.', false], [22, '', true]] as const) {
      know.mockImplementationOnce(async (...given) => { const kept = await byColor(...given); return { ...kept, facts: { ...kept.facts, doubt }, isSeenTwice: !isPassing, isPassing }; });
      said.push(await facts(`
some = cg.photos({'shoe': np.ascontiguousarray(soled[:, ${from.toString()}:])})
look = cg.same(some, **how)
some[0].img = some[0].cut
say(made=[one.doubt for one in look], left=[one.why for one in look.left], trusted=len(cg.same(some, **how)))`));
    }
    const part = 'A part of the thing seems to be left out', isSaid = (...all: readonly string[]): unknown => expect.stringMatching(new RegExp(all.join('.*'), 'u'));
    expect(said).toEqual([{ made: [isSaid(part)], left: [], trusted: 1 }, { made: [], left: [isSaid(part, 'It may be ragged')], trusted: 1 }, { made: [], left: [isSaid(part, 'too busy for a second look')], trusted: 1 }]);
  });

  it('has the edge that the networks draw for a photo, says nothing more of the old one, and asks for it once; a face that its light told from the ground is not for them to open', async () => {
    const ragged = 'Its outline misses the edge in the photo at many short stretches: it may be ragged.', lit = 'It was open at the middle and is filled there, for the light in the opening is not that of the ground round it: see whether it is solid.';
    know.mockImplementationOnce(async (...given) => { const kept = await byColor(...given); return { ...kept, facts: { ...kept.facts, doubt: `${ragged} ${lit}` }, isSeenTwice: true }; });
    drawn.mockClear().mockReturnValueOnce(true);
    const { cut, same } = await facts<{ cut: unknown; same: unknown }>(`
one = cg.photos({'mug': np.ascontiguousarray(seven['product-mug'][:, 3:])})
first = one[0].cut
say(cut=[first.is_drawn, first.why, int(first[..., 3].max())], same=[int(one[0].cut[..., 3].max()), len(cg.same(one, **how).left)])`);
    expect([cut, same, drawn.mock.calls]).toEqual([[true, lit, 250], [250, 0], [[true]]]);
  });

  it('keeps one hand for a set when room is lacking, says so once in the plural, and carries it across further steps', async () => {
    const busyOne = 'Its edge is that of the mask and may be finer another time: the networks that draw it stayed out, for another large model is in memory on this Mac.';
    const busySet = 'Their edges are those of the masks and may be finer another time: the networks that draw them stayed out, for another large model is in memory on this Mac.';
    // Room opens right after photo 1 stays out: photos 2 and 3 must still keep the mask edge (one hand).
    drawn.mockClear().mockImplementation(() => (drawn.mock.calls.length === 1 ? busyOne : true));
    try {
      const { finished, printed, why } = await desk.run(`
pair = {f'{name} edge': np.ascontiguousarray(seven[name][:, 5:]) for name in ('product-mug', 'product-bowl', 'product-vase')}
look = cg.same(pair, **how)
step2 = cg.each(look, lambda one: one.img[:120, :120])
lit = cg.same(step2, light=True)
say(doubts=[one.doubt for one in look])
cg.finish(lit, 'One look.')`);
      expect(why).toBeNull();
      const lines = printed.trim().split('\n'), { doubts } = JSON.parse(lines.at(-1)!) as { doubts: string[] };
      expect(doubts).toEqual(['', '', '']);
      expect(drawn.mock.calls).toHaveLength(1);
      expect(lines.filter((line) => line.includes(busySet))).toHaveLength(1);
      expect(finished?.note.split(busySet)).toHaveLength(2);
      expect(finished?.note).not.toContain(busyOne);
      expect(finished?.note).not.toMatch(/product-(?:mug|bowl|vase) edge/u);

      // cg.each with one.thing() prints the plural note once (without the shared-text hint) and reaches cg.finish once.
      drawn.mockClear().mockImplementation(() => (drawn.mock.calls.length === 1 ? busyOne : true));
      const eachRun = await desk.run(`
pair2 = {f'{name} each': np.ascontiguousarray(seven[name][:, 6:]) for name in ('product-mug', 'product-bowl', 'product-vase')}
cut = cg.each(pair2, lambda one: one.thing()[0])
say(max_alpha=[int(one.img[..., 3].max()) for one in cut])
cg.finish(cut, 'Cut each.')`);
      expect(eachRun.why).toBeNull();
      const eachLines = eachRun.printed.trim().split('\n'), { max_alpha: maxAlpha } = JSON.parse(eachLines.at(-1)!) as { max_alpha: number[] };
      expect(maxAlpha).toEqual([255, 255, 255]);
      expect(drawn.mock.calls).toHaveLength(1);
      expect(eachLines.filter((line) => line.includes(busySet))).toHaveLength(1);
      expect(eachRun.printed).not.toContain('open it with "a"');
      expect(eachRun.finished?.note.split(busySet)).toHaveLength(2);
    } finally { drawn.mockImplementation(() => false); }
  });

  it('reckons what is usual without a cut-out that lost a part', async () => {
    const mug = `{f'mug {n}': np.ascontiguousarray(np.roll(seven['product-mug'], n, 1)) for n in range(3)}`;
    // More of them than of the whole ones: counted, they would be what is usual.
    for (let n = 0; n < 4; n += 1) know.mockImplementationOnce(byColor);
    const { foot, left, whole } = await facts<{ foot: number; left: number; whole: number }>(`
lost = {f'shoe {n}': np.ascontiguousarray(soled[:, n:]) for n in range(23, 27)}
say(left=len(cg.same(lost, **how).left), foot=cg.usual({**lost, **${mug}}).foot, whole=cg.usual(${mug}).foot)`);
    expect([left, foot]).toEqual([4, whole]);
  });

  it('leaves no photo out for what it cannot be sure of where other things are around it, and says what to look at', async () => {
    const { left, made } = await facts<{ left: string[]; made: [string, string][] }>(`
mug = seven['product-mug'][:, 78:].copy()
h, w = mug.shape[:2]
rows, across = np.mgrid[0:h, 0:w]
page = np.abs(mug[..., :3].astype(int) - mug[2, -2, :3]).max(-1) < 30
mug[page, :3] = np.clip(mug[page, :3].astype(int) + 14 * np.sign(np.sin(rows / 3) * np.sin(across / 4))[page][:, None].astype(int), 0, 255)
one = cg.photos({'half a mug': mug})
look = cg.same(one, **how)
say(made=[(one.kind, two.doubt) for one, two in zip(one, look)], left=[one.why for one in look.left])`);
    expect(left).toEqual([]);
    expect(made).toEqual([['scene', expect.stringContaining('reaches the edge of the photo')]]);
  });

  it('names the dark photo, the logo and two unlike things for what they are, and no good one', async () => {
    const { left, odd, papers } = await facts<{ left: string[]; odd: Record<string, string>; papers: Record<string, string> }>(`
mug = seven['product-mug']
many = {f'mug {n}': np.ascontiguousarray(np.roll(mug, 2 * n, 1)) for n in range(5)}
dark = mug.copy(); dark[..., :3] = np.rint(mug[..., :3] * 0.35)
def two(a, b):
    page = np.full((240, 192, 4), (230, 230, 230, 255), np.uint8); page[110:180, 20:80, :3] = a; page[110:180, 110:170, :3] = b
    return page
logo = np.full((240, 192, 4), 255, np.uint8); logo[60:150, 40:150, :3] = (200, 30, 60); logo[160:170, 40:150, :3] = 20
red = mug.copy(); red[..., :3] = np.clip(mug[..., :3] * (np.array((90, 40, 30)) / mug[2, 2, :3]), 0, 255)
some = {**many, 'dark': dark, 'unlike': two((190, 40, 40), (30, 60, 160)), 'a pair': two((190, 40, 40), (184, 44, 42)), 'logo': logo}
# The drawn ones have no grain, which is how a drawing is known.
grain = np.random.default_rng(1).normal(0, 6, (240, 192, 1))
for name in ('unlike', 'a pair'): some[name][..., :3] = np.clip(some[name][..., :3] + grain, 0, 255)
say(papers={one.name: one.why for one in cg.usual({**many, 'dark': dark, 'red paper': red}).odd}, odd={one.name: one.why for one in cg.usual(some).odd}, left=[one.name for one in cg.same(some, **how).left])`);
    expect(odd.dark).toMatch(/^it is much darker than the others \(its light is 0\.\d+, and 0\.\d+ is usual\)$/u);
    expect(papers).toEqual({ dark: expect.stringMatching(/^it is much darker than the others \([^;]+$/u) as string, 'red paper': expect.stringContaining('another ground') as string });
    expect(papers['red paper']).toMatch(/^it has another ground than the others \(#[0-9a-f]{6}, and #[0-9a-f]{6} is usual\)$/u);
    expect(odd.logo).toContain('a drawing of flat colors');
    expect(odd.unlike).toContain('look at this one: more than one thing');
    expect(odd['a pair'] ?? '').not.toContain('more than one thing');
    expect(Object.keys(odd).filter((name) => name.startsWith('mug'))).toEqual([]);
    expect(left).toEqual(['logo']);
  });

  it('names given photos of a kind that it cannot open, also to the person', async () => {
    writeFileSync(join(at, 'given', 'IMG 1.gif'), 'x');
    const { finished, printed } = await desk.run("some = cg.photos()\nprint(len(some), [one.name for one in some.left])\ncg.finish(some[0].img[:20, :20], 'Done.')");
    rmSync(join(at, 'given', 'IMG 1.gif'));
    expect(printed).toContain("7 ['IMG 1.gif']");
    expect(finished?.note).toMatch(/Left out: .*IMG 1\.gif: a file of this kind cannot be opened here/u);
  });

  it('makes the good photos where others cannot be read, and names each of those with why, also to the person', async () => {
    const whole = readFileSync(join(SAMPLES, 'sample-product-mug.jpg')), bad = { 'cut.jpg': whole.subarray(0, 20_000), 'empty.png': '', 'notes.jpg': 'no picture', 'page.psd': whole.subarray(0, 900), 'void.psd': '' }, names = Object.keys(bad);
    for (const [name, bytes] of Object.entries(bad)) writeFileSync(join(at, 'given', name), bytes);
    try {
      const good = ['sample-product-mug.jpg', 'sample-product-bowl.jpg'], { finished, printed, why } = await desk.run(`
given, named = cg.photos(), cg.photos(${JSON.stringify([good[0], ...names, good[1]])})
look = cg.same(${JSON.stringify([good[0], ...names, good[1]])}, ground='#2f9e6e', size=(120, 120), fills=0.6, foot=0.8, shadow=0)
again = cg.same(given, ground='#2f9e6e', size=(120, 120), fills=0.6, foot=0.8, shadow=0)
from cg.sets import set_of
from cg.sheet import _names_of
sheet = cg.sheet(${JSON.stringify([good[0], ...names, good[1]])}, columns=2, names=False, width=400)
say(given=[len(given), [one.name for one in given.left]], named=[one.name for one in named], usual=cg.usual(named).size is not None, look=[one.name for one in look], left={one.name: one.why for one in look.left}, sheet=[sheet.shape[1], _names_of(set_of(${JSON.stringify([good[0], ...names, good[1]])}), list('abcdefg'))], again=[one.name for one in again.left][:3])
cg.finish(look, 'One look.')`);
      expect(why).toBeNull();
      expect(JSON.parse(printed.trim().split('\n').at(-1)!)).toEqual({
        given: [7, ['cut.jpg', 'empty.png', 'notes.jpg']], named: good, usual: true, look: good, sheet: [400, ['a', 'g']], again: ['cut.jpg', 'empty.png', 'notes.jpg'],
        left: { 'cut.jpg': 'it is damaged or not whole', 'empty.png': 'it is empty', 'notes.jpg': 'it is no picture that can be read here', 'page.psd': 'it is damaged, or no layered file', 'void.psd': 'it is empty' },
      });
      expect(finished?.files).toEqual(good);
      expect(finished?.note).toMatch(/^One look\. .*Left out: .*cut\.jpg: it is damaged or not whole; empty\.png: it is empty; notes\.jpg: .*; page\.psd: .*; void\.psd: it is empty[.;]/u);
      // None at all is a refusal, and one file by itself is named.
      expect((await desk.run("cg.same(['cut.jpg', 'void.psd'])")).why).toContain('cg.same: none of these can be read: cut.jpg: it is damaged or not whole; void.psd: it is empty.');
      for (const [name, said] of [['cut.jpg', 'is damaged or not whole'], ['empty.png', 'is empty'], ['page.psd', 'is damaged, or no layered file']] as const) expect((await desk.run(`cg.open('${name}')`)).why).toContain(`cg.open: '${name}' ${said}.`);
    } finally { for (const name of names) rmSync(join(at, 'given', name)); }
  });

  it('changes only what is named: on their own grounds the things come to one size and foot line, and the ground goes on where there is none', async () => {
    const { made, off, seam } = await facts<{ made: { fills: number; foot: number }[]; off: number; seam: number }>(`
own = {name: seven[name] for name in ('product-lamp', 'product-mug')}
look = cg.same(own, size=(240, 240), fills=0.6, foot=0.85)
low = cg.same({'mug': seven['product-mug']}, foot=0.98)[0].img
rows = low[..., :3].astype(int)[:, :8].mean((1, 2))
say(made=[stands(one.img) for one in look], off=max(np.abs(one.img[2:16, 2:16, :3].mean((0, 1)) - own[one.name][2:12, 2:12, :3].mean((0, 1))).max() for one in look), seam=np.abs(np.diff(rows)).max())`);
    for (const { fills, foot } of made) { expect(Math.abs(fills - 0.6)).toBeLessThan(0.012); expect(Math.abs(foot - 204)).toBeLessThanOrEqual(2); }
    expect(off).toBeLessThan(12);
    expect(seam).toBeLessThan(5);
  });

  it('makes a dark photo as light as the others, and no good one darker', async () => {
    const said = await facts<{ was: number; now: number; good: number; bright: number }>(`
dark = seven['product-mug'].copy(); dark[..., :3] = dark[..., :3] * 0.55
bright = np.full((180, 144, 4), 255, np.uint8); bright[60:140, 40:100, :3] = (60, 90, 160)
look = {one.name: one.img[..., :3].astype(float) for one in cg.same({'dark': dark, 'bright': bright, **{name: seven[name] for name in ('product-mug', 'product-bowl', 'product-vase', 'product-lamp')}}, light=True)}
mug = seven['product-mug'][..., :3]
say(was=mug.mean() - dark[..., :3].mean(), now=abs(look['product-mug'].mean() - look['dark'].mean()), good=min((look[name] - seven[name][..., :3]).mean() for name in ('product-mug', 'product-bowl', 'product-lamp')), bright=np.abs(look['bright'] - bright[..., :3]).max())`);
    expect(said.was).toBeGreaterThan(60);
    expect(said.now).toBeLessThan(12);
    expect(said.good).toBeGreaterThanOrEqual(0);
    // Lighter than is usual among them: it stays so.
    expect(said.bright).toBe(0);
  });

  it('knows what is usual, which photo stands apart and which is there twice', async () => {
    const said = await facts<{ foot: number; odd: string[]; twice: string[][] }>(`
mug = seven['product-mug']
row = {f'mug {n}': np.roll(mug, n, 1) for n in range(5)}
high = np.roll(mug, -36, 0); high[-36:] = mug[-37:-36]
usual = cg.usual({**row, 'high': high, 'saved again': cv2.resize(row['mug 0'], (144, 180), interpolation=cv2.INTER_AREA)})
say(foot=usual.foot, odd=[one.name for one in usual.odd], twice=usual.twice)`);
    expect(said.foot).toBeCloseTo(0.8, 1);
    expect(said.odd).toEqual(['high']);
    expect(said.twice.some((some) => some.includes('mug 0') && some.includes('saved again'))).toBe(true);
  });

  it('cuts no photo twice, not even one that it made itself and gets back as a plain array', async () => {
    expect((await desk.run("first = cg.same({name: seven[name] for name in ('product-bowl', 'product-mug')}, ground='#f0e8dc', size=(200, 200), fills=0.6, foot=0.8)")).why).toBeNull();
    const before = know.mock.calls.length;
    const { made } = await facts<{ made: number[][] }>(`
again = cg.same([one.img for one in first], ground='#2f9e6e', size=(200, 200), fills=0.5, foot=0.9, shadow=0)
say(made=[[stands(one.img)['fills'], stands(one.img)['foot']] for one in again])`);
    expect(know.mock.calls.length).toBe(before);
    for (const [fills, foot] of made) { expect(Math.abs(fills! - 0.5)).toBeLessThan(0.012); expect(Math.abs(foot! - 180)).toBeLessThanOrEqual(2); }
  });

  it('lays out a page to the pixel: cells, and what is made as large as a place', async () => {
    const said = await facts<{ wrong: unknown[]; fits: boolean[]; row: number[][]; sheet: number[] }>(`
wrong, dice = [], np.random.default_rng(4)
for _ in range(200):
    width, height = (int(one) for one in dice.integers(90, 2000, 2))
    rows, columns, gutter, margin = (int(dice.integers(least, most)) for least, most in ((1, 9), (1, 9), (0, 9), (0, 9)))
    cells = cg.grid((width, height), rows, columns, gutter, margin)
    across, down = [cells.at(0, n) for n in range(columns)], [cells.at(n, 0) for n in range(rows)]
    for line, a, b, end in ((across, 0, 2, width), (down, 1, 3, height)):
        sides = [cell[b] - cell[a] for cell in line]
        if (line[0][a], line[-1][b]) != (margin, end - margin) or max(sides) - min(sides) > 1 or any(two[a] - one[b] != gutter for one, two in zip(line, line[1:])): wrong.append((width, height, rows, columns))
wide, narrow = cg.grid((400, 90), 1, [3, 1])
plate = np.full((30, 60, 4), 255, np.uint8); plate[:, 30:] = (0, 0, 0, 255)
cut = np.zeros((90, 90, 4), np.uint8); cut[20:50, 10:70] = plate
inside, corner = cg.fit(cut, (100, 100, 220, 200), at=(1, 1))
full, at = cg.fit(plate, (0, 0, 50, 50), cover=True, at=(0, .5))
row = [(at[0], at[1], at[0] + img.shape[1], at[1] + img.shape[0]) for img, at in cg.fit([plate, plate[:, :30], cut], (10, 10, 210, 60), at=(0, 1))]
sheet = cg.sheet([plate, plate, plate], columns=2, gutter=10, width=230, names=False, ground='#ff0000')
is_red = (sheet == (255, 0, 0, 255)).all(-1)
say(wrong=wrong, row=row, sheet=[*sheet.shape, *np.flatnonzero(~is_red.all(0))[[0, -1]], *np.flatnonzero(~is_red.all(1))[[0, -1]], int(is_red[:60].all(0).sum())],
    fits=[wide[2] - narrow[0] == 0, wide[2] == 300, inside.shape == (60, 120, 4), corner == (100, 140), full.shape == (50, 50, 4), at == (0, 0), bool((full[:, :45, 0] == 255).all())])`);
    expect(said.wrong).toEqual([]);
    expect(said.fits).toEqual(said.fits.map(() => true));
    const [first, second, third] = said.row as [number[], number[], number[]];
    // Equally high, on one line, with the same room between.
    expect(new Set(said.row.map(([, top, , foot]) => `${top!} ${foot!}`)).size).toBe(1);
    expect([first[0], first[3], third[2]]).toEqual([10, 60, 210]);
    expect(Math.abs((second[0]! - first[2]!) - (third[0]! - second[2]!))).toBeLessThanOrEqual(1);
    expect(said.sheet).toEqual([130, 230, 4, 10, 219, 10, 119, 30]);
  });

  it('says why a wrong call is wrong, with the help of the function', async () => {
    for (const [code, why, help] of [
      ["cg.photos(['none.jpg'])", 'there is no photo', '.fills'], ['cg.same(seven, fills=70)', 'fills must be a number from 0.01 to 1', 'the same foot line|one foot line'], ['cg.same(seven, shadow=0.5, foot=0.8)', 'name that, too', 'one look'],
      ['cg.sheet(seven, columns=0)', 'columns must be', 'equal cells'], ['cg.usual([])', '1 to 1000 photos', 'in common'],
    ] as const) { const { why: said } = await desk.run(code); expect(said).toContain(why); expect(said).toMatch(new RegExp(help, 'u')); }
  });
});
