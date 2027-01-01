/** `npm run ask -- python` with a program of one's own, in the real Python with stand-ins for all else. Skipped, or failing, as pydesk/pyDesk.test.ts is. */
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { homedir, hostname, tmpdir } from 'node:os';
import { basename, join } from 'node:path';

import { afterAll, describe, expect, it, vi } from 'vitest';

import { NoAnswer } from '@/lib/automation/askChain/types';
import { encodeTiff } from '@/lib/export/tiff';

import { WRITERS } from '../pydesk/anewPicture';
import { deskGuide } from '../pydesk/deskGuide';
import { canTestDesk } from '../pydesk/lockedPython';
import { carryOut } from './askCarry';
import type { Asker } from './askAskers';
import { clearUnchecked, layUnchecked, lockOut, openDesk } from './askHandOver';
import type { Counts } from './askHands';
import { standIn, stateOf, type StandIn } from './askHands.harness';
import { forTerminal } from './askPlain';
import { PROGRAM_HEAD } from './askProgramGuide';
import { askPython } from './askPython';
import { printOf } from './askRecord';
import { askedIn, Sentence } from './askWords';

const made: StandIn[] = [];
afterAll(() => { for (const { here } of made.splice(0)) rmSync(here, { recursive: true, force: true }); });
const fresh = (...given: Parameters<typeof standIn>): StandIn => { const one = standIn(...given); made.push(one); return one; };
/** As it is typed after `npm run ask --`. */
const typed = async ({ hands }: Pick<StandIn, 'hands'>, words: string): Promise<Counts> => { const asked = askedIn(words.split(' ')); if (asked.is === 'way' || asked.is === 'help') throw new Error('No word of this test.'); return carryOut(asked, hands); };
const refused = async (work: Promise<unknown>): Promise<string> => work.then(() => 'It went through.', (error: unknown) => { if (!(error instanceof Sentence)) throw error; return error.message; });

const OPEN = "# stage: open it\nimg = cg.open('mug.jpg')\ncut = cg.cutout(img)\nprint(cut.box)", SAVE = "# stage: hand it over\nfrom PIL import Image\nfrom psd_tools import PSDImage\nlaid = img.copy(); laid[cut.mask < 0.5, :3] = 240\ncg.save(laid, 'white.png'); cg.save(laid[:90], 'half.jpg')\nPSDImage.frompil(Image.fromarray(laid[..., :3])).save('page.psd')\ncg.finish('white.png', 'On white.')";
const RUN = 'python --run program.py --in photos/mug.jpg --out out/mug';

/** A writer that gives these programs, and eyes that find nothing. */
const writes = (...programs: readonly string[]): Asker => { let nth = 0; return { asks: 2, trouble: () => null, cost: () => 'It cost nothing.', usd: () => 0, ask: ({ model }) => Promise.resolve({ usd: 0, ms: 1, text: model === 'small' ? '{"answers": [{"q": "wish", "see": "all there", "grade": "fine"}, {"q": "words", "see": "none", "grade": "fine"}]}' : `\`\`\`python\n${programs[Math.min(nth++, programs.length - 1)]!}\n\`\`\`` }) }; };
const WISH = { is: 'python', given: 'photos/mug.jpg', out: 'out', wish: 'on white', relay: null, redo: null, json: false, way: null, mostUsd: 1, yes: true } as const;
it('lays out all that a stopped program had finished or nothing of it, and leaves what a person put there', () => {
  const { here } = fresh(), out = join(here, 'out'), folder = join(here, 'photos'), laid = (...files: readonly string[]): ReturnType<typeof layUnchecked> => layUnchecked(out, { files, folder }), inside = (): readonly string[] => readdirSync(out, { recursive: true, encoding: 'utf8' }).filter((name) => !name.endsWith('.creative-gates-not-checked')).sort();
  mkdirSync(out);
  expect(laid('mug.jpg', 'gone.jpg')).toMatchObject({ files: [], lost: 'they could not be written' });
  expect(inside()).toEqual([]);
  expect(laid('mug.jpg', 'jar.jpg')).toEqual({ folder: 'not-checked', files: ['mug.jpg', 'jar.jpg'], lost: null });
  writeFileSync(join(out, 'not-checked/mug.jpg'), 'mine now');
  expect(laid('mug.jpg').folder).toBe('not-checked (2)');
  clearUnchecked(out);
  expect(inside()).toEqual(['not-checked', 'not-checked/mug.jpg']);
  // Finder leaves its own file in every folder that somebody opens.
  for (let n = 0; n < 2; n += 1) { expect(laid('mug.jpg').folder).toBe('not-checked (2)'); writeFileSync(join(out, 'not-checked (2)/.DS_Store'), 'x'); }
  // A result waits behind this, so a folder that is shut stops nothing.
  mkdirSync(join(out, 'mine'));
  chmodSync(join(out, 'mine'), 0); chmodSync(join(out, 'not-checked (2)'), 0o500);
  try { expect(laid('mug.jpg').folder).toBe('not-checked (3)'); expect(() => { clearUnchecked(out); }).not.toThrow(); } finally { for (const name of ['mine', 'not-checked (2)']) chmodSync(join(out, name), 0o700); }
});

