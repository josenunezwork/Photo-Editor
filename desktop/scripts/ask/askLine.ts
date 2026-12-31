/**
 * `line`: a program that somebody outside wrote, run as it is. The box is the app's, the photo tools are those of this Mac, and what stands in the one
 * photo is numbered as `look` showed it. No model is asked and nothing is paid: a step that needs one refuses. Code alone holds what came out against the photos.
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { NoAnswer, type Pixels } from '@/lib/automation/askChain/types';
import { isEmptied } from '@/lib/automation/askRoad/emptied';
import { foundFirst } from '@/lib/automation/askRoad/foundFirst';
import { isStepOf, isUntouched } from '@/lib/automation/askRoad/neverOut';
import { newMemory, runInPasses, type Step } from '@/lib/automation/askRoad/passes';
import { cutByMeasure } from '@/lib/automation/lineRecipe/cutByMeasure';
import { lineRecipeOf, lineRecipeText, recipeProgram, type LineRecipe } from '@/lib/automation/lineRecipe/lineRecipe';
import { RECIPE_RUN_SAYS } from '@/lib/automation/lineRecipe/runLineRecipe';
import { happenedIn } from '@/lib/automation/program/programTask';
import { freeName } from '@/lib/automation/programBox/fileNames';
import { FRONT } from '@/lib/automation/programBox/kit/lineFront';
import { knobsOf, RECIPE_ENDING, recipeFunction, type Knob } from '@/lib/automation/programBox/lineRecipeRules';
import { sourcesOf } from '@/lib/automation/programBox/manyNames';
import { ProgramBoxError, type ProgramBoxOutcome, type ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import { signForPerson, signsOf } from '@/lib/automation/programBox/seenWords';

import { shellQuote } from '../../../scripts/catalogue/storage';
import { MOST_PHOTOS, openOut, photosIn, type Given } from './askFiles';
import type { AskBox, BoxJob, Counts, Hands, MacTools } from './askHands';
import { isOfSet, runLinePlan } from './askPlan';
import { orSentence } from './askRecipes';
import { HIDDEN, openRecord, printOf } from './askRecord';
import { keepRows, tellRows, type Came } from './askRows';
import { readPhotos } from './askRun';
import { likeText, runOverPhotos } from './askRunRecipe';
import { shelfIn, usesShelf, withShelf } from './askShelf';
import { Sentence, type Asked } from './askWords';

const TOO_MANY = 'A line runs on these at once. For a whole folder write it as one function of the photo and its knobs, which runs on each photo by itself: npm run ask -- line "(photo, knobs) => photo.light(knobs.by)" --set by=0.3 --in <folder> --out <new folder>';
const nobody = (): Promise<never> => Promise.reject(new NoAnswer('No model is asked by this command.'));
const MAC_FULL: readonly string[] = ['crashed', 'unavailable', 'busy', 'reply'];

/** One program over these photos with no model. What it made is judged by code alone: what never goes out, and what a tool or the kit was not sure of. */
export async function madeAlone(program: string, files: BoxJob, box: AskBox, tools: MacTools, shelf: ReturnType<typeof shelfIn> | null = null): Promise<Omit<Came, 'by'>> {
  const { given: { names }, photos, signal } = files, photo = (name: string): Promise<Pixels | null> => Promise.resolve(photos.get(name) ?? null), memory = newMemory(), used = new Set<Step>();
  const first = await foundFirst({ files: names, photo, standsOut: tools.cutout, signal });
  let outcome: ProgramBoxOutcome;
  try {
    outcome = await runInPasses(program, {
      // With nobody to look at a cut, the cutter's own measure decides (lineRecipe/cutByMeasure.ts): the tool of a wish would refuse them all.
      wish: '', photo, memory, signal, cutOut: cutByMeasure, imagine: tools.imagine, ...(tools.clear ? { clear: tools.clear } : {}), agree: () => Promise.resolve(false),
      ports: { cutout: tools.cutout, ...(tools.cut ? { cut: tools.cut } : {}), ...(tools.fill ? { fill: tools.fill } : {}), sam: null, asks: 1, ask: nobody },
      run: (text, still) => { const tooled: typeof still = { ...still, answer: async (...asked) => { const given = await still.answer(...asked), step = typeof given.header.step === 'string' ? memory.steps.get(given.header.step) : undefined; if (step) used.add(step); return given; } }; return shelf ? withShelf(shelf, first?.kept, (kept) => box.run(text, files, tooled, kept)) : box.run(text, files, tooled, first?.kept); },
    });
  } catch (error) {
    if (signal.aborted || !(error instanceof ProgramBoxError) || error.code === 'cancelled') throw error;
    if (MAC_FULL.includes(error.code)) throw new Sentence('This Mac had no room to do the work. Close other apps, then run it again.');
    const why = happenedIn(error, error.printed);
    return { results: [], doubt: () => '', none: () => why };
  }
  const { answer, printed, results } = outcome, given = [...photos.values()], from = sourcesOf(results, names, { anyKind: true }), held = new Set<ProgramBoxResult>(), never = new Map<string | null, string>();
  if (answer?.did !== 'done') { const why = answer?.say || 'It ended without saying that it is done, so nothing it made counts.'; return { results: [], doubt: () => '', none: () => why }; }
  for (const one of results) {
    if (one.kind !== 'picture' || one.packed) continue;
    const now: Pixels = { width: one.width, height: one.height, data: new Uint8ClampedArray(one.bytes.buffer as ArrayBuffer, one.bytes.byteOffset, one.bytes.byteLength) };
    const why = isEmptied('', now, given) ? 'Nothing but an empty ground was left in its picture, so that was not saved.' : isUntouched(now, given) ? 'Its picture came out as the photo was: nothing a person sees was changed, so nothing was saved.' : null;
    if (why) { held.add(one); never.set(from(one.name), why); }
  }
  const signs = signsOf(printed).map(signForPerson), isOf = (sign: string, name: string): boolean => sign.includes(name) || names.length === 1 || !names.some((other) => sign.includes(other));
  return {
    results: results.filter((one) => !held.has(one)),
    doubt: (name, made) => [...new Set([...[...used].flatMap((step) => (step.doubt && isStepOf(step, name) ? [step.doubt] : [])), ...signs.filter((sign) => isOf(sign, name) || made.some((file) => sign.includes(file)))])].join(' '),
    none: (name) => never.get(name) ?? 'Nothing was made of it.',
    // A photo that was left for want of the cutter is tried again once the cutter is there.
    lasts: () => !tools.lacksCutter(),
  };
}

