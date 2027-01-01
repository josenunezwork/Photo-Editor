import { expect, it, vi } from 'vitest';

import { NoAnswer, NotSent, type ModelAsk } from '@/lib/automation/askChain/types';
import { BETTER_PAGE } from '@/lib/automation/askLook/better';
import { EDGES_PAGE } from '@/lib/automation/askLook/edges';
import { WALK_PAGE } from '@/lib/automation/askLook/look';
import { MENDED_PAGE } from '@/lib/automation/askLook/mended';
import { CHECK_PAGE } from '@/lib/automation/askLook/checked';
import { TOLD_PAGE, WHO_PAGE } from '@/lib/automation/askLook/told';
import { WriterError } from '@/lib/automation/program/writeProgram';

import type { ClearAway, CutOut, Imagine } from './contract';
import { files, photos, run, thing } from './kitRun.harness';
import { lookHere } from './overLook';
import { newMemory } from './passes';
import { againstOf } from '@/lib/automation/askDesk/tries';
import { roadOrDesk } from '@/lib/automation/askDesk/whoGoes';

import { takeRoad, type RoadJob, type RoadEnd } from './road';

const HAND = "const photo = await readPicture('a.jpg'); const done = await imagine(photo, 'Take the hand away'); savePicture(done, 'new.png'); answer({say: 'The hand is gone.'});";
const js = (program: string): string => `\`\`\`js\n${program}\n\`\`\``, other = (words: string): string => js(HAND.replace('Take the hand away', `Take the hand away, ${words}`));

/** Draws a dark spot and leaves the rest, as an image model should. */
const spot: Imagine = ({ photo }) => Promise.resolve({ ok: true, usd: 0.05, said: 'drawn', made: { ...photo, data: photo.data.map((one, n) => { const x = Math.floor(n / 4) % photo.width, y = Math.floor(n / 4 / photo.width); return n % 4 !== 3 && x >= 20 && x < 50 && y >= 15 && y < 45 ? one - 90 : one; }) } });

/** `writes`: what the writer answers, one after the other. `finds`: what whoever looks would send back, for each result: true for the whole of it, then for each close part. */
function job({ finds = [], writes, ...over }: Pick<RoadJob, 'agreed'> & Partial<Pick<RoadJob, 'look'>> & { finds?: readonly (readonly boolean[])[]; writes: string[] }) {
  const asked: ModelAsk[] = [], fine = { see: 'x', ok: true };
  let seen = -1;
  const write = vi.fn<RoadJob['write']>(() => { const text = writes.shift(); return text === undefined ? Promise.reject(new Error('The writer was asked once too often.')) : Promise.resolve(text); });
  const ask = vi.fn((question: ModelAsk) => {
    asked.push(question);
    // Each look begins with the walk over the whole.
    if (question.page === WALK_PAGE) seen += 1;
    const [whole = false, ...parts] = finds[seen] ?? [], count = Number(/(\d+) close-up/u.exec(question.words)?.[1] ?? 0);
    return Promise.resolve({ usd: 0.001, ms: 1, text: JSON.stringify(question.page === WALK_PAGE ? { asked: [whole ? { what: 'the hand', see: 'a finger is left', ok: false } : fine], stands: [], whole: [fine], first: fine } : { close: Array.from({ length: count }, (_, n) => (parts[n] ? { see: `part ${n.toString()} is bad`, ok: false } : fine)) }) });
  });
  const mine = {
    wish: 'Take the hand away', files, lists: '', page: 'THE PAGE', task: { words: 'Take the hand away', about: 'a.jpg: photo', pictures: 1 }, pictures: [{ jpeg: new Uint8Array(1), width: 80, height: 60 }],
    run: (program, tools) => run(program, tools), photo: (name: string) => Promise.resolve(photos[name] ?? null), ports: { ask, cutout: vi.fn(), paint: vi.fn() } as never, cutOut: vi.fn<CutOut>(thing), imagine: vi.fn<Imagine>(spot), signal: new AbortController().signal,
    write, glance: vi.fn<RoadJob['glance']>(() => Promise.resolve({ words: 'It answered.', pictures: [] })), look: 'always' as RoadJob['look'], jpeg: () => Promise.resolve(new Uint8Array(2)), onStage: () => undefined, agree: ({ pictures }) => Promise.resolve(pictures.every(({ isAgain }) => !isAgain)), ...over,
  } satisfies RoadJob;
  return { mine, asked };
}
const promptOf = (mine: { write: { mock: { calls: readonly (readonly unknown[])[] } } }, n: number): string => String(mine.write.mock.calls[n]![0]);

it('asks its writer once when whoever looks would send nothing back', async () => {
  const { asked, mine } = job({ writes: [js(HAND)] }), end = await takeRoad(mine);
  expect([mine.write.mock.calls.length, mine.write.mock.calls[0]![2], asked.length, end.looks[0]!.doubts, end.outcome.answer?.say]).toEqual([1, 'small', 4, [], 'The hand is gone.']);
  // The walk by the large model; the close parts, the pieces of all edges and the test print by the small one. Nothing is suspected, so nothing is left to decide.
  expect(asked.map(({ model, page }) => [page === WALK_PAGE, model])).toEqual([[true, 'large'], [false, 'small'], [false, 'small'], [false, 'small']]);
  // The one who looks sees the photo it was made of, and is told the wish.
  expect([asked[0]!.words.includes('Take the hand away'), asked[0]!.pictures.length >= 2]).toEqual([true, true]);
});

