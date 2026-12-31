/**
 * `run NAME`: a kept recipe on every photo of a folder, each by itself (lineRecipe/runLineRecipe.ts). Nobody is asked and nothing is paid, ever: a
 * recipe that needs a paid tool is refused before anything runs. Each photo is read when its turn comes and gets its row at once, so a run that was
 * stopped goes on where it was. The cutter's own measure decides what is cut out well, and nobody but code looks at what comes out.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import type { Pixels } from '@/lib/automation/askChain/types';
import { plainlyNot } from '@/lib/automation/askRoad/plainlyNot';
import { kindOf, type LineRecipe } from '@/lib/automation/lineRecipe/lineRecipe';
import { countOnShelf } from '@/lib/automation/lineRecipe/recipeShelf';
import { amongRun, measurePhoto, RECIPE_RUN_SAYS, runLineRecipe, usualOf, whyNotAlone, whyUnlike, type RecipeHands, type RecipeRow } from '@/lib/automation/lineRecipe/runLineRecipe';
import { knobsFromText, type Knobs } from '@/lib/automation/programBox/lineRecipeRules';
import type { Front, ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import { parseImageDisplayDimensionsFromPrefix } from '@/lib/image/fastHeaderProbe';
import { countNoun } from '@/lib/shell/copyFormat';

import { shellQuote } from '../../../scripts/catalogue/storage';
import { openOut, photosIn, type Given } from './askFiles';
import { macPorts, type AskBox, type Counts, type Hands, type MacTools } from './askHands';
import { noteMadeBy } from './askMadeBy';
import { HIDDEN, openRecord, printOf, type AskRecord } from './askRecord';
import { knobsText, orSentence, projectOf, recipeNamed, shelfIn } from './askRecipes';
import { keepRows, tellRows } from './askRows';
import { readPhotos } from './askRun';
import { Sentence, type Asked } from './askWords';

/** A kept recipe names its front as a number; one that this app has not is refused where the recipe is read. */
const frontOf = ({ front }: { readonly front: number }): Front => (front === 4 ? 4 : 3);
const PICTURE = /\.(?:png|jpe?g|webp|tiff?)$/iu, NOTHING: Pixels = { width: 1, height: 1, data: new Uint8ClampedArray(4) };
/** What a recipe made of a photo, as a file named after the photo: a picture with clear places is a PNG, whatever the photo was. */
export function pictureOf(name: string, { data, height, width }: Pixels): ProgramBoxResult {
  let isClear = false;
  for (let at = 3; at < data.length && !isClear; at += 4) isClear = data[at]! < 255;
  return { kind: 'picture', name: isClear ? name.replace(PICTURE, '.png') : name, width, height, quality: null, bytes: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
}

/** As it is seen, by the head of the file alone; null where that does not tell it. */
const sizeOf = (path: string): { readonly width: number; readonly height: number } | null => { try { return parseImageDisplayDimensionsFromPrefix(new Uint8Array(readFileSync(path))); } catch { return null; } };

export interface Over { readonly recipe: LineRecipe; /** In place of its defaults. */ readonly knobs: Knobs; /** It is tried for the first time: each photo counts as one it was made on. */ readonly isProof?: boolean; readonly by: 'recipe' | 'line' }
/**
 * A recipe over these photos, each alone in the box with the photo tools of this Mac, into the record. `todo`: the photos without a row. It gives what
 * each of them came to, without its pixels; a run that was stopped gives what it had.
 */
export async function runOverPhotos({ by, isProof = false, knobs, recipe }: Over, { folder, names }: Given, todo: readonly string[], prints: ReadonlyMap<string, string>, record: AskRecord, box: AskBox, tools: MacTools, signal: AbortSignal): Promise<RecipeRow[]> {
  const desk = mkdtempSync(join(tmpdir(), 'ask-run-')), ran: RecipeRow[] = [];
  // Held against the wish that it was made for; another knob is another wish, which nobody wrote down.
  const wish = Object.entries(recipe.knobs).every(([knob, usual]) => (knobs[knob] ?? usual) === usual) ? recipe.wrote.wish : '';
  const asWished = (row: RecipeRow): RecipeRow => {
    const not = row.picture ? plainlyNot({ wish, files: [row.name], sizeOf: () => null, program: recipe.program, outcome: { results: [pictureOf(row.name, row.picture)], answer: { did: 'done', say: '', value: null }, printed: '' } }).flatMap(({ doubts }) => (doubts ?? []).map(({ why }) => why)) : [];
    return not.length ? { ...row, state: 'check', why: [row.why, ...not].filter(Boolean).join(' ') } : row;
  };
  // Of all photos of the folder, also those that have their row: what is made later comes out in the same size.
  const usual = usualOf(names.flatMap((name) => sizeOf(join(folder, name)) ?? []));
  try {
    for (const name of todo) {
      if (signal.aborted) break;
      const one: Given = { folder, names: [name], left: [] };
      let photos: ReturnType<typeof readPhotos>;
      try { photos = readPhotos(one); } catch (error) { await record.add({ is: 'photo', name, print: prints.get(name)!, state: 'left', why: error instanceof Sentence ? error.message : 'It cannot be read.', by, cents: 0, files: [] }); continue; }
      const pixels = photos.get(name)!, hands: RecipeHands = {
        ports: macPorts(tools, frontOf(recipe)), ...(tools.clear ? { clear: tools.clear } : {}), signal, counted: 'recipe 3', ...(usual ? { usual } : {}),
        run: (program, _name, still, start) => box.run(program, { given: one, photos, signal }, still, undefined, { front: frontOf(start), isRecipe: start.isRecipe, ...(start.usual ? { usual: start.usual } : {}) }),
      };
      const made = async (): Promise<RecipeRow> => { const measured = await measurePhoto({ name, pixels }, hands); return asWished(await runLineRecipe(isProof ? { ...recipe, on: [kindOf(measured.gist)] } : recipe, { name, pixels, measured }, hands, knobs)); };
      // What came after the stop is not kept: the same command makes it again.
      const row = await made().catch((error: unknown) => { if (signal.aborted) return null; throw error; });
      if (!row || signal.aborted) break;
      await keepRows(record, one, [name], prints, { by, results: row.picture ? [pictureOf(name, row.picture)] : [], doubt: () => (row.state === 'check' ? row.why || 'Something stands out in it.' : ''), none: () => row.why || 'Nothing was made of it.', marks: row.held?.faults.flatMap(({ at, why }) => (at ? [{ at, why }] : [])) ?? [], lasts: () => !row.isMac }, desk);
      ran.push({ ...row, picture: row.picture && NOTHING });
    }
    // What only all results together show: a ground that is not the one of the others, no shadow where they have one.
    for (const late of amongRun(ran)) {
      const before = ran.find((row) => row.name === late.name)!, kept = record.rows().find((row) => row.name === late.name);
      if (late.state !== before.state && kept) { await record.add({ ...kept, state: 'check', why: late.why }); ran[ran.indexOf(before)] = late; }
    }
    return ran;
  } finally { rmSync(desk, { recursive: true, force: true }); }
}
/** The photos of a folder that a recipe would leave, as code measures them now: nothing is cut out, made or kept. */
async function unlikeIn({ folder, names }: Given, recipe: LineRecipe, { macTools, signal }: Hands): Promise<{ readonly name: string; readonly why: string }[]> {
  const desk = mkdtempSync(join(tmpdir(), 'ask-dry-')), tools = macTools(desk), out: { name: string; why: string }[] = [];
  try {
    for (const name of names) {
      if (signal.aborted) break;
      let why: string | null;
      try { why = whyUnlike((await measurePhoto({ name, pixels: readPhotos({ folder, names: [name], left: [] }).get(name)! }, { ports: tools, signal })).gist, recipe); } catch (error) { if (signal.aborted) break; if (!(error instanceof Sentence)) throw error; why = error.message; }
      if (why) out.push({ name, why });
    }
    return out;
  } finally { tools.close(); rmSync(desk, { recursive: true, force: true }); }
}
/** How many of them were like what the recipe was made on: the others did not run. */
export const likeText = (ran: readonly RecipeRow[]): string => { const unlike = ran.filter((row) => !row.ran).length; return unlike ? `${countNoun(ran.length, 'photo')}: ${(ran.length - unlike).toString()} ${ran.length - unlike === 1 ? 'is' : 'are'} like what it was made on; ${unlike.toString()} ${unlike === 1 ? 'is' : 'are'} not, and ${unlike === 1 ? 'is' : 'are'} left.` : ''; };

export async function askRunRecipe(asked: Extract<Asked, { is: 'run' }>, hands: Hands): Promise<Counts> {
  const { here, signal, told } = hands, project = projectOf(here, asked.project, asked.given), recipe = await recipeNamed(project, asked.name), knobs = orSentence(() => knobsFromText(recipe.knobs, Object.fromEntries(asked.sets))), paid = whyNotAlone(recipe);
  if (paid) throw new Sentence(paid);
  if (asked.front !== null && asked.front !== recipe.front) throw new Sentence(`${recipe.name} is written in front ${recipe.front.toString()} of the lines, and a recipe runs in its own front alone. Run it without --front.`);
  const given = photosIn(resolve(here, asked.given), Infinity), { folder, names } = given;
  told.say(RECIPE_RUN_SAYS);
  if (asked.dryRun) {
    const unlike = await unlikeIn(given, recipe, hands), runs = names.length - unlike.length;
    for (const { name, why } of unlike) { told.say(`Would be left: ${name}. ${why}`); told.row({ is: 'unlike', name, why }); }
    if (signal.aborted) throw new Sentence('Stopped. Nothing was written.');
    told.say(`${runs === names.length ? '' : `${runs.toString()} of `}${countNoun(names.length, 'photo')} would go through ${recipe.name}${Object.keys(knobs).length ? ` with ${knobsText(knobs)}` : ''}, each by itself. Nothing was written.`);
    told.row({ is: 'sum', word: 'run', recipe: recipe.name, knobs, photos: names.length, unlike: unlike.map(({ name }) => name), isDryRun: true });
    return { good: 0, check: 0, left: 0 };
  }
  const out = openOut(resolve(here, asked.out), given), record = await openRecord(out, folder, names, { word: 'run', what: recipe.name, program: recipe.program, knobs, front: recipe.front }, 'code');
  try {
    const prints = new Map(names.map((name) => [name, printOf(join(folder, name))])), todo: string[] = [];
    for (const name of names) if (!await record.made(name, prints.get(name)!)) todo.push(name);
    if (!todo.length) told.say('This very recipe ran on these photos before, and what it made is still there: nothing is made twice.');
    else {
      const tools = hands.macTools(join(out, HIDDEN, 'cuts'));
      noteMadeBy(record, [''], { program: recipe.program, note: recipe.wrote.wish });
      try {
        const box = await hands.openBox();
        try {
          const ran = await runOverPhotos({ recipe, knobs, by: 'recipe' }, given, todo, prints, record, box, tools, signal);
          // Counted on the kept recipe: the one way in which it changes.
          if (ran.length) await countOnShelf(shelfIn(project), recipe.name, ran);
          if (likeText(ran)) told.say(likeText(ran));
        } finally { box.close(); }
      } finally { tools.close(); }
    }
    const rows = record.rows();
    if (signal.aborted) throw new Sentence(`Stopped. ${rows.length.toString()} of ${names.length.toString()} are made. The same command goes on, and nothing is made twice.`);
    return tellRows(rows, told, 'run', shellQuote(asked.out), { looked: 'code', recipe: recipe.name, knobs });
  } finally { await record.close(); }
}
