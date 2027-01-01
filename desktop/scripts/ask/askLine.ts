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
import { neverSaved } from '@/lib/automation/askRoad/neverSaved';
import { newMemory, runInPasses, type Step } from '@/lib/automation/askRoad/passes';
import { cutByMeasure } from '@/lib/automation/lineRecipe/cutByMeasure';
import { lineRecipeOf, lineRecipeText, recipeProgram, type LineRecipe } from '@/lib/automation/lineRecipe/lineRecipe';
import { RECIPE_RUN_SAYS } from '@/lib/automation/lineRecipe/runLineRecipe';
import { happenedIn } from '@/lib/automation/program/programTask';
import { freeName } from '@/lib/automation/programBox/fileNames';
import { isKeptName } from '@/lib/automation/programBox/keptNames';
import { withoutKeptNames, type KeptShelfInFolder } from '@/lib/automation/programBox/keptShelf';
import { knobsOf, RECIPE_ENDING, RECIPE_KEPT, recipeFunction, type Knob } from '@/lib/automation/programBox/lineRecipeRules';
import { sourcesOf } from '@/lib/automation/programBox/manyNames';
import { ProgramBoxError, type BoxStart, type Front, type ProgramBoxOutcome, type ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import { signForPerson, signsOf } from '@/lib/automation/programBox/seenWords';

import { shellQuote } from '../../../scripts/catalogue/storage';
import { MOST_PHOTOS, openOut, photosIn, tellPassed, type Given } from './askFiles';
import { besides, macPorts, type AskBox, type BoxJob, type Counts, type Hands, type KeptIn, type MacTools } from './askHands';
import { isOfSet, refuseByPlace, runLinePlan, SAME_FINDS, tableFor } from './askPlan';
import { orSentence } from './askRecipes';
import { HIDDEN, openRecord, printsOf } from './askRecord';
import { ASIDE, inWords, keepRows, NOTHING, tellRows, UNSAVED, type Came } from './askRows';
import { readPhotos, readWhatCan } from './askRun';
import { likeText, runOverPhotos } from './askRunRecipe';
import { lend, shelfAfter, shelfIn, usesShelf } from './askShelf';
import { Sentence, type Asked } from './askWords';

const TOO_MANY = 'A line runs on these at once. For a whole folder write it as one function of the photo and its knobs, which runs on each photo by itself: npm run ask -- line "(photo, knobs) => photo.light(knobs.by)" --set by=0.3 --in <folder> --out <new folder>';
const nobody = (): Promise<never> => Promise.reject(new NoAnswer('No model is asked by this command.'));
const MAC_FULL: readonly string[] = ['crashed', 'unavailable', 'busy', 'reply'];

/** `shelf`: what was kept before, and where this program keeps. `beside`: what else only the box reads. */
export interface AloneHow { readonly front: Front; readonly shelf?: KeptShelfInFolder | null; readonly beside?: KeptIn | null }
/** The photos of a run, which hears each one that the box asks for. */
class Heard extends Map<string, Pixels> { constructor(photos: ReadonlyMap<string, Pixels>, private readonly read: Set<string>) { super(photos); } override get(name: string): Pixels | undefined { this.read.add(name); return super.get(name); } }
/** The sentences that a program said of this photo by its name. */
const saidOf = (say: string, name: string): string => (say.includes(`“${name}”`) ? say.split(/(?<=[.!?])\s+(?=“)/u).filter((one) => one.includes(`“${name}”`)).join(' ') : '');
/** One program over these photos with no model. What it made is judged by code alone: what never goes out, and what a tool or the kit was not sure of. `kept`: what stays for the next line; `words`: what it answers where it makes no picture. */
export async function madeAlone(program: string, files: BoxJob, box: AskBox, tools: MacTools, { beside, front, shelf = null }: AloneHow): Promise<Omit<Came, 'by'> & { readonly kept: readonly string[]; readonly words?: string }> {
  const { given: { names }, photos, signal } = files, memory = newMemory(), used = new Set<Step>(), lent = shelf && lend(shelf), start: BoxStart = { front, ...(shelf ? { desk: false } : {}) };
  const read = new Set<string>(), heard: BoxJob = { ...files, photos: new Heard(photos, read) };
  // A step that goes on from what was kept asks for that picture by its name.
  const photo = (name: string): Promise<Pixels | null> => Promise.resolve((isKeptName(name) ? shelf?.under(name)?.pixels : photos.get(name)) ?? null);
  const first = await foundFirst({ files: names, photo, standsOut: tools.cutout, signal });
  let outcome: ProgramBoxOutcome, kept: readonly string[] = [];
  try {
    outcome = await runInPasses(program, {
      // With nobody to look at a cut, the cutter's own measure decides (lineRecipe/cutByMeasure.ts): the tool of a wish would refuse them all.
      wish: isOfSet(program, front) ? SAME_FINDS : '', photo, ...(shelf ? { madeThing: (name, on) => shelf.madeThing(name, on) } : {}), memory, signal, cutOut: cutByMeasure, imagine: tools.imagine, ...(tools.clear ? { clear: tools.clear } : {}), agree: () => Promise.resolve(false),
      ports: { ...macPorts(tools, front), asks: 1, ask: nobody },
      run: (text, still) => { const tooled: typeof still = { ...still, answer: async (...asked) => { const given = await still.answer(...asked), step = typeof given.header.step === 'string' ? memory.steps.get(given.header.step) : undefined; if (step) used.add(step); return given; } }; return box.run(text, heard, lent?.tools(tooled) ?? tooled, besides(first?.kept, beside, lent?.files()), start); },
    });
    kept = lent?.takeIn(true) ?? [];
  } catch (error) {
    if (signal.aborted || !(error instanceof ProgramBoxError) || error.code === 'cancelled') throw error;
    kept = lent?.takeIn(false) ?? [];
    if (MAC_FULL.includes(error.code)) throw new Sentence('This Mac had no room to do the work. Close other apps, then run it again.');
    const why = happenedIn(error, error.printed);
    return { results: [], doubt: () => '', none: () => why, kept };
  }
  const { answer, printed } = outcome, results = withoutKeptNames(outcome.results), given = [...photos.values()], from = sourcesOf(results, names, { anyKind: true }), held = new Set<ProgramBoxResult>(), never = new Map<string | null, string>();
  const nothing = (why: string): Omit<Came, 'by'> & { readonly kept: readonly string[] } => ({ results: [], doubt: () => '', none: () => why, kept }), words = inWords(program, outcome);
  if (answer === null && kept.length && !results.length) return { ...nothing(ASIDE.kept), words };
  if (neverSaved(program, outcome)) return nothing(UNSAVED);
  // Told again each time the line is typed: an answer lies in no file.
  if (words) return { ...nothing(ASIDE.words), words, lasts: () => false };
  // A program that came to its end and saved something is done, also when it does not say so.
  if (answer ? answer.did !== 'done' : !results.length) return nothing(answer?.say || 'It came to its end and saved no picture: let the line end with .save(), or call savePicture.');
  // Where something is taken away, an empty ground can be what was meant.
  const meant = /\.\s*(?:away|erase)\s*\(/u.test(program) ? 'empty' : '';
  for (const one of results) {
    if (one.kind !== 'picture' || one.packed) continue;
    const now: Pixels = { width: one.width, height: one.height, data: new Uint8ClampedArray(one.bytes.buffer as ArrayBuffer, one.bytes.byteOffset, one.bytes.byteLength) };
    const why = isEmptied(meant, now, given) ? 'Nothing but an empty ground was left in its picture, so that was not saved.' : isUntouched(now, given) ? 'Its picture came out as the photo was: nothing a person sees was changed, so nothing was saved.' : null;
    if (why) { held.add(one); never.set(from(one.name), why); }
  }
  const signs = signsOf(printed).map(signForPerson);
  // A sign names the photo or what was made of it. One that names neither is told of all of them.
  const namedIn = new Map(signs.map((sign) => [sign, new Set([...names.filter((name) => sign.includes(name)), ...results.flatMap((one) => { const name = sign.includes(one.name) ? from(one.name) : null; return name === null ? [] : [name]; })])])), isOf = (sign: string, name: string): boolean => { const named = namedIn.get(sign)!; return named.size === 0 || named.has(name); };
  return {
    results: results.filter((one) => !held.has(one)),
    doubt: (name) => [...new Set([...[...used].flatMap((step) => (step.doubt && isStepOf(step, name) ? [step.doubt] : [])), ...signs.filter((sign) => isOf(sign, name))])].join(' '),
    none: (name) => never.get(name) ?? (saidOf(answer?.say ?? '', name) || NOTHING), read, kept,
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
async function lineAsRecipe(text: string, { front, given: path, out: to, sets }: Extract<Asked, { is: 'line' }>, hands: Hands): Promise<Counts> {
  const { here, signal, told } = hands, program = orSentence(() => recipeProgram(text)), knobs = orSentence(() => knobsOf(Object.fromEntries(sets.map(([knob, value]) => [knob, typedKnob(value)])))), wrote = { by: 'a line from outside', door: 'line', on: hands.today(), wish: '' };
  const given = photosIn(resolve(here, path), Infinity), { folder, names } = given, out = openOut(resolve(here, to), given), draft: LineRecipe = { is: 'creative-gates-recipe', version: 1, name: 'proposed', front, takes: 'photo', program, knobs, needs: [], wrote, on: [], did: { ran: 0, good: 0, check: 0, left: 0, failedOn: [] } };
  tellPassed(given, told);
  const record = await openRecord(out, folder, names, { word: 'line', what: text, knobs, front }, 'code');
  try {
    told.say(RECIPE_RUN_SAYS);
    const prints = printsOf(folder, names), todo: string[] = [];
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
            const proposed = orSentence(() => lineRecipeOf({ name: draft.name, front, program, knobs, rows: ran, wrote })), file = join('recipes', freeName(`${draft.name}${RECIPE_ENDING}`, (name) => existsSync(join(out, 'recipes', name))));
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

/** Names that only front 4 has: a line of front 3 that uses one means front 4. */
const OF_FRONT_4 = /\bphotos\s*\.\s*(?:same|each|odd|groups|alike|usual|facts|check|sheet|save)\b|(?<![.\w])recipes?\s*[.([]/u;

export async function askLine(asked: Extract<Asked, { is: 'line' }>, hands: Hands): Promise<Counts> {
  const { front, given: path, line, out: to, sets } = asked, text = functionIn(line);
  if (text !== null) return lineAsRecipe(text, asked, hands);
  if (sets.length) throw new Sentence('--set gives the knobs of a recipe what they are when nothing else is said, and this line is none: a recipe is one function of the photo and its knobs, like (photo, knobs) => photo.light(knobs.by).');
  if (front === 3 && OF_FRONT_4.test(line)) throw new Sentence('This line uses the photos as one set, or a recipe by its name. Those are words of front 4 of the lines: write the whole line in its words and add --front 4.');
  const { here, signal, told } = hands, isSet = isOfSet(line, front), given: Given = photosIn(resolve(here, path), isSet ? Infinity : MOST_PHOTOS, TOO_MANY), out = openOut(resolve(here, to), given), asking = { word: 'line', what: line, knobs: {}, front } as const;
  tellPassed(given, told);
  const record = await openRecord(out, given.folder, given.names, asking, 'code');
  try {
    told.say(RECIPE_RUN_SAYS);
    const prints = printsOf(given.folder, given.names), after = usesShelf(line) ? shelfAfter(out, prints, asking) : null, isLeft = after?.isAsLeft() !== false, todo: string[] = [];
    for (const name of given.names) if (!isLeft || !await record.made(name, prints.get(name)!)) todo.push(name);
    let besides: string[] = [], lacksCutter = false;
    if (!todo.length) told.say('This very line ran on these photos before, and what it made is still there: nothing is made twice.');
    else {
      const isMany = given.names.length > MOST_PHOTOS, read = isMany ? null : readWhatCan(given);
      if (read) await refuseByPlace(line, front, read.unread);
      for (const name of todo) if (read?.unread.has(name)) await record.add({ is: 'photo', name, print: prints.get(name)!, state: 'left', why: read.unread.get(name)!, by: 'line', cents: 0, files: [] });
      const ready = todo.filter((name) => !read?.unread.has(name)), desk = mkdtempSync(join(tmpdir(), 'ask-line-')), tools = hands.macTools(join(out, HIDDEN, 'cuts'));
      try {
        const box = ready.length ? await hands.openBox() : null;
        if (box) try {
          if (!read) besides = await runLinePlan({ line, front, given, todo, prints, record, box, tools, signal, told, terminal: hands.terminal, readPhotos, shelf: after && shelfIn(out, prints, front), noPlan: TOO_MANY });
          else {
            // Every line has the shelf: one that refuses leaves there what it had before.
            const open = { ...given, names: [...read.photos.keys()] }, shelf = shelfIn(out, prints, front), beside = isSet ? await tableFor({ given: open, prints, out, box, tools, signal, start: { front } }) : null, { kept, words, ...made } = await madeAlone(line, { given: open, photos: read.photos, signal }, box, tools, { front, shelf, beside });
            besides = await keepRows(record, open, ready, prints, { ...made, by: 'line' }, desk);
            if (words) { told.say(words); told.row({ is: 'answer', words }); }
            if (kept.length) { told.say(`Kept for the next line on ${given.names.length === 1 ? 'this photo' : 'these photos'} into the same folder: ${kept.map((name) => (name.startsWith(RECIPE_KEPT) ? `the recipe ${name.slice(RECIPE_KEPT.length)}` : name)).join(', ')}.`); told.row({ is: 'kept', names: kept }); }
          }
          after?.note();
        } finally { box.close(); }
      } finally { lacksCutter = tools.lacksCutter(); tools.close(); rmSync(desk, { recursive: true, force: true }); }
    }
    for (const file of new Set(record.rows().flatMap(({ files, name }) => (todo.includes(name) ? files : [])))) told.say(`Saved: ${join(out, file)}`);
    if (besides.length) told.say(`Made besides, of no single photo: ${besides.map((file) => join(out, file)).join(', ')}.`);
    if (lacksCutter) told.say('The model that cuts things out is not on this Mac, so nothing could be cut out by it.');
    return tellRows(record.rows(), told, 'line', shellQuote(to), { looked: 'code', ...(besides.length ? { besides } : {}) });
  } finally { await record.close(); }
}
