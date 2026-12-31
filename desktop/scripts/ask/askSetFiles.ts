/**
 * The photos of a set as this command holds them: each read when its turn comes, measured once, and made alone in the box. What was measured, made
 * and judged lies as files under `hidden`, by the prints of the photos, so that a set goes on where it was.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { NoAnswer, type Pixels } from '@/lib/automation/askChain/types';
import type { CutOut, ToolPorts } from '@/lib/automation/askRoad/contract';
import type { EachHands } from '@/lib/automation/askSet/eachPhoto';
import { factsTable, type FactsTable } from '@/lib/automation/askSet/factsTable';
import { PhotoGone, type RunOne, type SetRecord } from '@/lib/automation/askSet/types';
import { withoutKeptNames } from '@/lib/automation/programBox/keptShelf';
import type { BoxStart } from '@/lib/automation/programBox/programBox';

import { loadHandImage, saveHandImage } from '../../../scripts/hand/io';
import type { Given } from './askFiles';
import type { AskBox, KeptIn, MacTools } from './askHands';
import { readPhotos } from './askRun';
import { Sentence } from './askWords';

/** Names the finder of this command: a mask of another one is not taken for one of it. */
const CUTTER = 'command line 1';
/** While one waits for a look at its cut, the box takes the next. */
const AT_ONCE = 2;

export const readJson = <T,>(path: string): T | null => { try { return JSON.parse(readFileSync(path, 'utf8')) as T; } catch { return null; } };
/** Whole or not at all: a run that is stopped here leaves what was there. */
export function write(path: string, what: Uint8Array | string): void { const part = `${path}.${process.pid.toString()}.new`; writeFileSync(part, what); renameSync(part, path); }
/** The photo tools of this Mac, for whoever adds who is asked. */
export const macPorts = ({ cut, cutout, fill }: MacTools): Omit<ToolPorts, 'ask'> => ({ cutout, ...(cut ? { cut } : {}), ...(fill ? { fill } : {}), sam: null });

export interface SetPhotos {
  readonly folder: string;
  /** Where its files lie. */
  readonly hidden: string;
  readonly prints: ReadonlyMap<string, string>;
  readonly box: AskBox;
  readonly tools: MacTools;
  readonly signal: AbortSignal;
  readonly wish: string;
  readonly ports: ToolPorts;
  readonly cutOut: CutOut;
  /** How the program of each photo is started, and what only the box reads beside the photo; front 3 and nothing without a word. */
  readonly start?: BoxStart;
  readonly beside?: () => KeptIn;
}
export interface SetPhotosHere {
  readonly one: (name: string) => Given;
  /** Throws `PhotoGone` where it cannot be read; `gone` says why. */
  readonly load: (name: string) => Promise<Pixels>;
  readonly loadOrNone: (name: string) => Promise<Pixels | null>;
  readonly gone: ReadonlyMap<string, string>;
  /** Its mask; null where the finder is not on this Mac. */
  readonly find: (photo: Pixels) => Promise<Uint8Array | null>;
  readonly table: FactsTable;
  /** What was made, by the name it is kept under. */
  readonly keptAs: (file: string) => Pixels;
  /** What was made of a photo by a program, and what was said of it; null where its picture is gone. */
  readonly judged: SetRecord;
  readonly hands: EachHands;
}
export function photosOfSet({ beside, box, cutOut, folder, hidden, ports, prints, signal, start = { front: 3 }, tools, wish }: SetPhotos): SetPhotosHere {
  const made = join(hidden, 'made'), table = join(hidden, 'table'), known = join(hidden, 'known'), gone = new Map<string, string>(), one = (name: string): Given => ({ folder, names: [name], left: [] });
  for (const each of [made, table, known]) mkdirSync(each, { recursive: true });
  const load = (name: string): Promise<Pixels> => { try { return Promise.resolve(readPhotos(one(name)).get(name)!); } catch (error) { gone.set(name, error instanceof Sentence ? error.message : 'It cannot be read.'); return Promise.reject(new PhotoGone(name, { cause: error })); } }, loadOrNone = (name: string): Promise<Pixels | null> => load(name).catch(() => null);
  const find = async (photo: Pixels): Promise<Uint8Array | null> => { try { return await tools.cutout(photo, signal); } catch (error) { if (signal.aborted || !(error instanceof NoAnswer)) throw error; return null; } }, print = (name: string): Promise<string> => Promise.resolve(prints.get(name)!);
  const judged: SetRecord = { get: (key) => { const said = readJson<RunOne>(join(known, `${key}.json`)); return Promise.resolve(said?.made && !existsSync(join(made, said.made.kept)) ? null : said); }, put: (key, what) => { write(join(known, `${key}.json`), JSON.stringify(what)); return Promise.resolve(); } };
  return {
    one, load, loadOrNone, gone, find, judged,
    keptAs: (file) => { const { data, height, width } = loadHandImage(join(made, file)).photo; return { width, height, data: data as Uint8ClampedArray<ArrayBuffer> }; },
    table: factsTable({ print, load: loadOrNone, find, cutter: CUTTER, atOnce: AT_ONCE, kept: { get: (key) => { try { return Promise.resolve(new Uint8Array(readFileSync(join(table, key)))); } catch { return Promise.resolve(null); } }, put: (key, bytes) => { write(join(table, key), bytes); return Promise.resolve(); } } }),
    hands: {
      wish, lists: '', load, print, record: judged, signal, atOnce: AT_ONCE,
      keep: async (name, hash, { data, height, width }) => { const file = `${name.replace(/\.[^.]*$/u, '')}.${hash}.png`; await saveHandImage(join(made, file), width, height, data); return file; },
      work: { cutOut, imagine: tools.imagine, ...(tools.clear ? { clear: tools.clear } : {}), agree: () => Promise.resolve(false), ports },
      run: async (program, [name], still) => { const photo = await load(name!), outcome = await box.run(program, { given: one(name!), photos: new Map([[name!, photo]]), signal }, still, beside?.(), start); return { ...outcome, results: withoutKeptNames(outcome.results) }; },
    },
  };
}
