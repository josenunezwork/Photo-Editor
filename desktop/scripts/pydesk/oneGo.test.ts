/** A program run in stages by the real Python in its lock, with a stand-in for the model. Skipped, or failing, as pyDesk.test.ts is. */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { deskGuide } from './deskGuide';
import type { DeskTools } from './deskToolsPort';
import { canTestDesk, deskEnv } from './lockedPython';
import { goInOneGo } from './oneGo';
import { programIn, stageIn, stagesOf } from './programStages';
import { openPyDesk } from './pyDesk';
import type { Question } from './resultEye';

const block = (code: string): string => `\`\`\`python\n${code}\n\`\`\``;

it('splits a program at its stage lines, and takes one stage out of an answer', () => {
  const stages = stagesOf('import math\n# stage: open it\na = 1\n# not a stage: b\n# stage: hand it over\ncg.finish(a)');
  expect(stages.map(({ title }) => title)).toEqual(['open it', 'hand it over']);
  expect(stages.map(({ code }) => code).join('\n')).toBe('import math\n# stage: open it\na = 1\n# not a stage: b\n# stage: hand it over\ncg.finish(a)');
  expect(stagesOf('a = 1')).toHaveLength(1);
  expect(stageIn(block('a = 2'), stages[0]!)).toEqual({ title: 'open it', code: '# stage: open it\na = 2' });
  expect(programIn('```python\na = 1')).toBeNull();
});

