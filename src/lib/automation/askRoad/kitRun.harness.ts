/** For tests: the real kit without a box around it, two photos of one color each, and stand-ins for the two photo tools. */
import { cut } from '@/lib/automation/askChain/picture';
import type { Pixels } from '@/lib/automation/askChain/types';
import { makeCommands } from '@/lib/automation/programBox/kit/commands';
import type { KitFolder } from '@/lib/automation/programBox/kit/folder';
import type { Picture } from '@/lib/automation/programBox/kit/pictures';
import { ProgramBoxError, type BoxStart, type Front, type ProgramBoxGiven, type ProgramBoxOutcome, type ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import type { ProgramBoxQuestion, ProgramBoxTools } from '@/lib/automation/programBox/programBoxRun';

import type { CutOut, Imagine } from './contract';

export const plain = (width: number, height: number, value: number): Pixels => ({ width, height, data: new Uint8ClampedArray(width * height * 4).fill(value).map((one, n) => (n % 4 === 3 ? 255 : one)) });
export const photos: Record<string, Pixels> = { 'a.jpg': plain(80, 60, 200), 'b.jpg': plain(40, 40, 90) };
export const files = ['a.jpg', 'b.jpg', 'list.csv'];
const makeFunction = (async () => undefined).constructor as new (...text: string[]) => (...values: unknown[]) => Promise<unknown>;

/** What a program asks for goes to the passes. */
const readPhoto = (name: string): ReturnType<KitFolder['read']> => Promise.resolve(photos[name] ? { ...photos[name], data: photos[name].data.slice(), left: 0, top: 0 } as Picture : new TextEncoder().encode('Miller,12') as Uint8Array<ArrayBuffer>);
export const run = async (program: string, tools: ProgramBoxTools, names: readonly string[] = files, /** Files beside the photos, as the app hands them over. */ given: (name: string) => Promise<ProgramBoxGiven | null> = () => Promise.resolve(null), /** The one the program is written in; without a word 3, as in the box. */ front?: Front, /** Hears of each result as it leaves the box, also of a program that stops. */ onResult?: (result: ProgramBoxResult) => unknown, /** False: what is kept beside the photos is a road's shelf. */ desk?: boolean, isRecipe?: boolean, leftOpen?: BoxStart['leftOpen']): Promise<ProgramBoxOutcome> => {
  const lines: string[] = [], folder: KitFolder = {
    names, open: null, results: [], letters: () => null, readLayer: () => Promise.reject(new Error('none')), print: (line) => { lines.push(line); },
    read: async (name) => { const own = await given(name); return own ? ('bytes' in own ? Uint8Array.from(own.bytes) : { width: own.width, height: own.height, data: new Uint8ClampedArray(own.data), left: 0, top: 0 } as Picture) : readPhoto(name); },
    ask: async (question, own) => { const size = 'own' in question.of ? question.of.own : null, given = await tools.answer({ ...question, own: size && own ? { ...size, data: new Uint8Array(own) } : null } as ProgramBoxQuestion); return { header: given.header, payload: new Uint8ClampedArray(given.data ?? []) as Uint8ClampedArray<ArrayBuffer> }; },
  };
  const { names: usual, namesFor, runLines, said } = makeCommands(folder, { front, desk, isRecipe, leftOpen }), commands = { ...usual, ...await namesFor(program) };
  try { await new makeFunction(...Object.keys(commands), `"use strict"; return (async () => {${program}\n})()`)(...Object.values(commands)); await runLines(); } catch (error) { throw new ProgramBoxError('program', (error as Error).message); } finally { for (const one of folder.results) onResult?.(one); }
  return { results: folder.results, answer: said(), printed: lines.join('\n') };
};
/** Finds a square of 20 pixels, whatever it is asked for. */
export const thing: CutOut = ({ box, photo }) => { const at = { left: 10, top: 10, right: 30, bottom: 30 }; return Promise.resolve({ ok: true, usd: 0, said: 'cut', made: { box: at, pixels: cut(photo, at), foot: 30, cutOff: [], exact: box.left < 0 } }); };
/** Draws the photo darker by 50. */
export const darker: Imagine = ({ photo }) => Promise.resolve({ ok: true, usd: 0.05, said: 'drawn', made: { ...photo, data: photo.data.map((one, n) => (n % 4 === 3 ? one : one - 50)) } });
