/** For tests: the real kit without a box around it, two photos of one color each, and stand-ins for the two photo tools. */
import type { Pixels } from '@/lib/automation/askChain/types';
import { makeCommands } from '@/lib/automation/programBox/kit/commands';
import type { KitFolder } from '@/lib/automation/programBox/kit/folder';
import type { Picture } from '@/lib/automation/programBox/kit/pictures';
import { ProgramBoxError, type ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';
import type { ProgramBoxQuestion, ProgramBoxTools } from '@/lib/automation/programBox/programBoxRun';

import type { CutOut, Imagine } from './contract';

export const plain = (width: number, height: number, value: number): Pixels => ({ width, height, data: new Uint8ClampedArray(width * height * 4).fill(value).map((one, n) => (n % 4 === 3 ? 255 : one)) });
export const photos: Record<string, Pixels> = { 'a.jpg': plain(80, 60, 200), 'b.jpg': plain(40, 40, 90) };
export const files = ['a.jpg', 'b.jpg', 'list.csv'];
const makeFunction = (async () => undefined).constructor as new (...text: string[]) => (...values: unknown[]) => Promise<unknown>;

/** What a program asks for goes to the passes. */
export const run = async (program: string, tools: ProgramBoxTools): Promise<ProgramBoxOutcome> => {
  const folder: KitFolder = {
    names: files, open: null, results: [], letters: () => null, readLayer: () => Promise.reject(new Error('none')), print: () => undefined,
    read: (name) => Promise.resolve(photos[name] ? { ...photos[name], data: photos[name].data.slice(), left: 0, top: 0 } as Picture : new TextEncoder().encode('Miller,12') as Uint8Array<ArrayBuffer>),
    ask: async (question, own) => { const size = 'own' in question.of ? question.of.own : null, given = await tools.answer({ ...question, own: size && own ? { ...size, data: new Uint8Array(own) } : null } as ProgramBoxQuestion); return { header: given.header, payload: new Uint8ClampedArray(given.data ?? []) as Uint8ClampedArray<ArrayBuffer> }; },
  };
  const { names, said } = makeCommands(folder);
  try { await new makeFunction(...Object.keys(names), `"use strict";${program}`)(...Object.values(names)); } catch (error) { throw new ProgramBoxError('program', (error as Error).message); }
  return { results: folder.results, answer: said(), printed: '' };
};
/** Finds a square of 20 pixels, whatever it is asked for. */
export const thing: CutOut = ({ box, photo }) => { const cover = new Uint8Array(photo.width * photo.height); for (let y = 10; y < 30; y += 1) for (let x = 10; x < 30; x += 1) cover[y * photo.width + x] = 255; return Promise.resolve({ ok: true, usd: 0, said: 'cut', made: { box: { left: 10, top: 10, right: 30, bottom: 30 }, cover, foot: 30, cutOff: [], exact: box.left < 0 } }); };
/** Draws the photo darker by 50. */
export const darker: Imagine = ({ photo }) => Promise.resolve({ ok: true, usd: 0.05, said: 'drawn', made: { ...photo, data: photo.data.map((one, n) => (n % 4 === 3 ? one : one - 50)) } });
