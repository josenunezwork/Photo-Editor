/** The desk and the set ask by code what the short road asks before a result goes out: nobody is needed for it, and none of it is paid. */
import { expect, it, vi } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';
import { newMemory } from '@/lib/automation/askRoad/passes';
import { runAlone, type AloneHands } from '@/lib/automation/askSet/eachPhoto';
import { outName } from '@/lib/automation/programBox/keptNames';
import { ProgramBoxError, type ProgramBoxResult } from '@/lib/automation/programBox/programBox';

import { forAllTool } from './forAll';
import { takeDesk, type DeskTask } from './takeDesk';
import type { Block, Turn } from './talk';

const flat = (level: number, spot = level, width = 40): Pixels => { const data = new Uint8ClampedArray(width * 30 * 4).fill(255); for (let at = 0; at < data.length; at += 4) data.fill(at / 4 % width < 10 ? spot : level, at, at + 3); return { width, height: 30, data }; };
const kept = (name: string, one: Pixels): ProgramBoxResult[] => [
  { kind: 'file', name: outName(name, 1, 'json'), bytes: new TextEncoder().encode(JSON.stringify({ is: 'picture', facts: { left: 0, top: 0 } })) },
  { kind: 'picture', name: outName(name, 1, 'png'), width: one.width, height: one.height, quality: null, bytes: new Uint8Array(one.data) },
];
const run = (program: string, ...looks: string[]): Block[] => [{ type: 'tool_use', id: 'r', name: 'run', input: { program, look: looks.map((of) => ({ of })) } }], finish = (...pictures: string[]): Block[] => [{ type: 'tool_use', id: 'f', name: 'finish', input: { pictures: pictures.map((one) => ({ kept: one })), say: 'It is done.', open: '' } }];
/** Each program makes the pictures that stand behind it here. */
function atDesk(wish: string, script: readonly Block[][], makes: Readonly<Record<string, readonly (readonly [string, Pixels])[]>>, more: Partial<DeskTask> = {}): { readonly task: DeskTask; readonly heard: () => string } {
  const left = [...script], heard: Turn[][] = [];
  const task: DeskTask = {
    wish, files: ['a.jpg'], lists: '', page: 'page', model: 'small', memory: newMemory(), signal: new AbortController().signal, limits: { usd: 1, ms: 60_000 }, isCompared: false,
    photo: () => Promise.resolve(flat(200, 90)), cutOut: vi.fn(), imagine: vi.fn(), agree: () => Promise.resolve(false), ports: { cutout: vi.fn(), ask: () => Promise.reject(new Error('nobody is asked')) },
    freshEye: () => Promise.resolve({ text: '{"faults":[]}', usd: 0 }),
    eyes: { compare: () => Promise.resolve([{ before: 0, given: null, known: '' }]), over: ({ one }) => Promise.resolve({ looked: { name: one.name, doubts: [], close: { places: [], isPair: false, ground: null } }, now: null }), gain: () => Promise.resolve(0) },
    run: (text, _tools, desk) => { for (const [says, all] of Object.entries(makes)) if (text.includes(says)) for (const [name, one] of all) for (const result of kept(name, one)) desk.onResult(result); return Promise.resolve({ results: [], answer: null, printed: '' }); },
    talk: ({ turns }) => { heard.push([...turns]); return Promise.resolve({ blocks: left.shift() ?? [], usd: 0.01, ms: 1, isCut: false }); }, ...more,
  };
  return { task, heard: () => heard.at(-1)!.flatMap((turn) => (turn.by === 'desk' ? [...turn.replies.flatMap(({ said }) => said), ...turn.said] : [])).map((one) => (one.is === 'words' ? one.text : '')).join('\n') };
}
const doubtsOf = ({ looks, doubts }: Awaited<ReturnType<typeof takeDesk>>): string => [...looks.flatMap((one) => (one.doubts ?? []).map(({ why }) => why)), ...doubts].join(' | ');

it('sends back another shape than the wish names, in any language, and names it once', async () => {
  const { heard, task } = atDesk('hazlo más oscuro, formato 1:1', [run('dark'), finish('result'), finish('result')], { dark: [['result', flat(120, 40)]] }), end = await takeDesk(task);
  expect(heard()).toMatch(/Not handed over yet[^]*40 × 30 px, and that is not 1 to 1/u);
  expect(doubtsOf(end).match(/1 to 1/gu)).toHaveLength(1);
});

it('sends back words of the wish that were written along, also where a later program went on from that picture', async () => {
  const wish = 'Write Long walks in the sky', wrote = "photo.write('Long walks in the sky')", later = "const one = await readPicture('result'); /* later */";
  const { heard, task } = atDesk(wish, [run(wrote), run(later), finish('result'), finish('result')], { 'Long walks': [['result', flat(200, 120)]], later: [['result', flat(190, 110)]] }), end = await takeDesk(task);
  expect(heard()).toMatch(/“in the sky” is written on it[^]*Write the words without it/u);
  // The person hears of it where it stays, without the advice to whoever wrote it.
  expect([doubtsOf(end).includes('“in the sky” is written on it'), doubtsOf(end).includes('Write the words without it')]).toEqual([true, false]);
  // Written anew from the photo, and without them, nothing is said.
  const anew = atDesk(wish, [run(wrote), run("photo.write('Long walks') /* anew */"), finish('result')], { 'sky': [['result', flat(200, 120)]], anew: [['result', flat(190, 110)]] });
  expect(doubtsOf(await takeDesk(anew.task))).toBe('');
});