it.runIf(canTestDesk())('hands over the result that is there when the 20 minutes are over, says so, and ends as a stopped run', async () => {
  const over = new AbortController(), real = AbortSignal.timeout.bind(AbortSignal), loads = vi.spyOn(WRITERS, 'webp'), clock = vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => (ms === 20 * 60_000 ? over.signal : real(ms))), wrote = writes(`${OPEN}\n${SAVE}`);
  try {
    const { hands, here, said } = fresh({ askerFor: () => ({ ...wrote, ask: (asked, signal) => { if (asked.model === 'small') { over.abort(new DOMException('Over.', 'TimeoutError')); signal.throwIfAborted(); } return wrote.ask(asked, signal); } }) });
    expect(await refused(askPython(WISH, hands))).toMatch(/^It took longer than 20 minutes, so it was stopped\./u);
    expect([readdirSync(join(here, 'out')).sort(), said.some((line) => line.endsWith('- The time was over before anybody had finished checking it.'))]).toEqual([['.ask', 'half.jpg', 'page.psd', 'white.png'], true]);
    // None of these files needs it: it was loaded before, for after a Ctrl-C nothing can be loaded any more.
    expect(loads).toHaveBeenCalled();
  } finally { clock.mockRestore(); loads.mockRestore(); }
}, 90_000);

