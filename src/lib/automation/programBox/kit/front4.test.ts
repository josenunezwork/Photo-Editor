import { expect, it } from 'vitest';

import { lookAtFiles, lookAtOutcome, lookLarge, wordsInFiles, type LookTools } from '@/lib/automation/program/programLook';
import { KEPT_LIST } from '@/lib/automation/programBox/keptNames';
import { readBoxFrame, type Front, type ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';
import { runProgramInBox, type ProgramBoxPort } from '@/lib/automation/programBox/programBoxRun';

import { makeCommands } from './commands';
import type { KitFolder } from './folder';
import { SCOPE_4 } from './lineFront';
import { LEFT_SCOPE_4 } from './lineNames';
import { at, made, names, ran } from './lines.harness';

/** What a program finds at a door: on the road its photo, at the desk the shelf of what was kept, too. */
const DOORS = { road: ['a.jpg'], desk: ['a.jpg', KEPT_LIST] } as const;
const scopeAt = (door: keyof typeof DOORS, front: Front): Record<string, unknown> => makeCommands({ names: DOORS[door], open: null, read: () => Promise.resolve(null), results: [], print: () => undefined, advance: null, letters: () => null, ask: () => Promise.reject(new Error('nobody is asked')) } as unknown as KitFolder, { front }).names;

it('under front 4 an older name only says how its job is spelled now, and nothing is bound beside the one list; under front 3 each of them is there', () => {
  const older = Object.keys(LEFT_SCOPE_4), list: readonly string[] = SCOPE_4;
  for (const door of ['road', 'desk'] as const) {
    const three = scopeAt(door, 3), four = scopeAt(door, 4);
    for (const name of older) expect(() => (four[name] as () => unknown)(), name).toThrow(LEFT_SCOPE_4[name]!);
    expect(Object.keys(four).filter((name) => !older.includes(name) && !list.includes(name))).toEqual([]);
    // What is on the list is there under front 4 wherever front 3 has it.
    expect(list.filter((name) => name in four !== name in three)).toEqual([]);
  }
  // Two of them are the desk's alone.
  const road = scopeAt('road', 3), desk = scopeAt('desk', 3);
  expect(older.filter((name) => typeof (road[name] ?? desk[name]) !== 'function')).toEqual([]);
  // No name of front 3 leaves in silence, but the two that front 4 has no word for.
  expect(Object.keys({ ...road, ...desk }).filter((name) => !older.includes(name) && !list.includes(name)).sort()).toEqual(['doubles', 'fileFacts']);
});

it('a front is said in the start of a program, and nothing where nobody says one; with each program that the app writes itself it says 3, and those run in the words of 3 alone', async () => {
  const started: { readonly program: string; readonly files: readonly string[]; readonly front: unknown }[] = [], closed = Promise.resolve({ frame: null, failed: 'unavailable' as const });
  const port: ProgramBoxPort = { start: (frame) => { const { folder, front, program } = readBoxFrame(frame).header as { readonly folder: { readonly files: readonly string[] }; readonly front?: unknown; readonly program: string }; started.push({ program, files: folder.files, front }); return closed; }, step: () => closed, end: () => undefined };
  const none = (): Promise<null> => Promise.resolve(null), folder = { files: [], open: null };
  await Promise.allSettled([runProgramInBox(port, { folder, program: '', readFile: none }), runProgramInBox(port, { folder, program: '', front: 4, readFile: none })]);
  expect(started.splice(0).map(({ front }) => front)).toEqual([undefined, 4]);
  const tools: LookTools = { port, readFile: none, jpeg: () => Promise.resolve(new Uint8Array()) }, picture = { kind: 'picture', name: 'a-new.jpg', width: 2, height: 1, bytes: new Uint8Array(8) };
  const outcome = (variant?: object): ProgramBoxOutcome => ({ results: [{ ...picture, ...(variant ? { variant } : {}) }], answer: null, printed: '' }) as unknown as ProgramBoxOutcome;
  await Promise.allSettled([lookAtFiles(tools, ['a.jpg']), lookAtFiles(tools, ['a.jpg'], true), wordsInFiles(tools, ['a.psd', 'b.psd']), lookAtOutcome(tools, ['a.jpg'], outcome()), lookLarge(tools, outcome({ of: 'a.psd', places: [{ left: 0, top: 0, right: 1, bottom: 1 }] }), [1])]);
  expect(started.map(({ front }) => front)).toEqual([3, 3, 3, 3, 3]);
  for (const { files, program } of started) {
    const beside = files.filter((name) => name !== 'a.jpg' && name !== 'a.psd');
    await made(program, beside, 3);
    await expect(made(program, beside, 4), program).rejects.toThrow();
  }
});

it('the deep floor is among the names under both fronts where a box hands it in, its `inpaint` is the clearing of the kit, and where nobody hands it in `px` says so', async () => {
  for (const front of [3, 4] as const) {
    const [gray] = await made('photo.own((picture) => px.grayscale(picture))', [], front), [r, g, b] = at(gray!, 100, 120);
    expect([front, r === g && g === b, r! > 40 && r! < 170]).toEqual([front, true, true]);
    await expect(made('px.nope(1)', [], front)).rejects.toThrow('px has no “nope”');
    await expect(made('px.grayscal(await photo)', [], front)).rejects.toThrow('Nearest: px.grayscale');
    expect(() => (scopeAt('road', front).px as { readonly grayscale: unknown }).grayscale).toThrow('px is not loaded here');
  }
  const [gone, cleared] = await made("const given = await photo, thing = await found[1].mask; savePicture(await px.inpaint(given, thing), 'a.png'); savePicture(await clear(given, thing), 'b.png');");
  // The blue thing is gone and the gray of the ground is there; the red one stands.
  expect([Buffer.from(gone!.bytes).equals(cleared!.bytes), at(gone!, 100, 120)[0]! > 150, at(gone!, 220, 120)]).toEqual([true, true, [170, 50, 40]]);
});

it.each([
  "found[1].color('#2f8b46', {keep: 2})", "found[1].background('#ffffff', {shadow: false})", 'photo.only([60, 60, 140, 180], {soft: 8}).light(-0.5)', 'found[2].grow(3).rim(2).light(0.4)',
  'photo.find([100, 120], {apart: 12}).feather(4).light(-0.4)', "photo.rotate(90).find(1).recolor('#2f8b46').fit('4:5')", "photo.place(fill(20, 20, '#28a046'), {at: 'top'}).turn(90)",
])('%s gives the same picture under front 3 and under front 4, on a photo that is no larger than it is seen', async (line) => {
  const [three, four] = [await made(line, [], 3), await made(line, [], 4)];
  expect([names(four), Buffer.from(four[0]!.bytes).equals(three[0]!.bytes)]).toEqual([names(three), true]);
});

it('under front 4 a line is written down by the other word of each pair, whichever of the two a program wrote, and refuses in that word', async () => {
  const keys = async (front: Front): Promise<readonly string[]> => (await ran("const all = []; for (const line of [photo.turn(90), photo.rotate(90), photo.light(0.1)]) all.push(await line.madeOf()); say(all.join(' '));", [], front)).said()!.say.split(' ');
  const [three, four] = [await keys(3), await keys(4)];
  // By both words it is one line under each front. Under front 4 it is another one than under 3; a step that has one word is the same.
  expect([three[0] === three[1], four[0] === four[1], four[0] === three[0], four[2] === three[2]]).toEqual([true, true, false, true]);
  for (const [front, word] of [[3, 'away'], [4, 'erase']] as const) for (const written of ['away', 'erase']) await expect(made(`found[1].${written}({keeps: 1})`, [], front)).rejects.toThrow(new RegExp(`^${word} takes`, 'u'));
});
