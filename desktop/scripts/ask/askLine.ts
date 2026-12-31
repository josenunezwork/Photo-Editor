/**
 * `line`: a program that somebody outside wrote, run as it is. The box is the app's, the photo tools are those of this Mac, and what stands in the one
 * photo is numbered as `look` showed it. No model is asked and nothing is paid: a step that needs one refuses. Code alone holds what came out against the photos.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { NoAnswer, type Pixels } from '@/lib/automation/askChain/types';
import { isEmptied } from '@/lib/automation/askRoad/emptied';
import { foundFirst } from '@/lib/automation/askRoad/foundFirst';
import { isStepOf, isUntouched } from '@/lib/automation/askRoad/neverOut';
import { newMemory, runInPasses, type Step } from '@/lib/automation/askRoad/passes';
import { happenedIn } from '@/lib/automation/program/programTask';
import { FRONT } from '@/lib/automation/programBox/kit/lineFront';
import { sourcesOf } from '@/lib/automation/programBox/manyNames';
import { ProgramBoxError, type ProgramBoxOutcome, type ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import { signForPerson, signsOf } from '@/lib/automation/programBox/seenWords';

import { shellQuote } from '../../../scripts/catalogue/storage';
import { MOST_PHOTOS, openOut, photosIn, type Given } from './askFiles';
import type { AskBox, BoxJob, Counts, Hands, MacTools } from './askHands';
import { HIDDEN, openRecord, printOf } from './askRecord';
import { keepRows, tellRows, type Came } from './askRows';
import { readPhotos } from './askRun';
import { Sentence, type Asked } from './askWords';

export const NO_MODEL = 'No model is asked, nothing leaves this Mac, and it costs nothing. Nobody but code looks at the results.';
const TOO_MANY = 'A line runs on these at once. For a whole folder keep it as a recipe, which runs on each photo by itself: npm run ask -- run <name> --in <folder> --out <new folder>';
const nobody = (): Promise<never> => Promise.reject(new NoAnswer('No model is asked by this command.'));
const MAC_FULL: readonly string[] = ['crashed', 'unavailable', 'busy', 'reply'];

/** One program over these photos with no model. What it made is judged by code alone: what never goes out, and what a tool or the kit was not sure of. */
export async function madeAlone(program: string, files: BoxJob, box: AskBox, tools: MacTools): Promise<Omit<Came, 'by'>> {
  const { given: { names }, photos, signal } = files, photo = (name: string): Promise<Pixels | null> => Promise.resolve(photos.get(name) ?? null), memory = newMemory(), used = new Set<Step>();
  const first = await foundFirst({ files: names, photo, standsOut: tools.cutout, signal });
  let outcome: ProgramBoxOutcome;
  try {
    outcome = await runInPasses(program, {
      wish: '', photo, memory, signal, cutOut: tools.cutOut, imagine: tools.imagine, ...(tools.clear ? { clear: tools.clear } : {}), agree: () => Promise.resolve(false),
      ports: { cutout: tools.cutout, ...(tools.cut ? { cut: tools.cut } : {}), ...(tools.fill ? { fill: tools.fill } : {}), sam: null, asks: 1, ask: nobody },
      run: (text, still) => box.run(text, files, { ...still, answer: async (...asked) => { const given = await still.answer(...asked), step = typeof given.header.step === 'string' ? memory.steps.get(given.header.step) : undefined; if (step) used.add(step); return given; } }, first?.kept),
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

export async function askLine({ given: path, line, out: to }: Extract<Asked, { is: 'line' }>, hands: Hands): Promise<Counts> {
  const { here, signal, told } = hands, given: Given = photosIn(resolve(here, path), MOST_PHOTOS, TOO_MANY), out = openOut(resolve(here, to), given);
  const record = await openRecord(out, given.folder, given.names, { word: 'line', what: line, knobs: {}, front: FRONT.version }, 'code');
  try {
    told.say(NO_MODEL);
    const prints = new Map(given.names.map((name) => [name, printOf(join(given.folder, name))])), todo: string[] = [];
    for (const name of given.names) if (!await record.made(name, prints.get(name)!)) todo.push(name);
    let besides: string[] = [], lacksCutter = false;
    if (!todo.length) told.say('This very line ran on these photos before, and what it made is still there: nothing is made twice.');
    else {
      const desk = mkdtempSync(join(tmpdir(), 'ask-line-')), tools = hands.macTools(join(out, HIDDEN, 'cuts'));
      try {
        const box = await hands.openBox();
        try { besides = await keepRows(record, given, todo, prints, { ...await madeAlone(line, { given, photos: readPhotos(given), signal }, box, tools), by: 'line' }, desk); } finally { box.close(); }
      } finally { lacksCutter = tools.lacksCutter(); tools.close(); rmSync(desk, { recursive: true, force: true }); }
    }
    for (const { files, name } of record.rows()) if (todo.includes(name)) for (const file of files) told.say(`Saved: ${join(out, file)}`);
    if (besides.length) told.say(`Made besides, of no single photo: ${besides.join(', ')}.`);
    if (lacksCutter) told.say('The model that cuts things out is not on this Mac, so nothing could be cut out by it.');
    return tellRows(record.rows(), told, 'line', shellQuote(to), { looked: 'code', ...(besides.length ? { besides } : {}) });
  } finally { await record.close(); }
}
