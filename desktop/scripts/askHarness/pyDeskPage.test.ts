/** Every call that the guide for a program or the help of a function shows is taken out of that text itself and run as it stands there, in the locked Python with the app's own tools and a block for each letter. Needs the desk's Python, as pyDesk.test.ts does. */
import { copyFileSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ran } from '@/lib/automation/programBox/kit/lines.harness';
import { cut, resize, type Picture } from '@/lib/automation/programBox/kit/pictures';
import type { ProgramBoxResult } from '@/lib/automation/programBox/programBox';

import { letters as bars } from '../ask/askKit.harness';
import { deskGuide } from '../pydesk/deskGuide';
import type { DeskTools, NamedTool } from '../pydesk/deskToolsPort';
import { canTestDesk } from '../pydesk/lockedPython';
import { openPyDesk, type CellResult, type PyDesk } from '../pydesk/pyDesk';
import { PRINTING_TOOLS } from './pyDeskPrinting';
import { moreTools } from './pyDeskToolsMore';
import { wordTools } from './pyDeskWords';

const SAMPLES = resolve(import.meta.dirname, '../../../src/ui/hub/samples');
const letters = { set: ({ text, ...how }: { readonly text: string; readonly size: number; readonly color: string; readonly font: string; readonly bold: boolean }): Promise<{ readonly picture: Picture; readonly text: string }> => Promise.resolve({ picture: cut(bars(text, how)!), text }), close: () => undefined };
const inBox: Parameters<typeof wordTools>[0] = async (program, _, given = {}) => {
  const files = Object.fromEntries(Object.entries(given).map(([name, one]) => [name, 'data' in one ? { ...one, left: 0, top: 0, data: new Uint8ClampedArray(one.data) } : one.bytes] as const));
  const { results, said } = await ran(`{${program}}`, [], { files });
  return { results: results as ProgramBoxResult[], answer: said(), printed: '' };
};
const THING = [155, 240, 585, 640] as const;
const enlarged: NamedTool = ({ size }, [picture]) => {
  if (!picture || !Array.isArray(size) || size.length !== 2) return null;
  const [width, height] = size as [number, number];
  return { args: { size }, sizes: () => [width * height * 4], make: ([one]) => { const { data } = resize({ width: picture.width, height: picture.height, left: 0, top: 0, data: one!.data }, { width, height, fit: 'stretch' }); return Promise.resolve({ value: {}, blocks: [new Uint8Array(data.buffer, data.byteOffset, data.byteLength)] }); } };
};
const tools: DeskTools = {
  name: 'the page', close: () => undefined, find: () => Promise.resolve({ value: { things: [] }, masks: [] }), more: { ...moreTools(letters), ...wordTools(inBox), ...PRINTING_TOOLS, enlarged },
  cutout: ({ height, width }) => Promise.resolve({ value: { box: THING, sure: true, why: '' }, masks: [Uint8Array.from({ length: width * height }, (_, p) => { const x = p % width, y = Math.floor(p / width); return x >= THING[0] && x < THING[2] && y >= THING[1] && y < THING[3] ? 255 : 0; })] }),
};
/** What the names that stand in the calls are. */
const NAMES = `
half = lambda name: cv2.resize(cg.open(f'{name}.jpg'), None, fx=0.5, fy=0.5, interpolation=cv2.INTER_AREA)
img, like = half('mug'), half('bowl')
name, note, doubt, words, title, color = 'mug.jpg', 'It is done.', 'Look at the handle.', 'Fresh today', cg.text('Fresh', 40), '#2f6fb0'
face, mark = [(161, 281), (315, 300), (467, 281), (452, 582), (320, 631), (172, 582)], np.full((60, 90, 4), (200, 40, 40, 255), np.uint8)
mask = cv2.fillPoly(np.zeros(img.shape[:2], np.uint8), [np.int32(face)], 1).astype(np.float32)
cut = cg.cutout(img, mask=mask)
height, width = img.shape[:2]
ground, clear, new = np.full_like(img, 230), np.zeros_like(img), np.full_like(img, 120)
ground[..., 3] = 255
size, radius, x, y, result, shading = 40, 160, 20, 30, img, mask + 0.5
small = cg.lay(cut, clear, at=(x, y), scale=0.5)
a, b, c = img, like, new
# In the helps.
box, thing, cloth, mug, it = cut.box, cut, new, cut, cg.sticker(cut)
names = [('the mug', box), 'the rest']
parts = cg.parts(img, names)
x0, y0, x1, y1 = box
picture, corner, made, card = img, (x, y), img, img
`;

