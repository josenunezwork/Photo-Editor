/** Two programs for one wish, run by the real Python in its lock, with a stand-in for the models and for the memory of the Mac. Skipped, or failing, as pyDesk.test.ts is. */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { DeskTools } from './deskToolsPort';
import { watchDesks } from './endPythons';
import { canTestDesk, deskEnv } from './lockedPython';
import type { Question } from './resultEye';
import { readMacMemory } from './tryMemory';
import { goTwice, hasRoomForTwo, TriesLate, type Room } from './twoTries';

const GB = 2 ** 30, ROOMY: Room = { level: 'normal', totalBytes: 96 * GB, freeBytes: 60 * GB }, FULL: Room = { ...ROOMY, freeBytes: 30 * GB };

it('has room for two only where both and a reserve are free now, whatever is built in, and never where it cannot be read', async () => {
  const may = (totalGb: number, freeGb: number, level: Room['level'] = 'normal') => hasRoomForTwo({ level, totalBytes: totalGb * GB, freeBytes: freeGb * GB });
  expect([may(96, 40), may(96, 39.9), may(32, 24), may(32, 23.9), may(16, 16), may(96, 90, 'warning'), may(96, 90, 'critical')]).toEqual([true, false, true, false, false, false, false]);
  expect(await readMacMemory('/nowhere/sysctl')).toMatchObject({ level: 'warning', freeBytes: 0 });
});

const wordsOf = ({ said }: Question): string => said.filter((one) => typeof one === 'string').join('\n');
/** The try whose photo a question shows. */
const tryOf = ({ said }: Question): 1 | 2 => (said.some((one) => typeof one !== 'string' && one.jpeg.includes('/second/')) ? 2 : 1);
const program = (end: string): string => `\`\`\`python\nimg = cg.open('cup.png')\n${end}\n\`\`\``, NARROW = program("cg.finish(img[:, :60], 'narrow')"), WIDE = program("cg.finish(img, 'wide')");
const widthOf = (file: string): number => readFileSync(file).readUInt32BE(16);
/** One look at both: which number has the narrow one, and what is said then. */
const looked = (answer: (narrow: 1 | 2) => object) => (question: Question): string => JSON.stringify(answer(wordsOf(question).split('RESULT 2:\n')[1]!.includes('a picture, 60 wide') ? 2 : 1));
const narrowIsBetter = looked((narrow) => ({ parts: [], why: `Result ${narrow} is narrow as asked, and result ${3 - narrow} is not.`, better: narrow }));
const nothingToCompare = (): string => { throw new Error('Nothing to compare.'); };