it('goes on with the first model where the plan has no larger one', async () => {
  const { mine } = job({ finds: [[true], [true], [false]], writes: [js(HAND), other('all of it'), other('and the ring')] }), write = mine.write.getMockImplementation()!;
  mine.write.mockImplementation((...all) => (all[2] === 'large' ? Promise.reject(new WriterError('failed')) : write(...all)));
  const end = await takeRoad(mine);
  expect(mine.write.mock.calls.map(([, , who]) => who)).toEqual(['small', 'small', 'large', 'small']);
  expect([end.program.includes('and the ring'), end.looks[0]!.doubts]).toEqual([true, []]);
});

it('sends back what was found with its pictures, takes the large model for the third, and counts the result with the fewest faults', async () => {
  const { mine } = job({ finds: [[true, true], [false, true], [true, true]], writes: [js(HAND), other('all of it'), other('and the ring')] }), end = await takeRoad(mine);
  expect(mine.write.mock.calls.map(([, , who]) => who)).toEqual(['small', 'small', 'large']);
  const told = promptOf(mine, 1);
  expect(told).toContain('a finger is left');
  expect(told).toContain('part 0 is bad');
  expect(told).toContain('- a.jpg: drawn');
  // The small picture of the photo, the whole result, and the close part.
  expect(mine.write.mock.calls[1]![1].length).toBe(3);
  expect([end.program.includes('all of it'), end.looks[0]!.doubts!.length]).toEqual([true, 1]);
});

it('mends the best result again and not the newest, when a mend made it worse or did not run', async () => {
  const { mine } = job({ finds: [[false, true], [true, true]], writes: [js(HAND), other('all of it'), other('and the ring')] }), end = await takeRoad(mine);
  expect(promptOf(mine, 1)).not.toContain('start from program');
  expect(promptOf(mine, 2)).toContain('start from program 1');
  // The program it starts from is there in full, with what was found in it.
  expect(promptOf(mine, 2)).toContain(HAND);
  expect(end.looks[0]!.doubts).toEqual([]);
  const { mine: broken } = job({ finds: [[false, true]], writes: [js(HAND), js("throw new Error('one')"), other('all of it')] });
  await takeRoad(broken);
  expect(promptOf(broken, 2)).toContain('start from program 1');
  const { mine: better } = job({ finds: [[true, true], [false, true]], writes: [js(HAND), other('all of it'), other('and the ring')] });
  await takeRoad(better);
  expect(promptOf(better, 2)).not.toContain('start from program');
});

it('keeps a good result whose doubt was wrong: a mend takes its place only with no more faults, and when its judge does not like the older one better', async () => {
  const mended = async (better: readonly string[], left: readonly boolean[] = []): Promise<boolean> => {
    const { mine } = job({ finds: [[true], left, left], writes: [js(HAND), other('all of it'), 'KEEP'] }), { ask } = mine.ports as unknown as { ask: (question: ModelAsk) => Promise<unknown> }, answers = [...better];
    mine.ports = { ...(mine.ports as object), ask: (question: ModelAsk) => (question.page === BETTER_PAGE ? Promise.resolve({ usd: 0.001, ms: 1, text: JSON.stringify({ better: answers.shift() }) }) : ask(question)) } as never;
    return (await takeRoad(mine)).program.includes('all of it');
  };
  // Asked twice, the second time with the two in the other order: whoever only likes what comes first says nothing.
  expect([await mended(['A', 'B']), await mended(['B', 'A']), await mended(['A', 'A']), await mended(['A', 'same'])]).toEqual([false, true, true, false]);
  // With as much against each the judge decides, and the later one goes out where it has no word for either.
  expect([await mended(['B', 'A'], [true]), await mended(['same', 'same'], [true]), await mended(['A', 'B'], [true]), await mended(['B', 'A'], [true, true])]).toEqual([true, true, false, false]);
});

