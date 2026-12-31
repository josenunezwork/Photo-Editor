/** For tests: the box without Electron around it. It is the real kit with its deep floor, started as the command starts it, and each result is heard as it leaves, also of a program that refuses. */
import { makeCommands } from '@/lib/automation/programBox/kit/commands';
import type { KitFolder } from '@/lib/automation/programBox/kit/folder';
import type { Picture } from '@/lib/automation/programBox/kit/pictures';
import { pixelKit } from '@/lib/automation/programBox/pixelKit/pixelKit';
import { ProgramBoxError, type BoxStart, type ProgramBoxGiven, type ProgramBoxOutcome, type ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import type { ProgramBoxQuestion, ProgramBoxTools } from '@/lib/automation/programBox/programBoxRun';

export interface Inside { readonly names: readonly string[]; readonly read: (name: string) => ProgramBoxGiven | null; readonly tools: ProgramBoxTools; readonly start: BoxStart; readonly onResult?: ((result: ProgramBoxResult) => void) | undefined }
const makeFunction = (async () => undefined).constructor as new (...text: string[]) => (...values: unknown[]) => Promise<unknown>;

/** A bar for each word, for a computer without a window. */
export const letters: KitFolder['letters'] = (text, { color, size }) => {
  const width = Math.ceil(text.length * size * 0.6 + size * 2), height = Math.ceil(size * 2.5), data = new Uint8ClampedArray(width * height * 4), rgb = [1, 3, 5].map((from) => Number.parseInt(color.slice(from, from + 2), 16));
  for (let y = Math.round(size * 0.55); y < size * 1.25; y += 1) for (let x = Math.ceil(size); x < width - size; x += 1) data.set([...rgb, 255], (y * width + x) * 4);
  return { width, height, left: 0, top: 0, data };
};

export async function runInKit(program: string, { names, onResult, read, start, tools }: Inside): Promise<ProgramBoxOutcome> {
  const printed: string[] = [], folder = {
    names, open: null, results: [], letters, advance: null, readLayer: () => Promise.reject(new Error('No layer is here.')), print: (line: string) => { printed.push(line); },
    read: (name: string) => { const own = read(name); return Promise.resolve(!own ? null : 'bytes' in own ? Uint8Array.from(own.bytes) : { width: own.width, height: own.height, data: new Uint8ClampedArray(own.data), left: 0, top: 0 } as Picture); },
    ask: async (question: { readonly of: object }, own?: ArrayLike<number>) => { const size = 'own' in question.of ? question.of.own as object : null, given = await tools.answer({ ...question, own: size && own ? { ...size, data: new Uint8Array(own) } : null } as unknown as ProgramBoxQuestion); return { header: given.header, payload: new Uint8ClampedArray(given.data ?? []) }; },
  } as unknown as KitFolder;
  let said: ProgramBoxOutcome['answer'] = null;
  try {
    const { names: usual, namesFor, runLines, said: toSay, unfinished } = makeCommands(folder, { ...start, pixelKit }), commands = { ...usual, ...await namesFor(program) };
    await new makeFunction(...Object.keys(commands), `"use strict";${program}\n`)(...Object.values(commands));
    await runLines();
    while (unfinished.atWork.size) await Promise.allSettled(unfinished.atWork);
    const mistake = unfinished.mistake();
    if (mistake) throw mistake.error;
    said = toSay();
  } catch (error) { throw new ProgramBoxError('program', (error as Error).message, null, printed.join('\n')); } finally { for (const one of folder.results) onResult?.(one as ProgramBoxResult); }
  return { results: folder.results as ProgramBoxResult[], answer: said, printed: printed.join('\n') };
}