/** A knob as somebody typed its default: a number and a yes or no are read as such, all else is words, a color, a size or a file's name. */
const typedKnob = (text: string): Knob => (text.trim() !== '' && Number.isFinite(Number(text)) ? Number(text) : /^(?:yes|true)$/iu.test(text) ? true : /^(?:no|false)$/iu.test(text) ? false : text);
/** The text of a recipe where the line is one, by its form: a function of the photo and its knobs. Null for a program as a writer answers a wish with. */
const functionIn = (line: string): string | null => { try { return recipeFunction(line); } catch { return null; } };

/**
 * A line that is one function of the photo and its knobs runs as a recipe would: on each photo by itself, with what the photo brings in `own`. Where
 * it came out right, it is proposed as a recipe in the output folder; it is kept only on a person's word (`keep`).
 */
async function lineAsRecipe(text: string, { given: path, out: to, sets }: Extract<Asked, { is: 'line' }>, hands: Hands): Promise<Counts> {
  const { here, signal, told } = hands, program = orSentence(() => recipeProgram(text)), knobs = orSentence(() => knobsOf(Object.fromEntries(sets.map(([knob, value]) => [knob, typedKnob(value)])))), wrote = { by: 'a line from outside', door: 'line', on: hands.today(), wish: '' };
  const given = photosIn(resolve(here, path), Infinity), { folder, names } = given, out = openOut(resolve(here, to), given), draft: LineRecipe = { is: 'creative-gates-recipe', version: 1, name: 'proposed', front: FRONT.version, takes: 'photo', program, knobs, needs: [], wrote, on: [], did: { ran: 0, good: 0, check: 0, left: 0, failedOn: [] } };
  const record = await openRecord(out, folder, names, { word: 'line', what: text, knobs, front: FRONT.version }, 'code');
  try {
    told.say(RECIPE_RUN_SAYS);
    const prints = new Map(names.map((name) => [name, printOf(join(folder, name))])), todo: string[] = [];
    for (const name of names) if (!await record.made(name, prints.get(name)!)) todo.push(name);
    if (!todo.length) told.say('This very line ran on these photos before, and what it made is still there: nothing is made twice.');
    else {
      const tools = hands.macTools(join(out, HIDDEN, 'cuts'));
      try {
        const box = await hands.openBox();
        try {
          const ran = await runOverPhotos({ recipe: draft, knobs, isProof: true, by: 'line' }, given, todo, prints, record, box, tools, signal);
          if (signal.aborted) throw new Sentence(`Stopped. ${record.rows().length.toString()} of ${names.length.toString()} are made. The same command goes on, and nothing is made twice.`);
          if (likeText(ran)) told.say(likeText(ran));
          if (ran.some((row) => row.ran && row.state === 'good')) {
            const proposed = orSentence(() => lineRecipeOf({ name: draft.name, program, knobs, rows: ran, wrote })), file = join('recipes', freeName(`${draft.name}${RECIPE_ENDING}`, (name) => existsSync(join(out, 'recipes', name))));
            mkdirSync(join(out, 'recipes'), { recursive: true });
            writeFileSync(join(out, file), lineRecipeText(proposed), { flag: 'wx' });
            told.say(`Proposed as a recipe: ${join(out, file)}. It is kept only on your word: npm run ask -- keep ${shellQuote(join(to, file))} --as <name> --project <folder>`);
            told.row({ is: 'proposed', file: join(out, file), knobs });
          } else told.say('It came out right on no photo, so it is not proposed as a recipe.');
        } finally { box.close(); }
      } finally { tools.close(); }
    }
    for (const { files, name } of record.rows()) if (todo.includes(name)) for (const file of files) told.say(`Saved: ${join(out, file)}`);
    return tellRows(record.rows(), told, 'line', shellQuote(to), { looked: 'code' });
  } finally { await record.close(); }
}