it('weighs nothing against a result that a logo has no finished picture of its own: the better one of two ways goes out', async () => {
  const names = ['mug.jpg', 'bowl.jpg', 'logo.png'], one = { width: 40, height: 30, data: new Uint8ClampedArray(4800).fill(120) }, logo = { ...one, data: one.data.map((value, at) => (at % 16 === 3 ? 255 : at % 4 === 3 ? 0 : value)) }, opaque = { ...one, data: one.data.map((value, at) => (at % 4 === 3 ? 255 : value)) }, done = { answer: { did: 'done', say: 'Done.', value: null }, printed: '', results: ['mug-new.jpg', 'bowl-new.jpg'].map((name) => ({ kind: 'picture', name, width: 40, height: 30, quality: null, bytes: new Uint8Array(4800).fill(90) })) } as const;
  for (const wish of ['Our logo on both mugs', 'Unser Logo auf die Tassen']) {
    const { mine } = job({ writes: [js("photos.each((one) => one.place('logo.png')); answer({say: 'Done.'});")] }); mine.run = vi.fn(() => Promise.resolve(done)) as never;
    const own = await takeRoad({ ...mine, files: names, look: 'never', wish, photo: (name) => Promise.resolve(name === 'logo.png' ? logo : opaque) });
    expect([wish, againstOf(own), own.looks]).toEqual([wish, 0, []]);
    // One faint rim here; at the desk the logo is missing, and that weighs more.
    const rim = { place: { box: { left: 1, top: 1, right: 3, bottom: 3 } }, why: 'A faint rim.' } as never, close = { places: [], isPair: false, ground: null }, seen = { ...own, looks: [{ name: 'mug-new.jpg', doubts: [rim], close }, ...own.looks] }, desk = { ...own, looks: [{ name: 'mug-new.jpg', doubts: [{ place: null, why: 'The logo is missing.', isMissed: true }], close }] } as const;
    expect(await roadOrDesk({ wish, files: names, signal: new AbortController().signal, road: () => Promise.resolve(seen), desk: () => Promise.resolve(desk) })).toBe(seen);
  }
});

it('hands the result over when nobody can look at it, and says so', async () => {
  const { mine } = job({ writes: [js(HAND)] });
  mine.ports = { ask: () => Promise.reject(new NoAnswer('The engine is busy.')), cutout: vi.fn(), paint: vi.fn() } as never;
  const end = await takeRoad(mine);
  expect([end.outcome.answer?.say, end.looks[0]!.doubts]).toEqual(['The hand is gone.', null]);
});

it('asks no question twice that got no answer, and keeps what another look found', async () => {
  const { mine } = job({ finds: [[true]], writes: [js(HAND), other('all of it')] }), { ask } = mine.ports as unknown as { ask: RoadJob['ports']['ask'] };
  const close: string[] = [];
  mine.ports = { cutout: vi.fn(), paint: vi.fn(), ask: (...all: Parameters<typeof ask>) => { if (all[0].page === WALK_PAGE) return ask(...all); close.push(all[0].page); return Promise.reject(new NoAnswer('It took too long.')); } } as never;
  await takeRoad(mine);
  // Each question once for each of the two results; the leftover that the walk saw went back to the writer.
  expect(close.every((page) => close.filter((one) => one === page).length <= 2)).toBe(true);
  expect(promptOf(mine, 1)).toContain('a finger is left');
});

it('does not take a result that nobody saw for better than one with a small doubt', async () => {
  const { mine } = job({ finds: [[false, true]], writes: [js(HAND), other('all of it')] }), { ask } = mine.ports as unknown as { ask: RoadJob['ports']['ask'] };
  let walks = 0;
  mine.ports = { cutout: vi.fn(), paint: vi.fn(), ask: (...all: Parameters<typeof ask>) => { if (all[0].page === WALK_PAGE) walks += 1; return walks > 1 ? Promise.reject(new NoAnswer('It took too long.')) : ask(...all); } } as never;
  const end = await takeRoad(mine);
  expect([end.program.includes('all of it'), end.looks[0]!.doubts!.length]).toEqual([false, 1]);
});

it('asks a busy engine again, for a look and for a picture, and pays once', async () => {
  const { mine } = job({ writes: [js(HAND)] }), { ask } = mine.ports as unknown as { ask: RoadJob['ports']['ask'] }, busy = { ask: 0, paint: 0 }, memory = newMemory();
  mine.ports = {
    cutout: vi.fn(), ask: (...all: Parameters<typeof ask>) => { busy.ask += 1; return busy.ask === 1 ? Promise.reject(new NotSent('busy', 1)) : ask(...all); },
    paint: () => { busy.paint += 1; return busy.paint === 1 ? Promise.reject(new NotSent('busy', 1)) : Promise.resolve({ usd: 0.06 }); },
  } as never;
  mine.imagine.mockImplementation(async (one, ports, signal) => { await ports.paint!({} as never, signal); return spot(one, ports, signal); });
  const end = await takeRoad({ ...mine, memory });
  expect([end.looks[0]!.doubts, busy, memory.paid.pictures, memory.paid.usd]).toEqual([[], { ask: 5, paint: 2 }, 1, 0.06]);
});

it('lets an engine be that stays away, and still hands the result over', async () => {
  const { mine } = job({ writes: [js(HAND.replace("savePicture(done, 'new.png')", 'for (const n of [1, 2, 3, 4]) savePicture(done, `new-${n}.png`)'))] }), ask = vi.fn(() => Promise.reject(new NotSent('busy', 1)));
  mine.ports = { ask, cutout: vi.fn(), paint: vi.fn() } as never;
  const end = await takeRoad(mine), asked = ask.mock.calls.length;
  expect([end.outcome.answer?.say, end.looks[0]!.doubts, asked <= 16]).toEqual(['The hand is gone.', null, true]);
});

