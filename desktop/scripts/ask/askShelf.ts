/**
 * What one line keeps for the next (`keep`, `kept`), in the output folder: the shelf of programBox/keptShelf.ts over the files of
 * `OUT/.ask/kept/`, a folder of its own for these photos as they are now. A name that a line gives is never a path: the shelf numbers its files.
 */
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

import { LinesLeft } from '@/lib/automation/askDesk/linesLeft';
import { KeptShelfInFolder, withoutKeptNames, type KeptFolder } from '@/lib/automation/programBox/keptShelf';
import { FRONT } from '@/lib/automation/programBox/kit/lineFront';
import type { ProgramBoxOutcome, ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import { encodeRgba8PngFastBytes } from '@/lib/export/pngWriter';
import { openPng } from '@/lib/image/pngPixels';

import { batchDigest } from '../../../scripts/catalogue/batchJournal';
import type { KeptIn } from './askHands';
import { HIDDEN } from './askRecord';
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

/** Whether a line keeps something or takes up what was kept: only then a shelf goes along with it. */
export const usesShelf = (line: string): boolean => /\bke(?:ep|pt)\b/u.test(line);
/** `prints`: of the photos the line runs on. Another photo under the same name has a shelf of its own. */
export function shelfIn(out: string, prints: ReadonlyMap<string, string>): KeptShelfInFolder {
  try { return new KeptShelfInFolder(keptFolder(join(out, HIDDEN, 'kept', batchDigest([...prints]).slice(0, 16))), new LinesLeft(), `front ${FRONT.version.toString()}`); } catch (error) { throw new Sentence(error instanceof Error ? error.message : 'What was kept in this folder cannot be read.'); }
}
/**
 * One run of a program with the shelf beside `found`, the things that were found in its photo. What it keeps is taken in when it came to its
 * end, and is no result a person gets.
 */
export async function withShelf(shelf: KeptShelfInFolder, found: KeptIn | undefined, run: (kept: KeptIn) => Promise<ProgramBoxOutcome>): Promise<ProgramBoxOutcome> {
  const caught: ProgramBoxResult[] = [], files = shelf.files((one) => { caught.push(one); });
  const outcome = await run({ names: [...new Set([...found?.names ?? [], ...files.names])], read: (name) => files.read(name) ?? found?.read(name) ?? null, onResult: (one) => { files.onResult(one); found?.onResult?.(one); } });
  shelf.takeIn(caught);
  return { ...outcome, results: withoutKeptNames(outcome.results) };
}
