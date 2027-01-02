/** cg.paragraph, text_size, text_on_arc, plate and write_on, called by cells in the locked Python: with the real kit and a block for each letter, and at the end with the letters of the app's own box, which starts Electron. */
import { createHash } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ran } from '@/lib/automation/programBox/kit/lines.harness';
import { cut } from '@/lib/automation/programBox/kit/pictures';
import { ProgramBoxError, type ProgramBoxResult } from '@/lib/automation/programBox/programBox';

import { letters as bars } from '../ask/askKit.harness';
import { canTestDesk } from '../pydesk/lockedPython';
import { openPyDesk, type CellResult, type PyDesk } from '../pydesk/pyDesk';
import { canTestBox } from './boxPort';
import { lettersInBox, type DeskLetters, type RunInBox } from './pyDeskLetters';
import { moreTools } from './pyDeskToolsMore';
import { wordTools } from './pyDeskWords';

const MUG = resolve(import.meta.dirname, '../../../src/ui/hub/samples/sample-product-mug.jpg');
const no = (): Promise<never> => Promise.reject(new Error('Not asked here.'));
const SAID = 'Fired twice, then glazed by hand in a small workshop by the sea. No two of them are "the same".\nWash it by hand.';
/** `body`: a box around the mug with its handle. `told`: the layers of a saved file, the topmost last. */
const BEGIN = `
import glance, hashlib, json
from psd_tools import PSDImage
mug = cv2.resize(cg.open('sample-product-mug.jpg'), None, fx=0.5, fy=0.5, interpolation=cv2.INTER_AREA)
body = np.zeros(mug.shape[:2]); body[240:640, 155:585] = 1
said = ${JSON.stringify(SAID)}
def say(**facts): print(json.dumps(facts, default=float))
def print_of(img): return f'{img.shape[1]} {img.shape[0]} {hashlib.sha256(img[..., 3].tobytes()).hexdigest()}'
def told(page):
    def of(one):
        if one.kind != 'type': return [one.kind, one.name, one.parent.name]
        run, line = one.engine_dict['StyleRun']['RunArray'][0]['StyleSheet']['StyleSheetData'], one.engine_dict['ParagraphRun']['RunArray'][0]['ParagraphSheet']['Properties']
        return [one.kind, one.name, one.parent.name, one.text, int(line.get('Justification', 0)), round(run['Leading'], 2)]
    return [of(one) for one in PSDImage.open(page.save('page.psd')).descendants()]
`;

/** The box without Electron around it. There a program's own names give way to the kit's, so it stands in braces of its own. */
const runHere: RunInBox = async (program, _, given = {}) => {
  const files = Object.fromEntries(Object.entries(given).map(([name, one]) => ['data' in one ? { ...one, left: 0, top: 0, data: new Uint8ClampedArray(one.data) } : one.bytes].map((own) => [name, own] as const)[0]!));
  try { const { results, said } = await ran(`{${program}}`, [], { files }); return { results: results as ProgramBoxResult[], answer: said(), printed: '' }; } catch (error) { throw new ProgramBoxError('program', (error as Error).message); }
};
const drawn: DeskLetters = { set: ({ text, ...how }) => Promise.resolve({ picture: cut(bars(text, how)!), text }), close: () => undefined };
const openWith = (folder: string, letters: DeskLetters, run: RunInBox): Promise<PyDesk> => openPyDesk({ folder, photos: [MUG], tools: { name: 'the kit', find: no, cutout: no, more: { ...moreTools(letters), ...wordTools(run) }, close: letters.close } });
/** What the kit's own function draws, as `print_of` tells it: its size, and the print of how much is painted on each pixel. */
async function byKit(run: RunInBox, call: string): Promise<string> {
  const { results: [made] } = await run(`savePicture(${call}, 'kit.png'); answer({say: 'Set.'});`, new AbortController().signal);
  if (made?.kind !== 'picture') throw new Error('The kit gave no picture.');
  return `${made.width.toString()} ${made.height.toString()} ${createHash('sha256').update(Uint8Array.from({ length: made.width * made.height }, (_, p) => made.bytes[p * 4 + 3]!)).digest('hex')}`;
}