describe.runIf(canTestDesk()).concurrent('a wish done twice', () => {
  let home = '';
  beforeAll(() => {
    home = realpathSync(mkdtempSync(join(tmpdir(), 'two-tries-')));
    execFileSync(join(deskEnv(), 'bin/python'), ['-I', '-c', `from PIL import Image; one = Image.new('RGB', (120, 80), (250, 250, 250)); one.paste((190, 60, 40), (20, 10, 70, 60)); one.save('${join(home, 'cup.png')}')`]);
  });
  afterAll(() => { rmSync(home, { recursive: true, force: true }); });

  interface Stands { readonly clock?: readonly number[]; readonly memory?: () => Room; readonly late?: () => AbortSignal; /** The person's Stop. */ readonly stop?: AbortSignal; /** Waited for before a program or a look is answered. */ readonly before?: (asked: string, signal: AbortSignal) => unknown; readonly look?: (nth: 1 | 2) => string; /** With the folder of the request, before it begins. */ readonly prepare?: (folder: string) => void; readonly onStep?: (step: string, folder: string) => void }
  const go = async (programs: readonly [string | Error, string | Error], compare: (question: Question) => string, { before, clock = [], late, look = () => '{"answers": [{"q": "wish", "see": "all there", "grade": "fine"}, {"q": "words", "see": "none", "grade": "fine"}]}', memory = () => ROOMY, onStep, prepare, stop = new AbortController().signal }: Stands = {}) => {
    const asked: string[] = [], steps: string[] = [], times = [...clock], opened = { cuts: 0, closed: 0 }, folder = mkdtempSync(join(home, 'Büro 1\\2 é-'));
    prepare?.(folder);
    const tools: DeskTools = {
      name: 'counting', close: () => { opened.closed += 1; }, find: () => Promise.resolve({ value: { things: [] }, masks: [] }),
      cutout: ({ height, width }) => { opened.cuts += 1; return Promise.resolve({ value: { box: [20, 10, 70, 60], sure: true, why: '' }, masks: [Uint8Array.from({ length: width * height }, (_, p) => (p % width >= 20 && p % width < 70 && p >= width * 10 && p < width * 60 ? 255 : 0))] }); },
    };
    const two = await goTwice({
      wish: 'Make it narrow', redoFor: 'look', photos: [join(home, 'cup.png')], folder, tools, signal: stop, now: () => times.shift() ?? clock.at(-1) ?? 0, readMemory: () => Promise.resolve(memory()), readEveryMs: 5, ...(late ? { late } : {}),
      onStep: (step) => { steps.push(step); onStep?.(step, folder); },
      ask: async (question, signal) => {
        const nth = tryOf(question), { about } = question, name = `${about} ${nth}`;
        asked.push(name);
        steps.push(`asked ${name}`);
        await before?.(name, signal);
        const next = about === 'program' ? programs[nth - 1]! : about === 'look' ? look(nth) : compare(question);
        if (next instanceof Error) throw next;
        return { text: next, usd: 0.01 };
      },
    });
    return { ...two, ...opened, folder, steps, widths: [two.end.files.map(widthOf), two.other?.files.map(widthOf) ?? null], asked, programs: asked.filter((one) => one.startsWith('program')), compares: asked.filter((one) => one.startsWith('compare')).length };
  };

  it('keeps the better one and leaves the other beside it, asks nothing twice, and tells the time', async () => {
    let meet = (): void => undefined;
    const both = new Promise<void>((done) => { let many = 0; meet = () => { if ((many += 1) === 2) done(); }; });
    // Neither is answered before both have asked: so they run at once.
    const done = await go([WIDE, NARROW], narrowIsBetter, { before: (name) => { if (name.startsWith('program')) { meet(); return both; } return null; }, clock: [0, 0, 0, 60_000, 100_000, 100_000, 125_000] });
    expect([done.end.end, done.widths, done.ms]).toEqual(['done', [[60], [120]], { all: 125_000, more: 45_000, choice: 25_000 }]);
    expect(done.said).toEqual(['Two tries were made, and the second is kept. The one kept is narrow as asked, and the other one is not.', 'Together they took 2 min 5 s, 45 s more than one alone.']);
    // Both tries, their looks and the look at both want the same cut-out, and so does whoever goes on in that folder.
    expect([done.programs.length, done.compares, done.cuts, done.closed, readdirSync(join(done.folder, 'store')).filter((name) => name.endsWith('.answer')).length]).toEqual([2, 2, 1, 1, 1]);
  });

  it('takes the one with fewer faults where the two looks do not agree', async () => {
    const { said, widths } = await go([NARROW, WIDE], looked((narrow) => ({ parts: [{ part: 'width', grade_one: narrow === 1 ? 'right' : 'wrong', grade_two: narrow === 1 ? 'wrong' : 'right' }], why: 'It is narrow.', better: 1 })));
    expect([widths, said[0]]).toEqual([[[60], [120]], 'Two tries were made, and the first is kept. It is narrow.']);
  });

  it('hands both results over although the cut-outs cannot be kept beside them, and says so', async () => {
    const { said, widths } = await go([WIDE, NARROW], narrowIsBetter, { prepare: (folder) => { writeFileSync(join(folder, 'store'), 'no folder'); } });
    expect([widths, said.at(-1)]).toEqual([[[60], [120]], 'Its cut-outs could not be kept. A program of your own that goes on with it makes them again.']);
  });

  it('hands over the one result there is, and looks at nothing, where the other try broke off or asked a question', async () => {
    const [lost, asked] = await Promise.all([go([new Error('overloaded'), WIDE], nothingToCompare), go([program("cg.ask('Which side?')"), WIDE], nothingToCompare, { memory: () => FULL })]);
    expect([lost, asked].map(({ compares, programs, widths }) => [widths, programs.length, compares])).toEqual([[[[120], null], 2, 0], [[[120], null], 2, 0]]);
    expect([lost, asked].map(({ said }) => said[0]!.split('is kept. ')[1])).toEqual(['The first came to nothing.', 'The first asked: Which side?']);
  });

  it('writes the second only after the first is done where memory is not free for both', async () => {
    const { steps, widths } = await go([WIDE, NARROW], narrowIsBetter, { memory: () => FULL });
    expect(widths).toEqual([[60], [120]]);
    expect(steps.indexOf('asked program 2')).toBeGreaterThan(steps.findLastIndex((step) => step.startsWith('Try 1')));
  });

  it('halts the second when memory gets short while both run, and does it after the first with the program it was given already', async () => {
    let level: Room['level'] = 'normal', goOn = (): void => undefined;
    const isHalted = new Promise<void>((done) => { goOn = done; });
    const { programs, steps, widths } = await go([WIDE, NARROW], narrowIsBetter, {
      memory: () => ({ ...ROOMY, level }), before: (name) => (name === 'program 1' ? isHalted : null),
      onStep: (step) => { if (step.startsWith('Try 2: Stage 1')) level = 'warning'; if (step.startsWith('This Mac is short of memory')) goOn(); },
    });
    expect([widths, programs.length]).toEqual([[[60], [120]], 2]);
    expect(steps).toContainEqual('This Mac is short of memory. The second try starts again once the first is done: both take about twice as long as one, at most 45 min in all.');
    const since = steps.slice(steps.findIndex((step) => step.startsWith('This Mac is short of memory')) + 1).filter((step) => step.startsWith('Try'));
    expect(since.findLastIndex((step) => step.startsWith('Try 1'))).toBeLessThan(since.findIndex((step) => step.startsWith('Try 2')));
    expect(since.some((step) => step.startsWith('Try 2: Stage 1'))).toBe(true);
  });

  it('ends the Pythons of the second at once when memory gets short, whatever its cell is at', async () => {
    let level: Room['level'] = 'normal', second = '';
    const desks = watchDesks(), working = () => desks.of(second, true), { said, widths } = await go([WIDE, program('import time\ntime.sleep(300)')], nothingToCompare, {
      memory: () => ({ ...ROOMY, level }),
      // Its program and what measures its result are both there, and the cell runs.
      onStep: (step, folder) => { if (!step.startsWith('Try 2: Stage 1')) return; second = join(folder, 'second'); void vi.waitUntil(async () => (await working()).length === 2).then(() => { level = 'critical'; }); },
      before: (name) => (name === 'program 1' ? vi.waitUntil(async () => level === 'critical' && (await working()).length === 0, { timeout: 8000 }) : null),
    });
    desks.close();
    expect([widths, said[0]]).toEqual([[[120], null], 'One try was made. The second was left out, because this Mac is short of memory.']);
  });

  it('leaves no Python of either try a second after a Stop, whatever their cells are at', async () => {
    const stop = new AbortController(), desks = watchDesks(), SLEEPS = program('import time\ntime.sleep(300)'), most = { many: 0 };
    let folder = '';
    await expect(go([SLEEPS, SLEEPS], nothingToCompare, {
      stop: stop.signal, prepare: (one) => { folder = one; },
      // The program and what measures it, of both.
      onStep: (step) => { if (step.startsWith('Try 2: Stage 1')) void vi.waitUntil(async () => (most.many = (await desks.of(folder, true)).length) === 4, { timeout: 20_000 }).finally(() => { stop.abort(new Error('Stopped.')); }); },
    })).rejects.toThrow('Stopped.');
    await new Promise((done) => { setTimeout(done, 1000); });
    const left = await desks.of(folder, true);
    desks.close();
    expect([most.many, left.length]).toEqual([4, 0]);
  }, 60_000);

  it('loses no result at Stop or when the time of a try is over', async () => {
    const ended = (signal: AbortSignal): Promise<never> => new Promise((_, fail) => { const end = (): void => { fail(signal.reason as Error); }; if (signal.aborted) end(); else signal.addEventListener('abort', end, { once: true }); });
    const stopAt = (asked: string): Stands => { const stop = new AbortController(); return { memory: () => FULL, stop: stop.signal, before: (name, signal) => { if (name !== asked) return null; setTimeout(() => { stop.abort(new Error('Stopped.')); }, 20); return ended(signal); } }; };
    const clocks: AbortController[] = [], late = (): AbortSignal => { const one = new AbortController(); clocks.push(one); return one.signal; }, over: Stands = { memory: () => FULL, late, before: (name, signal) => { if (!name.startsWith('look')) return null; setTimeout(() => { clocks.at(-1)!.abort(new DOMException('Over.', 'TimeoutError')); }, 20); return ended(signal); } };
    const [working, first, beside, timed] = await Promise.all([go([WIDE, NARROW], nothingToCompare, stopAt('program 2')), go([WIDE, NARROW], nothingToCompare, stopAt('look 1')), go([WIDE, NARROW], nothingToCompare, stopAt('compare 1')), go([WIDE, NARROW], narrowIsBetter, over)]);
    expect([working, first, beside, timed].map(({ closed, end, programs, said, widths }) => [widths, said[0], end.isCutOff ?? false, programs.length, closed])).toEqual([
      [[[120], null], 'Two tries were made, and the first is kept. It was stopped before the second had a result.', false, 2, 1], [[[120], null], 'One try was made. The second was left out, because it was stopped.', true, 1, 1],
      [[[60], [120]], 'Two tries were made, and the second is kept. It was stopped before they were compared.', false, 2, 1], [[[60], [120]], 'Two tries were made, and the second is kept. The one kept is narrow as asked, and the other one is not.', true, 2, 1],
    ]);
    expect(timed.end.doubts).toEqual(['The time was over before anybody had finished checking it.']);
  });

  it('keeps the result that the second has already when memory gets short, and has nothing more of it mended', async () => {
    let level: Room['level'] = 'normal', goOn = (): void => undefined;
    const isTold = new Promise<void>((done) => { goOn = done; });
    const { asked, steps, widths } = await go([WIDE, NARROW], narrowIsBetter, {
      memory: () => ({ ...ROOMY, level }), before: (name) => (name === 'program 1' || name === 'look 2' ? isTold : null),
      look: (nth) => `{"answers": [{"q": "light", "see": "It is pale.", "grade": "${nth === 2 ? 'back' : 'fine'}", "at": null, "stage": 1}]}`,
      onStep: (step) => { if (step.startsWith('Try 2: The result is measured')) level = 'critical'; if (step.startsWith('This Mac is short of memory')) goOn(); },
    });
    expect([widths, asked.filter((name) => /^(?!look).* 2$/u.test(name))]).toEqual([[[60], [120]], ['program 2']]);
    expect(steps).toContainEqual('This Mac is short of memory. The second try has its result, and that is kept as it is.');
  });

  it('hands over the first where the time of the second runs out, and where memory is too short to begin it', async () => {
    /** The time of a try is up as soon as it asks for its program. */
    const upFor = (slow: readonly (1 | 2)[]): Stands => {
      const clocks: AbortController[] = [];
      return { memory: () => FULL, late: () => { const one = new AbortController(); clocks.push(one); return one.signal; }, before: (name, signal) => (slow.some((nth) => name === `program ${nth}`) ? new Promise((_, fail) => { signal.addEventListener('abort', () => { fail(new Error('It was stopped.')); }); clocks.at(-1)!.abort(); }) : null) };
    };
    let reads = 0;
    const [late, short, neither] = await Promise.all([
      go([WIDE, NARROW], nothingToCompare, upFor([2])),
      go([WIDE, NARROW], nothingToCompare, { memory: () => ({ ...FULL, level: (reads += 1) === 1 ? 'normal' : 'critical' }) }),
      go([WIDE, NARROW], nothingToCompare, upFor([1, 2])).catch((error: unknown) => error),
    ]);
    expect(neither).toBeInstanceOf(TriesLate);
    expect([late, short].map(({ programs, widths }) => [widths, programs.length])).toEqual([[[[120], null], 2], [[[120], null], 1]]);
    expect([late.said[0], ...short.said]).toEqual(['Two tries were made, and the first is kept. The second did not finish in the 20 min that each has.', 'One try was made. The second was left out, because this Mac is short of memory.', 'It took 0 s.']);
  });
});