it('sends back fewer pictures than photos, by name, and counts one that stands from before', async () => {
  const files = ['mug.jpg', 'bowl.jpg', 'vase.jpg'], { heard, task } = atDesk('Make all of them darker', [run('mug', 'mug'), finish('mug'), run('rest', 'bowl', 'vase'), finish('bowl', 'vase')], { mug: [['mug', flat(120, 40)]], rest: [['bowl', flat(110, 40)], ['vase', flat(100, 40)]] }, { files }), end = await takeDesk(task);
  expect(heard()).toMatch(/no finished picture of bowl\.jpg[^]*no finished picture of vase\.jpg/u);
  expect(end.outcome.results.map(({ name }) => name).sort()).toEqual(['bowl-new.jpg', 'mug-new.jpg', 'vase-new.jpg']);
  expect(doubtsOf(end)).toBe('');
});

it('tells a program that drew a picture and kept none, in the words of its front', async () => {
  const draws = 'const page = newFile({width: 40, height: 30}); page.add(await photo, {left: 0, top: 0}); const picture = page.draw();';
  for (const [front, way] of [[undefined, '`savePicture(picture'], [4, '`open(page.draw())`']] as const) {
    const { heard, task } = atDesk('Make a card', [run(draws), run('dark'), finish('result')], { dark: [['result', flat(120, 40)]] }, front ? { front } : {});
    expect((await takeDesk(task)).outcome.results).toHaveLength(1);
    expect(heard()).toContain(way);
  }
  // One that only measures drew nothing to keep.
  const measured = atDesk('Make a card', [run('console.log(1)'), run('dark'), finish('result')], { dark: [['result', flat(120, 40)]] });
  await takeDesk(measured.task);
  expect(measured.heard()).toContain('It kept and printed nothing');
});

it('asks the same of a set: of the program for all of them, and of each photo by itself', async () => {
  const wish = 'Write Sale in the sky, 1:1', program = "photo.write('Sale in the sky')", made = flat(120, 40);
  const hands: AloneHands = {
    wish, lists: '', load: () => Promise.resolve(flat(200, 90)), signal: new AbortController().signal, work: { agree: () => Promise.resolve(false), cutOut: vi.fn(), imagine: vi.fn(), ports: { cutout: vi.fn(), ask: vi.fn() } } as never,
    run: () => Promise.resolve({ results: [{ kind: 'picture', name: 'a-new.png', width: made.width, height: made.height, quality: null, bytes: new Uint8Array(made.data) }], answer: { did: 'done', say: '', value: null }, printed: '' }),
  };
  const { faults } = await runAlone(hands, program, 'a.jpg');
  expect(faults.filter((why) => /“in the sky” is written|not 1 to 1/u.test(why))).toHaveLength(2);
  expect(faults.join()).not.toContain('Write the words without it');
  const { beside } = forAllTool(['a.jpg', 'b.jpg'], () => Promise.resolve({ picture: made, isSure: null, why: '', printed: '' }), { pixels: made, shows: 'all' });
  const { heard, task } = atDesk(wish, [[{ type: 'tool_use', id: 'a', name: 'forAll', input: { program } }], finish(), finish()], {}, { files: ['a.jpg', 'b.jpg'], beside });
  await takeDesk(task);
  expect(heard()).toContain('“in the sky” is written on it');
});

it('tells the eyes what code held back, so that they do not ask for it', async () => {
  const wish = 'Write Long walks in the sky', told: string[] = [], eye: DeskTask['freshEye'] = (_page, said) => { told.push(said.map((one) => (one.is === 'words' ? one.text : '')).join('\n')); return Promise.resolve({ text: '{"faults":[]}', usd: 0 }); };
  const { task } = atDesk(wish, [run("photo.write('Long walks in the sky') /* first */"), finish('result'), run("photo.write('Long walks') /* second */", 'result'), finish('result')], { first: [['result', flat(200, 120)]], second: [['result', flat(190, 110)]] }, { freshEye: eye });
  expect((await takeDesk(task)).outcome.results).toHaveLength(1);
  expect(told[0]).toMatch(/Found already[^]*“in the sky” is written on it/u);
  expect(told.at(-1)).toMatch(/“in the sky”[^]*so it is not missing[^]*sent back for this[^]*“in the sky” is written on it/u);
});

it('runs a program that names a thing twice at once, and asks nobody to write it again', async () => {
  const twice = 'const out = 1; /* dark */\nconst out = 2;', { heard, task } = atDesk('Make it darker', [run(twice, 'result'), finish('result')], {}), end = await takeDesk({ ...task, run: (text, _tools, desk) => {
    if (text.includes('const out')) return Promise.reject(new ProgramBoxError('program', "SyntaxError: Identifier 'out' has already been declared", 2));
    for (const one of kept('result', flat(120, 40))) desk.onResult(one);
    return Promise.resolve({ results: [], answer: null, printed: '' });
  } });
  expect([end.turns, end.outcome.results.length, end.program.includes('const out')]).toEqual([2, 1, false]);
  expect(heard()).toContain('`out` stood in it twice');
});
