/**
 * A line said of all its photos together: `photos.same()`, `photos.each(…)` (front 4). What code measures of them goes into the box as one file, for
 * nothing in there measures a whole set. A few photos are done there at once. Of more the box only notes what is to be done, and this command does
 * it photo by photo (askSet/runPlan.ts): a few samples first, one question at a terminal, then the rest. No model is asked.
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { NoAnswer, type Pixels } from '@/lib/automation/askChain/types';
import { neverSaved } from '@/lib/automation/askRoad/neverSaved';
import { samplesOf, tableOf, type TableRow } from '@/lib/automation/askSet/factsTable';
import { runPlan } from '@/lib/automation/askSet/runPlan';
import { cutByMeasure } from '@/lib/automation/lineRecipe/cutByMeasure';
import { planAmong, TABLE_FILE, tableBytes } from '@/lib/automation/programBox/kit/setPlan';
import { withoutKeptNames, type KeptShelfInFolder } from '@/lib/automation/programBox/keptShelf';
import { ProgramBoxError, type BoxStart, type Front, type ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import { signForPerson, signsOf } from '@/lib/automation/programBox/seenWords';
import { countNoun } from '@/lib/shell/copyFormat';

import { batchDigest } from '../../../scripts/catalogue/batchJournal';
import type { Given } from './askFiles';
import { besides, macPorts, type AskBox, type KeptIn, type MacTools, type Terminal, type Told } from './askHands';
import { HIDDEN, type AskRecord } from './askRecord';
import { ASIDE, inWords, keepRows, NOTHING, UNSAVED } from './askRows';
import { pictureOf } from './askRunRecipe';
import { photosOfSet, write, type SetPhotosHere } from './askSetFiles';
import { lend } from './askShelf';
import { whoseIs } from './askWhose';
import { Sentence } from './askWords';

/** By these words `same` has the thing of each photo cut out. The passes take a word only from the line or from the person, and no line holds these (askRoad/passes.ts). */
export const SAME_FINDS = 'the thing';
/** Whether a line says something of all its photos together. */
export const isOfSet = (line: string, front: Front): boolean => front === 4 && /\bphotos\s*\./u.test(line);

/** Throws where photos are missing and the line could then take another one for the one that is meant. Nothing was made by then. */
export async function refuseByPlace(line: string, front: Front, unread: ReadonlyMap<string, string>): Promise<void> {
  const [why] = unread.values();
  // The parser is loaded only where a file is bad.
  if (why === undefined || (await import('./askAlike')).treatsAlike(line)) return;
  throw new Sentence(`${why} Nothing was made: without that file, this line could change another photo than the one you mean. Take the file out of the folder, or write the line so that it does the same to each photo by itself: ${front === 4 ? 'photos.each((one) => one.light(0.3))' : 'for (const one of photos) one.light(0.3).save()'}`);
}

export interface LineSet { readonly given: Given; readonly prints: ReadonlyMap<string, string>; readonly out: string; readonly box: AskBox; readonly tools: MacTools; readonly signal: AbortSignal; readonly start: BoxStart; readonly beside?: () => KeptIn }
const setOf = ({ beside, box, given: { folder }, out, prints, signal, start, tools }: LineSet): SetPhotosHere => photosOfSet({ folder, hidden: join(out, HIDDEN, 'set'), prints, box, tools, signal, wish: SAME_FINDS, cutOut: cutByMeasure, start, ...(beside ? { beside } : {}), ports: { ...macPorts(tools, start.front), asks: 1, ask: () => Promise.reject(new NoAnswer('No model is asked by this command.')) } });
/** What code measures of these photos, as the box reads it. A photo that cannot be read has no row. */
async function measured({ table }: SetPhotosHere, names: readonly string[], front?: Front): Promise<{ readonly rows: readonly TableRow[]; readonly file: KeptIn; readonly print: string }> {
  const rows = (await Promise.all(names.map(async (name) => (await table.whole(name))?.row ?? []))).flat(), bytes = tableBytes(tableOf(rows, front));
  return { rows, print: batchDigest(new TextDecoder().decode(bytes)), file: { names: [TABLE_FILE], read: (name) => (name === TABLE_FILE ? { bytes } : null) } };
}
/** For a line over a few photos, which one box does at once. */
export const tableFor = async (set: LineSet): Promise<KeptIn> => (await measured(setOf(set), set.given.names, set.start.front)).file;

/** Each photo is read when the box asks for it, and held by nobody afterwards. */
class ReadInTurn extends Map<string, Pixels> {
  /** Those that the box asked for. */
  readonly asked = new Set<string>();
  constructor(private readonly folder: Given, private readonly read: (one: Given) => ReadonlyMap<string, Pixels>) { super(); }
  override get(name: string): Pixels | undefined { if (!this.folder.names.includes(name)) return undefined; this.asked.add(name); try { return this.read({ ...this.folder, names: [name] }).get(name); } catch (error) { if (error instanceof Sentence) return undefined; throw error; } }
}