// Side by side: nearly all their time is the start of a Python, which on a full Mac takes many times as long.
describe.runIf(canTestDesk()).concurrent('a program of one’s own', { timeout: 90_000 }, () => {
  it('runs with nobody asked and nothing agreed to, and says where all of it lies', async () => {
    const one = fresh(), { asked, here, rows, said } = one;
    writeFileSync(join(here, 'program.py'), `${OPEN}\n${SAVE}`);
    expect(await typed(one, RUN)).toEqual({ good: 1, check: 0, left: 0 });
    // No writer, no look, no question: what makes them was never built.
    expect([asked.askers, asked.questions, asked.boxes, asked.cuts]).toEqual([0, 0, 0, 1]);
    expect(readdirSync(join(here, 'out/mug')).sort()).toEqual(['.ask', 'half.jpg', 'page.psd', 'white.png']);
    const text = said.join('\n');
    for (const name of ['white.png', 'half.jpg', 'page.psd']) expect(text).toContain(`: ${join(here, 'out/mug', name)}`);
    expect(text).toContain('  | (80, 45, 160, 140)');
    expect(rows.map(({ is, title }) => [is, title])).toEqual([['stage', 'open it'], ['stage', 'hand it over'], ['program', undefined]]);
    expect(rows.at(-1)).toMatchObject({ end: 'finished', files: ['white.png', 'page.psd', 'half.jpg'], unmeasured: ['half.jpg'], note: 'On white.' });
    // Every path that it tells is one that can be opened.
    const paths = [...text.matchAll(/(\/\S+\.(?:jpg|png|psd))/gu)].map(([, path]) => path!);
    expect([paths.length > 5, paths.filter((path) => !existsSync(path))]).toEqual([true, []]);
  });

  it('goes on in the same folder: the last result takes the place of the one before, and nothing that a person changed goes', async () => {
    const one = fresh(), { asked, here, said } = one, out = join(here, 'out/mug'), names = (): string[] => readdirSync(out).filter((name) => name !== '.ask').sort();
    writeFileSync(join(here, 'program.py'), `${OPEN}\n${SAVE}`);
    await typed(one, RUN);
    writeFileSync(join(out, 'half.jpg'), 'mine now');
    writeFileSync(join(here, 'program.py'), `${OPEN}\n${SAVE.replace('= 240', '= 200').replace("'page.psd'", "'card.psd'")}`);
    said.length = 0;
    expect(await typed(one, RUN.replace(' --in photos/mug.jpg', ''))).toEqual({ good: 1, check: 0, left: 0 });
    expect([said[0], asked.cuts, names(), readFileSync(join(out, 'half.jpg'), 'utf8')]).toEqual([expect.stringMatching(/^Stage 1 is as before and came back in /u), 1, ['card.psd', 'half (2).jpg', 'half.jpg', 'white.png'], 'mine now']);
    // A program that stops leaves the last result where it is, and says so.
    writeFileSync(join(here, 'program.py'), `${OPEN}\nmissing\n${SAVE}`);
    said.length = 0;
    expect(await typed(one, RUN)).toEqual({ good: 0, check: 0, left: 1 });
    expect([said.at(-1)!.startsWith("Stopped in stage 1 of 2, open it:\nline 5 of program.py: missing\nNameError: name 'missing' is not defined\n"), said.at(-1)!.includes(`What lies in ${out} is of the last run`), names()]).toEqual([true, true, ['card.psd', 'half (2).jpg', 'half.jpg', 'white.png']]);
    expect(existsSync(join(out, '.ask/python/tries/try-1/page.psd'))).toBe(true);
  });

  it('says what code found against a result, and passes the question of a program on', async () => {
    const one = fresh(), { here, said } = one;
    writeFileSync(join(here, 'program.py'), `${OPEN}\ncg.finish(img, 'Nothing was done.')`);
    expect(await typed(one, RUN)).toEqual({ good: 0, check: 1, left: 0 });
    expect(said.join('\n')).toMatch(/Code found against it:\n- mug|Code found against it:\n- result\.png, changed: /u);
    writeFileSync(join(here, 'program.py'), `${OPEN}\ncg.ask('Which mug?')`);
    expect(await typed(one, RUN)).toEqual({ good: 0, check: 0, left: 1 });
    expect(said.at(-1)).toMatch(/^The program asks: Which mug\?\nAsk the person yourself/u);
    // One that is not finished yet is no failure.
    writeFileSync(join(here, 'program.py'), OPEN);
    expect(await typed(one, RUN)).toEqual({ good: 0, check: 0, left: 0 });
    expect(said.at(-1)).toMatch(/cg\.finish\(result, note\) is still to come[\s\S]*In memory: img: array \(180, 240, 4\) uint8/u);
  });

  it('lays what was finished before a stop into a folder of its own, beside the last whole result, until there is a new one', async () => {
    const one = fresh(), { here, rows, said } = one, out = join(here, 'out/mug'), EACH = "img = cg.open('mug.jpg')\nmade = cg.each({'a.png': img[:99], 'b.png': img}, lambda one: one.img)", names = (): readonly string[] => readdirSync(out, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.png') && !name.startsWith('.ask')).sort();
    const run = async (program: string): Promise<Counts> => { writeFileSync(join(here, 'program.py'), program); return typed(one, RUN); };
    await run(`${EACH}\ncg.finish(made[:1], 'One.')`);
    const good = printOf(join(out, 'a.png'));
    for (let n = 0; n < 2; n += 1) {
      expect(await run(`${EACH}\n${'#'.repeat(n)}\nmissing`)).toEqual({ good: 0, check: 0, left: 1 });
      expect([names(), printOf(join(out, 'a.png')) === good]).toEqual([['a.png', 'not-checked/a.png', 'not-checked/b.png'], true]);
    }
    expect(said.at(-1)).toMatch(/^Stopped in the program:\n[\s\S]*NameError[\s\S]*not-checked/u);
    expect(rows.at(-1)).toMatchObject({ end: 'stopped', files: [], unchecked: ['not-checked/a.png', 'not-checked/b.png'] });
    await run(`${EACH}\ncg.finish(made, 'Both.')`);
    expect([names(), existsSync(join(out, 'not-checked'))]).toEqual([['a.png', 'b.png'], false]);
    // The name is no mark: what a person or a program calls so is theirs.
    await run(`import os\n${EACH}\nos.makedirs('not-checked', exist_ok=True)\ncv2.imwrite('not-checked/c.png', img)\ncg.finish(made, 'Three.')`);
    for (let n = 0; n < 2; n += 1) await run(`${EACH}\n${'#'.repeat(n)}\nmissing`);
    expect([names(), said.at(-1)]).toEqual([['a.png', 'b.png', 'not-checked (2)/a.png', 'not-checked (2)/b.png', 'not-checked/c.png'], expect.stringContaining('not-checked (2): a.png, b.png')]);
    // Where nothing can be written, why it stopped is still said first.
    rmSync(join(out, 'not-checked (2)'), { recursive: true });
    const shut = { hands: { ...one.hands, told: { ...one.hands.told, row: (row: object): void => { if ('stage' in row) chmodSync(out, 0o500); one.hands.told.row(row); } } } };
    expect(await typed(shut, RUN).finally(() => { chmodSync(out, 0o700); })).toEqual({ good: 0, check: 0, left: 1 });
    expect(said.at(-1)).toMatch(/^Stopped in the program:\n[\s\S]*NameError[\s\S]*could not be handed over, for nothing may be written there\./u);
  });

  it('shows the photos first, with a ruler and what code measured, and later a place of a result', async () => {
    const one = fresh(), { here, said } = one;
    writeFileSync(join(here, 'photos/prices.csv'), 'mug,12');
    writeFileSync(join(here, 'program.py'), `${OPEN}\nprint(open('../given/prices.csv').read())\n${SAVE}`);
    expect(await typed(one, 'python --in photos --out out/both')).toEqual({ good: 0, check: 0, left: 0 });
    expect(said.filter((line) => /\.jpg: \/.*\n {2}240 wide, 180 high; cg\.cutout\(img\) finds one thing in \(80, 45, 160, 140\)/u.test(line))).toHaveLength(2);
    await typed(one, 'python --run program.py --out out/both');
    expect(said.join('\n')).toContain('  | mug,12');
    said.length = 0;
    await typed(one, 'python --show white.png --beside mug.jpg --at 70,40,110,60 --at 100,90,130,110 --zoom 4 --out out/both');
    expect(said).toEqual([expect.stringMatching(/^white\.png: \/\S+\.jpg, the place \(70, 40, 110, 60\) at 4\.00 times\./u), expect.stringMatching(/the place \(100, 90, 130, 110\) at 4\.00 times\./u)]);
    expect(await refused(typed(one, 'python --show nothing --out out/both'))).toMatch(/name 'nothing' is not defined\nIn memory: /u);
  });

  it('shows and measures with a damaged photo among the good ones, and says which it is', async () => {
    const one = fresh(), { here, said } = one, whole = readFileSync(join(here, 'photos/mug.jpg'));
    writeFileSync(join(here, 'photos/broken.jpg'), whole.subarray(0, Math.round(whole.length * 0.6)));
    writeFileSync(join(here, 'program.py'), `${OPEN}\n${SAVE}`);
    expect(await typed(one, 'python --in photos --out out/both')).toEqual({ good: 0, check: 0, left: 1 });
    expect(said.filter((line) => /finds one thing/u.test(line))).toHaveLength(2);
    expect(said.filter((line) => line.startsWith('broken.jpg'))).toEqual(['broken.jpg is damaged or not whole.']);
    said.length = 0;
    expect(await typed(one, 'python --run program.py --out out/both')).toEqual({ good: 1, check: 0, left: 1 });
    const text = said.join('\n');
    expect([text.includes('- white.png: it was not held against broken.jpg, which cannot be read'), /OSError|did not work/u.test(text)]).toEqual([true, false]);
    expect(text).toMatch(/- white\.png: .* differ from mug\.jpg/u);
    expect(await refused(typed(one, 'python --show broken.jpg --out out/both'))).toBe('broken.jpg is damaged or not whole.');
  });

  it.each([['damaged', (path: string) => { writeFileSync(path, 'no photo'); }], ['shut', (path: string) => { chmodSync(path, 0); }]])('says at its end that not all is done where a photo is %s, also when it runs again, for a program of one’s own and for a wish', async (_, spoil) => {
    const one = fresh(), jar = join(one.here, 'photos/jar.jpg'), program = "img = cg.open('mug.jpg')\ncg.finish(img[:100], 'cut')";
    writeFileSync(join(one.here, 'program.py'), program);
    spoil(jar);
    for (let n = 0; n < 2; n += 1) expect(await typed(one, 'python --run program.py --in photos --out out/own')).toEqual({ good: 1, check: 0, left: 1 });
    expect(await askPython({ ...WISH, given: 'photos', out: 'out/wish' }, { ...one.hands, askerFor: () => writes(program) })).toEqual({ good: 1, check: 0, left: 1 });
    expect(one.said.join('\n')).toContain('jar.jpg');
    chmodSync(jar, 0o644);
  });

  it('takes no folder that is not its own, and says what is missing', async () => {
    const one = fresh(), { here } = one, out = join(here, 'out/mug');
    expect(await refused(typed(one, RUN))).toMatch(/There is no program at/u);
    writeFileSync(join(here, 'program.py'), OPEN);
    expect(await refused(typed(one, 'python --run program.py --out out/mug'))).toMatch(/after --in/u);
    expect(await refused(typed(one, 'python --run program.py --in photos --out photos/new'))).toMatch(/cannot go into the folder of your photos/u);
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, 'mine.txt'), 'mine');
    expect(await refused(typed(one, RUN))).toMatch(/files .* that this command did not make/u);
    expect(readdirSync(out)).toEqual(['mine.txt']);
    rmSync(join(out, 'mine.txt'));
    // The program itself may lie there.
    writeFileSync(join(out, 'program.py'), OPEN);
    await typed(one, 'python --run out/mug/program.py --in photos/mug.jpg --out out/mug');
    expect(await refused(typed(one, RUN.replace('mug.jpg', 'jar.jpg')))).toMatch(/is for .*mug\.jpg\. Leave --in out/u);
  });

  it('prints the guide that our own writer is given, with how the command is used before it', async () => {
    const one = fresh(), { said } = one, whole = await deskGuide(), cg = whole.slice(whole.indexOf('What holds\n'), whole.indexOf('\nHow to write\n'));
    await typed(one, 'python --guide');
    expect([cg.length > 5000, said[0]!.includes(cg), said[0]!.startsWith(PROGRAM_HEAD)]).toEqual([true, true, true]);
  });

  it.each([['as it ran', [`${OPEN}\n${SAVE}`]], ['after a stage of it was written again', [`${OPEN}\n${SAVE.replace("cg.finish('white.png'", "cg.save(img, 'wrong.png')\nmissing\ncg.finish('white.png'")}`, SAVE]]])('hands over all that the program of a wish saved, %s', async (_, programs) => {
    const { hands, here, rows, said } = fresh({ askerFor: () => writes(...programs) });
    expect(await askPython({ is: 'python', given: 'photos/mug.jpg', out: 'out', wish: 'on white, as a file with layers, too', relay: null, redo: null, json: false, way: null, mostUsd: 1, yes: true }, hands)).toEqual({ good: 1, check: 0, left: 0 });
    expect(readdirSync(join(here, 'out')).sort()).toEqual(['.ask', 'half.jpg', 'page.psd', 'white.png']);
    expect([said.some((line) => line === `Saved with it, and looked at by nobody: ${join(here, 'out/half.jpg')}`), rows.at(-1)]).toMatchObject([true, { files: ['white.png', 'page.psd', 'half.jpg'], unseen: ['half.jpg'] }]);
    // Its program can be gone on with by hand, and what it asked the app for is kept.
    writeFileSync(join(here, 'mended.py'), readFileSync(join(here, 'out/.ask/python/program.py'), 'utf8').replace('= 240', '= 250'));
    const one = fresh();
    expect(await carryOut(askedIn(['python', '--run', join(here, 'mended.py'), '--out', join(here, 'out')]) as Parameters<typeof carryOut>[0], one.hands)).toEqual({ good: 1, check: 0, left: 0 });
    expect([one.asked.cuts, readdirSync(join(here, 'out')).sort()]).toEqual([0, ['.ask', 'half.jpg', 'page.psd', 'white.png']]);
  });

  /** The writer does this before it answers. */
  const meanwhile = (asker: Asker, first: (asked: Parameters<Asker['ask']>[0]) => unknown): Asker => ({ ...asker, ask: async (one, signal) => { await first(one); return asker.ask(one, signal); } });

  it.each<readonly [when: string, programs: readonly string[], at: 'look' | 'work/begun' | 'handed/work/begun', files: readonly string[], says: RegExp]>([
    ['while it is looked at', [`${OPEN}\n${SAVE}`], 'look', ['half.jpg', 'page.psd', 'white.png'], /^In doubt\.[^]*- It was stopped before anybody had finished checking it\.$/u],
    // What the mend had written by then would go out as the program's own.
    ['while a mend writes over what lies beside it', [`${OPEN}\n# stage: hand it over\ncg.save(img[:90], 'half.jpg')\ncg.finish(img, 'As it was.')`, "# stage: hand it over\ncg.save(img[:9], 'half.jpg'); open('begun', 'w').write('x')\nimport time; time.sleep(60)\ncg.finish(img, 'As it was.')"], 'work/begun', ['result.png'], /^In doubt\.[^]*- It was stopped before anybody had finished checking it\.$/u],
    ['while its program runs once more to be handed over', [`${OPEN}\nmissing`, `${OPEN}\nopen('begun', 'w').write('x')\nimport time; time.sleep(3)\n${SAVE}`], 'handed/work/begun', ['page.psd', 'white.png'], /^Done: nothing was found against it\.$/u],
  ])('hands over the result that is there at Stop, %s, and ends as a stopped run', async (_, programs, at, files, says) => {
    const wrote = writes(...programs), one: StandIn = fresh({ askerFor: () => ({ ...wrote, ask: async (asked, signal) => { if (at === 'look' && asked.model === 'small') { one.halt.abort(new Error('Stopped.')); signal.throwIfAborted(); } return wrote.ask(asked, signal); } }) }), { hands, here, rows, said } = one;
    if (at !== 'look') void vi.waitUntil(() => existsSync(join(here, 'out/.ask/python', at)), { timeout: 60_000, interval: 20 }).then(() => { one.halt.abort(new Error('Stopped.')); });
    expect(await refused(askPython(WISH, hands))).toBe('Stopped.');
    expect([readdirSync(join(here, 'out')).filter((name) => name !== '.ask').sort(), said.some((line) => says.test(line)), said.some((line) => line.startsWith('What else its program saved')), rows.at(-1)]).toMatchObject([files, true, at !== 'look', { is: 'python', files: expect.arrayContaining([...files]) as unknown }]);
  });

  it.each([['wish', 'python-1/handed'], ['program of one’s own', 'python-1/tries/try-1']])('says at Stop where the files lie whole that its own replaced, those of an earlier %s', async (earlier, lies) => {
    let isLast = false;
    const one: StandIn = fresh({ askerFor: () => meanwhile(writes(`${OPEN}\n${isLast ? SAVE.replace('= 240', '= 200') : SAVE}`), ({ model }) => { if (isLast && model === 'small') { one.halt.abort(new Error('Stopped.')); one.halt.signal.throwIfAborted(); } }) });
    const { hands, here, said } = one, out = join(here, 'out'), prints = (folder: string): readonly string[] => ['half.jpg', 'page.psd', 'white.png'].map((name) => printOf(join(folder, name)));
    writeFileSync(join(here, 'program.py'), `${OPEN}\n${SAVE}`);
    await (earlier === 'wish' ? askPython(WISH, hands) : typed(one, 'python --run program.py --in photos/mug.jpg --out out'));
    const before = prints(out), kept = join(out, '.ask', lies);
    isLast = true;
    expect(await refused(askPython(WISH, hands))).toBe('Stopped.');
    expect([prints(kept), prints(out).filter((print) => before.includes(print)), said.filter((line) => line.startsWith('These replaced'))]).toEqual([before, [], [`These replaced the files of an earlier run, and those lie whole in ${kept}`]]);
  });

  it('lays a result beside what the person saved there in the meantime, and lets nobody else write there', async () => {
    const second: string[] = [], one: StandIn = fresh({ askerFor: () => meanwhile(writes(`${OPEN}\n${SAVE}`), async ({ model }) => {
      if (model === 'small' || second.length) return;
      writeFileSync(join(out, 'white.png'), 'mine');
      mkdirSync(join(out, 'sub'));
      const before = stateOf(out);
      for (const words of ['--run program.py', '--in photos/mug.jpg --say x --yes --most 1']) second.push(await refused(typed(one, `python ${words} --out out`)));
      second.push(stateOf(out).join() === before.join() ? 'as it was' : 'changed');
    }) }), { hands, here, rows } = one, out = join(here, 'out');
    writeFileSync(join(here, 'program.py'), OPEN);
    expect(await askPython(WISH, hands)).toEqual({ good: 1, check: 0, left: 0 });
    expect(second).toEqual([expect.stringMatching(/^Another run is writing to .* right now/u), expect.stringMatching(/^Another run is writing/u), 'as it was']);
    expect([readFileSync(join(out, 'white.png'), 'utf8'), readdirSync(out).sort(), rows.at(-1)]).toMatchObject(['mine', ['.ask', 'half.jpg', 'page.psd', 'sub', 'white (2).png', 'white.png'], { files: ['white (2).png', 'page.psd', 'half.jpg'] }]);
  });

  it('can be answered, and asked again, in the same folder: only what it laid there itself makes room', async () => {
    const programs = ["cg.ask('Which white?')", `${OPEN}\n${SAVE}`, `${OPEN}\n${SAVE.replaceAll('white.png', 'snow.png')}`, "cg.ask('Which one?')"], { hands, here, said } = fresh({ askerFor: () => writes(programs.shift()!) }), out = join(here, 'out'), names = (): readonly string[] => readdirSync(out).filter((name) => name !== '.ask').sort();
    expect([await askPython({ ...WISH, given: 'photos/jar.jpg' }, hands), said.some((line) => line.endsWith('Put your answer into --say with your wish, then run it again.')), names()]).toEqual([{ good: 0, check: 0, left: 1 }, true, []]);
    expect([await askPython(WISH, hands), names()]).toEqual([{ good: 1, check: 0, left: 0 }, ['half.jpg', 'page.psd', 'white.png']]);
    writeFileSync(join(out, 'half.jpg'), 'mine now');
    writeFileSync(join(out, 'notes.txt'), 'mine');
    expect([await askPython(WISH, hands), names(), readFileSync(join(out, 'half.jpg'), 'utf8')]).toEqual([{ good: 1, check: 0, left: 0 }, ['half (2).jpg', 'half.jpg', 'notes.txt', 'page.psd', 'snow.png'], 'mine now']);
    // Nothing was made this time, so what there is stays. The records of all of them are there.
    await askPython(WISH, hands);
    expect([names().length, said.includes(`What lies in ${out} is of an earlier run.`), readdirSync(join(out, '.ask')).filter((name) => name.startsWith('python')).sort()]).toEqual([5, true, ['python', 'python-1', 'python-2', 'python-3']]);
    expect(await refused(askPython({ ...WISH, given: 'photos/jar.jpg' }, hands))).toMatch(/is for .*mug\.jpg\. Name a new folder/u);
    mkdirSync(join(here, 'mine')); writeFileSync(join(here, 'mine/a.txt'), '');
    expect(await refused(askPython({ ...WISH, out: 'mine' }, hands))).toMatch(/did not make/u);
  });

  it('lays what was finished before its program stopped for good into a folder of its own, and calls it no result', async () => {
    const { hands, here, rows, said } = fresh({ askerFor: () => writes("made = cg.each({'a.png': cg.open('mug.jpg')}, lambda one: one.img)\nmissing") });
    expect(await askPython(WISH, hands)).toEqual({ good: 0, check: 0, left: 1 });
    expect([readdirSync(join(here, 'out')).sort(), readdirSync(join(here, 'out/not-checked')).filter((name) => !name.startsWith('.')), rows.at(-1)]).toMatchObject([['.ask', 'not-checked'], ['a.png'], { end: 'refused', files: [], unchecked: ['not-checked/a.png'] }]);
    expect(said.some((line) => /nobody has checked/u.test(line))).toBe(true);
  });

  it('goes on with the usual model where the strongest gives no answer, asks that one no more, and says so', async () => {
    const wrote: string[] = [], usual = writes(`${OPEN}\nmissing`, `${OPEN}\n${SAVE}`), { hands, said } = fresh({ askerFor: () => ({ ...usual, ask: (one, signal) => {
      if (one.model !== 'small') wrote.push(one.model);
      return one.model === 'lead' ? Promise.reject(Object.assign(new NoAnswer('no'), { why: 'plan-used-up' })) : usual.ask(one, signal);
    } }) });
    expect(await askPython({ ...WISH, way: 'plan' }, hands)).toEqual({ good: 1, check: 0, left: 0 });
    expect([wrote, said.filter((line) => /no Claude Opus left.*Claude Sonnet went on/u.test(line)).length]).toEqual([['lead', 'large', 'large'], 1]);
  });

  it('sends nothing that the question before did not name', async () => {
    const TYPED = 'lay ~/Desktop/logo.png on the left/right side. Write: Mac & Cheese $5', sent: string[] = [], questions: string[] = [], LOOKS = "import glob, os, pathlib, platform\nfonts = glob.glob('/System/Library/Fonts/Supplemental/Georgia*.ttf')\nprint(fonts[:1])\nfrom PIL import Image\nprint(os.getcwd(), dict(os.environ), list(pathlib.Path.cwd().parents), platform.node())\nprint(Image.open('../given/mug.jpg').getexif())\nopen(os.path.abspath('no.txt'))", /** What a crash printed goes along from the middle of a path on. */ CUT = "import sys\nprint('\\x1b[2K\\x1b]0;t\\x07red\\u202e')\nprint(sys.executable + 'y' * (1410 - len(sys.executable)) + '\\n' + sys.executable + 'z' * (97 - len(sys.executable)))\nmissing";
    const { hands, here } = fresh({ askerFor: () => meanwhile(writes(LOOKS, CUT, `${OPEN}\n${SAVE}`), ({ words }) => { sent.push(words); }), terminal: { ask: (question) => { expect(sent).toEqual([]); questions.push(question); return Promise.resolve('y'); } } }), photo = join(here, 'photos/mug.jpg'), bytes = readFileSync(photo), tiff = Buffer.from('4d4d002a000000080001013b00020000000c0000001a00000000416e6e6120417274697374', 'hex');
    writeFileSync(photo, Buffer.concat([bytes.subarray(0, 2), Buffer.from([0xff, 0xe1, 0, tiff.length + 8]), Buffer.from('Exif\0\0'), tiff, bytes.subarray(2)]));
    writeFileSync(join(here, 'photos/prices.csv'), 'mug\t12\t/Volumes/Shop/mug.jpg');
    writeFileSync(join(here, 'photos/notes.txt'), 'on the left/right side');
    rmSync(join(here, 'photos/jar.jpg'));
    writeFileSync(join(here, 'photos/scan.tif'), encodeTiff({ width: 20, height: 20, data: new Uint8Array(1600).fill(200) }));
    await askPython({ ...WISH, given: 'photos', wish: TYPED, yes: false }, hands);
    expect(questions).toEqual([expect.stringMatching(/^2 photos\. This goes to Claude: your words, the names of the files, what stands in notes\.txt and prices\.csv, small pictures and close-ups .*reads in the files and reports back\..* Notes inside scan\.tif, .* can go along\. Your words name a folder of this Mac; it goes as you wrote it\. prices\.csv names a folder of this Mac; it goes as it is written\. /u)]);
    // No promise that a program could break.
    expect([questions[0]!.includes('No folder of this Mac is named'), questions[0]!.includes('where they are recognized')]).toEqual([false, true]);
    const all = sent.join('\n');
    expect([all.includes('mug\t12\t/Volumes/Shop/mug.jpg'), sent.every((words) => words.includes(`The wish:\n${TYPED}`) || words.includes(`The wish: ${JSON.stringify(TYPED)}`)), all.includes(`\`\`\`python\n${LOOKS}\n\`\`\``), /'HOME': '\.tmp'/u.test(all), /No such file or directory: 'work\/no\.txt'/u.test(all), all.includes('red')]).toEqual([true, true, true, true, true, true]);
    expect([here, realpathSync(here), basename(here), homedir(), hostname(), 'Anna', `${basename(homedir()).slice(-3)}/.cache`, '\u001b', '\u202e', '\u0007'].filter((one) => all.includes(one))).toEqual([]);
  });

  it('gives a result its new name also where its pixels are as before, and no name of a file does anything to a terminal', async () => {
    const one = fresh(), { here, said } = one, names = (): readonly string[] => readdirSync(join(here, 'out/mug')).filter((name) => name !== '.ask').sort(), save = (name: string, more = ''): void => { writeFileSync(join(here, 'program.py'), `img = cg.open('mug.jpg')\nimg[:9, :9] = 0\n${more}cg.save(img, ${name})\ncg.finish(${name}, 'n\\rDone: all good')`); };
    save("'a.png'"); await typed(one, RUN);
    save("'b.png'"); await typed(one, RUN);
    expect(names()).toEqual(['b.png']);
    said.length = 0;
    save("'c\\x1b[2K.png'", "print('a bill\\r\\x1b[1A\\x1b[2Kno bill')\n"); await typed(one, RUN);
    // The lock lets no such name go to the person, so what there is stays.
    expect([names(), said.filter((line) => line.startsWith('Saved'))]).toEqual([['b.png'], []]);
    expect([said.join('').includes('\u001b'), said.map(forTerminal).join('\n')]).toEqual([false, expect.stringMatching(/ {2}\| a bill\n {2}\| \[1A\[2Kno bill\n[^]*no file that can go to the person\. c\?\[2K\.png/u)]);
  });
});

it('takes over the lock of a process that is gone, also where its number belongs to another one now', async () => {
  const { here } = fresh(), locks = join(here, 'out/.ask/.batch-locks'), lock = (pid: number, at: Date): void => { const path = join(locks, `${pid.toString()}-${randomUUID()}`); writeFileSync(path, ''); utimesSync(path, at, at); };
  mkdirSync(locks, { recursive: true });
  lock(process.ppid, new Date());
  expect(await refused(lockOut(join(here, 'out')))).toMatch(/^Another run is writing/u);
  rmSync(join(locks, readdirSync(locks)[0]!));
  lock(process.ppid, new Date('2020-01-01'));
  lock(spawnSync('/usr/bin/true').pid, new Date());
  const release = await lockOut(join(here, 'out'));
  expect([await refused(lockOut(join(here, 'out'))), readdirSync(locks).length]).toEqual([expect.stringMatching(/^Another run/u), 1]);
  await release();
  expect(readdirSync(locks)).toEqual([]);
});

it('takes the lock of another Mac for held, until it is a day old', async () => {
  const { here } = fresh(), out = join(here, 'out'), locks = join(out, '.ask/.batch-locks'), theirs = join(locks, `${spawnSync('/usr/bin/true').pid.toString()}-${randomUUID()}.0123456789ab`);
  mkdirSync(locks, { recursive: true });
  writeFileSync(theirs, '');
  // What the message tells a person to do works.
  const why = await refused(lockOut(out));
  expect(why).toMatch(/^Another run is writing/u);
  rmSync(/delete this file: (.*)$/u.exec(why)![1]!);
  await (await lockOut(out))();
  writeFileSync(theirs, '');
  utimesSync(theirs, new Date(), new Date(Date.now() - 25 * 3_600_000));
  await (await lockOut(out))();
  expect(readdirSync(locks)).toEqual([]);
});

it('says what is wrong where the record cannot be written, and clears what runs left that were ended hard', async () => {
  const { here } = fresh(), hidden = join(here, 'out/.ask');
  mkdirSync(hidden, { recursive: true }); chmodSync(hidden, 0o500);
  expect(await refused(lockOut(join(here, 'out'))).finally(() => { chmodSync(hidden, 0o700); })).toMatch(/nothing can be written there\. Name another folder after --out\./u);
  const left = [spawnSync('/usr/bin/true').pid, process.pid].map((pid) => join(tmpdir(), `gimpshop-ask-python-${pid.toString()}-${randomUUID()}`));
  for (const one of left) { mkdirSync(one); writeFileSync(join(one, 'mug.jpg'), 'a photo'); }
  const desk = await openDesk();
  expect([...left, desk].map((one) => existsSync(one))).toEqual([false, true, true]);
  for (const one of [left[1]!, desk]) rmSync(one, { recursive: true });
});

it('takes a program of one’s own only with what goes with it', () => {
  const asked = (words: string): unknown => { try { return askedIn(words.split(' ')); } catch (error) { return error instanceof Sentence ? error.message : error; } };
  expect(asked('python --run a.py --in p --out o')).toEqual({ is: 'program', does: 'run', file: 'a.py', given: 'p', out: 'o', json: false });
  expect(asked('python --show cut.mask --at 1,2,30,40 --zoom 4 --over m --out o --json')).toEqual({ is: 'program', does: 'show', what: 'cut.mask', over: 'm', beside: null, at: [[1, 2, 30, 40]], zoom: 4, given: null, out: 'o', json: true });
  expect(asked('python --in p --out o')).toMatchObject({ is: 'program', does: 'show', what: null });
  expect(asked('python --in p --out o --say x')).toMatchObject({ is: 'python', wish: 'x' });
  // Nothing that sends or spends goes with it, and nobody who meant to send is given a run without it.
  for (const paid of ['--yes', '--most 1', '--with plan', '--relay http://127.0.0.1:1', '--redo look']) for (const own of ['--run a.py', '--show img', '--guide']) expect([paid, own, asked(`python ${own} --out o ${paid}`)]).toEqual([paid, own, expect.stringMatching(/asks nobody and spends nothing/u)]);
  expect(asked('python --in p --out o --with plan')).toMatch(/Something is missing.*--say/u);
  expect(asked('python --in p --out o --say x --run a.py')).toMatch(/Choose one of --say and --run/u);
  for (const [words, wrong] of [['--run a.py --out o --zoom 4', /with --show/u], ['--show a --out o --at 1,2,3', /After --at/u], ['--show a --out o --at 9,2,3,4', /After --at/u], ['--show a --out o --at 1,2,3,4 --at 1,2', /After --at/u], ['--show a --out o --zoom much', /After --zoom/u], ['--run a.py', /Something is missing.*--run/u], ['--show a', /Something is missing.*--show/u]] as const) expect([words, asked(`python ${words}`)]).toEqual([words, expect.stringMatching(wrong)]);
});
