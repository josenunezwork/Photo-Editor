/**
 * What one line keeps for the next (`keep`, `kept`), in the output folder: the shelf of programBox/keptShelf.ts over the files of
 * `OUT/.ask/kept/`, a folder of its own for these photos as they are now. A name that a line gives is never a path: the shelf numbers its files.
 */
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

import { LinesLeft } from '@/lib/automation/askDesk/linesLeft';
import { KeptShelfInFolder, type KeptFolder } from '@/lib/automation/programBox/keptShelf';
import { isStandInAnswer } from '@/lib/automation/programBox/standIn';
import type { Front, ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import type { ProgramBoxTools } from '@/lib/automation/programBox/programBoxRun';
import { encodeRgba8PngFastBytes } from '@/lib/export/pngWriter';
import { openPng } from '@/lib/image/pngPixels';

import { batchDigest } from '../../../scripts/catalogue/batchJournal';
import type { KeptIn } from './askHands';
import { HIDDEN } from './askRecord';
import { readJson, write } from './askSetFiles';
import { Sentence } from './askWords';

export function keptFolder(folder: string): KeptFolder {
  /** Only a bare name of a file in this folder. */
  const path = (name: string): string => { if (name !== basename(name) || name.startsWith('.')) throw new Error('A kept file has a bare name.'); return join(folder, name); };
  return {
    names: () => { try { return readdirSync(folder); } catch { return []; } },
    read: (name) => { try { return new Uint8Array(readFileSync(path(name))); } catch { return null; } },
    write: (name, bytes) => { mkdirSync(folder, { recursive: true }); const part = `${path(name)}.${process.pid.toString()}.new`; writeFileSync(part, bytes); renameSync(part, path(name)); },
    remove: (name) => { rmSync(path(name), { force: true }); },
    png: {
      encode: ({ data, height, width }) => encodeRgba8PngFastBytes({ width, height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) }),
      decode: (bytes) => { try { const { data, height, width } = openPng(bytes)(); return { width, height, data: new Uint8ClampedArray(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength) }; } catch { return null; } },
    },
  };
}

/** Whether a line keeps something, notes a recipe, or takes up what was kept, a recipe by its name too. What it makes depends on the shelf then. */
export const usesShelf = (line: string): boolean => /\b(?:keep|kept|recipes?)\b|\.\s*each\s*\(\s*['"`]/u.test(line);
const placeOf = (out: string, prints: ReadonlyMap<string, string>): string => join(out, HIDDEN, 'kept', batchDigest([...prints]).slice(0, 16));
/** `prints`: of the photos the line runs on. Another photo under the same name has a shelf of its own. `front`: of the line that runs now. */
export function shelfIn(out: string, prints: ReadonlyMap<string, string>, front: Front): KeptShelfInFolder {
  try { return new KeptShelfInFolder(keptFolder(placeOf(out, prints)), new LinesLeft(), `front ${front.toString()}`); } catch (error) { throw new Sentence(error instanceof Error ? error.message : 'What was kept in this folder cannot be read.'); }
}

/**
 * How the shelf lay when each line had run. A line that takes up what was kept makes something else once that is something else, so what it made
 * is still its answer only while the shelf lies as it left it.
 */
export function shelfAfter(out: string, prints: ReadonlyMap<string, string>, line: object): { readonly isAsLeft: () => boolean; readonly note: () => void } {
  const file = `${placeOf(out, prints)}.after.json`, key = batchDigest(line), now = (): string => { try { return readFileSync(join(placeOf(out, prints), 'shelf.json'), 'utf8'); } catch { return ''; } }, before = (): Record<string, string> => readJson<Record<string, string>>(file) ?? {};
  return { isAsLeft: () => before()[key] === batchDigest(now()), note: () => { mkdirSync(join(out, HIDDEN, 'kept'), { recursive: true }); write(file, JSON.stringify({ ...before(), [key]: batchDigest(now()) })); } };
}

/** The shelf as one line has it, which may run several times until its photo tools are done: only what its last run kept counts. */
export interface Lent {
  /** Before each run. */
  readonly files: () => KeptIn;
  readonly tools: (tools: ProgramBoxTools) => ProgramBoxTools;
  /** What was kept, taken in; `isWhole`: the line came to its end. A line that refused leaves what it had before that, unless a stand-in is in it. The names of it. */
  readonly takeIn: (isWhole: boolean) => readonly string[];
}
export function lend(shelf: KeptShelfInFolder): Lent {
  const caught: ProgramBoxResult[] = [];
  let hasStandIn = false;
  return {
    files: () => { caught.length = 0; hasStandIn = false; return shelf.files((one) => { caught.push(one); }); },
    tools: (tools) => ({ ...tools, answer: async (...asked) => { const given = await tools.answer(...asked); hasStandIn ||= isStandInAnswer(given); return given; } }),
    takeIn: (isWhole) => shelf.takeIn(caught, !isWhole && hasStandIn).names,
  };
}
