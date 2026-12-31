/**
 * A wish over more photos than one question shows: code measures every photo (askSet/factsTable.ts), one look sorts them, each group gets one line,
 * and that line runs on each of its photos alone (askSet/byGroups.ts, eachPhoto.ts). Every photo is read when its turn comes. All that was measured,
 * asked, made and judged lies in `OUT/.ask/set/`, so the same command goes on where it was. What is sent back is named; it goes to a model by itself
 * only where `--mend` was typed.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { scaled } from '@/lib/automation/askChain/picture';
import { NoAnswer, type Pixels } from '@/lib/automation/askChain/types';
import type { ForAll } from '@/lib/automation/askDesk/forAll';
import { byGroups, type GroupsEnd } from '@/lib/automation/askSet/byGroups';
import { eachPhoto } from '@/lib/automation/askSet/eachPhoto';
import { factsTable, type TableRow } from '@/lib/automation/askSet/factsTable';
import { ONCE_LIMITS } from '@/lib/automation/askSet/onceForAll';
import { SetError } from '@/lib/automation/askSet/runSet';
import { PhotoGone, type RunOne } from '@/lib/automation/askSet/types';
import { NOBODY_LOOKED, whyNot } from '@/lib/automation/askSet/words';
import { hashOf } from '@/lib/automation/askRoad/passes';
import { kindOf, lineRecipeOf, lineRecipeText, recipeOfLine, type RecipeNeed, type RecipeRan } from '@/lib/automation/lineRecipe/lineRecipe';
import { chainPage } from '@/lib/automation/program/chainPage';
import { freeName } from '@/lib/automation/programBox/fileNames';
import { RECIPE_ENDING } from '@/lib/automation/programBox/lineRecipeRules';
import { seenEdge } from '@/lib/automation/programBox/seenUnit';
import type { PhotoGist } from '@/lib/automation/projectGist/facts';

import { loadHandImage, saveHandImage } from '../../../scripts/hand/io';
import type { Asker } from './askAskers';
import { MOST_PHOTOS, type Given } from './askFiles';
import type { AskBox, Joined, MacTools, Told } from './askHands';
import { HIDDEN, type AskRecord } from './askRecord';
import { keepRows } from './askRows';
import { kitPage, readPhotos } from './askRun';
import { pictureOf } from './askRunRecipe';
import { Sentence } from './askWords';

/** As large as a photo is seen by whoever writes its line, and by whoever looks once more. */
const SMALL = seenEdge(3), LARGE = 1000;
/** Names the finder of this command: a mask of another one is not taken for one of it. */
const CUTTER = 'command line 1';
/** While one waits for a look at its cut, the box takes the next. */
const AT_ONCE = 2;
/** A line is proposed as a recipe once it came out right on so many. */
const FEWEST_GOOD = 3;

export interface SetJobHere {
  readonly wish: string;
  readonly given: Given;
  /** The photos without a row, and the print of every photo. */
  readonly todo: readonly string[];
  readonly prints: ReadonlyMap<string, string>;
  readonly asker: Asker;
  readonly mostUsd: number;
  /** What code or a look sends back goes to a model, one by one and within the price. */
  readonly mendOne: Joined['mendOne'];
  readonly record: AskRecord;
  readonly box: AskBox;
  readonly tools: MacTools;
  readonly signal: AbortSignal;
  readonly told: Told;
  /** The day, as a proposed recipe names it. */
  readonly today: string;
}
/** The photos that a set was begun over, for whoever goes on with it. */
interface Begun { readonly wish: string; readonly photos: readonly (readonly [name: string, print: string])[]; readonly plan: string | null }

