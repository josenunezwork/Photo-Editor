/**
 * A recipe on one photo, with no model. Code measures the photo and holds it against the photos the recipe was made on; the recipe runs alone
 * with it in the box, with the photo tools of this Mac; code holds what came out against the photo. Whatever the line calls, nobody is asked,
 * nothing leaves the Mac and nothing is paid. Nobody looks at the result either, and every summary has to say so (`RECIPE_RUN_SAYS`).
 */
import { NoAnswer, type Pixels, type Size } from '@/lib/automation/askChain/types';
import type { ClearAway, CutOut, Imagine, ToolPorts } from '@/lib/automation/askRoad/contract';
import { hashOf, newMemory, runInPasses, type Memory } from '@/lib/automation/askRoad/passes';
import { coverAt } from '@/lib/automation/askSet/coverAt';
import type { Cover } from '@/lib/automation/askSet/foundAhead';
import { isKeptName } from '@/lib/automation/programBox/keptNames';
import { withKnobs, type Knobs } from '@/lib/automation/programBox/lineRecipeRules';
import { ProgramBoxError, type ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';
import type { ProgramBoxTools } from '@/lib/automation/programBox/programBoxRun';
import { signForPerson, signsOf } from '@/lib/automation/programBox/seenWords';
import { amongOthers, type Held } from '@/lib/automation/projectGist/against';
import { gistOf, type PhotoGist } from '@/lib/automation/projectGist/facts';
import { nearestOf } from '@/lib/automation/projectGist/groups';
import { ownOf, type Own } from '@/lib/automation/projectGist/line';

import { cutByMeasure, cutMeasured } from './cutByMeasure';
import { heldByCode } from './heldByCode';
import { kindOf, lineRecipePrint, type LineRecipe, type PhotoKind, type RecipeNeed, type RecipeRan, type RecipeState } from './lineRecipe';

/** Said before a recipe runs, and with its results, at every door. */
export const RECIPE_RUN_SAYS = 'No model is asked, nothing leaves this Mac, it costs nothing. Nobody but code looks at the results.';
/** Goes up when a recipe would come out otherwise for the same photo and knobs: then no run that was kept counts. */
const RUNS_AS = 1;
/** By this a run is known again: the same for the same recipe text, knobs and photo. */
export const recipeRunKey = (recipe: Pick<LineRecipe, 'front' | 'program'>, knobs: Knobs, photoPrint: string): Promise<string> => hashOf(`recipe run ${RUNS_AS.toString()}`, lineRecipePrint(recipe, knobs), photoPrint);

/** What the box is told beside the program: the front its names are bound by, and that a recipe counts every photo as seen at that front's full width, also a small one. */
export interface RecipeStart { readonly front: number; readonly isRecipe: boolean; /** Of the whole folder (`usualOf`): what a shape like '4:5' is counted on, so that all photos come out in one size. */ readonly usual?: Size }
/** The size that three of four photos of a folder have at least, so that hardly one is enlarged; null of none. */
export function usualOf(sizes: readonly Size[]): Size | null { const [one] = [...sizes].sort((a, b) => a.width * a.height - b.width * b.height).slice(Math.floor(sizes.length / 4)); return one ? { width: one.width, height: one.height } : null; }
export interface RecipeHands {
  /** The finder and the fill of this Mac. A way to a model or to money that the same object holds besides is not taken along. */
  readonly ports: Pick<ToolPorts, 'cutout' | 'cutoutElse' | 'isSharp' | 'sam' | 'cut' | 'fill'>;
  readonly clear?: ClearAway;
  /** Where it runs over a folder: `usualOf` its photos. */
  readonly usual?: Size;
  /** One program over this photo alone, in the box; its pictures come back as pixels, for code holds them against the photo. */
  readonly run: (program: string, name: string, tools: ProgramBoxTools, start: RecipeStart) => Promise<ProgramBoxOutcome>;
  readonly signal: AbortSignal;
  /** What a place of front 3 counts where `run` starts a recipe as one: the kit then takes a photo under 640 pixels as if it were shown that large, and its box has to say so too. */
  readonly counted?: 'recipe 3';
}
export interface PhotoMeasured { readonly gist: PhotoGist; /** What the finder holds for the thing, over the whole photo; null where it found none. */ readonly cover: Cover | null }
export interface RecipePhoto { readonly name: string; readonly pixels: Pixels; /** Measured before, by whoever keeps that: then the finder is not asked again. */ readonly measured?: PhotoMeasured }
export interface RecipeRow extends RecipeRan {
  readonly name: string;
  /** For the person, in a sentence or two; empty when it is good. */
  readonly why: string;
  /** What was made; null where the photo is left as it was. */
  readonly picture: Pixels | null;
  /** For what only all results of a run show together (`amongRun`). */
  readonly held: Held | null;
  /** What the photo brought to the recipe; null where it did not run. */
  readonly own: Own | null;
  /** All of what stopped it, for whoever mends it (handedOn.ts). */
  readonly refusal: string | null;
}

const nobody: ToolPorts['ask'] = () => Promise.reject(new NoAnswer('Nobody is asked in a run with no model.'));
const noPicture: Imagine = () => Promise.resolve({ ok: false, usd: 0, say: 'imagine: this run asks no model and pays for nothing, so no picture is drawn.' });
const TOOL_NEEDS = { cutOut: 'find', clear: 'away', imagine: 'imagine' } as const satisfies Readonly<Record<string, RecipeNeed>>;

export async function measurePhoto({ name, pixels }: Pick<RecipePhoto, 'name' | 'pixels'>, { ports: { cutout }, signal }: Pick<RecipeHands, 'ports' | 'signal'>): Promise<PhotoMeasured> {
  const alpha = await cutout(pixels, signal).catch((error: unknown) => { if (signal.aborted || !(error instanceof NoAnswer)) throw error; return null; });
  const cover = alpha?.length === pixels.width * pixels.height ? { width: pixels.width, height: pixels.height, alpha } : null;
  return { gist: gistOf(name, pixels, cover && ((size) => coverAt(cover, size))), cover };
}

/** One program alone with one photo and the photo tools of this Mac: no model is asked and nothing is paid, whatever it calls. `stopped`: why it did not come to its end. */
export async function runWithNoModel(program: string, { name, pixels }: Pick<RecipePhoto, 'name' | 'pixels'>, { clear, ports: { cut, cutout, cutoutElse, fill, isSharp, sam }, run, signal }: RecipeHands, start: RecipeStart, cutOut: CutOut = cutByMeasure): Promise<{ readonly memory: Memory; readonly outcome: ProgramBoxOutcome; readonly stopped: null } | { readonly memory: Memory; readonly outcome: null; readonly stopped: ProgramBoxError }> {
  const memory = newMemory(), ports: ToolPorts = { cutout, ask: nobody, ...(cut ? { cut } : {}), ...(cutoutElse ? { cutoutElse } : {}), ...(fill ? { fill } : {}), ...(isSharp ? { isSharp } : {}), ...(sam ? { sam } : {}) };
  try {
    return { memory, stopped: null, outcome: await runInPasses(program, { wish: '', photo: (one) => Promise.resolve(one === name ? pixels : null), memory, signal, ports, cutOut, imagine: noPicture, ...(clear ? { clear } : {}), agree: () => Promise.resolve(false), endsAtCut: true, run: (text, tools) => run(text, name, tools, start) }) };
  } catch (error) {
    if (signal.aborted || !(error instanceof ProgramBoxError) || error.code === 'cancelled') throw error;
    return { memory, outcome: null, stopped: error };
  }
}

/** The recipe as it runs on one photo: what the photo brings and the knobs stand before it, and its own text begins in the second line. */
export const recipeForPhoto = ({ program }: Pick<LineRecipe, 'program'>, own: Own, knobs: Knobs): string => `const own = ${JSON.stringify(own)}, knobs = ${JSON.stringify(knobs)};\nconst made = (${program}\n)(photo, knobs);\nif (made instanceof Promise) await made;`;

/** Why a recipe cannot run with no model at all; null when it can. */
export const whyNotAlone = ({ needs, program }: Pick<LineRecipe, 'needs' | 'program'>): string | null => (needs.includes('imagine') || /\bimagine\s*\(/u.test(program) ? 'This recipe has a picture drawn by an image model, which is paid and leaves this Mac: it does not run by itself. Ask for it in a sentence, where the price is said first.' : null);

/** In the photo's own pixels: the box it brings to a line, and its thing without the room around it. */
function ownBoxOf(gist: PhotoGist): Parameters<typeof cutMeasured>[0] {
  const { facts, height, width } = gist, [left, top, right, bottom] = ownOf(gist, 'own').box;
  return facts && { box: { left, top, right, bottom }, thing: { left: facts.box.left * width, top: facts.box.top * height, right: facts.box.right * width, bottom: facts.box.bottom * height } };
}
/** Whether a recipe runs on this photo: null, or the sentence why it is left. */
export const whyUnlike = (gist: PhotoGist, { on }: Pick<LineRecipe, 'on'>): string | null => (nearestOf(gist, on.map((one) => [{ ...one, name: '' }])) === null ? unlikeWhy(gist, on) : null);
/** In words a person understands, why a photo is not like those a recipe was made on. */
function unlikeWhy(one: PhotoGist, on: readonly PhotoKind[]): string {
  const kind = one.ground?.kind ?? null, isNew = !on.some(({ ground }) => (ground?.kind ?? null) === kind);
  const why = !one.thing && on.some(({ thing }) => thing) ? 'no thing was found in it' : one.isWritten && !on.some(({ isWritten }) => isWritten) ? 'it is mostly writing' : !isNew ? 'another ground, light or size'
    : kind === 'busy' ? 'things or a pattern behind it' : kind === null ? 'no ground to be read' : `${kind === 'even' ? 'a plain' : 'a soft'} ground, and it was made on another kind`;
  return `It is not like the photos this recipe was made on: ${why}.`;
}
/** The largest thing that was cut out of this photo, as it lies in it. */
function thingCover({ steps }: Memory, { height, width }: Size): Cover | null {
  const [most] = [...steps.values()].flatMap(({ made, state, tool }) => (tool === 'cutOut' && state === 'done' && made && 'thing' in made && made.on.width === width && made.on.height === height ? [made.thing] : [])).sort((a, b) => b.pixels.width * b.pixels.height - a.pixels.width * a.pixels.height);
  if (!most) return null;
  const alpha = new Uint8Array(width * height), { box: { left, top }, pixels } = most;
  for (let y = 0; y < pixels.height; y += 1) for (let x = 0; x < pixels.width; x += 1) alpha[(y + top) * width + x + left] = pixels.data[(y * pixels.width + x) * 4 + 3]!;
  return { width, height, alpha };
}
const firstOf = (text: string, most = 240): string => { const [first = ''] = text.trim().split(/(?<=[.!?])\s+/u); return first.length > most ? `${first.slice(0, most).replace(/\s+\S*$/u, '')} …` : first; };
const said = (doubts: readonly string[]): string => { const all = doubts.map((one) => one.trim().replace(/\.$/u, '')).join('; '); return all ? `${all.charAt(0).toUpperCase()}${all.slice(1)}${/[.!?]$/u.test(all) ? '' : '.'}` : ''; };

/** `given`: knobs in place of the defaults. A knob of the wrong kind, and a recipe that cannot run with no model, throw their sentence before anything is read or run. */
export async function runLineRecipe(recipe: LineRecipe, photo: RecipePhoto, hands: RecipeHands, given: unknown = undefined): Promise<RecipeRow> {
  const paid = whyNotAlone(recipe);
  if (paid) throw new Error(paid);
  const knobs = withKnobs(recipe.knobs, given), { name, pixels } = photo, { cover, gist } = photo.measured ?? await measurePhoto(photo, hands), kind = kindOf(gist);
  const unlike = whyUnlike(gist, recipe);
  if (unlike) return { name, state: 'left', why: unlike, ran: false, picture: null, held: null, own: null, kind, needs: [], refusal: null };
  const own = ownOf(gist, recipe.front === 4 ? 'recipe 4' : hands.counted ?? 3), { memory, outcome, stopped } = await runWithNoModel(recipeForPhoto(recipe, own, knobs), photo, hands, { front: recipe.front, isRecipe: true, ...(hands.usual ? { usual: hands.usual } : {}) }, cutMeasured(ownBoxOf(gist)));
  const needs = [...new Set([...memory.steps.values()].map(({ tool }) => TOOL_NEEDS[tool]))];
  const row = (state: RecipeState, why: string, more: Partial<RecipeRow> = {}): RecipeRow => ({ name, state, why, ran: true, picture: null, held: null, own, kind, needs, refusal: null, ...more });
  if (stopped) {
    const detail = (stopped.detail || stopped.code).replace(/^Error:\s*/u, ''), line = stopped.line !== null && stopped.line > 1 ? ` in line ${(stopped.line - 1).toString()}` : '';
    return row('left', `It stopped${line}: ${firstOf(detail)}`, { refusal: detail, ...(['crashed', 'reply', 'busy', 'unavailable'].includes(stopped.code) ? { isMac: true as const } : {}) });
  }
  const { answer, printed, results } = outcome, pictures = results.flatMap((one) => (one.kind === 'picture' && !isKeptName(one.name) ? [one] : [])), [one] = pictures;
  if (answer?.did === 'refuse' || answer?.did === 'ask') return row('left', answer.say || 'It refused this photo.', { refusal: answer.say });
  if (!one || pictures.length > 1 || one.bytes.byteLength !== one.width * one.height * 4) { const why = !one ? 'It saved no picture.' : pictures.length > 1 ? 'It saved more than one picture: one photo gives one.' : 'What it made could not be read.'; return row('left', why, { refusal: `${why}${printed ? ` It printed: ${printed.slice(0, 600)}` : ''}` }); }
  const picture: Pixels = { width: one.width, height: one.height, data: new Uint8ClampedArray(one.bytes.buffer, one.bytes.byteOffset, one.bytes.byteLength) as Uint8ClampedArray<ArrayBuffer> }, mask = thingCover(memory, pixels) ?? cover;
  const held = heldByCode(name, pixels, picture, mask && ((size) => coverAt(mask, size)), recipe.program);
  if (held.never) return row('left', held.never, { held, refusal: held.never });
  const doubts = [...held.faults.map(({ why }) => why), ...[...memory.steps.values()].flatMap(({ doubt }) => doubt ?? []), ...signsOf(printed).map(signForPerson)];
  return row(doubts.length ? 'check' : 'good', said(doubts), { held, picture });
}

/** What only all results of one run show together: a ground that is not the one of the others, no shadow where they have one. */
export function amongRun(rows: readonly RecipeRow[]): RecipeRow[] {
  const made = rows.filter(({ held, picture }) => held && picture), late = new Map(amongOthers(made.map(({ held }) => held!)).map(({ faults }, n) => [made[n]!.name, faults.slice(made[n]!.held!.faults.length).map(({ why }) => why)] as const));
  return rows.map((row) => { const more = late.get(row.name) ?? []; return more.length ? { ...row, state: 'check', why: said([...(row.why ? [row.why.replace(/\.$/u, '')] : []), ...more]) } : row; });
}
