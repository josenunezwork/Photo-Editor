/**
 * The photos of a set as this command holds them: each read when its turn comes, measured once, and made alone in the box. What was measured, made
 * and judged lies as files under `hidden`, by the prints of the photos, so that a set goes on where it was.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { NoAnswer, type Pixels } from '@/lib/automation/askChain/types';
import type { CutOut, Thing, Tooled, ToolPorts } from '@/lib/automation/askRoad/contract';
import type { EachHands } from '@/lib/automation/askSet/eachPhoto';
import { factsTable, type FactsTable } from '@/lib/automation/askSet/factsTable';
import { PhotoGone, type RunOne, type SetRecord } from '@/lib/automation/askSet/types';
import { withoutKeptNames } from '@/lib/automation/programBox/keptShelf';
import type { BoxStart } from '@/lib/automation/programBox/programBox';
import { signForPerson, signsOf } from '@/lib/automation/programBox/seenWords';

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
/** How the program of a photo wanted its picture saved: the name says the format, and the quality how heavy the file may be. `doubt`: what a photo tool or the kit was not sure of in it, '' for nothing. */
export interface SavedAs { readonly name: string; readonly quality: number | null; readonly doubt: string }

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
  /** What its program said of the file, and what is to be looked at in it; null where nothing is known of that. */
  readonly savedAs: (file: string) => SavedAs | null;
  /** What was made of a photo by a program, and what was said of it; null where its picture is gone. */
  readonly judged: SetRecord;
  readonly hands: EachHands;
}
export function photosOfSet({ beside, box, cutOut, folder, hidden, ports, prints, signal, start = { front: 3 }, tools, wish }: SetPhotos): SetPhotosHere {
  const made = join(hidden, 'made'), table = join(hidden, 'table'), known = join(hidden, 'known'), gone = new Map<string, string>(), said = new Map<string, SavedAs>(), one = (name: string): Given => ({ folder, names: [name], left: [] });
  for (const each of [made, table, known]) mkdirSync(each, { recursive: true });
  const load = (name: string): Promise<Pixels> => { try { return Promise.resolve(readPhotos(one(name)).get(name)!); } catch (error) { gone.set(name, error instanceof Sentence ? error.message : 'It cannot be read.'); return Promise.reject(new PhotoGone(name, { cause: error })); } }, loadOrNone = (name: string): Promise<Pixels | null> => load(name).catch(() => null);
  const find = async (photo: Pixels): Promise<Uint8Array | null> => { try { return await tools.cutout(photo, signal); } catch (error) { if (signal.aborted || !(error instanceof NoAnswer)) throw error; return null; } }, print = (name: string): Promise<string> => Promise.resolve(prints.get(name)!), /** The same words count places otherwise in another front, so what was made in one is not found for the other. */ printIn = async (name: string): Promise<string> => `${await print(name)}${start.front === 4 ? ' front 4' : ''}`;
  /** What a photo tool doubts, by the pixels that it made: they are what the box is handed, so only what a program truly took counts. */
  const doubtOf = new WeakMap<ArrayBufferLike, string>(), heard = <Asked extends readonly unknown[], Made extends Pixels | Thing>(tool: (...asked: Asked) => Promise<Tooled<Made>>) => async (...asked: Asked): Promise<Tooled<Made>> => { const did = await tool(...asked), own: Pixels | Thing | null = did.ok ? did.made : null; if (own && did.ok && did.doubt) doubtOf.set(('pixels' in own ? own.pixels : own).data.buffer, did.doubt); return did; };
  const judged: SetRecord = { get: (key) => { const before = readJson<RunOne>(join(known, `${key}.json`)); return Promise.resolve(before?.made && !existsSync(join(made, before.made.kept)) ? null : before); }, put: (key, what) => { write(join(known, `${key}.json`), JSON.stringify(what)); return Promise.resolve(); } };
  return {
    one, load, loadOrNone, gone, find, judged,
    keptAs: (file) => { const { data, height, width } = loadHandImage(join(made, file)).photo; return { width, height, data: data as Uint8ClampedArray<ArrayBuffer> }; },
    savedAs: (file) => readJson<SavedAs>(join(made, `${file}.json`)),
    table: factsTable({ print, load: loadOrNone, find, cutter: CUTTER, atOnce: AT_ONCE, kept: { get: (key) => { try { return Promise.resolve(new Uint8Array(readFileSync(join(table, key)))); } catch { return Promise.resolve(null); } }, put: (key, bytes) => { write(join(table, key), bytes); return Promise.resolve(); } } }),
    hands: {
      wish, lists: '', load, print: printIn, record: judged, signal, atOnce: AT_ONCE,
      keep: async (name, hash, { data, height, width }) => { const file = `${name.replace(/\.[^.]*$/u, '')}.${hash}.png`; write(join(made, `${file}.json`), JSON.stringify(said.get(name) ?? null)); await saveHandImage(join(made, file), width, height, data); return file; },
      work: { cutOut: heard(cutOut), imagine: tools.imagine, ...(tools.clear ? { clear: heard(tools.clear) } : {}), agree: () => Promise.resolve(false), ports },
      run: async (program, [name], still) => {
        const photo = await load(name!), doubts = new Set<string>(), tooled: typeof still = { ...still, answer: async (...asked) => { const given = await still.answer(...asked), why = given.data && doubtOf.get(given.data.buffer); if (why) doubts.add(why); return given; } };
        const outcome = await box.run(program, { given: one(name!), photos: new Map([[name!, photo]]), signal }, tooled, beside?.(), start), results = withoutKeptNames(outcome.results);
        for (const own of results) if (own.kind === 'picture') said.set(name!, { name: own.name, quality: own.quality, doubt: [...doubts, ...new Set(signsOf(outcome.printed).map(signForPerson))].join(' ') });
        return { ...outcome, results };
      },
    },
  };
}
