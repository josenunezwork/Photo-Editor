/** Two programs for one wish, run by the real Python in its lock, with a stand-in for the models. Skipped, or failing, as pyDesk.test.ts is. */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { DeskTools } from './deskToolsPort';
import { canTestDesk, deskEnv } from './lockedPython';
import type { Question } from './resultEye';
import { goTwice } from './twoTries';

const wordsOf = ({ said }: Question): string => said.filter((one) => typeof one === 'string').join('\n');
const program = (end: string): string => `\`\`\`python\nimg = cg.open('cup.png')\n${end}\n\`\`\``, NARROW = program("cg.finish(img[:, :60], 'narrow')"), WIDE = program("cg.finish(img, 'wide')");
const widthOf = (file: string): number => readFileSync(file).readUInt32BE(16);
/** One look at both: which number has the narrow one, and what is said then. */
const looked = (answer: (narrow: 1 | 2) => object) => (question: Question): string => JSON.stringify(answer(wordsOf(question).split('RESULT 2:\n')[1]!.includes('a picture, 60 wide') ? 2 : 1));

describe.runIf(canTestDesk()).concurrent('a wish done twice', () => {
  let home = '';
  beforeAll(() => {
    home = realpathSync(mkdtempSync(join(tmpdir(), 'two-tries-')));
    execFileSync(join(deskEnv(), 'bin/python'), ['-I', '-c', `from PIL import Image; one = Image.new('RGB', (120, 80), (250, 250, 250)); one.paste((190, 60, 40), (20, 10, 70, 60)); one.save('${join(home, 'cup.png')}')`]);
  });
  afterAll(() => { rmSync(home, { recursive: true, force: true }); });

  const go = async (programs: readonly (string | Error)[], compare: (question: Question) => string, { clock = [], isSideBySide = true }: { readonly clock?: readonly number[]; readonly isSideBySide?: boolean } = {}) => {
    const asked: Question[] = [], left = [...programs], times = [...clock], opened = { cuts: 0, closed: 0 };
    const tools: DeskTools = {
      name: 'counting', close: () => { opened.closed += 1; }, find: () => Promise.resolve({ value: { things: [] }, masks: [] }),
      cutout: ({ height, width }) => { opened.cuts += 1; return Promise.resolve({ value: { box: [20, 10, 70, 60], sure: true, why: '' }, masks: [Uint8Array.from({ length: width * height }, (_, p) => (p % width >= 20 && p % width < 70 && p >= width * 10 && p < width * 60 ? 255 : 0))] }); },
    };
    const two = await goTwice({
      wish: 'Make it narrow', photos: [join(home, 'cup.png')], folder: mkdtempSync(join(home, 'request-')), tools, isSideBySide, signal: new AbortController().signal, now: () => times.shift() ?? clock.at(-1) ?? 0,
      ask: (question) => {
        asked.push(question);
        const next = question.about === 'program' ? left.shift()! : question.about === 'look' ? '{"answers": [{"q": "wish", "see": "all there", "grade": "fine"}]}' : compare(question);
        return next instanceof Error ? Promise.reject(next) : Promise.resolve({ text: next, usd: 0.01 });
      },
    });
    return { ...two, ...opened, times: (about: Question['about']) => asked.filter((one) => one.about === about).length };
  };

  it('keeps the better one and leaves the other beside it, asks nothing twice, and tells the time', async () => {
    const { closed, cuts, end, ms, other, said, times } = await go([WIDE, NARROW], looked((narrow) => ({ parts: [], why: `Result ${narrow} is narrow as asked, and result ${3 - narrow} is not.`, better: narrow })), { clock: [0, 0, 0, 60_000, 100_000, 100_000, 125_000] });
    expect([end.end, end.files.map(widthOf), other?.files.map(widthOf)]).toEqual(['done', [60], [120]]);
    expect(said).toEqual([expect.stringMatching(/^Two tries were made, and the (?:first|second) is kept\. The one kept is narrow as asked, and the other one is not\.$/u), 'Together they took 2 min 5 s, 45 s more than one alone.']);
    expect(ms).toEqual({ all: 125_000, more: 45_000, choice: 25_000 });
    // Both tries, their looks and the look at both want the same cut-out.
    expect([times('program'), times('compare'), cuts, closed]).toEqual([2, 2, 1, 1]);
  });

  it('takes the one with fewer faults where the two looks do not agree', async () => {
    const { end, said } = await go([NARROW, WIDE], looked((narrow) => ({ parts: [{ part: 'width', grade_one: narrow === 1 ? 'right' : 'wrong', grade_two: narrow === 1 ? 'wrong' : 'right' }], why: 'It is narrow.', better: 1 })));
    expect([end.files.map(widthOf), said[0]]).toEqual([[60], expect.stringMatching(/kept\. It is narrow\.$/u)]);
  });

  it('hands over the one result there is, and looks at nothing, where the other try broke off or asked a question', async () => {
    const compare = (): string => { throw new Error('Nothing to compare.'); };
    const [lost, asked] = await Promise.all([go([new Error('overloaded'), WIDE], compare), go([program("cg.ask('Which side?')"), WIDE], compare, { isSideBySide: false })]);
    expect([lost, asked].map(({ end, other, times }) => [end.files.map(widthOf), other, times('program'), times('compare')])).toEqual([[[120], null, 2, 0], [[120], null, 2, 0]]);
    expect([lost, asked].map(({ said }) => said[0]!.split('is kept. ')[1])).toEqual(['The other one came to nothing.', 'The other one asked: Which side?']);
  });
});
