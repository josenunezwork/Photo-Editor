/**
 * `run NAME`: a kept recipe on every photo of a folder, each by itself. Nobody is asked and nothing is paid, ever: a recipe that needs a paid tool
 * is refused before anything runs. Each photo is read when its turn comes and gets its row at once, so a run that was stopped goes on where it was.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { countNoun } from '@/lib/shell/copyFormat';

import { shellQuote } from '../../../scripts/catalogue/storage';
import { openOut, photosIn, type Given } from './askFiles';
import type { Counts, Hands, RecipeRow } from './askHands';
import { NO_MODEL } from './askLine';
import { HIDDEN, openRecord, printOf } from './askRecord';
import { projectOf, recipeNamed } from './askRecipes';
import { keepRows, tellRows } from './askRows';
import { readPhotos } from './askRun';
import { Sentence, type Asked } from './askWords';

/** A stand-in until the knob check of lineRecipe is joined: the kind of a knob is read off what it is when nothing is set. */
function knobsOf({ knobs }: RecipeRow, sets: Extract<Asked, { is: 'run' }>['sets']): Readonly<Record<string, unknown>> {
  const now: Record<string, unknown> = { ...knobs }, names = Object.keys(knobs);
  for (const [knob, value] of sets) {
    if (!Object.hasOwn(knobs, knob)) throw new Sentence(names.length ? `This recipe has no such knob. It has: ${names.join(', ')}.` : 'This recipe has no knobs, so it takes no --set.');
    const usual = knobs[knob], like = `like --set ${knob}=${typeof usual === 'string' ? usual : JSON.stringify(usual)}`;
    if (typeof usual === 'number') { if (value.trim() === '' || !Number.isFinite(Number(value))) throw new Sentence(`The knob ${knob} takes a number, ${like}.`); now[knob] = Number(value); }
    else if (typeof usual === 'boolean') { if (!/^(?:yes|no|true|false)$/iu.test(value)) throw new Sentence(`The knob ${knob} takes yes or no, like --set ${knob}=${usual ? 'yes' : 'no'}.`); now[knob] = /^(?:yes|true)$/iu.test(value); }
    else if (typeof usual === 'string' && /^#[\da-f]{6}$/iu.test(usual)) { if (!/^#[\da-f]{6}$/iu.test(value)) throw new Sentence(`The knob ${knob} takes a color, ${like}.`); now[knob] = value.toLowerCase(); }
    else if (typeof usual === 'string') { if (!value.trim()) throw new Sentence(`The knob ${knob} takes words, ${like}.`); now[knob] = value; }
    else throw new Sentence(`The knob ${knob} cannot be set from the command line.`);
  }
  return now;
}

export async function askRunRecipe(asked: Extract<Asked, { is: 'run' }>, hands: Hands): Promise<Counts> {
  const { here, joined, signal, told } = hands, recipe = recipeNamed(projectOf(here, asked.project, asked.given), asked.name, hands), knobs = knobsOf(recipe, asked.sets);
  if (recipe.needs.includes('imagine')) throw new Sentence('This recipe needs a picture drawn by an image model, which is paid for, and a recipe run pays for nothing. So it does not run here.');
  const given = photosIn(resolve(here, asked.given), Infinity), { folder, names } = given, { runRecipe } = joined;
  if (!runRecipe && !asked.dryRun) throw new Sentence('Running a kept recipe is not joined to this command yet, so nothing was written. Until then a line runs on up to 8 photos: npm run ask -- line "<its line>" --in <folder> --out <new folder>');
  told.say(NO_MODEL);
  if (asked.dryRun) {
    told.say(`${countNoun(names.length, 'photo')} would go through ${recipe.name}${Object.keys(knobs).length ? ` with ${JSON.stringify(knobs)}` : ''}, each by itself. Nothing was written.`);
    told.row({ is: 'sum', word: 'run', recipe: recipe.name, knobs, photos: names.length, isDryRun: true });
    return { good: 0, check: 0, left: 0 };
  }
  if (!runRecipe) return { good: 0, check: 0, left: 0 };
  const out = openOut(resolve(here, asked.out), given), record = await openRecord(out, folder, names, { word: 'run', what: recipe.name, program: recipe.program, knobs, front: recipe.front }, 'code');
  try {
    const prints = new Map(names.map((name) => [name, printOf(join(folder, name))])), todo: string[] = [];
    for (const name of names) if (!await record.made(name, prints.get(name)!)) todo.push(name);
    if (!todo.length) told.say('This very recipe ran on these photos before, and what it made is still there: nothing is made twice.');
    else {
      const desk = mkdtempSync(join(tmpdir(), 'ask-run-')), tools = hands.macTools(join(out, HIDDEN, 'cuts'));
      try {
        const box = await hands.openBox();
        try {
          for (const name of todo) {
            if (signal.aborted) break;
            const one: Given = { folder, names: [name], left: [] }, print = prints.get(name)!;
            let photos: ReturnType<typeof readPhotos>;
            try { photos = readPhotos(one); } catch (error) { await record.add({ is: 'photo', name, print, state: 'left', why: error instanceof Sentence ? error.message : 'It cannot be read.', by: 'recipe', cents: 0, files: [] }); continue; }
            const { results, state, why } = await runRecipe({ recipe, knobs, name, box, files: { given: one, photos, signal }, tools });
            // What came after the stop is not kept: the same command makes it again.
            if (signal.aborted) break;
            await keepRows(record, one, [name], prints, { by: 'recipe', results: state === 'left' ? [] : results, doubt: () => (state === 'check' ? why || 'Something stands out in it.' : ''), none: () => why || 'Nothing was made of it.' }, desk);
          }
        } finally { box.close(); }
      } finally { tools.close(); rmSync(desk, { recursive: true, force: true }); }
    }
    const rows = record.rows();
    if (signal.aborted) throw new Sentence(`Stopped. ${rows.length.toString()} of ${names.length.toString()} are made. The same command goes on, and nothing is made twice.`);
    return tellRows(rows, told, 'run', shellQuote(asked.out), { looked: 'code', recipe: recipe.name, knobs });
  } finally { await record.close(); }
}