it('finds without eyes that a photo came back much smaller', async () => {
  const { mine } = job({ writes: [js(HAND.replace('savePicture(done,', 'savePicture(resize(done, {width: 40}),')), js(HAND)] }), end = await takeRoad(mine);
  expect(promptOf(mine, 1)).toContain("the photo's own size");
  expect(end.outcome.results[0]).toMatchObject({ width: 80 });
});

it('keeps what it had when the last program only fails', async () => {
  const { mine } = job({ finds: [[true]], writes: [js(HAND), js("throw new Error('one')"), js("throw new Error('two')")] }), end = await takeRoad(mine);
  expect([end.outcome.answer?.say, end.looks[0]!.doubts!.length]).toEqual(['The hand is gone.', 1]);
});

it('does not lose a result with a small fault to a writer who cannot cure it, but takes the refusal when something asked for is missing', async () => {
  const no = js("answer({did: 'refuse', say: 'The notch cannot be smoothed.'});"), { mine } = job({ finds: [[false, true]], writes: [js(HAND), no, 'KEEP'] }), end = await takeRoad(mine);
  expect([end.outcome.answer?.did, end.outcome.results.length, end.looks[0]!.doubts!.length]).toEqual(['done', 1, 1]);
  const { mine: missing } = job({ finds: [[true, false]], writes: [js(HAND), no, 'KEEP'] });
  expect((await takeRoad(missing)).outcome.answer?.did).toBe('refuse');
});

it('runs a program on when its writer says that the mistake only comes from the picture that is not drawn yet', async () => {
  const program = HAND.replace("savePicture(done, 'new.png');", "if (done.data[(30 * 80 + 35) * 4] === 200) throw new Error('nothing changed'); savePicture(done, 'new.png');");
  const { mine } = job({ writes: [js(program), 'KEEP'] }), end = await takeRoad(mine);
  expect(promptOf(mine, 1)).toContain('KEEP');
  expect([mine.imagine.mock.calls.length, end.program, end.outcome.results.length]).toEqual([1, program, 1]);
});

it('looks close at a picture that needed no photo tool, too, and lets an answer without one go the way it has', async () => {
  const { asked, mine } = job({ writes: [js("savePicture(await readPicture('a.jpg'), 'new.png'); answer({say: 'x'});")] });
  await takeRoad(mine);
  expect([mine.glance.mock.calls.length, asked.map(({ page }) => page === WALK_PAGE), mine.write.mock.calls.length]).toEqual([0, [true], 1]);
  // Of a strong writer only its drawings go back to it; what nobody has seen yet is looked at once before the person gets it.
  const { asked: plain, mine: strong } = job({ look: 'never', writes: [js("savePicture(await readPicture('a.jpg'), 'new.png'); answer({say: 'x'});")] }), { asked: drawn, mine: paints } = job({ look: 'never', writes: [js(HAND)] });
  await takeRoad(strong); await takeRoad(paints);
  expect([strong.glance.mock.calls.length, plain.length, paints.glance.mock.calls.length, drawn.length]).toEqual([1, 1, 0, 4]);
  for (const [look, writes, count] of [['always', [js("answer({say: 'There are 3.'});"), 'KEEP'], 2], ['never', [js("answer({say: 'There are 3.'});")], 1]] as const) {
    const { asked: none, mine: words } = job({ look, writes: [...writes] });
    await takeRoad(words);
    // With a list there, what it says is checked against the list, and no more.
    expect([none.map(({ page }) => page === CHECK_PAGE), words.write.mock.calls.length]).toEqual([[true], count]);
  }
});

it('has a plain picture looked at by somebody else, too, where our own code finds a sign in it', async () => {
  // A dark block whose hard edge was not in the photo; no photo tool made it, and its writer is strong.
  const BLOCK = "const photo = await readPicture('a.jpg'); for (let y = 15; y < 45; y += 1) for (let x = 20; x < 50; x += 1) for (let c = 0; c < 3; c += 1) photo.data[(y * photo.width + x) * 4 + c] -= 90; savePicture(photo, 'new.png'); answer({say: 'x'});";
  const { asked: fine, mine: right } = job({ look: 'never', writes: [js(BLOCK)] }), end = await takeRoad(right);
  expect([fine.some(({ page }) => page === WALK_PAGE), right.write.mock.calls.length, end.looks[0]!.doubts]).toEqual([true, 1, []]);
  const { mine: wrong } = job({ look: 'never', finds: [[true]], writes: [js(BLOCK), js(HAND)] }), mended = await takeRoad(wrong);
  expect(promptOf(wrong, 1)).toContain('a finger is left');
  expect([mended.outcome.answer?.say, mended.looks[0]!.doubts]).toEqual(['The hand is gone.', []]);
});

