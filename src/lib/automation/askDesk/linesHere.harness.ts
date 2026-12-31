/** For tests: a desk whose programs run here, over a photo with a blue and a red thing on gray that are found in it. */
import type { Pixels } from '@/lib/automation/askChain/types';
import { newMemory } from '@/lib/automation/askRoad/passes';
import { makeCommands } from '@/lib/automation/programBox/kit/commands';
import type { KitFolder } from '@/lib/automation/programBox/kit/folder';
import type { AskTool } from '@/lib/automation/programBox/kit/photoTools';
import { ProgramBoxError, type BoxStart, type Front, type ProgramBoxGiven, type ProgramBoxResult } from '@/lib/automation/programBox/programBox';

import { Desk, type DeskFiles, type DeskJob, type DeskLeft } from './desk';
import type { FoundThing } from './found';

export const W = 320, H = 240;
const LEFT = [60, 60, 140, 180], RIGHT = [180, 60, 260, 180];
const isIn = ([left, top, right, bottom]: readonly number[], p: number): boolean => { const x = p % W, y = Math.floor(p / W); return x >= left! && x < right! && y >= top! && y < bottom!; };
export const photo = (): Pixels => { const data = new Uint8ClampedArray(W * H * 4).fill(255); for (let p = 0; p < W * H; p += 1) data.set(isIn(LEFT, p) ? [40, 70, 170] : isIn(RIGHT, p) ? [170, 50, 40] : [200, 200, 196], p * 4); return { width: W, height: H, data }; };
const makeFunction = (async () => undefined).constructor as new (...text: string[]) => (...values: unknown[]) => Promise<unknown>;
const cover = (place: readonly number[]): Uint8Array => Uint8Array.from({ length: W * H }, (_, p) => (isIn(place, p) ? 255 : 0));
export const finds = (): FoundThing[] => [LEFT, RIGHT].map((place) => ({ cover: cover(place), box: { left: place[0]!, top: place[1]!, right: place[2]!, bottom: place[3]! }, color: '#000000', partOf: null, isThin: false }));
/** One program with the commands of the box: what it reads comes from `read`, and the desk hears of each result. */
export async function runHere(program: string, names: readonly string[], read: (name: string) => ProgramBoxGiven | null | Promise<ProgramBoxGiven | null>, onResult: DeskFiles['onResult'], ask: AskTool = () => Promise.reject(new Error('nobody is asked')), front?: Front, /** `desk: false`: a shelf and no desk (programBox.ts). */ how: BoxStart = {}): Promise<{ readonly results: ProgramBoxResult[]; readonly answer: ReturnType<ReturnType<typeof makeCommands>['said']>; readonly printed: string }> {
  const results: ProgramBoxResult[] = [], printed: string[] = [];
  const opened = async (name: string): Promise<unknown> => { const given = await read(name); return !given ? null : 'bytes' in given ? new Uint8Array(given.bytes) : { width: given.width, height: given.height, left: 0, top: 0, data: new Uint8ClampedArray(given.data) }; };
  const { handedBack, names: usual, namesFor, runLines, said } = makeCommands({ names, open: null, read: opened, results, print: (line: string) => { printed.push(line); }, advance: null, letters: () => null, ask } as unknown as KitFolder, { ...how, ...(front === undefined ? {} : { front }) }), all = { ...usual, ...await namesFor(program) };
  let answer: ReturnType<typeof said> = null;
  // In the order of the box itself (desktop/src/codeBox/worker.ts).
  try { await handedBack(await new makeFunction(...Object.keys(all), `"use strict";{${program}\n}`)(...Object.values(all))); await runLines(); answer = said(); } catch (error) { throw new ProgramBoxError('program', (error as Error).message, null, printed.join('\n')); } finally { for (const one of results) onResult(one); }
  return { results, answer, printed: printed.join('\n') };
}
/** `now`: the photo as it is; `before`: what stands on the desk already; `things`: what is found in it; `ask`: the app, for what the box cannot do itself. */
export async function deskWith(now: Pixels = photo(), before?: DeskLeft, { ask, front, things = finds() }: { readonly ask?: AskTool; readonly front?: Front; readonly things?: readonly FoundThing[] } = {}): Promise<Desk> {
  const run: DeskJob['run'] = (program, _, { names, onResult, read }, its) => runHere(program, ['a.jpg', ...names], (name) => (name === 'a.jpg' ? { ...now, data: new Uint8Array(now.data) } : read(name)), onResult, ask, its), desk = new Desk({ ...(front === undefined ? {} : { front }), files: ['a.jpg'], run, photo: (name: string) => Promise.resolve(name === 'a.jpg' ? now : null), memory: newMemory(), signal: new AbortController().signal, wish: '', ports: {}, facts: { rim: false, outside: false }, things: () => Promise.resolve(things) } as unknown as DeskJob, before);
  await desk.find();
  return desk;
}
/** One program after the other. */
export async function going(desk: Desk, ...programs: string[]): Promise<Desk> { for (const program of programs) { const { isError, words } = await desk.run(program); if (isError) throw new Error(words); } return desk; }
export const after = async (...programs: string[]): Promise<Desk> => going(await deskWith(), ...programs);
export const at = (desk: Desk, x: number, y: number, name = 'result'): number[] => { const { data, width } = desk.pictures.get(name)!.pixels; return [...data.slice((y * width + x) * 4, (y * width + x) * 4 + 3)]; };
/** How many numbers differ, and by how much at most; the lists themselves would take a failing test minutes to print. */
export const apart = (one: Desk, other: Desk): { readonly many: number; readonly most: number } => { const [a, b] = [one, other].map((desk) => desk.pictures.get('result')!.pixels), differences = a!.data.length === b!.data.length ? Array.from(a!.data, (value, n) => Math.abs(value - b!.data[n]!)).filter((by) => by > 0) : [Infinity]; return { many: differences.length, most: differences.reduce((most, by) => Math.max(most, by), 0) }; };