export async function askLine(asked: Extract<Asked, { is: 'line' }>, hands: Hands): Promise<Counts> {
  const { given: path, line, out: to, sets } = asked, text = functionIn(line);
  if (text !== null) return lineAsRecipe(text, asked, hands);
  if (sets.length) throw new Sentence('--set gives the knobs of a recipe what they are when nothing else is said, and this line is none: a recipe is one function of the photo and its knobs, like (photo, knobs) => photo.light(knobs.by).');
  const { here, signal, told } = hands, given: Given = photosIn(resolve(here, path), hands.joined.photosAreSet && isOfSet(line) ? Infinity : MOST_PHOTOS, TOO_MANY), out = openOut(resolve(here, to), given);
  const record = await openRecord(out, given.folder, given.names, { word: 'line', what: line, knobs: {}, front: FRONT.version }, 'code');
  try {
    told.say(RECIPE_RUN_SAYS);
    const prints = new Map(given.names.map((name) => [name, printOf(join(given.folder, name))])), todo: string[] = [];
    for (const name of given.names) if (!await record.made(name, prints.get(name)!)) todo.push(name);
    let besides: string[] = [], lacksCutter = false;
    if (!todo.length) told.say('This very line ran on these photos before, and what it made is still there: nothing is made twice.');
    else {
      const desk = mkdtempSync(join(tmpdir(), 'ask-line-')), tools = hands.macTools(join(out, HIDDEN, 'cuts'));
      try {
        const box = await hands.openBox();
        try { if (given.names.length > MOST_PHOTOS) await runLinePlan({ line, given, todo, prints, record, box, tools, signal, told, terminal: hands.terminal, noPlan: TOO_MANY }); else besides = await keepRows(record, given, todo, prints, { ...await madeAlone(line, { given, photos: readPhotos(given), signal }, box, tools, hands.joined.linesKeep && usesShelf(line) ? shelfIn(out, prints) : null), by: 'line' }, desk); } finally { box.close(); }
      } finally { lacksCutter = tools.lacksCutter(); tools.close(); rmSync(desk, { recursive: true, force: true }); }
    }
    for (const { files, name } of record.rows()) if (todo.includes(name)) for (const file of files) told.say(`Saved: ${join(out, file)}`);
    if (besides.length) told.say(`Made besides, of no single photo: ${besides.join(', ')}.`);
    if (lacksCutter) told.say('The model that cuts things out is not on this Mac, so nothing could be cut out by it.');
    return tellRows(record.rows(), told, 'line', shellQuote(to), { looked: 'code', ...(besides.length ? { besides } : {}) });
  } finally { await record.close(); }
}