export interface PlanJob extends Omit<LineSet, 'beside' | 'out' | 'start'> {
  readonly line: string; readonly front: Front; readonly todo: readonly string[]; readonly record: AskRecord; readonly told: Told; readonly terminal: Terminal | null;
  readonly readPhotos: (one: Given) => ReadonlyMap<string, Pixels>;
  /** What the line keeps or takes up; null where it does neither. */
  readonly shelf: KeptShelfInFolder | null;
  /** What to do where the line says nothing of the set. */
  readonly noPlan: string;
}
/** Gives the files that are of no single photo. */
export async function runLinePlan({ box, front, given, line, noPlan, prints, readPhotos, record, shelf, signal, terminal, todo, told, tools }: PlanJob): Promise<string[]> {
  const agreed = join(record.out, HIDDEN, 'set', 'agreed'), desk = mkdtempSync(join(tmpdir(), 'ask-plan-')), start: BoxStart = { front, ...(shelf ? { desk: false } : {}) }, lent = shelf && lend(shelf);
  try {
    let table: KeptIn | null = null;
    // A photo's own program reads what is kept and leaves nothing: it may run at any time, and side by side with another.
    const set = setOf({ given, prints, out: record.out, box, tools, signal, start, beside: () => besides(table, shelf?.files(() => undefined)) }), { find, gone, hands, keptAs, savedAs } = set, { file, print, rows } = await measured(set, given.names, front);
    table = file;
    // What cannot be read is no photo of the set: a sheet of them all would end at it.
    const open = given.names.filter((name) => !gone.has(name));
    if (!open.length) throw new Sentence(`None of the photos in ${given.folder} can be read.`);
    await refuseByPlace(line, front, gone);
    // The program makes nothing of so many photos: it says what is to be done with each of them.
    const photos = new ReadInTurn(given, readPhotos), outcome = await box.run(line, { given: { ...given, names: open }, photos, signal }, undefined, besides(file, lent?.files()), start).catch((error: unknown) => {
      if (signal.aborted || !(error instanceof ProgramBoxError)) throw error;
      lent?.takeIn(false);
      throw new Sentence(`The line stopped before anything was made. ${error.detail || error.code}`);
    }), { answer, results } = outcome, words = inWords(line, outcome), { others, plan } = planAmong(withoutKeptNames(results).flatMap((one) => (one.kind === 'move' || one.kind === 'layer' ? [] : [one])), open);
    lent?.takeIn(true);
    if (words) {
      told.say(words); told.row({ is: 'answer', words });
      return await keepRows(record, given, todo, prints, { by: 'line', results: [], doubt: () => '', none: () => ASIDE.words, lasts: () => false }, desk);
    }
    if (!plan && !others.length) throw new Sentence(answer?.did === 'refuse' && answer.say ? answer.say : neverSaved(line, outcome) ? UNSAVED : noPlan);
    mkdirSync(agreed, { recursive: true });
    /** What the plan says against a picture, and what its photo tools and the kit were not sure of. */
    const doubtOf = (kept: string, why: string): string => [why, ...(savedAs(kept)?.doubts ?? []).filter((one) => !why.includes(one))].filter(Boolean).join(' ');
    /** For the rules of a `check` in the line: a result as it was kept, and who finds the thing in it. */
    const forCheck = { result: { keptAs, find } };
    const end = plan && await runPlan(plan, {
      ...hands, ...forCheck, samples: samplesOf(rows),
      // What was made of a photo in this set is not what is made of it in another: its light and its usual are those of the set. The last word stands for what is kept of each.
      print: async (...of) => `${await hands.print(...of)} ${print} ${front.toString()} saved`,
      agreed: { get: (key) => Promise.resolve(existsSync(join(agreed, key))), put: (key) => { write(join(agreed, key), ''); return Promise.resolve(); } },
      // Nothing is sent and nothing is spent, so where nobody sits at a terminal it goes on.
      yes: async (samples) => {
        if (!terminal) return true;
        for (const { kept, name, why } of samples) {
          // The person says yes to what they were told of.
          const all = kept ? doubtOf(kept, why) : why;
          told.say(kept ? `Sample: ${join(record.out, HIDDEN, 'set', 'made', kept)}${all ? `. To look at: ${all}` : ''}` : `Sample: nothing was made of ${name}. ${all}`);
        }
        return /^\s*y(?:es)?\s*$/iu.test(await terminal.ask(`${countNoun(samples.length, 'sample')} of ${given.names.length.toString()} photos ${samples.length === 1 ? 'is' : 'are'} made. Make the others like this? (y/n) `));
      },
    });
    const asSaved = (name: string, kept: string): ProgramBoxResult => { const own = pictureOf(name, keptAs(kept)), how = savedAs(kept); return own.kind === 'picture' && how ? { ...own, name: how.name, quality: how.quality } : own; };
    const signs = whoseIs(signsOf(outcome.printed), new Map<string, string | null>([...others.map(({ name }) => [name, null] as const), ...open.map((name) => [name, name] as const)]), open.length, signForPerson);
    const made = new Map((end?.rows ?? []).map((row) => [row.name, row]));
    for (const name of todo) {
      const row = made.get(name);
      if (!row) continue;
      const { kept } = row;
      await keepRows(record, { ...given, names: [name] }, [name], prints, { by: 'line', results: kept ? [asSaved(name, kept)] : [], doubt: () => (kept ? [doubtOf(kept, row.why), ...signs.of(name)].filter(Boolean).join(' ') : row.why), unnamed: signs.unnamed, none: () => gone.get(name) ?? (row.why || NOTHING), lasts: () => end?.isWhole !== false && !gone.has(name) }, desk);
    }
    // A picture of all of them, like a sheet, was made at once: it is that of every photo in it which the plan does not name.
    return await keepRows(record, { ...given, names: [] }, todo.filter((name) => !made.has(name)), prints, { by: 'line', results: others, read: photos.asked, doubt: (name) => signs.of(name).join(' '), unnamed: signs.unnamed, none: (name) => gone.get(name) ?? NOTHING, lasts: () => !gone.size }, desk);
  } finally { rmSync(desk, { recursive: true, force: true }); }
}
