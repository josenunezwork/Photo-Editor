/**
 * A wish over more photos than one question shows: code measures every photo (askSet/factsTable.ts), one look sorts them, each group gets one line,
 * and that line runs on each of its photos alone (askSet/byGroups.ts, eachPhoto.ts). Every photo is read when its turn comes. All that was measured,
 * asked, made and judged lies in `OUT/.ask/set/`, so the same command goes on where it was. What is sent back is named; it goes to a model by itself
 * only where `--mend` was typed.
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { scaled } from '@/lib/automation/askChain/picture';
import { NoAnswer } from '@/lib/automation/askChain/types';
import type { ForAll } from '@/lib/automation/askDesk/forAll';
import { byGroups, type GroupsEnd } from '@/lib/automation/askSet/byGroups';
import { eachPhoto, type Stands } from '@/lib/automation/askSet/eachPhoto';
import type { TableRow } from '@/lib/automation/askSet/factsTable';
import { ONCE_LIMITS } from '@/lib/automation/askSet/onceForAll';
import { SetError } from '@/lib/automation/askSet/runSet';
import { NOBODY_LOOKED, whyNot } from '@/lib/automation/askSet/words';
import { hashOf } from '@/lib/automation/askRoad/passes';
import { kindOf, lineRecipeOf, lineRecipeText, type LineRecipe, type RecipeNeed, type RecipeRan } from '@/lib/automation/lineRecipe/lineRecipe';
import { recipeOfWish } from '@/lib/automation/lineRecipe/recipeOfWish';
import { chainPage } from '@/lib/automation/program/chainPage';
import { freeName } from '@/lib/automation/programBox/fileNames';
import { RECIPE_ENDING } from '@/lib/automation/programBox/lineRecipeRules';
import type { Front } from '@/lib/automation/programBox/programBox';
import { seenEdge } from '@/lib/automation/programBox/seenUnit';
import type { PhotoGist } from '@/lib/automation/projectGist/facts';
import { countNoun } from '@/lib/shell/copyFormat';

import type { Asker } from './askAskers';
import { MOST_PHOTOS, type Given } from './askFiles';
import { macPorts, type AskBox, type Joined, type KeepWorked, type MacTools, type Told, type Worked } from './askHands';
import { noteMadeBy } from './askMadeBy';
import { HIDDEN, type AskRecord } from './askRecord';
import { keepRows } from './askRows';
import { kitPage } from './askRun';
import { pictureOf } from './askRunRecipe';
import { photosOfSet, readJson, write } from './askSetFiles';
import { Sentence } from './askWords';

/** As large as a photo is seen by whoever looks once more. */
const LARGE = 1000;
/** A line is proposed as a recipe once it came out right on so many. */
const FEWEST_GOOD = 3;

export interface SetJobHere {
  readonly wish: string;
  /** The front that the lines of the groups are written in. */
  readonly front: Front;
  readonly given: Given;
  /** The photos without a row, and the print of every photo. */
  readonly todo: readonly string[];
  readonly prints: ReadonlyMap<string, string>;
  readonly asker: Asker;
  readonly mostUsd: number;
  /** What code or a look sends back goes to a model, one by one and within the price. */
  readonly mendOne: Joined['mendOne'];
  /** Proposes the lines under a name that the person typed; null where they typed none. */
  readonly keep: KeepWorked | null;
  readonly record: AskRecord;
  readonly box: AskBox;
  readonly tools: MacTools;
  readonly signal: AbortSignal;
  readonly told: Told;
  /** The day, as a proposed recipe names it. */
  readonly today: string;
}
/** The photos that a set was begun over, for whoever goes on with it. */
interface Begun { readonly wish: string; /** Without a word 3. */ readonly front?: Front; readonly photos: readonly (readonly [name: string, print: string])[]; readonly plan: string | null }