const read = (path: string): Uint8Array | null => { try { return readFileSync(path); } catch { return null; } };
const readJson = <T,>(path: string): T | null => { try { return JSON.parse(readFileSync(path, 'utf8')) as T; } catch { return null; } };
/** Whole or not at all: a run that is stopped here leaves what was there. */
function write(path: string, what: Uint8Array | string): void { const part = `${path}.${process.pid.toString()}.new`; writeFileSync(part, what); renameSync(part, path); }
const sayable = (why: string): string => { const all = why.trim(); return all ? `${all.charAt(0).toUpperCase()}${all.slice(1)}${/[.!?]$/u.test(all) ? '' : '.'}` : ''; };
/** What a kept line calls outside of the box, by its text: what ran before a stop is not run again to find out. */
const NEEDS: readonly (readonly [RecipeNeed, RegExp])[] = [['find', /\bfind\s*\(|\.\s*(?:background|ground)\s*\(/u], ['away', /\.\s*(?:away|erase)\s*\(/u], ['imagine', /\bimagine\s*\(/u]];

/** What code measured of a photo, without what only the table keeps beside it: a recipe takes no field that it does not know. */
const gistIn = ({ isCut: _isCut, print: _print, rim: _rim, ...gist }: TableRow): PhotoGist => gist;

const begunIn = (out: string): Begun | null => readJson<Begun>(join(out, HIDDEN, 'set', 'begun.json'));
/** The photos of the set that these belong to and that was begun with this wish, while all of them are as they were; null where a set begins anew. */
function goesOnWith(out: string, wish: string, todo: readonly string[], prints: ReadonlyMap<string, string>): readonly string[] | null {
  const begun = begunIn(out), names = begun?.photos.map(([name]) => name) ?? [];
  return begun?.wish === wish && begun.plan !== null && begun.photos.every(([name, print]) => prints.get(name) === print) && todo.every((name) => names.includes(name)) ? names : null;
}
/** More than one question shows, or the rest of a set that was stopped: then the photos keep the lines of their groups. */
export const isForSet = (out: string, wish: string, todo: readonly string[], prints: ReadonlyMap<string, string>): boolean => todo.length > MOST_PHOTOS || goesOnWith(out, wish, todo, prints) !== null;

/** Each line that came out right on a few is proposed as a recipe; it is kept only on a person's word. */
function proposeLines({ lines, rows }: GroupsEnd, stateOf: (name: string) => RecipeRan['state'], out: string, today: string, wish: string, told: Told): void {
  const folder = join(out, 'recipes');
  for (const [n, { line, name, photos }] of lines.entries()) {
    const needs = line === null ? [] : NEEDS.flatMap(([need, calls]) => (calls.test(line) ? [need] : [])), ran = photos.flatMap((photo): RecipeRan[] => { const gist = rows.get(photo); return gist ? [{ state: stateOf(photo), ran: true, kind: kindOf(gist), needs }] : []; });
    if (line === null || ran.filter(({ state }) => state === 'good').length < FEWEST_GOOD) continue;
    const short = `group ${(n + 1).toString()}`;
    let text: string;
    // A line that no recipe may be, such as one that names a file, is left where it is.
    try { text = lineRecipeText(lineRecipeOf({ name: short, program: recipeOfLine(line), rows: ran, wrote: { by: 'a small model', door: 'set', on: today, wish } })); } catch { continue; }
    mkdirSync(folder, { recursive: true });
    const file = join(folder, freeName(`${short}${RECIPE_ENDING}`, (one) => existsSync(join(folder, one))));
    writeFileSync(file, text, { flag: 'wx' });
    told.say(`Proposed as a recipe, for ${name}: ${file}. The next photos like these then need no model. It is kept only on your word: npm run ask -- keep <this file> --as <name> --project <folder>`);
    told.row({ is: 'proposed', file, group: name, photos: photos.length });
  }
}

export async function runSet({ asker, box, given: { folder }, mendOne, mostUsd, prints, record, signal, told, today, todo, tools, wish }: SetJobHere): Promise<void> {
  const hidden = join(record.out, HIDDEN, 'set'), made = join(hidden, 'made'), table = join(hidden, 'table'), known = join(hidden, 'known'), desk = mkdtempSync(join(tmpdir(), 'ask-set-'));
  for (const one of [made, table, known]) mkdirSync(one, { recursive: true });
  const before = goesOnWith(record.out, wish, todo, prints), names = before ?? todo, photosOf = names.map((name) => [name, prints.get(name)!] as const), begun = (plan: string | null): void => { write(join(hidden, 'begun.json'), JSON.stringify({ wish, photos: photosOf, plan } satisfies Begun)); };
  const one = (name: string): Given => ({ folder, names: [name], left: [] }), gone = new Map<string, string>();
  const load = (name: string): Promise<Pixels> => { try { return Promise.resolve(readPhotos(one(name)).get(name)!); } catch (error) { gone.set(name, error instanceof Sentence ? error.message : 'It cannot be read.'); return Promise.reject(new PhotoGone(name, { cause: error })); } }, loadOrNone = (name: string): Promise<Pixels | null> => load(name).catch(() => null);
  const keptAs = (file: string): Pixels => { const { data, height, width } = loadHandImage(join(made, file)).photo; return { width, height, data: data as Uint8ClampedArray<ArrayBuffer> }; };
  const facts = (key: string): string => join(known, `${key}.json`), rowsOf = { get: (key: string): Promise<RunOne | null> => Promise.resolve(readJson<RunOne>(facts(key))), put: (key: string, what: RunOne): Promise<void> => { write(facts(key), JSON.stringify(what)); return Promise.resolve(); } };
  const print = (name: string): Promise<string> => Promise.resolve(prints.get(name)!), ports = { cutout: tools.cutout, ...(tools.cut ? { cut: tools.cut } : {}), ...(tools.fill ? { fill: tools.fill } : {}), sam: null, asks: asker.asks, ask: asker.ask };
  const find = async (photo: Pixels): Promise<Uint8Array | null> => { try { return await tools.cutout(photo, signal); } catch (error) { if (signal.aborted || !(error instanceof NoAnswer)) throw error; return null; } };
  const rows = factsTable({ print, load: loadOrNone, find, cutter: CUTTER, atOnce: AT_ONCE, kept: { get: (key) => Promise.resolve(read(join(table, key))), put: (key, bytes) => { write(join(table, key), bytes); return Promise.resolve(); } } });
  const { left, make, stands } = eachPhoto({
    wish, lists: '', load, print, record: rowsOf, signal, atOnce: AT_ONCE,
    keep: async (name, hash, { data, height, width }) => { const file = `${name.replace(/\.[^.]*$/u, '')}.${hash}.png`; await saveHandImage(join(made, file), width, height, data); return file; },
    work: { cutOut: tools.cutOut, imagine: tools.imagine, ...(tools.clear ? { clear: tools.clear } : {}), agree: () => Promise.resolve(false), ports },
    run: async (program, [name], still) => { const photo = await load(name!); return box.run(program, { given: one(name!), photos: new Map([[name!, photo]]), signal }, still); },
  });
  const verdicts = new Map<string, string>(), back = new Map<string, string>(), mended = new Set<string>(), judgedKey = (name: string): Promise<string> => hashOf('judged', prints.get(name)!, stands.get(name)!.set.program);
  let usdKept = 0;
  /** The share of what the run has cost so far that no row carries yet, over so many photos. */
  const share = (photos: number): number => (asker.usd() - usdKept) / Math.max(1, photos);
  const keepOne = async (name: string, usd: number): Promise<void> => {
    const stood = stands.get(name), why = verdicts.has(name) ? verdicts.get(name)! : back.get(name) ?? NOBODY_LOOKED;
    await keepRows(record, one(name), [name], prints, {
      by: 'wish', usd, results: stood ? [pictureOf(name, keptAs(stood.one.made.kept))] : [], doubt: () => sayable(why), none: () => sayable(gone.get(name) ?? left.get(name) ?? back.get(name) ?? whyNot('look')),
      // What nobody could look at, or this Mac did not get done, is tried again by the same command.
      lasts: () => !stood && back.has(name),
    }, desk);
    if (stood && !verdicts.has(name)) await record.add(record.rows().find((row) => row.name === name)!, false);
  };
  /** One that was sent back, to a model alone; without a yes to that it is only named. */
  const mend = async (name: string, why: string, set: ForAll): Promise<void> => {
    back.set(name, why);
    const usd = asker.usd();
    if (!mendOne || !todo.includes(name) || usd >= mostUsd) return;
    const row = { is: 'photo', name, print: prints.get(name)!, state: stands.has(name) ? 'check' : 'left', why, by: 'wish', cents: 0, files: [] } as const;
    const { results, state, why: still } = await mendOne({ row, asked: { ...record.asked, program: set.program }, asker, mostUsd: Math.min(ONCE_LIMITS.inGroup.usd, mostUsd - usd), box, files: { given: one(name), photos: new Map([[name, await load(name)]]), signal }, tools });
    if (signal.aborted || state === 'left') return;
    await keepRows(record, one(name), [name], prints, { by: 'mend', results, usd: 0, doubt: () => (state === 'check' ? still || why : ''), none: () => why }, desk);
    mended.add(name);
  };
  try {
    if (!before) begun(null);
    const photos = (await Promise.all(names.map(async (name) => { const row = await rows.whole(name), photo = row && await loadOrNone(name); return photo ? [{ name, small: scaled(photo, SMALL) }] : []; }))).flat(), smallOf = new Map(photos.map(({ name, small }) => [name, small]));
    signal.throwIfAborted();
    const end = await byGroups({
      words: wish, photos, page: chainPage(kitPage()), load: loadOrNone, find, row: async (name) => { const known = await rows.whole(name); return known && { row: gistIn(known.row), cover: known.cover }; },
      plan: { get: () => Promise.resolve(before ? begunIn(record.out)!.plan : null), put: (plan) => { begun(plan); return Promise.resolve(); } },
      ask: async (model, { page, pictures, words }) => { try { signal.throwIfAborted(); return (await asker.ask({ for: 'steer', model, page, words, pictures }, signal)).text; } catch (error) { if (signal.aborted || !(error instanceof NoAnswer)) throw error; return null; } },
      ahead: () => undefined, onLooked: () => undefined, onPlanned: () => undefined,
      make: (setOf, some, none, onDone) => make(setOf, some, none, onDone, { endsAtCut: true }),
      result: (name) => { const stood = stands.get(name); return Promise.resolve(stood ? { small: scaled(keptAs(stood.one.made.kept), SMALL), doubt: stood.doubt } : null); },
      pair: async (name) => { const stood = stands.get(name), photo = stood && await loadOrNone(name); return photo ? [scaled(photo, LARGE), scaled(keptAs(stood.one.made.kept), LARGE)] : null; },
      judged: {
        get: async (name) => { const said = await rowsOf.get(await judgedKey(name)); if (!said?.made) { verdicts.delete(name); return null; } verdicts.set(name, said.say); return said.say; },
        put: async (name, why) => { verdicts.set(name, why); await rowsOf.put(await judgedKey(name), { ...stands.get(name)!.one, say: why }); },
      },
      mend, leave: (name) => { left.set(name, whyNot('unasked')); back.set(name, whyNot('unasked')); },
    });
    if (!end) { if (asker.trouble()) return; throw new Sentence(smallOf.size ? 'No line came back that does these photos, so nothing was made. Say it in other words, then run it again.' : 'None of these photos could be read.'); }
    // A fault that only all of them together show was found after the last look.
    for (const [name, why] of end.lines.flatMap(({ back: all }) => Object.entries(all))) if (!verdicts.get(name)) { if (verdicts.has(name)) verdicts.set(name, why); back.set(name, why); }
    const last = todo.filter((name) => !mended.has(name)), usd = share(last.length);
    usdKept = asker.usd();
    for (const name of last) await keepOne(name, usd);
    proposeLines(end, (name) => record.rows().find((row) => row.name === name)?.state ?? 'left', record.out, today, wish, told);
  } catch (error) {
    // What was looked at and is right has its row, whatever ended the run.
    const right = todo.filter((name) => !mended.has(name) && stands.has(name) && verdicts.get(name) === ''), usd = share(right.length);
    for (const name of right) await keepOne(name, usd);
    throw error instanceof SetError && error.code !== 'cancelled' ? new Sentence(error.message) : error;
  } finally { rmSync(desk, { recursive: true, force: true }); }
}
