/** Programs that somebody else wrote, run by the real Python in its lock with tools that only count. Skipped, or failing, as pyDesk.test.ts is. */
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { lateTools, type DeskTools } from './deskToolsPort';
import { canTestDesk, deskEnv } from './lockedPython';
import { fileInRequest, handedBy, lookAtOwn, runOwnProgram, type OwnEnd, type OwnLook, type OwnSeen, type OwnStage } from './ownProgram';

const python = <T,>(code: string): T => JSON.parse(execFileSync(join(deskEnv(), 'bin/python'), ['-I', '-c', `import json; from PIL import Image\n${code}`], { encoding: 'utf8' })) as T;
const never = new AbortController().signal, THING = [10, 10, 60, 70] as const;

// Side by side, each in a folder of its own: nearly all their time is the start of a Python, which on a full Mac takes many times as long.
describe.runIf(canTestDesk()).concurrent('a program of one’s own', { timeout: 90_000 }, () => {
  let home = '';
  beforeAll(() => {
    home = realpathSync(mkdtempSync(join(tmpdir(), 'own-program-')));
    python(`for name, ground in (('cup', 250), ('dark', 9)):
    one = Image.new('RGB', (120, 80), (ground,) * 3); one.paste((200, 120, 60), (${THING.join(', ')})); one.save('${home}/' + name + '.png')
print(0)`);
  });
  afterAll(() => { rmSync(home, { recursive: true, force: true }); });

  /** A request of its own, and all that the app's tools were asked for in it. */
  const request = () => {
    const folder = mkdtempSync(join(home, 'request-')), made: string[] = [], given = [join(folder, 'cup.png')];
    copyFileSync(join(home, 'cup.png'), given[0]!);
    // Besides the program's own, whoever measures a result has the thing of its photo cut out, once.
    const tools: DeskTools = {
      name: 'counting', close: () => undefined, find: () => Promise.reject(new Error('Not asked here.')),
      // No networks for the edge: each cut-out keeps that of its mask.
      more: { edge: () => ({ args: {}, sizes: () => [], make: () => Promise.resolve({ value: { why: '', isPassing: false, isSame: false }, blocks: [] }) }) },
      cutout: ({ height, width }) => { made.push('cutout'); return Promise.resolve({ value: { box: THING, sure: true, why: '' }, masks: [Uint8Array.from({ length: width * height }, (_, p) => { const x = p % width, y = Math.floor(p / width); return x >= THING[0] && x < THING[2] && y >= THING[1] && y < THING[3] ? 255 : 0; })] }); },
    };
    const run = async (program: string, limits = {}, by = tools): Promise<{ readonly end: OwnEnd; readonly stages: readonly OwnStage[]; readonly ran: readonly number[] }> => {
      const stages: OwnStage[] = [], end = await runOwnProgram({ folder: join(folder, 'desk'), given, tools: by, program, name: 'program.py', signal: never, limits, onStage: (one) => { stages.push(one); } });
      return { end, stages, ran: stages.filter(({ isKept }) => !isKept).map(({ stage }) => stage) };
    };
    const look = async (...looks: readonly (Partial<OwnLook> & Pick<OwnLook, 'what'>)[]): Promise<readonly OwnSeen[]> => { const seen: OwnSeen[] = []; await lookAtOwn({ folder: join(folder, 'desk'), given, tools }, looks.map((one) => ({ over: null, beside: null, at: null, zoom: null, ...one })), fileInRequest, (one) => { seen.push(one); }); return seen; };
    return { folder, given, look, made, run, tools };
  };
  const ONE = "# stage: open it\nprint('ran one')\ncg.goals(['the left half is red'])\nimg = cg.open('cup.png')\ncut = cg.cutout(img, box=(5, 5, 65, 75))\ndef shade(by):\n    return np.full_like(img, by)";
  const TWO = "# stage: color it\nprint('ran two')\nred = img.copy()\nred[:, :60, 1:3] = 90\ncg.show(red, at=(20, 10, 100, 60), zoom=4)";
  const THREE = "# stage: hand it over\nprint('ran three')\ncg.finish(red, 'It is red.')";
  const whole = (...stages: readonly string[]): string => `${stages.join('\n\n')}\n`;

  it('runs stage by stage, and leaves what each printed, showed and made where it can be looked at', async () => {
    const { run } = request(), { end, stages } = await run(whole(ONE, TWO, THREE));
    expect(stages.map(({ printed, title }) => [title, printed])).toEqual([['open it', 'ran one\n'], ['color it', 'ran two\n'], ['hand it over', 'ran three\n']]);
    expect(stages.map(({ left }) => [left!.name, left!.width, readFileSync(left!.path).subarray(0, 2).toString('hex')])).toEqual([['cut', 120, 'ffd8'], ['red', 120, 'ffd8'], ['red', 120, 'ffd8']]);
    // Its ruler: at four times the place, 40 of the picture's own pixels stand 80 to the right of 20, behind the 44 that the numbers take.
    const [view] = stages[1]!.views, [size, tick, beside] = python<[number[], number, number]>(`one = Image.open('${view!.path}').convert('L'); print(json.dumps([one.size, one.getpixel((44 + 80, 26)), one.getpixel((44 + 100, 26))]))`);
    expect([view!.at, size, tick < 90, beside > 200]).toEqual([[20, 10, 100, 60], [44 + 80 * 4, 30 + 50 * 4], true, true]);
    const { check, files, folder, note } = end.made!;
    expect([end.end, files, note, python(`print(json.dumps(Image.open('${join(folder, 'result.png')}').getpixel((5, 40))))`)]).toEqual(['finished', ['result.png'], 'It is red.', [250, 90, 90, 255]]);
    expect([check!.findings, check!.checked, check!.views.every(({ path }) => existsSync(path)), check!.facts.some((fact) => fact.includes('differ from cup.png'))]).toEqual([[], ['changed', 'not_empty', 'cut_shadow'], true, true]);
  });

  it('does again only what comes from the first changed stage on, and works no costly call out twice', async () => {
    const { made, run } = request();
    expect([(await run(whole(ONE, TWO))).ran, made]).toEqual([[1, 2], ['cutout']]);
    // Longer, then with another third stage, then the same again: a new process each time.
    expect((await run(whole(ONE, TWO, THREE))).ran).toEqual([3]);
    const { end, ran, stages } = await run(whole(ONE, TWO, THREE.replace('cg.finish(red', 'red[cut.mask > 0.5, 0] = 7\ncg.finish(red')));
    expect([ran, stages.map(({ printed }) => printed), python(`print(json.dumps(Image.open('${join(end.made!.folder, 'result.png')}').getpixel((20, 40))))`)]).toEqual([[3], ['ran one\n', 'ran two\n', 'ran three\n'], [7, 90, 90, 255]]);
    const again = await run(whole(ONE, TWO, THREE.replace('cg.finish(red', 'red[cut.mask > 0.5, 0] = 7\ncg.finish(red')));
    expect([again.ran, again.end.isAgain, again.end.made]).toEqual([[], true, end.made]);
    expect((await run(whole(ONE, TWO.replace('= 90', '= 20'), THREE))).ran).toEqual([2, 3]);
    expect(made).toEqual(['cutout']);
  });

  it('runs a stage again whose tool had to do without a model, though nothing changed, until that one answers', async () => {
    const { made, run, tools } = request(), isPassing = [true, false], by: DeskTools = { ...tools, cutout: async (...asked) => ({ ...await tools.cutout(...asked), isPassing: isPassing.shift()! }) };
    const ran = [await run(whole(ONE, TWO), {}, by), await run(whole(ONE, TWO), {}, by), await run(whole(ONE, TWO), {}, by)];
    expect([ran.map((one) => one.ran), made.length]).toEqual([[[1, 2], [1, 2], []], 2]);
  });

  it('loads the app’s tools only for a call that nothing kept answers', async () => {
    const { run, tools } = request();
    let loads = 0;
    const late = (): DeskTools => lateTools(tools.name, () => { loads += 1; return Promise.resolve(tools); });
    await run(whole(ONE, TWO), {}, late());
    expect([(await run(whole(ONE, TWO, THREE), {}, late())).ran, loads]).toEqual([[3], 1]);
  });

  it('goes on after a stage that stopped, with the memory as it was before it', async () => {
    const { made, run } = request(), broken = await run(whole(ONE, `${TWO}\nimg[:] = 0\nmissing`, THREE));
    expect([broken.end.end, broken.end.made, broken.ran]).toEqual(['stopped', null, [1, 2]]);
    const over = await run(whole(ONE, `${TWO}\nwhile True: pass`, THREE), { ms: 300 });
    expect([over.ran, over.stages.at(-1)!.stopped, over.end.end]).toEqual([[2], 'time', 'stopped']);
    const { end, ran } = await run(whole(ONE, TWO, THREE.replace('red,', 'img,')));
    expect([ran, python(`print(json.dumps(Image.open('${join(end.made!.folder, 'result.png')}').getpixel((5, 40))))`), made]).toEqual([[2, 3], [250, 250, 250, 255], ['cutout', 'cutout']]);
  });

  it('hands over what cg.each had finished where the program stops after it, apart from what was finished whole', async () => {
    const { run } = request(), EACH = "# stage: cards\nmade = cg.each({'a.png': img, 'b.png': img}, lambda one: cg.save(one.img, 'card-' + one.name) or 'card-' + one.name)", good = await run(whole(ONE, EACH, "# stage: hand over\ncg.finish(made, 'All.')"));
    const { end, stages } = await run(whole(ONE, EACH, "# stage: hand over\ncg.save(img[:9], 'sheet.png')\nmissing"));
    expect([end.end, end.made, stages.at(-1)!.trouble]).toEqual(['stopped', null, expect.stringMatching(/NameError: name 'missing'/u)]);
    expect([end.unchecked!.files, readdirSync(end.unchecked!.folder).sort()]).toEqual([['card-a.png', 'card-b.png'], ['card-a.png', 'card-b.png']]);
    expect(end.unchecked!.note).toMatch(/nobody has checked/u);
    expect(readdirSync(good.end.made!.folder).sort()).toEqual(['card-a.png', 'card-b.png']);
    // A question of the program, and a stop before anything was finished, leave nothing.
    expect([(await run(whole(ONE, EACH, "cg.ask('Which?')"))).end.unchecked, (await run('missing')).end.unchecked]).toEqual([null, null]);
  });

  it('names the line of the file and the reason, with the help of the function that was called wrongly', async () => {
    const { run } = request(), wrong = async (...stages: readonly string[]): Promise<string> => (await run(whole(...stages))).stages.at(-1)!.trouble!;
    expect(await wrong(ONE, `${TWO}\ncg.lay(cut)`)).toMatch(/^line 14 of program\.py: cg\.lay\(cut\)\ncg\.lay: missing a required argument: 'ground'\ncg\.lay\(cut, ground, at=None, scale=1(?:.*\n){4}/u);
    // In a function of an earlier stage, which was not run again.
    expect(await wrong(ONE, "# stage 2: shade it\nshade('x')")).toMatch(/^line 10 of program\.py: shade\('x'\)\nin shade, line 7 of program\.py: return np\.full_like\(img, by\)\nValueError: /u);
    expect(await wrong(ONE, '# stage: broken\nfor one in (1, 2)\n    pass')).toMatch(/File "program\.py", line 10\n[\s\S]*SyntaxError: expected ':'/u);
    expect(await wrong('a = 1\nb = c')).toBe("line 2 of program.py: b = c\nNameError: name 'c' is not defined");
  });

  it('hands over all that the program saved, but not what its name calls scratch or a changed stage saved before', async () => {
    const { run } = request(), save = (name: string): string => `# stage: hand over\nfrom psd_tools import PSDImage\ncg.save(img, 'one.png'); cg.save(img[:40], '${name}'); cg.save(cut.mask * 0.5, '_half.png'); cg.save(cut.mask * 0.5, 'tmp-mask.png')\nPSDImage.new('RGB', (9, 9)).save('page.psd')`;
    expect((await run(whole(ONE, `${save('wrong.jpg')}\ncg.finish('one.png', 'All.')`))).end.made).toMatchObject({ files: ['one.png', 'page.psd'], beside: ['wrong.jpg'] });
    const { files, beside, folder } = (await run(whole(ONE, `${save('two.jpg')}\ncg.finish(img, 'All.')`))).end.made!;
    // The picture that cg.finish was given is there once, by the name that the program gave it.
    expect([files, beside, readdirSync(folder).sort()]).toEqual([['one.png', 'page.psd'], ['two.jpg'], ['one.png', 'page.psd', 'two.jpg']]);
  });

  it('holds what a tool says against its own work against the result, where that work is seen in it', async () => {
    const { run } = request(), doubt = (done: string): string => `# stage: clear a place\nfrom cg import selfcheck\ndone = img.copy(); done[10:30, 10:30, :3] = 90\nselfcheck.tell('clear', [selfcheck.Doubt('rest', 'A patch is left.', (10, 10, 30, 30), {})], img, done)\ncg.finish(${done})`;
    const { check } = (await run(whole(ONE, doubt('done')))).end.made!;
    expect(check!.findings).toEqual([{ id: 'cg.clear in line 12', file: 'result.png', why: 'A patch is left.', at: [10, 10, 30, 30] }]);
    // Left out, or of another size, so that nobody can tell.
    const gone = (await run(whole(ONE, doubt('np.where(done[..., :1] == 90, img, done // 2)')))).end.made!.check!, small = (await run(whole(ONE, doubt('done[:50]')))).end.made!.check!;
    const ofTools = (all: typeof gone.doubts): string[] => all.filter(({ id }) => id.startsWith('cg.')).map(({ why }) => why);
    expect([gone.findings, gone.doubts, small.findings, small.doubts].map(ofTools)).toEqual([[], [], [], ['A patch is left.']]);
  });

  it('tells as a doubt, and not only as a fact, that the edge cuts off a thing of a photo', async () => {
    const { given, run, tools } = request(), [x0, y0, x1, y1] = [100, 40, 330, 260];
    // A thing is known again by its grain.
    python(`import random; random.seed(3); one = Image.new('RGB', (400, 300), (205,) * 3)
for x in range(${x0}, ${x1}):
    for y in range(${y0}, ${y1}): one.putpixel((x, y), tuple(random.randrange(140) for _ in range(3)))
one.save('${given[0]}'); print(0)`);
    const cutting: DeskTools = { ...tools, cutout: ({ height, width }) => Promise.resolve({ value: { box: [x0, y0, x1, y1], sure: true, why: '' }, masks: [Uint8Array.from({ length: width * height }, (_, p) => { const x = p % width, y = Math.floor(p / width); return x >= x0 && x < x1 && y >= y0 && y < y1 ? 255 : 0; })] }) };
    const checked = async (x: number) => (await run(`cut = cg.cutout(cg.open('cup.png'))\npage = np.full((640, 800, 4), (240, 232, 215, 255), np.uint8)\ncg.finish(cg.lay(cut, page, at=(${x}, 200)), 'It stands there.')`, {}, cutting)).end.made!.check!;
    const off = await checked(640), inside = await checked(300);
    expect([off.findings, off.doubts.map(({ why }) => why), off.facts.filter((fact) => fact.includes('cuts off'))]).toEqual([[], [expect.stringMatching(/^The right edge of the picture cuts off the thing at .* though cup\.png shows all of it\./u)], []]);
    expect(inside.doubts).toEqual([]);
  });

  it('holds a result of a large set against the photos that the program read, or that it is named after, and says where it is neither', async () => {
    const { folder, given, run } = request();
    for (let n = 1; n <= 9; n += 1) { given.push(join(folder, `dark${n}.png`)); copyFileSync(join(home, 'dark.png'), given.at(-1)!); }
    const checked = async (program: string) => { const { doubts, facts } = (await run(program)).end.made!.check!; return [facts.some((fact) => fact.includes('differ from cup.png')), doubts]; };
    const red = 'red = img.copy(); red[:, :60, 1:3] = 90\n', all = "import glob\nfrom PIL import Image\nfor one in glob.glob('../given/*'): Image.open(one).load()\nimg = cg.open('cup.png')\n";
    // By a library of its own, and in a stage that is kept.
    expect(await checked(`# stage: open\nfrom PIL import Image\nimg = np.array(Image.open('../given/cup.png').convert('RGBA'))\n# stage: color it\n${red}cg.finish(red, 'Red.')`)).toEqual([true, []]);
    expect(await checked(`# stage: open\nfrom PIL import Image\nimg = np.array(Image.open('../given/cup.png').convert('RGBA'))\n# stage: color it\n${red}cg.finish(red, 'It is red.')`)).toEqual([true, []]);
    expect(await checked(`${all}${red}cg.save(red, 'cup-red.png'); cg.finish('cup-red.png', 'Red.')`)).toEqual([true, []]);
    const [isHeld, doubts] = await checked(`${all}${red}cg.finish([red, img[:40]], 'Two.')`);
    expect([isHeld, doubts]).toEqual([false, [{ id: 'not compared', file: 'result-1.png and 1 more', at: null, why: expect.stringMatching(/^held against none of the 10 photos, .*was not checked\. .* such as cup-white\.png/u) as string }]]);
  });

  it('hands over what the program behind a result saved, whatever a later try wrote in its place', async () => {
    const { folder, given, made, run, tools } = request(), desk = join(folder, 'desk'), program = [{ title: 'open it', code: ONE }, { title: 'save', code: "# stage: save\ncg.save(img, 'side.png')\ncg.finish(img[:40], 'All.')" }];
    await run(whole(ONE, "# stage: save\ncg.save(img[:9], 'side.png'); cg.save(img, 'other.png')\ncg.finish(img[:40], 'All.')"));
    const { beside, files } = await handedBy({ folder: desk, given, tools, signal: never }, { program, files: [join(desk, 'tries/try-1/result.png')], note: 'All.', isStraight: false });
    expect([files.map(({ name, path }) => [name, python(`print(Image.open('${path}').height)`)]), beside.map(({ name, path }) => [name, python(`print(Image.open('${path}').height)`)]), made]).toEqual([[['result.png', 40]], [['side.png', 80]], ['cutout', 'cutout']]);
  });

  it('ends at Stop while its result is measured, too', async () => {
    const { folder, given, tools } = request(), halt = new AbortController();
    const over = runOwnProgram({ folder: join(folder, 'desk'), given, tools, program: "cg.finish(cg.open('cup.png'))", name: 'program.py', signal: halt.signal, onStage: () => { setTimeout(() => { halt.abort(new Error('Stop was pressed.')); }, 1); } });
    await expect(over).rejects.toThrow('Stop was pressed.');
    expect(existsSync(join(folder, 'desk/tries/try-1.json'))).toBe(false);
  });

  it('hands over what it can where one file cannot be written anew, and tells what became plainer', async () => {
    const { run } = request(), { changed = [], beside, files, folder, stayed = [] } = (await run(whole(ONE, `# stage: save all
from PIL import Image
from psd_tools import PSDImage
deep = np.full((20, 30, 3), 40000, np.uint16); small = Image.fromarray(img[:20, :30, :3])
cg.save(img, 'one.png'); cv2.imwrite('deep.tif', deep); small.convert('CMYK').save('inks.tif')
small.save('film.png', save_all=True, append_images=[small.rotate(180)]); small.save('pages.tif', save_all=True, append_images=[small])
PSDImage.new('RGB', (30, 20), depth=32).save('light.psd'); PSDImage.new('RGB', (30, 20), depth=16).save('deep.psd')
cg.finish(['one.png', 'light.psd'], 'All.')`))).end.made!;
    expect([files, [...beside].sort(), stayed.map((one) => one.split(' (')[0])]).toEqual([['one.png', 'deep.psd'], ['deep.tif', 'film.png', 'inks.tif', 'pages.tif'], ['light.psd']]);
    expect([changed.map((one) => one.split(' (')[0]).sort(), [...files, ...beside].every((name) => existsSync(join(folder, name)))]).toEqual([['deep.psd', 'deep.tif', 'film.png', 'inks.tif', 'pages.tif'], true]);
  });

  it('packs a file for the web about as small as the program did, and names one that grew', async () => {
    const { folder, run } = request(), made = (await run(whole(ONE, `# stage: save
from PIL import Image
near = cv2.GaussianBlur(np.random.default_rng(1).integers(0, 255, (600, 900, 3)).astype(np.float32), (0, 0), 1.2)
web = Image.fromarray(np.clip((near - 127) * 4 + 127, 0, 255).astype(np.uint8))
for quality in (40, 75): web.save(f'web{quality}.jpg', quality=quality); web.save(f'web{quality}.webp', quality=quality)
web.save('exact.jpg', quality=75, subsampling=0); cg.save(np.full((700, 900, 4), (10, 90, 200, 255), np.uint8), 'flat.tif')
cg.finish(img, 'All.')`))).end.made!, by = (name: string): number => statSync(join(made.folder, name)).size / statSync(join(folder, 'desk/work', name)).size;
    expect(['web40.jpg', 'web75.jpg', 'web40.webp', 'web75.webp', 'exact.jpg'].filter((name) => by(name) > 1.2 || by(name) < 0.7)).toEqual([]);
    expect(made.changed).toEqual([expect.stringMatching(/^flat\.tif \(it grew from \d+ to \d+ KB\)$/u)]);
  });

  it('runs again with a photo that nobody may write to, and with a locked film beside it that no memory holds', async () => {
    const { folder, given, look, run } = request(), film = join(folder, 'film.mov');
    writeFileSync(film, ''); truncateSync(film, 3 * 1024 ** 3);
    given.push(film);
    chmodSync(given[0]!, 0o444); execFileSync('/usr/bin/chflags', ['uchg', film]);
    try {
      expect((await run(whole(ONE, TWO))).end.end).toBe('open');
      expect((await run(whole(ONE, TWO, "# stage: count\nimport os\nprint(os.path.getsize('../given/film.mov'))"))).stages.map(({ isKept, printed }) => [isKept, printed])).toEqual([[true, 'ran one\n'], [true, 'ran two\n'], [false, '3221225472\n']]);
      for (let turn = 0; turn < 2; turn += 1) expect((await look({ what: 'cup.png' }))[0]!.trouble).toBeNull();
    } finally { execFileSync('/usr/bin/chflags', ['nouchg', film]); }
  });

  it('says what is wrong, where all of it once more would end the same', async () => {
    const { folder, run } = request(), result = join(folder, 'desk/result');
    await run(whole(ONE));
    chmodSync(result, 0o500);
    try { await expect(run(whole(ONE, '# stage: hand over\ncg.finish(img)'))).rejects.toThrow(/EACCES/u); } finally { chmodSync(result, 0o755); }
  });

  it('hands over pictures, layered files and plain texts by what is in them, never to be started, and tells what stayed', async () => {
    const { folder, given, run, tools } = request(), desk = join(folder, 'desk'), hand = `# stage: hand over
import os
def put(name, what):
    with open(name, 'wb') as file: file.write(what)
    os.chmod(name, 0o777)
put('Open me.command', b'#!/bin/sh\\necho hi'); put('tool.png', b'\\xcf\\xfa\\xed\\xfe'); put('page.html', b'<script>1</script>'); put('bare', b'#!/bin/sh'); put('list.csv', b'mug,12\\0'); put('x\\nSaved: x.txt', b'1')
os.makedirs('more', exist_ok=True); put('more/prices.csv', 'mug,12 \u20ac\\n'.encode())
cg.save(img, 'one.png'); os.chmod('one.png', 0o777)
cg.finish(['one.png', 'page.html'], 'All.')`, { beside, files, folder: lies, stayed = [] } = (await run(whole(ONE, hand))).end.made!;
    expect([files, beside, readdirSync(lies).sort()]).toEqual([['one.png'], ['more/prices.csv'], ['more', 'one.png']]);
    expect([...files, ...beside].map((name) => statSync(join(lies, name)).mode & 0o777)).toEqual([0o644, 0o644]);
    expect([stayed.map((one) => one.split(' (')[0]).sort(), stayed.join('').includes('\n')]).toEqual([['Open me.command', 'bare', 'list.csv', 'page.html', 'tool.png', 'x?Saved: x.txt'], false]);
    // After a wish that Claude did nothing runs again where every stage ran once.
    const handed = await handedBy({ folder: desk, given, tools, signal: never }, { program: [], files: [join(lies, 'one.png')], note: 'All.', isStraight: true });
    expect([handed.beside.map(({ name, path }) => [name, statSync(path).mode & 0o777]), handed.stayed]).toEqual([[['more/prices.csv', 0o644]], [...stayed].sort()]);
    expect((await run(whole(ONE, "# stage: hand over\nopen('page.html', 'w').write('<b>')\ncg.finish('page.html', 'All.')"))).stages.at(-1)!.trouble).toMatch(/^cg\.finish handed over no file that can go to the person\. page\.html \(/u);
  });

  it('measures against every photo that can be opened, and names what could not, whatever lies beside it', async () => {
    const { given, run } = request(), beside = (name: string, bytes: Uint8Array): void => { const path = join(given[0]!, '..', name); writeFileSync(path, bytes); given.push(path); };
    const unchanged = async (): Promise<readonly [readonly string[], readonly string[]]> => { const { check } = (await run("cg.finish(cg.open('cup.png'), 'As it was.')")).end.made!; return [check!.findings.map(({ id }) => id), [...check!.broken, ...check!.facts.filter((one) => one.includes('held against'))]]; };
    // A camera's raw files begin as a TIFF does, or come in the box of a HEIC.
    beside('raw.cr2', Buffer.from('II*\0\x10\0\0\0CR\x02\0 and more', 'latin1'));
    beside('raw.cr3', Buffer.from('\0\0\0\x18ftypcrx \0\0\0\x01crx isom', 'latin1'));
    beside('prices.csv', Buffer.from('cup;9'));
    expect(await unchanged()).toEqual([['changed'], []]);
    beside('phone.heic', Buffer.from('\0\0\0\x18ftypheic\0\0\0\0mif1heic', 'latin1'));
    beside('half.png', readFileSync(given[0]!).subarray(0, 60));
    expect(await unchanged()).toEqual([['changed'], [expect.stringMatching(/it was not held against phone\.heic and half\.png, which cannot be read$/u)]]);
  });

  it('hands over and measures the other results where one cannot be opened, and says which is missing', async () => {
    const { run } = request(), { check, files, missing } = (await run("open('bad.png', 'w').write('none')\ncg.save(cg.open('cup.png')[:50], 'good.png')\ncg.finish(['bad.png', 'good.png'])")).end.made!;
    expect([files, missing, check!.broken, check!.facts.some((fact) => fact.startsWith('good.png: 120 wide, 50 high'))]).toEqual([['good.png'], [expect.stringMatching(/^bad\.png \(/u)], [], true]);
  });

  it('runs all anew once a photo changed', async () => {
    const { given, run } = request();
    await run(whole(ONE, TWO));
    copyFileSync(join(home, 'dark.png'), given[0]!);
    const { end, ran } = await run(whole(ONE, TWO, THREE.replace('red,', 'img,')));
    expect([ran, python(`print(json.dumps(Image.open('${join(end.made!.folder, 'result.png')}').getpixel((5, 40))))`)]).toEqual([[1, 2, 3], [9, 9, 9, 255]]);
  });

  it('shows a photo with what code measured, and what lies in memory after the last run, and changes nothing of it', async () => {
    const { look, made, run } = request();
    expect(await look({ what: 'red' }, { what: 'cup.png' })).toMatchObject([{ trouble: expect.stringContaining('no program has left anything in memory') as string }, { said: expect.stringMatching(/^120 wide, 80 high; cg\.cutout\(img\) finds one thing in \(10, 10, 60, 70\)/u) as string }]);
    await run(whole(ONE, TWO));
    // The second time what the first looks were is gone, and the stages are as they were.
    for (let turn = 0; turn < 2; turn += 1) {
      const [place, box, light, wrong, outside] = await look({ what: 'red[:, ::-1]', over: 'cut.mask > 0.5', beside: 'cup.png', at: [50, 10, 70, 30], zoom: 8 }, { what: 'cut.box' }, { what: 'img.mean()' }, { what: 'rad' }, { what: 'red', at: [500, 0, 600, 9] });
      const [view] = place!.views;
      expect([place!.trouble, view!.at, view!.scale, readFileSync(view!.path).subarray(0, 2).toString('hex')]).toEqual([null, [50, 10, 70, 30], 8, 'ffd8']);
      expect([box, light]).toMatchObject([{ said: '(10, 10, 60, 70)', views: [] }, { said: expect.stringMatching(/^2\d\d\.\d+$/u) as string }]);
      expect(wrong!.trouble).toMatch(/name 'rad' is not defined\nIn memory: img, cut, shade, red$/u);
      expect(outside!.trouble).toMatch(/^cg\.show: at \(500, 0, 600, 9\) holds nothing of a picture 120 wide/u);
    }
    // One cut-out for the facts of the photo, and one in the place that the program names.
    expect([(await run(whole(ONE, TWO, THREE))).ran, made]).toEqual([[3], ['cutout', 'cutout']]);
  });
});