it('draws no more pictures than were agreed, and says so to the writer', async () => {
  const words = ['green', 'navy', 'red', 'gold'].map((color) => `await imagine(photo, 'the jar in ${color}')`).join(', ');
  const { mine } = job({ agreed: { pictures: 3, usd: 1 }, writes: [js(`const photo = await readPicture('a.jpg'); const all = [${words}]; savePicture(all[0], 'new.png'); answer({say: 'x'});`), js(HAND)] });
  mine.imagine.mockImplementation(async (ask, ports, signal) => { await ports.paint!({} as never, signal); return spot(ask, ports, signal); });
  (mine.ports as unknown as { paint: ReturnType<typeof vi.fn> }).paint.mockResolvedValue({ usd: 0.06 });
  await takeRoad(mine).catch(() => undefined);
  expect((mine.ports as unknown as { paint: ReturnType<typeof vi.fn> }).paint.mock.calls.length).toBe(3);
  expect(promptOf(mine, 1)).toContain('3 pictures');
});

it('has what is said of photos looked at once more: a doubt goes back once, the better answer counts, and silence is no doubt', async () => {
  const says = (name: string): string => js(`answer({say: 'A flame burns in ${name}.', value: ['${name}']});`), read = async (writes: string[], walks: (string | null)[]) => {
    const { mine } = job({ look: 'never', writes }), pages: string[] = [];
    mine.ports = { cutout: vi.fn(), paint: vi.fn(), ask: ({ page }: ModelAsk) => { if (page === CHECK_PAGE) return Promise.resolve({ usd: 0, ms: 1, text: '{"faults": []}' }); pages.push(page); const text = walks.shift(); return text === null || text === undefined ? Promise.reject(new NoAnswer('It took too long.')) : Promise.resolve({ usd: 0, ms: 1, text }); } } as never;
    const end = await takeRoad(mine);
    return { mine, pages, end, doubts: end.looks.map(({ doubts, name }) => [name, doubts![0]!.why]) };
  };
  const wrong = JSON.stringify({ photos: [{ see: 'No flame.', right: 'not named', ok: false }, { see: 'A flame.', right: 'named', ok: true }] }), right = JSON.stringify({ photos: [{ see: 'No flame.', right: 'x', ok: true }, { see: 'A flame.', right: 'x', ok: true }] }), holds = JSON.stringify({ see: 'The wick is not lit.', right: 'A' });
  const mended = await read([says('a.jpg'), says('b.jpg')], [wrong, holds, right]);
  expect([mended.pages, promptOf(mended.mine, 1).includes('The wick is not lit.'), mended.end.outcome.answer?.value, mended.doubts, mended.end.notes]).toEqual([[TOLD_PAGE, WHO_PAGE, TOLD_PAGE], true, ['b.jpg'], [], []]);
  // The second program is no better, or none came: the first stands, with its doubt.
  const kept = await read([says('a.jpg'), says('a.jpg'), js("answer({say: 'I cannot tell.', did: 'ask'});")], [wrong, holds]);
  expect([kept.end.outcome.answer?.value, kept.doubts, kept.mine.write.mock.calls.map(([, , who]) => who)]).toEqual([['a.jpg'], [['a.jpg', 'The wick is not lit.']], ['small', 'small', 'large']]);
  // The next model, told of the doubt, says the same: that settles it.
  const settled = await read([says('a.jpg'), says('a.jpg'), says('a.jpg')], [wrong, holds]);
  expect([settled.end.outcome.answer?.value, settled.doubts, settled.mine.write.mock.calls.length]).toEqual([['a.jpg'], [], 3]);
  const silent = await read([says('a.jpg')], [null]);
  expect([silent.doubts, silent.end.notes, silent.mine.write.mock.calls.length]).toEqual([[], ['Not looked at a second time: a.jpg, b.jpg.'], 1]);
});

it('gives a fault at an edge to the tool that owns it and not to the writer, and hands over the mended picture', async () => {
  const mended = async (isBetter: boolean): Promise<unknown[]> => {
    const large = { width: 600, height: 450, data: new Uint8ClampedArray(600 * 450 * 4).map((_, n) => (n % 4 === 3 ? 255 : 200)) }, { mine } = job({ writes: [js(HAND)] }), { ask } = mine.ports as unknown as { ask: RoadJob['ports']['ask'] }, answers = ['B', 'A'], onMended = vi.fn(), text = (value: unknown): ReturnType<typeof ask> => Promise.resolve({ usd: 0, ms: 1, text: JSON.stringify(value) });
    mine.ports = { cutout: vi.fn(), paint: vi.fn(), ask: (...all: Parameters<typeof ask>) => {
      const [{ model, page, pictures }] = all;
      if (page === EDGES_PAGE) return text({ pieces: pictures.slice(2).map((_, n) => (n ? { fault: 'none', sure: 90, where: '' } : { fault: 'rest', sure: 90, where: 'a dark rest' })) });
      if (page === MENDED_PAGE) return text({ better: isBetter ? answers.shift() ?? 'same' : 'same', named: 'gone' });
      return model === 'large' ? text({ pieces: pictures.slice(2).map(() => ({ see: 'A dark rest.', flaw: 'plain' })) }) : ask(...all);
    } } as never;
    // A dark rest of 30 pixels, in the middle of a photo with room around it.
    mine.photo = () => Promise.resolve(large);
    mine.run = () => Promise.resolve({ answer: { did: 'done', say: 'The hand is gone.' } as never, printed: '', results: [{ kind: 'picture', name: 'new.png', width: 600, height: 450, quality: null, bytes: new Uint8Array(large.data.map((one, n) => { const x = Math.floor(n / 4) % 600, y = Math.floor(n / 4 / 600); return n % 4 !== 3 && x >= 285 && x < 315 && y >= 210 && y < 240 ? 90 : one; })) }] });
    const end = await takeRoad({ ...mine, onMended });
    return [mine.write.mock.calls.length, end.looks[0]!.doubts!.length, onMended.mock.calls.length, end.outcome === onMended.mock.calls[0]?.[1]];
  };
  expect([await mended(false), await mended(true)]).toEqual([[1, 1, 0, false], [1, 0, 1, true]]);
});