const sayable = (why: string): string => { const all = why.trim(); return all ? `${all.charAt(0).toUpperCase()}${all.slice(1)}${/[.!?]$/u.test(all) ? '' : '.'}` : ''; };
/** What a kept line calls outside of the box, by its text: what ran before a stop is not run again to find out. */
const NEEDS: readonly (readonly [RecipeNeed, RegExp])[] = [['find', /\bfind\s*\(|\.\s*(?:background|ground)\s*\(/u], ['away', /\.\s*(?:away|erase)\s*\(/u], ['imagine', /\bimagine\s*\(/u]];

/** What code measured of a photo, without what only the table keeps beside it: a recipe takes no field that it does not know. */
const gistIn = ({ isCut: _isCut, print: _print, rim: _rim, ...gist }: TableRow): PhotoGist => gist;

/** Null for none, and for one that is damaged: then the set begins anew. */
const begunIn = (out: string): Begun | null => { const one = readJson<Begun>(join(out, HIDDEN, 'set', 'begun.json')); return one && Array.isArray(one.photos) && one.photos.every((row: unknown) => Array.isArray(row)) ? one : null; };
/** The photos of the set that these belong to and that was begun with this wish, while all of them are as they were; null where a set begins anew. */
function goesOnWith(out: string, { front, wish }: Pick<SetJobHere, 'front' | 'wish'>, todo: readonly string[], prints: ReadonlyMap<string, string>): readonly string[] | null {
  const begun = begunIn(out), names = begun?.photos.map(([name]) => name) ?? [];
  return begun?.wish === wish && (begun.front ?? 3) === front && begun.plan !== null && begun.photos.every(([name, print]) => prints.get(name) === print) && todo.every((name) => names.includes(name)) ? names : null;
}
/** More than one question shows, or the rest of a set that was stopped: then the photos keep the lines of their groups. */
export const isForSet = (out: string, asked: Pick<SetJobHere, 'front' | 'wish'>, todo: readonly string[], prints: ReadonlyMap<string, string>): boolean => todo.length > MOST_PHOTOS || goesOnWith(out, asked, todo, prints) !== null;

/** Each line that came out right on a few is proposed as a recipe; it is kept only on a person's word. */
async function proposeLines({ lines, rows }: GroupsEnd, stateOf: (name: string) => RecipeRan['state'], out: string, today: string, { front, keep, wish }: Pick<SetJobHere, 'front' | 'keep' | 'wish'>, told: Told): Promise<void> {
  const folder = join(out, 'recipes'), worked: Worked[] = [], fewest = keep ? 1 : FEWEST_GOOD, wrote: LineRecipe['wrote'] = { by: 'a small model', door: 'set', on: today, wish };
  for (const [n, { line, name, photos }] of lines.entries()) {
    const needs = line === null ? [] : NEEDS.flatMap(([need, calls]) => (calls.test(line) ? [need] : [])), ran = photos.flatMap((photo): RecipeRan[] => { const gist = rows.get(photo); return gist ? [{ state: stateOf(photo), ran: true, kind: kindOf(gist), needs }] : []; });
    if (line === null || ran.filter(({ state }) => state === 'good').length < fewest) continue;
    if (keep) { try { worked.push({ ...recipeOfWish(line, front), front, of: name, rows: ran, wrote }); } catch (error) { told.say(`The line for ${name} can be no recipe. ${error instanceof Error ? error.message : ''}`.trim()); } continue; }
    const short = `group ${(n + 1).toString()}`;
    let text: string;
    // A line that no recipe may be, such as one that names a file, is left where it is.
    try { text = lineRecipeText(lineRecipeOf({ name: short, front, ...recipeOfWish(line, front), rows: ran, wrote })); } catch { continue; }
    mkdirSync(folder, { recursive: true });
    const file = join(folder, freeName(`${short}${RECIPE_ENDING}`, (one) => existsSync(join(folder, one))));
    writeFileSync(file, text, { flag: 'wx' });
    told.say(`Proposed as a recipe, for ${name}: ${file}. The next photos like these then need no model. It is kept only on your word: npm run ask -- keep <this file> --as <name> --project <folder>`);
    told.row({ is: 'proposed', file, group: name, photos: photos.length });
  }
  if (keep) await keep(worked);
}

export async function runSet({ asker, box, front, given: { folder }, keep, mendOne, mostUsd, prints, record, signal, told, today, todo, tools, wish }: SetJobHere): Promise<void> {
  const hidden = join(record.out, HIDDEN, 'set'), desk = mkdtempSync(join(tmpdir(), 'ask-set-')), before = goesOnWith(record.out, { front, wish }, todo, prints), names = before ?? todo;
  /** The writer of a line reads places off these copies, so each is as large as its front shows a photo. */
  const edge = seenEdge(front), ports = { ...macPorts(tools, front), asks: asker.asks, ask: asker.ask }, { find, gone, judged: rowsOf, keptAs, load, loadOrNone, one, table: rows, hands } = photosOfSet({ folder, hidden, prints, box, tools, signal, wish, ports, start: { front }, cutOut: tools.cutOut });
  const photosOf = names.map((name) => [name, prints.get(name)!] as const), begun = (plan: string | null): void => { write(join(hidden, 'begun.json'), JSON.stringify({ wish, front, photos: photosOf, plan } satisfies Begun)); };
  const { left, make, stands } = eachPhoto(hands);
  /** What was said of a picture, for as long as that very one stands: a line that is told its faults makes another. */
  const verdicts = new Map<Stands | undefined, string>(), verdict = (name: string): string | undefined => verdicts.get(stands.get(name));
  const back = new Map<string, string>(), mended = new Set<string>(), judgedKey = (name: string): Promise<string> => hashOf(`judged${front === 4 ? ' front 4' : ''}`, prints.get(name)!, stands.get(name)!.set.program);
  let usdKept = 0;
  /** The share of what the run has cost so far that no row carries yet, over so many photos. */
  const share = (photos: number): number => (asker.usd() - usdKept) / Math.max(1, photos);
  const keepOne = async (name: string, usd: number, isCutOff = false): Promise<void> => {
    const stood = stands.get(name), why = verdict(name) ?? back.get(name) ?? NOBODY_LOOKED;
    if (stood) noteMadeBy(record, [prints.get(name)!], { program: stood.set.program, note: stood.set.note });
    await keepRows(record, one(name), [name], prints, {
      by: 'wish', usd, isCutOff: isCutOff || (stood !== undefined && verdict(name) === undefined), results: stood ? [pictureOf(name, keptAs(stood.one.made.kept))] : [], doubt: () => sayable(why), none: () => sayable(gone.get(name) ?? left.get(name) ?? back.get(name) ?? whyNot('look')),
      // What nobody could look at, or this Mac did not get done, is tried again by the same command.
      lasts: () => !stood && back.has(name),
    }, desk);
  };
  /** One that was sent back, to a model alone; without a yes to that it is only named. */
  const mend = async (name: string, why: string, set: ForAll): Promise<void> => {
    back.set(name, why);
    noteMadeBy(record, [prints.get(name)!], { program: set.program, note: set.note });
    const usd = asker.usd();
    if (!mendOne || !todo.includes(name) || usd >= mostUsd) return;
    const stood = stands.get(name), row = { is: 'photo', name, print: prints.get(name)!, state: stands.has(name) ? 'check' : 'left', why, by: 'wish', cents: 0, files: [] } as const;
    const { results, state, why: still } = await mendOne({ row, asked: { ...record.asked, program: set.program }, note: set.note, before: stood ? keptAs(stood.one.made.kept) : null, of: names.length, asker, mostUsd: Math.min(ONCE_LIMITS.inGroup.usd, mostUsd - usd), box, files: { given: one(name), photos: new Map([[name, await load(name)]]), signal }, tools });
    if (signal.aborted || state === 'left') return;
    await keepRows(record, one(name), [name], prints, { by: 'mend', results, usd: 0, doubt: () => (state === 'check' ? still || why : ''), none: () => why }, desk);
    mended.add(name);
  };
  try {
    if (!before) begun(null);
    const photos = (await Promise.all(names.map(async (name) => { const row = await rows.whole(name), photo = row && await loadOrNone(name); return photo ? [{ name, small: scaled(photo, edge) }] : []; }))).flat(), smallOf = new Map(photos.map(({ name, small }) => [name, small]));
    signal.throwIfAborted();
    const end = await byGroups({
      words: wish, photos, page: chainPage(kitPage(), front), front, load: loadOrNone, find, row: async (name) => { const known = await rows.whole(name); return known && { row: gistIn(known.row), cover: known.cover }; },
      plan: { get: () => Promise.resolve(before ? begunIn(record.out)!.plan : null), put: (plan) => { begun(plan); return Promise.resolve(); } },
      ask: async (model, { page, pictures, words }) => { try { signal.throwIfAborted(); return (await asker.ask({ for: 'steer', model, page, words, pictures }, signal)).text; } catch (error) { if (signal.aborted || !(error instanceof NoAnswer)) throw error; return null; } },
      ahead: () => undefined, onLooked: () => undefined, onPlanned: () => undefined,
      make: (setOf, some, none, onDone) => make(setOf, some, none, onDone, { endsAtCut: true }),
      result: (name) => { const stood = stands.get(name); return Promise.resolve(stood ? { small: scaled(keptAs(stood.one.made.kept), edge), doubt: stood.doubt } : null); },
      pair: async (name) => { const stood = stands.get(name), photo = stood && await loadOrNone(name); return photo ? [scaled(photo, LARGE), scaled(keptAs(stood.one.made.kept), LARGE)] : null; },
      judged: {
        get: async (name) => { const said = await rowsOf.get(await judgedKey(name)); if (!said?.made) return null; verdicts.set(stands.get(name), said.say); return said.say; },
        put: async (name, why) => { verdicts.set(stands.get(name), why); await rowsOf.put(await judgedKey(name), { ...stands.get(name)!.one, say: why }); },
      },
      mend, leave: (name) => { left.set(name, whyNot('unasked')); back.set(name, whyNot('unasked')); },
    });
    if (!end) { if (asker.trouble()) return; throw new Sentence(smallOf.size ? 'No line came back that does these photos, so nothing was made. Say it in other words, then run it again.' : 'None of these photos could be read.'); }
    // A fault that only all of them together show was found after the last look.
    for (const [name, why] of end.lines.flatMap(({ back: all }) => Object.entries(all))) if (!verdict(name)) { if (verdict(name) === '') verdicts.set(stands.get(name), why); back.set(name, why); }
    const last = todo.filter((name) => !mended.has(name)), usd = share(last.length);
    usdKept = asker.usd();
    for (const name of last) await keepOne(name, usd);
    await proposeLines(end, (name) => { const state = record.rows().find((row) => row.name === name)?.state ?? 'left'; return state === 'accepted' ? 'check' : state; }, record.out, today, { front, keep, wish }, told);
  } catch (error) {
    // What was made is the person's, whatever ended the run. Only what was looked at and is right is done: the same command goes on with the others.
    const made = todo.filter((name) => !mended.has(name) && stands.has(name)), right = made.filter((name) => verdict(name) === '');
    if (made.length) told.say(`Laying ${countNoun(made.length, 'picture')} into the folder.`);
    for (const some of [right, made.filter((name) => !right.includes(name))]) {
      const usd = share(some.length);
      for (const name of some) await keepOne(name, usd, some !== right);
      // The rows that last carry all of it.
      if (some.length) usdKept = asker.usd();
    }
    throw error instanceof SetError && error.code !== 'cancelled' ? new Sentence(error.message) : error;
  } finally { rmSync(desk, { recursive: true, force: true }); }
}