/** Each `cg.name(…)` and `page.name(…)` with all of its brackets. */
function callsIn(page: string): readonly string[] {
  return [...new Set([...page.matchAll(/(?<![\w.])(?:\w+ = )?(?:cg|page|doc)\.\w+\(/gu)].map(({ 0: begin, index }) => {
    let deep = 1, at = index + begin.length, isSaid = false;
    for (; deep > 0; at += 1) { const sign = page[at]; if (sign === undefined) throw new Error(`These brackets never close: ${page.slice(index, index + 80)}`); if (sign === '"') isSaid = !isSaid; else if (!isSaid) deep += Number('([{'.includes(sign)) - Number(')]}'.includes(sign)); }
    return page.slice(index, at);
  }))];
}

/** Those of sets and layered files need such files and tools of their own, and are held by pyDeskSets.test.ts and pyDeskLayered.test.ts. */
const OF_SETS = /cg\.(?:photos|each|usual|same|sheet|grid|fit|layered|variants)\(|one\.img/u;

describe.runIf(canTestDesk())('the page for a program', () => {
  let at = '', page = '', calls: readonly string[] = [], desk: PyDesk;
  const run = (code: string): Promise<CellResult> => desk.run(code);
  /** What stopped those of them that stopped. */
  const stopped = async (each: readonly string[]): Promise<readonly string[]> => {
    const out: string[] = [];
    for (const call of each) { const { why } = await run(`page = doc = cg.doc(width, height)\n${/^(?:page|doc)\.(?:group|save)/u.test(call) ? "a, b = mug, shadow = one, two = page.add(img, 'a'), page.add(like, 'b')\n" : ''}${call}`); if (why !== null) out.push(`${call}: ${why}`); await run('a, b, mug = img, like, cut'); }
    return out;
  };
  beforeAll(async () => {
    at = realpathSync(mkdtempSync(join(tmpdir(), 'py-page-')));
    // Under the names that the page gives them.
    const photos = ['mug', 'bowl'].map((name) => { const path = join(at, `${name}.jpg`); copyFileSync(join(SAMPLES, `sample-product-${name}.jpg`), path); return path; });
    desk = await openPyDesk({ folder: join(at, 'desk'), tools, photos });
    page = `${await deskGuide()}\n${await deskGuide(undefined, 'own')}`;
    calls = callsIn(page).filter((call) => !OF_SETS.test(call));
    expect((await run(NAMES)).why).toBeNull();
  });
  afterAll(async () => { await desk.close(); rmSync(at, { recursive: true, force: true }); });

  it('shows only calls that run as they stand there', async () => {
    expect(calls.length).toBeGreaterThan(28);
    expect(await stopped(calls)).toEqual([]);
  });

  it('shows in the help of a function, too, only calls that run as they stand there', async () => {
    const { printed, why } = await run("import inspect\nfrom cg.layers import Doc\nhelps = [getattr(of, name) for of in (cg, cg.check) for name in of.__all__ if inspect.isfunction(getattr(of, name))] + [Doc.add, Doc.group, Doc.save]\nprint(len(helps))\nopen('helps.txt', 'w').write('\\n\\n'.join(inspect.getdoc(one) for one in helps))\nhelp(page.add)");
    expect([why, printed.includes('doc.add(img, "Mug", at=(x, y))')]).toEqual([null, true]);
    const shown = callsIn(readFileSync(join(at, 'desk/work/helps.txt'), 'utf8')).filter((call) => !OF_SETS.test(call));
    expect([parseInt(printed, 10) > 35, shown.length > calls.length + 10]).toEqual([true, true]);
    expect(await stopped(shown)).toEqual([]);
  });

  it('sets words by itself with so much air that no sign speaks of an edge', async () => {
    const { printed, why } = await run(`
import glance, io, contextlib, json
def told(size, **how):
    page = np.full((*size, 4), (236, 230, 220, 255), np.uint8)
    with contextlib.redirect_stdout(io.StringIO()): made = cg.write_on(page, words, keep=[], **how)
    return [one.why for one in glance._near_edge(glance.Seen(np.array(made), {}, None, np.ones(size, bool), [], 1)).faults]
print(json.dumps([[size, how, why] for size in ((1920, 1080), (1000, 1000), (630, 1200)) for how in ({}, {'at': 'top right'}, {'at': 'bottom'}, {'at': 'bottom left', 'kind': 'caption'}, {'at': 'top left', 'kind': 'badge'}, {'at': 'bottom right', 'kind': 'price'}) for why in told(size, **how)]))`);
    expect([why, JSON.parse(printed.trim().split('\n').at(-1)!)]).toEqual([null, []]);
  });

  it('says of each choice what it goes with', async () => {
    const kinds = (name: string): readonly string[] => { const line = page.split('\n').find((one) => one.startsWith(`cg.${name}(`))!; return [...new Set([...line.slice(line.indexOf('kind: ')).split(' at:')[0]!.matchAll(/"([a-z]+)"/gu)].map(([, one]) => one!))]; };
    const shadows = kinds('shadow').filter((kind) => kind !== 'own');
    expect([shadows, kinds('write_on')]).toEqual([['contact', 'floor', 'wall'], ['title', 'caption', 'badge', 'price', 'tag', 'strip']]);
    expect(page).toContain('to_right (-2 to 2) goes with "floor" and "wall", softer (0.1 to 10) with "floor" alone, strength (0 to 1) with all but "own".');
    const more: Readonly<Record<string, string>> = { contact: '', floor: ', to_right=-2, softer=10', wall: ', to_right=2' };
    expect(await stopped([
      ...shadows.flatMap((kind) => [`cg.shadow(img, mask=cut, kind="${kind}", strength=1${more[kind]!})`, `cg.shadow(img, mask=cut, kind="${kind}", ground=ground, at=(9, 9))`]),
      ...kinds('write_on').map((kind) => `cg.write_on(img, words, keep=cut, kind="${kind}"${kind === 'price' ? ', was="$30"' : ''})`),
      'cg.write_on(img, words, keep=[], at="top right")', 'cg.write_on(img, words, keep=cut, at={"under": cut})',
      ...['plate', 'pill', 'round'].map((shape) => `cg.plate(words, size, shape="${shape}")`),
      'cg.paragraph(words, width, height=200)', 'cg.print_on(img, mark, face, ground="stays", anyway=True)', 'cg.print_on(img, mark, [(200, 300), (420, 300), (420, 500), (200, 500)], on="cloth", anyway=True)',
    ])).toEqual([]);
  });

  it('says "is needed" of each value without which a call does not run, though it is shown like a default', async () => {
    // The line of a function begins with how it is called.
    const lines = page.split('\n'), shown = calls.filter((call) => /^cg\.\w+\(/u.test(call) && lines.some((line) => line.startsWith(call))), { printed, why } = await run(`
import ast, inspect, json
needed = set()
for call in ${JSON.stringify(shown)}:
    tree = ast.parse(call, mode='eval').body
    own = inspect.signature(getattr(cg, tree.func.attr)).parameters
    for one in list(tree.keywords):
        # Where it is the function's own, leaving it out changes nothing.
        if ast.unparse(one.value) == repr(own[one.arg].default): continue
        tree.keywords.remove(one)
        try: eval(ast.unparse(tree))
        except cg.WrongCall: needed.add((tree.func.attr, one.arg))
        tree.keywords.append(one)
print(json.dumps(sorted(needed)))`);
    expect(why).toBeNull();
    const needed = JSON.parse(printed.trim().split('\n').at(-1)!) as readonly (readonly [string, string])[];
    expect(needed).toEqual(expect.arrayContaining([['free_room', 'size'], ['write_on', 'keep']]));
    expect(needed.filter(([name, value]) => !lines.some((line) => line.startsWith(`cg.${name}(`) && line.includes(`${value} is needed`)))).toEqual([]);
  });

  it('names the calls that say whether they came out well, and no others', async () => {
    const said = /^- What (.*) give has \.ok and \.why/mu.exec(page)![1]!.match(/cg\.\w+/gu)!, shown = calls.filter((call) => /^cg\.\w+\(\w+[,)]/u.test(call) && !/^cg\.(?:finish|look|goals|show)\(/u.test(call));
    const has: string[] = [];
    for (const call of shown) { const { printed, why } = await run(`print('has' if isinstance(getattr(${call}, 'ok', None), bool) else 'none')`); expect(why).toBeNull(); if (printed.trim().endsWith('has')) has.push(/^cg\.\w+/u.exec(call)![0]); }
    expect([...new Set(has)].sort()).toEqual([...said].sort());
  });

  it('hands over what it says: what cg.finish is given, layered files and what the note names', async () => {
    const { finished } = await run("for one in ('side.png', 'told.png', 'given.png'): cg.save(img, one)\npage = cg.doc(width, height); page.add(img, 'a'); page.save('page.psd')\ncg.finish('given.png', 'See told.png, too.')");
    expect([...finished!.files].sort()).toEqual(['given.png', 'page.psd', 'poster.psd', 'told.png']);
    expect(page).toContain('- The person gets what cg.finish is given, and with it any layered file that was saved and any file that the note names.');
  });

  it('lays a thing with its shadow where the page says', async () => {
    const { printed, why } = await run('import inspect\nprint("scale" in inspect.signature(cg.shadow).parameters)');
    expect(why).toBeNull();
    // A shadow that takes no scale yet counts `at` from the corner of the photo.
    if (!printed.includes('True')) return;
    const laid = await run("page = np.full((900, 900, 4), 230, np.uint8); page[..., 3] = 255\nmade = cg.shadow(img, mask=cut, kind='contact', ground=page, at=(90, 70))\nalone = cg.lay(cut, page, at=(90, 70))\non = np.abs(alone.astype(int) - page).max(2) > 40\nprint(np.abs(made.astype(int) - alone).max(2)[on].mean() < 8)");
    expect([laid.why, laid.printed.trim().split('\n').at(-1), page.includes('Without kind: its own')]).toEqual([null, 'True', false]);
  });

  it('gives a thing that was made smaller a shadow at its own foot', async () => {
    const { printed, why } = await run('made = cg.shadow(small, mask=small, kind="floor", ground=ground)\nalone = cg.lay(small, ground)\nys, xs = np.nonzero(np.abs(made.astype(int) - alone).max(2) > 6)\nx0, y0, x1, y1 = cg.cutout(img, mask=small).box\nprint(len(ys) > 200, x0 - 60 < np.median(xs) < x1 + 60, abs(np.median(ys) - y1) < (y1 - y0) / 2)');
    expect([why, printed.trim().split('\n').at(-1)]).toEqual([null, 'True True True']);
  });
});