it('gives out no filling that somebody who looked close found a fault in: its writer goes another way, and without one the photo stays', async () => {
  const filled: ClearAway = async (ask, ports, signal) => ({ ...await spot({ ...ask, words: '', see: [], at: null, keep: [] }, ports, signal), usd: 0, at: { left: 20, top: 15, right: 50, bottom: 45 } }) as never;
  const FILL = js("const photo = await readPicture('a.jpg'); const done = await clear(photo, seen(photo, [[20, 15], [50, 15], [50, 45], [20, 45]])); savePicture(done, 'new.png'); answer({say: 'The hand is gone.'});");
  const { mine } = job({ clear: filled, finds: [[false, true]], writes: [FILL, 'KEEP'] } as never), end = await takeRoad(mine);
  expect(promptOf(mine, 1)).toContain('`imagine` is the way here. (refused)');
  expect([end.outcome.answer?.did, end.outcome.answer?.say.includes('part 0 is bad'), end.outcome.results]).toEqual(['refuse', true, []]);
  // Money that brought nothing into it changes nothing.
  const memory = newMemory(), paid = { key: 'jar', tool: 'cutOut', state: 'refused', words: 'the jar', of: 'a.jpg', at: null, made: null, said: 'no picture came', from: ['a.jpg'], usd: 0.05, ms: 0 } as const;
  memory.steps.set('jar', { ...paid });
  const { mine: lost } = job({ clear: filled, finds: [[false, true]], memory, writes: [FILL, 'KEEP'] } as never);
  expect((await takeRoad(lost)).outcome.results).toEqual([]);
  const { mine: drawn } = job({ clear: filled, finds: [[false, true], [false, false]], writes: [FILL, js(HAND)] } as never), good = await takeRoad(drawn);
  expect([good.outcome.answer?.did, good.outcome.results.length]).toEqual(['done', 1]);
  // A fault at the edge of the filling, which no tool could mend, sends its writer another way, too.
  let looks = 0;
  const eyes: RoadJob['eyes'] = { ...lookHere, over: ({ one: { name } }) => { looks += 1; return Promise.resolve({ now: null, looked: { name, close: { places: [], isPair: false, ground: null }, doubts: looks > 1 ? [] : [{ kind: 'rest' as const, why: 'A smear is left.', place: { box: { left: 22, top: 18, right: 40, bottom: 40 }, signs: [], before: null, now: photos['a.jpg']! } }] } }); } };
  const { mine: smeared } = job({ clear: filled, eyes, writes: [FILL, js(HAND)] } as never), drew = await takeRoad(smeared);
  expect([promptOf(smeared, 1).includes('A smear is left.'), drew.outcome.answer?.did, smeared.imagine.mock.calls.length]).toEqual([true, 'done', 1]);
  const { mine: sound } = job({ clear: filled, finds: [[false, false]], writes: [FILL] } as never), kept = await takeRoad(sound);
  expect([kept.outcome.answer?.did, kept.outcome.results.length]).toEqual(['done', 1]);
});

it('says where no filling passed when no other way worked either', async () => {
  const none: ClearAway = () => Promise.resolve({ ok: false, usd: 0, say: 'clear: filled from around it, a straight edge breaks in the middle, so it was not used. `imagine` is the way here.' });
  const FILL = "const photo = await readPicture('a.jpg'); const done = await clear(photo, seen(photo, [[20, 15], [50, 15], [50, 45], [20, 45]])); savePicture(done, 'new.png'); answer({say: 'The hand is gone.'});";
  const { mine } = job({ clear: none, writes: [js(FILL), js(`${FILL} `), js(`${FILL}  `)] } as never), end = await takeRoad(mine);
  expect([end.outcome.answer?.did, end.outcome.answer?.say]).toEqual(['refuse', 'It could not be taken away cleanly, so your photo is as it was. Filled from around it, a straight edge breaks in the middle, so it was not used. What lies behind it has to be drawn there by an image model.']);
});