describe.runIf(canTestDesk())('words beyond one line', () => {
  let at = '', desk: PyDesk;
  const run = async (code: string): Promise<CellResult> => desk.run(code);
  const facts = async <T extends Record<string, unknown>>(code: string): Promise<T> => { const { printed, why } = await run(code); expect(why).toBeNull(); return JSON.parse(printed.trim().split('\n').at(-1)!) as T; };
  beforeAll(async () => {
    at = realpathSync(mkdtempSync(join(tmpdir(), 'py-words-')));
    desk = await openWith(at, drawn, runHere);
    expect((await run(BEGIN)).why).toBeNull();
  });
  afterAll(async () => { await desk.close(); rmSync(at, { recursive: true, force: true }); });

  it('sets a paragraph no wider than its width, as the kit sets it', async () => {
    const ways = [['left', 0], ['center', 0], ['right', 9]] as const;
    const { prints, wide } = await facts<{ prints: string[]; wide: number[] }>(`all = [cg.paragraph(said, 500, 33, '#336699', 'Georgia', False, align, gap) for align, gap in (${ways.map(([align, gap]) => `('${align}', ${gap.toString()})`).join(', ')})]
say(prints=[print_of(one) for one in all], wide=[one.shape[1] for one in all])`);
    for (const one of wide) { expect(one).toBeLessThanOrEqual(500); expect(one).toBeGreaterThan(400); }
    for (const [n, [align, lineGap]] of ways.entries()) expect(prints[n]).toBe(await byKit(runHere, `px.text(${JSON.stringify(SAID)}, ${JSON.stringify({ height: 33, width: 500, font: 'Georgia', align, lineGap })})`));
  });

  it('keeps a paragraph as one text in a saved file, with its lines, their alignment and their gap, wherever it lies', async () => {
    const { layers } = await facts<{ layers: (string | number)[][] }>(`
page = cg.doc(900, 1200)
for n, (align, gap) in enumerate((('left', 0), ('center', 0), ('right', 9))):
    one = cg.paragraph(said, 500, 33, '#336699', 'Georgia', False, align, gap)
    page.add(one, align, at=((900 - one.shape[1]) // 2 if align == 'left' else 20, 40 + 300 * n))
say(layers=told(page))`);
    const text = 'Fired twice, then glazed\rby hand in a small\rworkshop by the sea. No\rtwo of them are “the\rsame”.\rWash it by hand.';
    expect(layers).toEqual([['type', 'left', 'Root', text, 0, 41.25], ['type', 'center', 'Root', text, 2, 41.25], ['type', 'right', 'Root', text, 1, 50.25]]);
  });

  it('makes letters as large as they fit into a room, and tells the size of words before they are set', async () => {
    const said = await facts<{ fits: number[]; larger: number[]; size: number[]; set: number[] }>(`
one = cg.paragraph(said, 500, height=180)
say(fits=one.shape[1::-1], larger=cg.text_size(said, one.said['size'] + 1, width=500), size=cg.text_size('Fresh today', 60, font='Georgia'), set=cg.text('Fresh today', 60, 'teal', font='Georgia').shape[1::-1])`);
    expect(said.fits[0]).toBeLessThanOrEqual(500);
    expect(said.fits[1]).toBeLessThanOrEqual(180);
    expect(said.larger[1]).toBeGreaterThan(180);
    expect(said.size).toEqual(said.set);
  });

  it('lays words on a plate, a pill or a badge as the kit does, and they stay text beside their plate', async () => {
    const { layers, prints } = await facts<{ prints: string[]; layers: (string | number)[][] }>(`
badge, pill = cg.plate('Back in stock', 54, '#c2452f', shape='round'), cg.plate('New', 40, '#f5c542', shape='pill')
note = cg.plate(cg.paragraph(said, 400, 24), color='#efe7d8')
page = cg.doc(900, 900); page.add(badge, 'Badge', at=(40, 40)); page.add(note, 'Note', at=(200, 400))
layers = told(page)
glance.file_words('page.psd', ['a badge with the words Back in stock'], True, [])
say(prints=[print_of(badge), print_of(pill)], layers=layers)`);
    expect(prints).toEqual([await byKit(runHere, "px.badge('Back in stock', {height: 54})"), await byKit(runHere, "px.badge('New', {height: 40, shape: 'pill'})")]);
    expect(layers).toEqual([
      ['group', 'Badge', 'Root'], ['pixel', 'Plate', 'Badge'], ['type', 'Back in stock', 'Badge', 'Back\rin\rstock', 2, 67.5],
      ['group', 'Note', 'Root'], ['pixel', 'Plate', 'Note'], ['type', expect.stringMatching(/^Fired twice/u), 'Note', expect.stringMatching(/\rWash it by hand\.$/u), 0, 30],
    ]);
    expect((await run("glance.file_words('page.psd', ['a badge with the words Back in stock'], True, [])")).printed.trim()).toBe('null');
  });

  it('sets words round a circle, and says that they are no text in a file', async () => {
    const { printed, why } = await run(`
def ring(one):
    ys, xs = np.nonzero(one[..., 3] > 127); far = np.hypot(xs + 0.5 - one.shape[1] / 2, ys + 0.5 - one.shape[0] / 2); return [float(far.min()), float(far.max()), float(ys.mean() / one.shape[0])]
over, below = cg.text_on_arc('BAKED EVERY MORNING', 170, 40), cg.text_on_arc('since 1974', 170, 40, upward=False)
page = cg.doc(500, 500); page.add(over, 'Arc')
say(over=ring(over), below=ring(below))`);
    expect(why).toBeNull();
    const [note, last] = printed.trim().split('\n'), { below, over } = JSON.parse(last!) as Record<'over' | 'below', [number, number, number]>;
    expect(note).toContain('"Arc" goes in as one picture and no text: on an arc');
    for (const [near, far] of [over, below]) { expect(near).toBeGreaterThan(145); expect(far).toBeLessThan(195); }
    expect([over[2] < 0.4, below[2] > 0.6]).toEqual([true, true]);
  });

  it('lays words round a circle by its middle, also a copy of them, and by the corner of the letters as ever, with a word about it', async () => {
    const { same, off } = await facts<{ same: boolean[]; off: number[][] }>(`
page = np.zeros((420, 420, 4), np.uint8); page[:] = (34, 48, 74, 255); off, same = [], []
for up in (True, False):
    arc = cg.text_on_arc('MADE BY HAND', 150, 44, color='#ffffff', upward=up); x, y = 210 - arc.shape[1] // 2, 210 - arc.shape[0] // 2
    x0, y0 = [int(one.min()) for one in np.nonzero(arc[..., 3])][::-1]; laid = cg.lay(arc, page, circle=(210, 210))
    same += [bool((laid == other).all()) for other in (cg.lay(arc.copy(), page, circle=(210, 210)), cg.lay(np.array(arc), page, circle=(210, 210)))]
    for one, r in ((laid, 1), (cg.lay(arc, page, at=(x + x0, y + y0)), 1), (cg.shadow(arc, ground=page, at=(x + x0, y + y0), kind='wall'), 1), (cg.lay(arc, page, circle=(210, 210), scale=0.5), 2)):
        ys, xs = np.nonzero(one[..., 0] > 200); far = np.hypot(xs + 0.5 - 210, ys + 0.5 - 210) * r; off.append([float(far.min()), float(far.max())])
say(off=off, same=same)`);
    expect(same).toEqual(same.map(() => true));
    for (const [near, far] of off) { expect(near).toBeGreaterThan(122); expect(far).toBeLessThan(178); }
    const at = (arc: string) => desk.run(`arc = cg.text_on_arc('MADE', 150, 44)\ncg.lay(${arc}, np.full((500, 500, 4), 255, np.uint8), at=(60, 60))`);
    for (const arc of ['arc', 'arc.copy()']) expect((await at(arc)).printed).toMatch(/corner of the letters.*circle=\(x, y\)/u);
    expect((await at('arc[20:, 20:]')).printed).not.toContain('circle');
  });

  it('writes a badge and then a price on a photo: beside the thing, beside each other, and nothing else changes', async () => {
    const said = await facts<{ on: number; meet: boolean; beside: number; layer: number; ok: boolean[]; strip: number[] }>(`
badge = cg.write_on(mug, '20% off', keep=body, kind='badge', at='top right')
price = cg.write_on(badge, '$24', kind='price', was='$30', at='top right')
def box(one): made = np.zeros(mug.shape[:2], bool); made[one.box[1]:one.box[3], one.box[0]:one.box[2]] = True; return made
off = np.abs(badge.astype(int) - mug).max(-1)
laid = cg.lay(badge.layer, mug)
strip = cg.write_on(mug, ['Back in stock', '$32'], keep=cg.cutout(mug, mask=body), kind='strip', size=(1080, 1350))
say(on=max(off[body > 0].max(), np.abs(price.astype(int) - badge).max(-1)[(body > 0) | box(badge)].max()), meet=bool((box(badge) & box(price)).any()), beside=off[~box(badge)].max(), layer=np.abs(laid.astype(int) - badge).max(), ok=[badge.ok, price.ok, strip.ok], strip=strip.shape)`);
    expect(said).toMatchObject({ on: 0, meet: false, beside: 0, ok: [true, true, true], strip: [1350, 1080, 4] });
    expect(said.layer).toBeLessThanOrEqual(2);
  });

  it('tells that a color which does not stand out cost a darker or lighter ground', async () => {
    const said = await facts<{ ok: boolean[]; why: string[]; far: number[] }>(`
pale = 'rgb(%d,%d,%d)' % tuple(int(one) for one in np.median(mug[:80, :, :3].reshape(-1, 3), 0))
def far(one): moved = np.abs(one.astype(int) - mug).max(-1) > 8; moved[one.box[1]:one.box[3], one.box[0]:one.box[2]] = False; return float(moved.mean())
own, asked = cg.write_on(mug, 'New in', keep=body, at='top'), cg.write_on(mug, 'New in', keep=body, at='top', color=pale)
say(ok=[own.ok, asked.ok], why=[own.why, asked.why], far=[far(own), far(asked)])`);
    expect(said.far[1]).toBeGreaterThan(0.02);
    expect([said.ok, said.why]).toEqual([[true, false], ['', expect.stringMatching(/made (?:darker|lighter) around them, on \d+ % of it/u)]]);
  });

  it('says as a doubt where words could not stand where they were asked for', async () => {
    const { printed, steps } = await run("made = cg.write_on(mug, 'HI', keep=body, at='middle'); say(ok=made.ok, why=made.why)");
    expect(JSON.parse(printed.trim().split('\n').at(-1)!)).toEqual({ ok: false, why: expect.stringContaining('do not stand in the middle') });
    expect(steps.map(({ certain, tool }) => [tool, certain])).toEqual([['write_on', false]]);
  });

  it('sets words where they were asked for: in a place, and under a thing', async () => {
    const { room, under } = await facts<{ room: number[]; under: number[] }>(`say(room=cg.write_on(mug, 'Morning mug', at=(40, 40, 600, 160)).box, under=cg.write_on(mug, 'Set of two', at={'under': body}, kind='caption').box)`);
    expect([room[0]! >= 40, room[1]! >= 40, room[2]! <= 600, room[3]! <= 160]).toEqual([true, true, true, true]);
    expect(under[1]).toBeGreaterThanOrEqual(640);
    expect(Math.abs((under[0]! + under[2]!) / 2 - 370)).toBeLessThan(6);
  });

  it('sets words on one baseline with .baseline across sizes, paragraphs and plates, and keeps them text in a file', async () => {
    const said = await facts<{ aligned: number[]; none: (number | null)[]; baseOk: boolean; layers: (string | number)[][] }>(`
line = 220
big, small = cg.text('PRICE', 60, '#111111'), cg.text('only', 24, '#111111')
para = cg.paragraph('First line\\nSecond line', 300, 48, '#111111')
plated = cg.plate('New', 48, '#223344', shape='plate')
arc = cg.text_on_arc('ROUND', 120, 32)
def bottom_of(w):
    return int(np.flatnonzero((w[..., 3] > 0).any(1))[-1]) + 1
# With bars, the bottom of the first line of ink lies right on y = size * 1.25.
para_first = para[:para.baseline + 2]
pl_inner = next(own for _, own, _ in plated.parts if isinstance(own, cg.layers.Words))
pl_y = next(y for _, own, (_, y) in plated.parts if isinstance(own, cg.layers.Words))
aligned = [
    (line - big.baseline) + bottom_of(big),
    (line - small.baseline) + bottom_of(small),
    (line - para.baseline) + bottom_of(para_first),
    (line - plated.baseline) + pl_y + bottom_of(pl_inner),
]
page = cg.doc(900, 400)
page.add(big, 'Big', at=(20, line - big.baseline))
page.add(small, 'Small', at=(320, line - small.baseline))
page.add(plated, 'Plated', at=(500, line - plated.baseline))
say(aligned=aligned, none=[big.copy().baseline, big[1:].baseline, arc.baseline], baseOk=big[..., 3].base is big, layers=told(page))`);
    expect(said.aligned).toEqual([220, 220, 220, 220]);
    expect(said.none).toEqual([null, null, null]);
    expect(said.baseOk).toBe(true);
    expect(said.layers.map(([kind, name]) => [kind, name])).toEqual([
      ['type', 'Big'], ['type', 'Small'], ['group', 'Plated'], ['pixel', 'Plate'], ['type', 'New'],
    ]);
  });

  it('answers each call out of the store the second time', async () => {
    const code = "cg.paragraph('Once again', 90, 20); cg.plate('Once', 20); cg.text_on_arc('Once', 60, 20); cg.write_on(mug, 'Once', keep=body)";
    await run(code);
    expect((await run(code)).calls.map(({ isKept, tool }) => [tool, isKept])).toEqual(['paragraph', 'plate', 'text_on_arc', 'write_on'].map((tool) => [tool, true]));
  });

  it('says what is wrong with a call, with the few lines of help of that function', async () => {
    const calls: readonly (readonly [string, string, string])[] = [
      ["cg.paragraph('incomprehensibilities', 90, 40)", '“incomprehensibilities” alone is', 'fits them into width by height'], ["cg.paragraph('Hello', 90)", 'say either size', 'fits them into width by height'], ['cg.paragraph(said, 60, height=30)', 'do not fit there even in letters of 10', 'fits them into width by height'],
      ["cg.plate('Sale 🎉', 40)", 'a picture in colors of its own', 'which stay text'], ["cg.plate('New', 40, shape='star')", 'shape must be one of', 'which stay text'],
      ["cg.text_on_arc('a much too long line of words for so small a circle', 60, 40)", 'Take a larger radius', 'the middle of the circle'], ["cg.write_on(mug, 'Hello')", 'keep is needed', 'the calmest free place'],
      ["cg.write_on(mug, 'Hello', keep=[], at='somewhere')", 'at is a word such as', 'the calmest free place'], ["cg.write_on(mug, '$5', keep=[], kind='badge', was='$6')", 'was goes with price or tag, not with badge', 'the calmest free place'],
    ];
    for (const [code, wrong, help] of calls) { const { why } = await run(code); expect(why).toContain(wrong); expect(why).toContain(help); }
    // The call is right there, and a program may take another way.
    expect((await run("try: cg.write_on(mug, 'Hello', keep=(0, 0, 640, 800))\nexcept cg.NothingFound as error: print(error)")).printed).toContain('no free place for these words');
  });
});

