/**
 * `mend`: one photo that did not come out right, at the desk (askDesk/takeDesk.ts) as the app's own set mends it. The model gets the photo, what was
 * made of it as `result`, what it was made by and why it came back (lineRecipe/handedOn.ts); its program runs in the box of this command, and what it
 * hands in is measured by code and looked at by two who did not make it. The small model begins, and the large one takes over where it is stuck.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { NoAnswer, type Pixels } from '@/lib/automation/askChain/types';
import { LinesLeft } from '@/lib/automation/askDesk/linesLeft';
import { deskPage } from '@/lib/automation/askDesk/page';
import { takeDesk, type DeskEnd } from '@/lib/automation/askDesk/takeDesk';
import { talkInWords } from '@/lib/automation/askDesk/talkInWords';
import { newMemory } from '@/lib/automation/askRoad/passes';
import { inShort, ONCE_LIMITS } from '@/lib/automation/askSet/onceForAll';
import { NOBODY_LOOKED } from '@/lib/automation/askSet/words';
import { handedOn } from '@/lib/automation/lineRecipe/handedOn';
import { measurePhoto } from '@/lib/automation/lineRecipe/runLineRecipe';
import { recipeFunction, type Knobs } from '@/lib/automation/programBox/lineRecipeRules';
import type { Front } from '@/lib/automation/programBox/programBox';
import { ownOf } from '@/lib/automation/projectGist/line';

import { macPorts, type Joined, type Made } from './askHands';
import type { Asking } from './askRecord';
import { pictureOf } from './askRunRecipe';
import { kitPage } from './askRun';

const DESK = join(import.meta.dirname, '../../../src/lib/automation/askDesk');
const pageFor = (front: Front, words: string): string => deskPage(readFileSync(join(DESK, front === 4 ? 'DESK-4.md' : 'DESK.md'), 'utf8'), kitPage(), false, { words, about: '' }, front);
/** A recipe holds no order for a single photo, and whoever leads at the desk works by one. */
const LIKE_THE_OTHERS = 'Make this photo look like the others that the same recipe made: the same ground, the same size, the thing as large in it, with the same kind of shadow. The thing itself stays as it is in the photo.';
/** Its function runs on each photo by itself; any other program did all photos of its run at once. */
const recipeIn = ({ what, word }: Pick<Asking, 'what' | 'word'>, program: string): string | null => { if (word === 'run') return what; try { recipeFunction(program); return 'the line'; } catch { return null; } };
const sizeText = ({ height, width }: { readonly width: number; readonly height: number }): string => `${width.toString()} by ${height.toString()} pixels`;

export const mendOne: NonNullable<Joined['mendOne']> = async ({ asked, asker, before = null, box, files: { given, photos, signal }, kept = null, mostUsd, note = '', of = 1, row, size = null, tools }): Promise<Made> => {
  const { name, why } = row, photo = photos.get(name)!, front: Front = asked.front === 4 ? 4 : 3, program = asked.program ?? '', recipe = recipeIn(asked, program), wish = asked.word === 'wish' ? asked.what : note.trim() || LIKE_THE_OTHERS;
  // In the unit that the ruler of the desk counts.
  const own = recipe === null ? null : ownOf((await measurePhoto({ name, pixels: photo }, { ports: tools, signal })).gist, front === 4 ? 4 : 'own');
  const handed = [
    handedOn({ of, why, hasResult: before !== null, program, note, ...(own ? { recipe: { name: recipe!, knobs: asked.knobs as Knobs, own } } : {}) }),
    ...(own ? ['A program here finds neither `own` nor `knobs`: write their values, and take the thing as `found[1]` where it is found already.'] : []),
    ...(size ? [`The finished pictures of the others are ${sizeText(size)}. Hand in exactly that size.`] : []),
  ].join('\n');
  let end: DeskEnd;
  try {
    end = await takeDesk({
      wish, files: [name], lists: '', handed, page: pageFor(front, wish), ...(front === 4 ? { front } : {}),
      photo: (one) => Promise.resolve(one === name ? photo : null), memory: newMemory(), signal, limits: { ...ONCE_LIMITS.inGroup, usd: mostUsd }, model: 'small', stronger: 'large', talk: talkInWords(asker.ask, front),
      cutOut: tools.cutOut, imagine: tools.imagine, ...(tools.clear ? { clear: tools.clear } : {}), agree: () => Promise.resolve(false), standsOut: tools.cutout, ports: { ...macPorts(tools, front), asks: asker.asks, ask: asker.ask },
      // What the line before kept for the next one lies here as well.
      ...(kept ? { before: { pictures: new Map(kept.pictures), values: new Map(kept.values), lines: new LinesLeft(), found: null } } : {}),
      ...(before ? { beside: { lies: [{ name: 'result', pixels: before }] } } : {}),
      run: (text, still, desk, its) => box.run(text, { given, photos, signal }, still, desk, { front: its ?? 3 }),
    });
  } catch (error) {
    if (signal.aborted || !(error instanceof NoAnswer)) throw error;
    return { state: 'left', why: 'Nobody could be asked to the end of it.', results: [] };
  }
  const { doubts, looks, outcome: { answer, results } } = end, one = results.find((made) => made.kind === 'picture');
  if (one?.kind !== 'picture') return { state: 'left', why: answer?.say ?? '', results: [] };
  const picture: Pixels = { width: one.width, height: one.height, data: new Uint8ClampedArray(one.bytes) }, isOther = size !== null && (one.width !== size.width || one.height !== size.height);
  const say = inShort([...(isOther ? [`It is ${sizeText(one)}, and the others are ${sizeText(size)}.`] : []), ...looks.flatMap(({ doubts: all }) => (all === null ? [NOBODY_LOOKED] : all.map(({ why: seen }) => seen))), ...doubts], 400);
  return { state: say ? 'check' : 'good', why: say, results: [pictureOf(name, picture)] };
};