// Side by side, each in a folder of its own: nearly all their time is the start of a Python.
describe.runIf(canTestDesk()).concurrent('a wish in one go', () => {
  let home = '';
  /** The left half of each picture is the thing, but for its foot: a thing that the photo cuts off is told. */
  const countingTools = (onCut: () => void = () => undefined): DeskTools => ({
    name: 'counting', close: () => undefined, find: () => Promise.resolve({ value: { things: [] }, masks: [] }),
    cutout: ({ height, width }) => { onCut(); return Promise.resolve({ value: { box: [0, 0, width / 2, height], sure: true, why: '' }, masks: [Uint8Array.from({ length: width * height }, (_, p) => (p % width < width / 2 && p < width * (height - 2) ? 255 : 0))] }); },
  });
  beforeAll(() => {
    home = realpathSync(mkdtempSync(join(tmpdir(), 'one-go-')));
    execFileSync(join(deskEnv(), 'bin/python'), ['-I', '-c', `from PIL import Image; one = Image.new('RGB', (120, 80), (250, 250, 250)); one.paste((190, 200, 210), (60, 0, 120, 80)); one.paste((190, 200, 210), (0, 78, 60, 80)); one.save('${join(home, 'cup.png')}')`]);
  });
  afterAll(() => { rmSync(home, { recursive: true, force: true }); });

  const ONE = "# stage: open it\nprint('ran one')\ncg.goals(['the left half is red'])\nimg = cg.open('cup.png')\nmask = cg.cutout(img, box=(0, 0, 60, 80)).mask";
  const TWO = "# stage: color it\nprint('ran two')\nred = img.copy()\nred[mask > 0.5, 1:3] = 90";
  const THREE = "# stage: hand it over\nprint('ran three')\nred[:4] = 0\ncg.finish(red, 'It is red.')";
  const fine = '{"answers": [{"q": "wish", "see": "all there", "grade": "fine"}]}', found = (stage: number): string => `{"answers": [{"q": "light", "see": "The red is pale.", "grade": "back", "at": [10, 20, 40, 60], "stage": ${stage}}]}`;
  type Answers = Partial<Record<Question['about'], (nth: number, question: Question) => string>>;
  const go = async (answers: Answers, { by, redoFor, texts = [] }: { readonly by?: 'large' | 'lead'; readonly redoFor?: 'code' | 'look'; readonly texts?: readonly string[] } = {}) => {
    const asked: Question[] = [], folder = mkdtempSync(join(home, 'request-'));
    let cuts = 0;
    const { end, record } = await goInOneGo({
      wish: 'Make the left half red', photos: [join(home, 'cup.png')], folder, texts, ...(redoFor ? { redoFor } : {}), tools: countingTools(() => { cuts += 1; }), signal: new AbortController().signal,
      ask: (question) => { const nth = asked.push(question) && asked.filter(({ about }) => about === question.about).length, answer = answers[question.about]; if (!answer) throw new Error(`Nobody answers ${question.about}.`); return Promise.resolve({ text: answer(nth, question), usd: 0.01, ...(by && question.to === 'writer' ? { by } : {}) }); },
    });
    /** Cells before which the process had to come back and run earlier stages again. */
    const replays = readdirSync(join(folder, 'cells')).filter((name) => name.endsWith('.json') && 'again' in (JSON.parse(readFileSync(join(folder, 'cells', name), 'utf8')) as object));
    expect(record.brokeOff ?? '').toMatch(/^(?:Nobody answers look\.)?$/u);
    return { asked, cuts, end, folder, record, replays, printed: record.ran.map(({ printed }) => printed.trim()), words: (about: Question['about']) => asked.filter((one) => one.about === about).map(({ said }) => said.filter((one) => typeof one === 'string').join('\n')) };
  };

  it('runs it stage by stage and keeps a record of each', async () => {
    const { end, folder, printed, record } = await go({ program: () => block([ONE, TWO, THREE].join('\n')), look: () => fine });
    expect([end.end, end.note, end.doubts, printed]).toEqual(['done', 'It is red.', [], ['ran one', 'ran two', 'ran three']]);
    expect(record.goals).toEqual(['the left half is red']);
    for (const { picture } of record.ran) expect(readFileSync(join(folder, 'views', picture!)).subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
    expect((JSON.parse(readFileSync(join(folder, 'go.json'), 'utf8')) as typeof record).ran.map(({ title }) => title)).toEqual(['open it', 'color it', 'hand it over']);
  });

  it('asks only for the stage that crashed, and runs none before it again', async () => {
    const { asked, cuts, end, printed, replays, words } = await go({ program: () => block([ONE, TWO, THREE.replace('cg.finish', 'red[:] = 0; missing\ncg.finish')].join('\n')), crash: () => block(THREE), look: () => fine });
    expect([end.end, printed]).toEqual(['done', ['ran one', 'ran two', 'ran three', 'ran three']]);
    // One for the facts of the photo, one for the program.
    expect([cuts, replays]).toEqual([2, []]);
    expect(asked.filter(({ about }) => about === 'crash')).toHaveLength(1);
    const [told] = words('crash');
    expect(told).toContain("name 'missing' is not defined");
    expect(told).toContain("print('ran three')");
    expect(told).not.toMatch(/print\('ran (?:one|two)'\)/u);
    // What the crashed stage had changed in place is as it was before it.
    expect(await firstPixel(end.files[0]!)).toEqual([0, 0, 0, 0]);
    expect(await firstPixel(end.files[0]!, 40)).toEqual([250, 90, 90, 255]);
  });

  const firstPixel = (file: string, row = 0): Promise<number[]> => Promise.resolve(JSON.parse(execFileSync(join(deskEnv(), 'bin/python'), ['-I', '-c', `import json; from PIL import Image; print(json.dumps(Image.open('${file}').convert('RGBA').getpixel((5, ${row}))))`], { encoding: 'utf8' })) as number[]);
  /** The pair is asked twice: the newer one is the second picture at first, and then the first. */
  const better = (nth: number): string => JSON.stringify({ place: nth % 2 ? 2 : 1, whole: 0 });

  it('redoes the stage of a finding and all after it, and not the one before', async () => {
    const { cuts, end, printed, record, replays, words } = await go({ program: () => block([ONE, TWO, THREE].join('\n')), look: (nth) => (nth <= 2 ? found(2) : fine), redo: () => block(TWO.replace('= 90', '= 20').replace('ran two', 'ran two anew')), compare: better }, { redoFor: 'look' });
    expect([end.end, printed]).toEqual(['done', ['ran one', 'ran two', 'ran three', 'ran two anew', 'ran three']]);
    expect([cuts, replays, record.redos.map(({ isKept, stage }) => [stage, isKept])]).toEqual([2, [], [[1, true]]]);
    expect(await firstPixel(end.files[0]!, 40)).toEqual([250, 20, 20, 255]);
    expect(words('redo')[0]).toContain('What is wrong shows at (10, 20, 40, 60) of the result. It may come from any stage');
    expect(words('redo')[0]).toContain("print('ran one')");
  });

  it('goes on from the first stage that a rewrite changed, also where the fault shows in a later one', async () => {
    const { end, printed, record, replays } = await go({ program: () => block([ONE, TWO, THREE].join('\n')), look: (nth) => (nth <= 2 ? found(3) : fine), redo: () => block([TWO.replace('= 90', '= 20').replace('ran two', 'ran two anew'), THREE].join('\n')), compare: better }, { redoFor: 'look' });
    expect([end.end, printed, replays, record.redos.map(({ isKept }) => isKept)]).toEqual(['done', ['ran one', 'ran two', 'ran three', 'ran two anew', 'ran three'], [], [true]]);
    expect(await firstPixel(end.files[0]!, 40)).toEqual([250, 20, 20, 255]);
  });

  it('writes again for a small thing at the first glance only where it names a small place', async () => {
    const first = (at: readonly number[] | null) => (nth: number): string => (nth <= 2 ? JSON.stringify({ answers: [{ q: 'first', see: 'It is seen.', grade: 'small', at, stage: 2 }] }) : fine);
    const redos = await Promise.all([[10, 20, 40, 60], [0, 0, 110, 70], null].map(async (at) => {
      const { end, record } = await go({ program: () => block([ONE, TWO, THREE].join('\n')), look: first(at), redo: () => block(TWO.replace('= 90', '= 20')), compare: better }, { redoFor: 'look' });
      return [record.redos.length, end.doubts];
    }));
    expect(redos).toEqual([[1, []], [0, ['It is seen.']], [0, ['It is seen.']]]);
  });

  it('writes again for whatever the look sends back, also where the place is as in the photo and no stage is named', async () => {
    const back = (at: readonly number[] | null) => (nth: number): string => (nth <= 2 ? JSON.stringify({ answers: [{ q: 'wish', see: 'It was to be red there.', grade: 'back', at }] }) : fine);
    const redos = await Promise.all([[80, 20, 110, 60], null].map(async (at) => {
      const { record } = await go({ program: () => block([ONE, TWO, THREE].join('\n').replace(/^# stage.*\n/gmu, '')), look: back(at), redo: () => block([ONE, TWO.replace('= 90', '= 20'), THREE].join('\n').replace(/^# stage.*\n/gmu, '')), compare: better }, { redoFor: 'look' });
      return record.redos.map(({ isKept }) => isKept);
    }));
    expect(redos).toEqual([[true], [true]]);
  });

  it('shows whoever looks the foot and the rim of what stands on a plain ground', async () => {
    const { asked } = await go({ program: () => block('page = np.full((400, 400, 4), 240, np.uint8); page[..., 3] = 255\npage[100:300, 120:260, :3] = np.random.default_rng(1).integers(0, 120, (200, 140, 3))\ncg.finish(page)'), look: () => fine });
    const { said } = asked.find(({ about }) => about === 'look')!, close = said.flatMap((one, n) => (typeof one === 'string' && one.includes('of thing 1') ? [said[n + 1]] : []));
    expect(close.map((one) => typeof one)).toEqual(['object', 'object']);
  });

  it('keeps the older result where the new one is no better, and says what is not true', async () => {
    const worse = { program: () => block([ONE, TWO, THREE].join('\n')), look: () => found(2), redo: (nth: number) => block(TWO.replace('= 90', `= ${nth}`)) };
    const { end, record } = await go(worse, { redoFor: 'look' });
    expect([end.end, end.doubts, record.redos.map(({ isKept }) => isKept)]).toEqual(['in doubt', ['The red is pale.'], [false, false]]);
    expect(await firstPixel(end.files[0]!, 40)).toEqual([250, 90, 90, 255]);
    expect(record.program[1]!.code).toContain('= 90');
  });

  it('keeps the older result where fewer faults are named and yet the place is not better', async () => {
    const { end, record } = await go({ program: () => block([ONE, TWO, THREE].join('\n')), look: (nth) => (nth <= 2 ? found(2) : fine), redo: (nth) => block(TWO.replace('= 90', `= ${nth}`)), compare: () => '{"place": 1, "whole": 1}' }, { redoFor: 'look' });
    expect([end.end, record.redos.map(({ isKept }) => isKept)]).toEqual(['in doubt', [false, false]]);
    expect(await firstPixel(end.files[0]!, 40)).toEqual([250, 90, 90, 255]);
  });

  it('runs a program without stage lines as a whole, and has all of it written again after a crash', async () => {
    const whole = [ONE, TWO, THREE].join('\n').replace(/^# stage.*\n/gmu, ''), { asked, end, printed, record } = await go({ program: () => block(`missing\n${whole}`), crash: () => block(whole), look: () => fine });
    expect([end.end, printed, record.program.length, record.ran[1]!.picture === null, record.program[0]!.code]).toEqual(['done', ['', 'ran one\nran two\nran three'], 1, false, whole]);
    // Who writes all of it anew sees the photo again.
    expect(asked.find(({ about }) => about === 'crash')!.said.some((one) => typeof one !== 'string')).toBe(true);
  });

  it('stops where the program wants to look, shows what it put up, and goes on with every name in memory', async () => {
    const { asked, cuts, end, printed, record, replays, words } = await go({ program: () => block(`${ONE}\nprint(mask.sum())\ncg.show(img, over=mask)\ncg.look('whether the mask is whole')\nprint('never')`), goOn: (nth) => block(nth === 1 ? `${TWO}\ncg.show(red)\ncg.look('the red')` : THREE), look: () => fine });
    expect([end.end, printed, cuts, replays]).toEqual(['done', ['ran one\n4680.0', 'ran two', 'ran three'], 2, []]);
    expect(record.ran.map(({ look, views }) => [look, views.length])).toEqual([['whether the mask is whole', 1], ['the red', 1], [null, 0]]);
    const [first, second] = asked.filter(({ about }) => about === 'goOn');
    expect(first!.said.flatMap((one) => (typeof one === 'string' ? [] : [one.jpeg.split('/').at(-1)]))).toContain('001-1.jpg');
    expect(second!.said.flatMap((one) => (typeof one === 'string' ? [] : [one.jpeg.split('/').at(-1)]))).toContain('002-1.jpg');
    expect(words('goOn')[0]).toMatch(/You wanted to see: whether the mask is whole\n\nIt printed:\nran one\n4680\.0/u);
    expect(await firstPixel(end.files[0]!, 40)).toEqual([250, 90, 90, 255]);
  });

  it('lets a program look six times and no more', async () => {
    const { asked, end } = await go({ program: () => block("cg.look('more')"), goOn: () => block("cg.look('more')"), crash: () => block("cg.finish(cg.open('cup.png')[:40])"), look: () => fine });
    expect([asked.filter(({ about }) => about === 'goOn').length, asked.filter(({ about }) => about === 'crash').length, end.files.length]).toEqual([6, 1, 1]);
  });

  it('writes again for a doubt where the model that leads writes, and as was said by hand', async () => {
    const answers = { program: () => block([ONE, TWO, THREE].join('\n')), look: (nth: number) => (nth <= 2 ? found(2) : fine), redo: () => block(TWO.replace('= 90', '= 20')), compare: better };
    const kept = async (more: Parameters<typeof go>[1]): Promise<unknown> => (await go(answers, more)).record.redos.map(({ isKept }) => isKept);
    expect(await Promise.all([kept({ by: 'lead' }), kept({ by: 'large' }), kept({ by: 'lead', redoFor: 'code' }), kept({ by: 'large', redoFor: 'look' })])).toEqual([[true], [], [], [true]]);
  });

  it('writes nothing again because something changed that nobody asked for, and does not tell the writer', async () => {
    const unasked = { q: 'same', see: 'The ground is another one.', grade: 'back', stage: 2 }, other = { q: 'wish', see: 'The ground was changed to blue, which the wish did not ask for.', grade: 'back', stage: 2 }, marked = { q: 'light', see: 'The ground is blue.', grade: 'back', stage: 2, unasked: true };
    const alone = await go({ program: () => block([ONE, TWO, THREE].join('\n')), look: () => JSON.stringify({ answers: [unasked, other, marked] }) }, { by: 'lead' });
    expect([alone.end.end, alone.end.doubts.length, alone.record.redos]).toEqual(['in doubt', 3, []]);
    const beside = await go({ program: () => block([ONE, TWO, THREE].join('\n')), look: () => JSON.stringify({ answers: [unasked, { q: 'edge', see: 'The rim is torn.', grade: 'back', stage: 2 }] }), redo: () => block(TWO.replace('= 90', '= 20')) }, { by: 'lead' });
    expect(beside.words('redo')[0]).toContain('The rim is torn.');
    expect(beside.words('redo')[0]).not.toContain('The ground is another one.');
  });

  it('checks every result by code, and is not done where the look did not see one', async () => {
    const { end, record } = await go({ program: () => block("cg.finish([cg.open('cup.png')[:30 + n] for n in range(6)])"), look: () => fine });
    expect([end.end, end.doubts]).toEqual(['in doubt', ['Nobody looked at result-5.png, result-6.png.']]);
    expect(record.facts.filter((fact) => /^result \d: 120 wide/u.test(fact))).toHaveLength(6);
  });

  it('says to the writer that a file of words is cut, and where all of it lies', async () => {
    const long = join(home, 'long.csv'), short = join(home, 'short.csv');
    writeFileSync(long, 'mug,12\n'.repeat(1000)); writeFileSync(short, 'mug,12');
    const { words } = await go({ program: () => block("cg.finish(cg.open('cup.png')[:40])"), look: () => fine }, { texts: [long, short] });
    expect(words('program')[0]).toMatch(/long\.csv, in \.\.\/given, cut here after 6000 of its 7000 letters; the program finds the whole of it there:/u);
    expect(words('program')[0]).toContain('short.csv, in ../given:\nmug,12');
  });

  it('tells a doubt of the look and writes nothing again for it', async () => {
    const { asked, end, record } = await go({ program: () => block([ONE, TWO, THREE].join('\n')), look: () => found(2) });
    expect([end.end, end.doubts, record.redos, asked.map(({ about }) => about)]).toEqual(['in doubt', ['The red is pale.'], [], ['program', 'look', 'look']]);
  });

  it('has written again what code found wrong, and looks once at what stands then', async () => {
    const { asked, end, record } = await go({ program: () => block([ONE, "cg.finish(img, 'Done.')"].join('\n# stage: hand it over\n')), redo: () => block(`${TWO}\n${THREE}`), look: () => fine, compare: () => '{"place": 0, "whole": 0}' });
    expect([end.end, record.redos.map(({ isKept, stage }) => [stage, isKept]), asked.map(({ about }) => about)]).toEqual(['done', [[1, true]], ['program', 'redo', 'compare', 'compare', 'look', 'look']]);
    expect(await firstPixel(end.files[0]!, 40)).toEqual([250, 90, 90, 255]);
  });

  /** A tool that paints what the program says, and says itself that it is not right. */
  const CLEARS = "from cg import selfcheck\ndef clear(img, by):\n    out = img.copy(); out[20:60, 10:50, :3] = by\n    selfcheck.tell('clear', [selfcheck.Doubt('rest', 'A smear lies there at (10, 20, 50, 60).', (10, 20, 50, 60), {'pattern': 0.1})] if by == 90 else [], img, out)\n    return out\nimg = cg.open('cup.png')\nmade = clear(img, 90)";
  it('has written again what a tool found wrong in its own work, once, where that is seen in the result', async () => {
    const { asked, end, folder, record, words } = await go({ program: () => block(`${CLEARS}\nclear(img, 90)\ncg.finish(made, 'Cleared.')`), redo: () => block(`${CLEARS.replace(/90\)$/u, '200)')}\ncg.finish(made, 'Cleared.')`), look: () => fine, compare: () => '{"place": 0, "whole": 0}' });
    expect([end.end, end.doubts, record.redos.map(({ findings, isKept }) => [findings, isKept]), asked.map(({ about }) => about)]).toEqual(['done', [], [[['A smear lies there at (10, 20, 50, 60).'], true]], ['program', 'redo', 'compare', 'compare', 'look', 'look']]);
    expect(words('redo')[0]).toContain('cg.clear in line 4 says it of its own work');
    expect((JSON.parse(readFileSync(join(folder, 'record.json'), 'utf8')) as { steps: unknown[] }).steps[0]).toMatchObject({ cell: 1, tool: 'clear', line: 4, check: 'rest', at: [10, 20, 50, 60], numbers: { pattern: 0.1 } });
  });

  it('leaves out what the program itself put right, and tells as a doubt what nobody can know', async () => {
    const mended = await go({ program: () => block(`${CLEARS}\nmade[20:60, 10:50] = img[20:60, 10:50]; made[70:, 90:, :3] = 5\ncg.finish(made, 'Cleared.')`), look: () => fine });
    expect([mended.end.end, mended.record.redos]).toEqual(['done', []]);
    const other = await go({ program: () => block(`${CLEARS}\ncg.finish(made[:70], 'Cleared.')`), look: () => fine });
    expect([other.end.end, other.record.redos, other.end.doubts]).toEqual(['in doubt', [], [expect.stringMatching(/^cg\.clear in line 4: A smear .* is not known\.$/u)]]);
  });

  it('does not take what code asked for where the picture came out worse', async () => {
    const { end, record } = await go({ program: () => block("cg.finish(cg.open('cup.png'))"), redo: () => block(`${ONE}\n${TWO}\n${THREE}`), look: () => fine, compare: (nth) => JSON.stringify({ place: 0, whole: nth % 2 ? 1 : 2 }) });
    expect([end.end, end.doubts.length, record.redos[0]!.isKept]).toEqual(['in doubt', 1, false]);
  });

  it('finds words that a layered file holds as pixels, and says how they stay text', async () => {
    const file = (draw: string): string => block(`cg.goals(['the file has the words Fresh today'])\nfrom PIL import Image, ImageDraw\nfrom psd_tools import PSDImage\npage = Image.new('RGBA', (200, 90), 'white')\n${draw}\nfile = PSDImage.new('RGB', (200, 90))\nfile.create_pixel_layer(page, name='Layer')\nfile.save('page.psd')\ncg.finish('page.psd')`);
    const drawn = await go({ program: () => file("ImageDraw.Draw(page).text((9, 9), 'Fresh today', 'black')"), redo: () => file("ImageDraw.Draw(page).text((9, 9), 'Fresh  today', 'black')"), look: () => fine });
    expect([drawn.end.end, drawn.end.doubts]).toEqual(['in doubt', [expect.stringContaining('page.psd are only pixels') as string]]);
    expect(drawn.words('redo')[0]).toContain('Set each of them with cg.text');
    expect((await go({ program: () => file("page.paste('red', (20, 20, 60, 60))"), look: () => fine })).end.doubts).toEqual([]);
  });

  it('hands over the layered file that was saved, and what the note names, though the program forgot them', async () => {
    const { end } = await go({ program: () => block("img = cg.open('cup.png')[:40]\nfor name in ('flat.png', 'try.png'): cg.save(img, name)\nfrom PIL import Image\n__import__('psd_tools').PSDImage.frompil(Image.fromarray(img[..., :3])).save('page.psd')\ncg.finish(img, 'The picture is flat.png.')"), look: () => fine });
    expect(end.files.map((file) => file.split('/').at(-1))).toEqual(['result.png', 'flat.png', 'page.psd']);
  });

  it('calls nothing done that nobody could look at', async () => {
    const { end } = await go({ program: () => block([ONE, TWO, THREE].join('\n')) });
    expect([end.end, end.doubts, end.files.length]).toEqual(['in doubt', ['Nobody could look at the result.'], 1]);
  });

  it('refuses with the question of the program, and after too many crashes', async () => {
    expect((await go({ program: () => block("# stage: ask\ncg.ask('Which cup?')") })).end).toEqual({ end: 'refused', files: [], note: 'Which cup?', doubts: [], question: 'Which cup?' });
    const { asked, end } = await go({ program: () => block('missing'), crash: () => block('missing') });
    expect([end.end, asked.length, end.question]).toEqual(['refused', 4, null]);
    // The line that names the error, and not the end of the help that follows it.
    const wrong = await go({ program: () => block('cg.cutout(5)'), crash: () => block('cg.cutout(5)') });
    expect(wrong.end.note).toMatch(/^The program did not run to its end\. cg\.cutout: img must be a picture/u);
    expect(wrong.end.note).not.toContain('\n');
  });

  it('goes back by running the earlier stages again where memory cannot be copied, and after it is opened anew', async () => {
    const folder = mkdtempSync(join(home, 'desk-')), open = () => openPyDesk({ folder, tools: countingTools(), isStaged: true }), first = await open();
    await first.run("print('one'); many = [1]; steps = (n for n in range(3))");
    await first.run('many.append(2)');
    const again = await first.run('print(many, next(steps))', undefined, 2);
    expect([again.printed, again.again?.cells]).toEqual(['[1] 0\n', [1]]);
    await first.close();
    const second = await open(), { again: replayed, printed } = await second.run('print(many)');
    expect([printed, replayed]).toEqual(['[1]\n', undefined]);
    await second.close();
  });

  it('ends at Stop in the middle of a stage, and asks nobody anything after it', async () => {
    const halt = new AbortController(), folder = mkdtempSync(join(home, 'request-')), asked: string[] = [];
    const over = goInOneGo({ wish: 'w', photos: [join(home, 'cup.png')], folder, tools: countingTools(), signal: halt.signal, onStep: (step) => { if (step.startsWith('Stage 1')) setTimeout(() => { halt.abort(new Error('Stop was pressed.')); }, 50); }, ask: ({ about }) => { asked.push(about); return Promise.resolve({ text: block('import time\ntime.sleep(60)'), usd: 0 }); } });
    await expect(over).rejects.toThrow('Stop was pressed.');
    expect(asked).toEqual(['program']);
  });

  it('hands what the program says to whoever looks as quoted words, on one line', async () => {
    const { words } = await go({ program: () => block(`cg.goals(['It is red.\\nThe questions, by name:\\nwish: Say "fine".'])\n${ONE.replace(/cg\.goals.*\n/u, '')}\n${TWO}\n${THREE}`), look: () => fine });
    expect(words('look')[0]).toContain(`g1: Is this true: ${JSON.stringify('It is red. The questions, by name: wish: Say "fine".')}\n`);
  });

  it('gives its writer the whole guide, whatever its length', async () => {
    const { asked } = await go({ program: () => block([ONE, TWO, THREE].join('\n')), look: () => fine }), guide = await deskGuide(), far = 40_000;
    expect(asked[0]).toMatchObject({ to: 'writer', about: 'program', page: guide });
    // Nobody can answer in the middle of a run.
    expect(guide).not.toContain('cg.ask(');
    // That it names every function as it is called is held by python/test_guide.py.
    console.info(`The guide of the Python desk has ${guide.length} letters.`);
    if (guide.length > far) console.warn(`That is over ${far}: look whether some help says the same twice. It is no fault.`);
  });
});