it.runIf(canTestDesk() && canTestBox())('does the same with the real letters of this Mac', async () => {
  const at = realpathSync(mkdtempSync(join(tmpdir(), 'py-letters-'))), letters = lettersInBox(), desk = await openWith(at, letters, letters.run);
  try {
    await desk.run(BEGIN);
    const { printed, why } = await desk.run(`
one, badge = cg.paragraph(said, 500, 33, '#336699', 'Georgia', align='center'), cg.plate('Back in stock', 54, '#c2452f', shape='round')
page = cg.doc(900, 900); page.add(one, 'Text', at=(20, 40)); page.add(badge, 'Badge', at=(40, 400))
tag = cg.write_on(mug, '$24', keep=body, kind='tag')
say(wide=one.shape[1], prints=[print_of(one), print_of(badge)], layers=told(page), tag=[tag.ok, tag.box[3] <= 240 or tag.box[1] >= 640])`);
    expect(why).toBeNull();
    expect(JSON.parse(printed)).toMatchObject({
      prints: [await byKit(letters.run, `px.text(${JSON.stringify(SAID)}, {height: 33, width: 500, font: 'Georgia', align: 'center'})`), await byKit(letters.run, "px.badge('Back in stock', {height: 54})")], tag: [true, true],
      layers: [['type', 'Text', 'Root', 'Fired twice, then glazed by hand\rin a small workshop by the sea.\rNo two of them are “the same”.\rWash it by hand.', 2, 41.25], ['group', 'Badge', 'Root'], ['pixel', 'Plate', 'Badge'], ['type', 'Back in stock', 'Badge', 'Back in\rstock', 2, 67.5]],
    });
    expect((JSON.parse(printed) as { wide: number }).wide).toBeLessThanOrEqual(500);
    expect((await desk.run("cg.paragraph('Hello', 900, 40, font='No Such Font')")).why).toContain('The font “No Such Font” is not on this Mac. There are: Helvetica');
  } finally { await desk.close(); rmSync(at, { recursive: true, force: true }); }
}, 60_000);