it('names the free way after a refused cut before a picture is offered, but not when a thing goes or no other program can follow', async () => {
  const no: CutOut = () => Promise.resolve({ ok: false, usd: 0, say: 'cutOut could not get the mug.' }), start = "const photo = await readPicture('a.jpg'); ", white = 'The mug on plain white';
  const cut = (words: string): string => js(`${start}savePicture(await cutOut(photo, '${words}', [10, 10, 60, 50]), 'new.png'); answer({say: 'Done.'});`), drawn = js(`${start}savePicture(await imagine(photo, 'the mug on white'), 'new.png'); answer({say: 'Done.'});`);
  const { mine } = job({ writes: [cut('the mug'), drawn, drawn] }), { mine: away } = job({ writes: [cut('the mug'), drawn] }), { mine: late } = job({ writes: [cut('the mug'), cut('the blue mug'), drawn] });
  await takeRoad({ ...mine, wish: white, cutOut: no }); await takeRoad({ ...away, wish: 'Take the mug off the white ground', cutOut: no }); await takeRoad({ ...late, wish: white, cutOut: no });
  expect([promptOf(mine, 1).includes('could not get the mug'), promptOf(mine, 2).includes('{rough: true}'), promptOf(mine, 2).includes('traced(photo, name')]).toEqual([true, true, false]);
  expect([mine, away, late].map(({ imagine, write }) => [write.mock.calls.length, imagine.mock.calls.length])).toEqual([[3, 1], [2, 1], [3, 1]]);
});

it('keeps a result with a flaw in one place when its writer then says that it cannot be done', async () => {
  const no = js("answer({did: 'ask', say: 'Could you send another photo?'});"), { mine } = job({ finds: [[false, true]], writes: [js(HAND), no, 'KEEP'] }), end = await takeRoad(mine);
  expect([end.outcome.answer?.did, end.outcome.results.length, end.looks[0]!.doubts!.length]).toEqual(['done', 1, 1]);
});

const LAID = "const photo = await readPicture('a.jpg'), jar = await cutOut(photo, 'the jar', [5, 5, 40, 40]); savePicture(newGround(photo, jar, '#ffffff'), 'white.png'); answer({say: 'The jar is on white.'});";
/** A cut that is used at once; `comesTo` is what the look at it says, when it says it. */
const early = (isClean: boolean, comesTo: (made: Extract<Awaited<ReturnType<CutOut>>, { ok: true }>['made']) => ReturnType<CutOut>): CutOut => async (...all) => { const did = await thing(...all); return did.ok && all[0].isEarly ? { ...did, made: { ...did.made, exact: false }, sure: comesTo(did.made), ...(isClean ? { isClean: true as const } : {}) } : did; };
const walked = (asked: readonly ModelAsk[]): number => asked.filter(({ page }) => page === WALK_PAGE).length;

it('begins the last look while a cut that is measured as good is still being looked at, asks nothing twice, and waits with it for any other cut', async () => {
  const went = async (isClean: boolean): Promise<readonly unknown[]> => {
    let say = (): void => undefined; const gate = new Promise<void>((done) => { say = done; }), { asked, mine } = job({ writes: [js(LAID)] });
    let before = -1;
    const end = await takeRoad({ ...mine, wish: 'The jar on plain white', files: ['a.jpg'], cutOut: early(isClean, async (made) => { await gate; return { ok: true, usd: 0, made: { ...made, exact: false }, said: 'seen' }; }), onStands: () => { if (before < 0) { before = 0; setTimeout(() => { before = walked(asked); say(); }, 300); } } });
    return [before, walked(asked), asked.some(({ page }) => page === EDGES_PAGE), end.outcome.results.length, mine.write.mock.calls.length];
  };
  expect([await went(true), await went(false)]).toEqual([[1, 1, false, 1, 1], [0, 1, false, 1, 1]]);
});

it('a program that only lays a cut on a plain ground sets it anew, and no look takes that for a change nobody asked for; one that goes on with the ground finds it where it was', async () => {
  const end = async (program: string): Promise<RoadEnd & { readonly asked: readonly ModelAsk[] }> => { const { asked, mine } = job({ writes: [js(program), js(program)] }); return { ...await takeRoad({ ...mine, wish: 'The jar on a plain ground', files: ['a.jpg'], run: (text, tools) => run(text, tools, undefined, undefined, undefined, undefined, undefined, undefined, ['the', 'jar']) }), asked }; }, OPEN = LAID.replace("'#ffffff')", "'#ffffff', {open: 'jar'})");
  const set = await end(OPEN), on = await end(OPEN.replace('savePicture(newGround(photo, jar,', 'const doc = newFile({width: 80, height: 60}); doc.add(newGround(photo, jar,').replace("), 'white.png')", "), {name: 'Ground'}); savePicture(doc.draw(), 'white.png')"));
  const anewIn = ({ outcome: { results: [one] } }: RoadEnd): number | undefined => (one as { laid?: readonly { anew?: { larger: number } }[] }).laid?.[0]?.anew?.larger;
  expect([anewIn(set), set.looks.flatMap(({ doubts }) => doubts ?? []), set.asked.some(({ words }) => words.includes('the app itself set the thing anew')), anewIn(on)]).toEqual([1.6, [], true, undefined]);
});

it('throws the early look away when the cut changes, and looks at what is made with the other one', async () => {
  const { asked, mine } = job({ finds: [[true]], writes: [js(LAID)] }), stops: AbortSignal[] = [], ask = mine.ports as unknown as { ask: (question: ModelAsk, signal: AbortSignal) => Promise<unknown> }, first = ask.ask;
  ask.ask = (question, signal) => { if (question.page === WALK_PAGE) stops.push(signal); return first(question, signal); };
  const end = await takeRoad({ ...mine, wish: 'The jar on plain white', files: ['a.jpg'], cutOut: early(true, async (made) => { await new Promise((done) => { setTimeout(done, 300); }); return { ok: true, usd: 0, made: { ...made, exact: false, pixels: { ...made.pixels, data: made.pixels.data.map((one) => one) } }, said: 'the other way' }; }) });
  expect([walked(asked), stops.map(({ aborted }) => aborted), end.looks[0]!.doubts]).toEqual([2, [true, false], []]);
});

it('hands a picture with a fault that one can live with to the person, who reads of it, and mends one that nobody can use', async () => {
  const went = async (again: 'no' | 'part'): Promise<readonly unknown[]> => {
    const { mine } = job({ finds: [[true], [false]], writes: [js(LAID), js(LAID.replace('the jar', 'the whole jar'))] }), ports = mine.ports as unknown as { ask: (question: ModelAsk) => Promise<{ text: string }> }, first = ports.ask;
    // The large model walks over the whole, too: here it speaks as the one who decides.
    ports.ask = (question) => (question.model === 'large' && question.page !== WALK_PAGE ? Promise.resolve({ usd: 0, ms: 1, text: JSON.stringify({ steps: [{ see: 'A thin strip of the shelf is left.', done: false, again }] }) }) : first(question));
    const end = await takeRoad({ ...mine, wish: 'The jar on plain white', files: ['a.jpg'], cutOut: early(true, (made) => Promise.resolve({ ok: true, usd: 0, made, said: 'seen' })) });
    return [mine.write.mock.calls.length, end.looks[0]?.doubts?.map(({ isSlight, why }) => [why, isSlight])];
  };
  expect(await went('no')).toEqual([1, [['A thin strip of the shelf is left.', true]]]);
  expect(await went('part')).toEqual([2, []]);
});

it('looks at the mend of the second look as closely as at any other when it cut something out, and asks nothing more when it did not', async () => {
  const PLAIN = "const photo = await readPicture('a.jpg'); savePicture(photo, 'new.png'); answer({say: 'Done.'});", CUTS = "const photo = await readPicture('a.jpg'); savePicture(await cutOut(photo, 'the cup', [5, 5, 40, 40]), 'new.png'); answer({say: 'Done.'});", LESS = PLAIN.replace('savePicture(', 'photo.data[0] = 9; savePicture(');
  const second = async (mend: string): Promise<{ readonly pages: string[]; readonly over: number; readonly stands: string }> => {
    const over = vi.fn<typeof lookHere.over>((start) => Promise.resolve({ looked: { name: start.one.name, doubts: [{ place: null, why: 'the fur is cut smooth' }], close: { places: [], isPair: false, ground: null } }, now: null }));
    const { asked, mine } = job({ finds: [[true, true, true]], look: 'never', writes: [js(PLAIN), js(mend)] }), end = await takeRoad({ ...mine, eyes: { ...lookHere, over } });
    return { pages: asked.map(({ page }) => page), over: over.mock.calls.length, stands: end.program };
  };
  const cut = await second(CUTS), plain = await second(LESS);
  // With as much in doubt as before the mend does not take the place of the first.
  expect([cut.over, cut.stands, plain.stands]).toEqual([1, PLAIN, LESS]);
  expect([plain.over, plain.pages.filter((page) => page === WALK_PAGE).length]).toEqual([0, 2]);
  // The first result is looked at as before; of the one that was cut nothing is asked a second way.
  expect(cut.pages.filter((page) => page === WALK_PAGE).length).toBe(1);
});

it('sends a program back that drew a picture and never saved it, and never tells the person that it is done', async () => {
  const lost = js("const photo = await readPicture('a.jpg'); const doc = newFile({width: 80, height: 60}); doc.add(photo, {left: 4, top: 0}); const picture = doc.draw(); answer({say: 'It is at the left now.', did: 'done'});");
  const mended = job({ writes: [lost, js(HAND)] }), end = await takeRoad(mended.mine);
  expect([promptOf(mended.mine, 1).includes('never saved it'), end.outcome.results.length, end.outcome.answer?.say]).toEqual([true, 1, 'The hand is gone.']);
  const none = await takeRoad(job({ writes: [lost, lost, lost] }).mine);
  expect([none.outcome.results.length, none.outcome.answer?.did]).toEqual([0, 'refuse']);
});

it('tells its writer when the picture has not the format that was asked for, and the person when it stays so', async () => {
  const { mine } = job({ writes: [js(HAND), other('all of it'), other('and the ring')] }), end = await takeRoad({ ...mine, wish: 'Take the hand away, 1:1' });
  expect(promptOf(mine, 1)).toContain('not 1 to 1');
  expect([end.outcome.results.length, end.looks.flatMap(({ doubts }) => doubts ?? []).some(({ why }) => why.includes('not 1 to 1'))]).toEqual([1, true]);
});
