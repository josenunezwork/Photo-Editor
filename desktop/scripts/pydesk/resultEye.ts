/**
 * The end check of a program's result: first what code measures, then one look of a model at the whole and at the enlarged places, asked twice side
 * by side. It has a desk of its own, in which no program of a model runs, so that none can change what is measured and seen (desktop/python/glance.py).
 */
import { join } from 'node:path';

import { NoAnswer, type AnswerTokens } from '@/lib/automation/askChain/types';

import { MEASURE_MS } from './deskLimits';
import { EYE_PAGE, KINDS, TWO_PAGE } from './deskPages';
import type { DeskTools, Place } from './deskToolsPort';
import { isRecord } from './frames';
import { layOver } from './handIn';
import { LAYERED_FILE } from './layeredFile';
import { openPyDesk, type CellResult, type PyDesk } from './pyDesk';

/** Words, and pictures as JPEG files, in the order they are said. */
export type Said = string | { readonly jpeg: string };
export interface Question { readonly to: 'writer' | 'eye'; readonly about: 'program' | 'goOn' | 'crash' | 'redo' | 'look' | 'compare'; readonly page: string; readonly said: readonly Said[]; /** The step of the ladder that asks. Missing: the one that begins. */ readonly step?: 'sonnet' | 'opus' }
/** Throws where no answer comes. */
export type AskModel = (question: Question, signal: AbortSignal) => Promise<{ readonly text: string; readonly usd: number; /** Which model it was, where that is known. */ readonly by?: 'small' | 'large' | 'lead'; /** What its maker calls it. */ readonly model?: string; readonly tokens?: AnswerTokens }>;

export interface Finding {
  readonly id: string; readonly by: 'code' | 'eye'; readonly why: string; /** For the writer alone: how it is mended. */ readonly mend?: string;
  /** 2: the person would send it back. 1: small, and still the first thing that strikes one. */
  readonly weight: 1 | 2;
  /** Of the results, from 0. */
  readonly picture: number;
  readonly at: Place | null;
  /** Of the thing, 0 to 1, where a check counts it: so much is gone, or is wrong. The size of `at` says nothing of it. */
  readonly share?: number;
  /** It says only that something changed which nobody asked for. A repair and what follows from the wish look like that, too, so it is told and moves nothing. */
  readonly isUnasked?: true;
  /** A small thing at the first glance that names no small place: how it all feels is told and moves nothing. */
  readonly isVague?: true;
  /** Of the program, from 0: the one to do again. Null where nothing tells. */
  readonly stage: number | null;
}
export interface Judged { readonly findings: readonly Finding[]; /** Why nobody looked, or null. */ readonly unseen: string | null; /** Results that the look did not see, by name. */ readonly notSeen: readonly string[]; /** Checks that failed themselves. */ readonly broken: readonly string[]; readonly facts: readonly string[]; /** Given photos that could not be read for the checks. */ readonly unread?: readonly string[]; /** Of `doubted`, by number: what every look found right in the finished picture. */ readonly settled?: readonly number[]; /** All that speaks against it shows only on a close search, as both looks say in so many words. */ readonly isCloseOnly?: true; /** For the person to look at, beside all that: nothing is done again for it. */ readonly remarks?: readonly string[] }
/** What code found, and what a look at it shows. */
export interface Measured extends Omit<Judged, 'unseen'> { readonly shown: readonly Said[]; readonly sizes: readonly (readonly [number, number] | null)[] }
export interface SeenStage { readonly title: string; readonly picture: { readonly path: string; readonly width: number; readonly height: number } | null }
export interface MadeResult { /** Numbers the try. */ readonly name: string; readonly files: readonly string[]; readonly stages: readonly SeenStage[]; readonly goals: readonly string[]; readonly code: string; /** What a tool was not sure of in its own work, where nothing tells whether that went into the result. `line`: of the program. */ readonly doubted?: readonly Doubted[] }
export interface Doubted { readonly check: string; readonly why: string; readonly line: string }
/** `view`: null for a layered file without a finished picture. `outline`: the layers of a layered one. */
export interface GivenPhoto { readonly name: string; readonly says: string; readonly view: string | null; readonly outline?: string }
export interface ResultEye {
  readonly photos: readonly GivenPhoto[];
  readonly measure: (wish: string, made: MadeResult) => Promise<Measured>;
  /** What code found, and with it the doubts of one look of the small model, asked twice. */
  readonly look: (wish: string, made: MadeResult, measured: Measured, signal: AbortSignal) => Promise<Judged>;
  /** By two looks in both orders. `better`: at the place, and no worse as a whole. `worse`: as a whole, said both times. Neither where they do not agree or nobody answers. */
  readonly compare: (wish: string, older: MadeResult, newer: MadeResult, finding: Finding, signal: AbortSignal) => Promise<'better' | 'worse' | null>;
  /** The place of a finding, enlarged; nothing where it has none. */
  readonly closeUp: (made: MadeResult, finding: Finding) => Promise<readonly Said[]>;
  /** The first results, whole, and besides them these. */
  readonly wholeOf: (made: MadeResult, pictures: readonly number[]) => readonly Said[];
  readonly close: () => Promise<void>;
}

const isToolTaint = (error: unknown): boolean => error instanceof NoAnswer && 'why' in error && error.why === 'tool-attempted';
const MOST_SEEN = 600, TURNS = /\bcg\.(?:recolor|match|relight)\(/u, SETS_WORDS = /\.(?:text|multiline_text)\(|\bputText\(/u, MOST_LOOKED_AT = 4, QUESTIONS = {
  wish: 'Take the wish word by word: every thing, number, color, place, size, shape and manner that it names. Is each one there as it was asked?',
  edge: 'Go once round everything that was cut out or laid on. Does its outline break, fray or lose a part, does it carry a rim or rests of the old ground, or is an opening still filled?',
  light: 'Look at color and light. Did a color spill, stay behind in spots, or lose its folds and texture? Is something too dark, too pale or tinted against what is beside it?',
  stands: 'Does each thing stand where a real one would, level, with a soft shadow that begins at its foot? Or does it float, or look pasted on or drawn?',
  words: 'Copy out every word and number that was added. Is it what was meant, whole, spelled right, easy to read, and clear of everything else?',
  whole: 'Is a thing cut off, stretched or lost, or has a ground patches, seams or repeats?',
  same: 'Did something change that neither was asked for nor follows from what was asked?',
  first: 'Somebody sees it for the first time and knows nothing of the wish. Is there one place where the work shows: a patch, a smear, a rim of another color, a hole, a part cut off, a thing that floats or runs into another? Name the place and what is there. If there is none, grade fine.',
} as const;
/** For the person, where a look says no more than that something is wrong there, or nothing at all. */
const ABOUT: Readonly<Record<string, string>> = { wish: 'the wish', edge: 'the edges', light: 'color and light', stands: 'how things stand', words: 'the words', whole: 'whether all is whole', same: 'what nobody asked to change', first: 'the first sight of it' };
const GOAL = /^g(\d+)$/u;
/** A goal in its own words; null where the look asks about no such thing. */
const aboutOf = (q: string, goals: readonly string[]): string | null => { const nth = GOAL.exec(q), goal = nth && goals[Number(nth[1]) - 1]; return goal ? `“${goal}”` : Object.hasOwn(ABOUT, q) ? ABOUT[q]! : null; };
/** Only these are of how finely the work was done, and only they may be small enough to stand in the note of a result that is done. */
const FINE_WORK: ReadonlySet<unknown> = new Set(KINDS.slice(0, 4));
/** In case it does not say so by itself. */
const UNASKED = /nobody (?:has )?asked|(?:not|n[’']t|never) (?:been )?ask(?:ed)?\b|unasked|(?:unlike|different from|differs from) the (?:original|given)/iu;

const CLEAN = /\bnothing (?:stands out|shows|is (?:broken|wrong|out of place|seen|visible)|looks (?:wrong|odd))\b|\bno (?:patch|hole|fault|flaw|smear|seam|odd rim)\b|(?<!\bno )\bclean\b/iu, BUT = /\b(?:not|but|except|however|though|although|apart|yet|still|while)\b|n[’']t\b/iu;
const CLOSE = /\b(?:only|just)\b.*\b(?:clos(?:e|er|ely)|enlarged|zoom\w*|search\w*)\b/iu;
/** The sentence has to name such a fault, and that it is little: a model may fill in the field and mean another thing. */
const FINE_FAULT = /\b(?:nicks?|specks?|speckles?|flecks?|grains?|grainy|frayed|ragged|jagged|rough|notch(?:es)?|fringes?|halo|light rests|off-tone|tint)\b/iu, LITTLE = /\b(?:tiny|small|faint|slight|slightly|thin|fine|minute)\b/iu, OTHERWISE = /\b(?:not|no|nor|never|without|than|instead|missing|wrong|lost|gone)\b|n[’']t\b|["“”„]|\d|\b\p{Lu}{2,}\b/u;
/** Whether an answer says that a normal look finds nothing and a close search finds something fine, and no third thing. */
export function showsOnlyClose(see: string, kind: unknown): boolean {
  const all = see.trim().split(/(?<=[.!?])\s+/u), clean = all.filter((one) => /\bnormal look\b/iu.test(one) && CLEAN.test(one) && !BUT.test(one) && !CLOSE.test(one)), close = all.filter((one) => CLOSE.test(one) && !/\bnormal look\b/iu.test(one));
  return FINE_WORK.has(kind) && see.length <= MOST_SEEN && clean.length > 0 && close.length > 0 && clean.length + close.length === all.length && close.every((one) => FINE_FAULT.test(one) && LITTLE.test(one) && !OTHERWISE.test(one));
}
const answersOf = (text: string): readonly Record<string, unknown>[] => { const said = jsonIn(text); return isRecord(said) && Array.isArray(said.answers) ? said.answers.filter(isRecord) : []; };
const isGraded = ({ grade }: Record<string, unknown>): boolean => grade === 'fine' || grade === 'small' || grade === 'back';
const isAnswer = (one: Record<string, unknown>): boolean => typeof one.see === 'string' && isGraded(one);
/** Of most questions that are fine it need not say what it saw; of these it has to. */
const saysWhatIsThere = ({ see }: Record<string, unknown>): boolean => typeof see === 'string' && see.trim() !== '';
/** A look that says nothing of the wish or of the words has not looked at what counts. What it found is told all the same. */
const isLook = (text: string): boolean => ['wish', 'words'].every((id) => answersOf(text).some((one) => one.q === id && isAnswer(one) && saysWhatIsThere(one)));
/** Of one look, which has to answer all that it was asked. */
function isCloseIn(text: string, asked: readonly string[]): boolean {
  const all = answersOf(text);
  return asked.every((id) => all.some(({ q }) => q === id)) && all.every((one) => isAnswer(one) && (one.grade === 'fine' || (one.grade === 'small' && FINE_WORK.has(one.kind) && (one.q !== 'first' || showsOnlyClose(one.see as string, one.kind)))));
}

/** In whole pixels of the picture; null where hardly anything of it is left. */
function within([x0, y0, x1, y1]: Place, [width, height]: readonly [number, number]): Place | null {
  const left = Math.max(0, Math.floor(x0)), top = Math.max(0, Math.floor(y0)), right = Math.min(width, Math.ceil(x1)), bottom = Math.min(height, Math.ceil(y1));
  return right - left >= 4 && bottom - top >= 4 ? [left, top, right, bottom] : null;
}
const jsonIn = (text: string): unknown => { try { return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); } catch { return null; } };
const isPlace = (value: unknown): value is Place => Array.isArray(value) && value.length === 4 && value.every((one) => typeof one === 'number' && Number.isFinite(one)) && value[0] < value[2] && value[1] < value[3];

/** So much of a picture is no place any more. */
const MOST_OF_IT = 0.25;
function isSmallPlace(at: unknown, size: readonly [number, number] | null | undefined): boolean {
  const place = isPlace(at) && size ? within(at, size) : null;
  return place !== null && (place[2] - place[0]) * (place[3] - place[1]) < MOST_OF_IT * size![0] * size![1];
}

/** That a part is missing shows in the finished picture, whatever became of the cut-out on the way. A rough rim does not show for sure: two looks called one fine that a judge saw at a glance. So it stays told, as all else does. */
const SHOWS_IN_RESULT: ReadonlySet<string> = new Set(['parts']);
const stepsAsked = (doubted: readonly Doubted[]): readonly string[] => doubted.flatMap(({ check, line, why }, n) => (SHOWS_IN_RESULT.has(check)
  ? [`step${n + 1}: On the way, in the step ${JSON.stringify(line)}, a tool doubted its own cut-out: ${JSON.stringify(why)} Places in there are pixels of that step and not of the finished picture. A later step may have put the part back, or not. Where the end of the picture or another thing hides that side you cannot see it, and that is small, not fine. Find that thing in its given photo and say what it has at that side; then find it in the finished picture. Is that part there, whole, from end to end? This asks for nothing else: a rough edge belongs to the other questions. Grade fine only if you see the part there, and back if any of it is missing.`] : []));
const settledIn = (text: string, doubted: readonly Doubted[]): readonly number[] => { const said = jsonIn(text), answers: readonly unknown[] = isRecord(said) && Array.isArray(said.answers) ? said.answers : []; return doubted.flatMap(({ check }, n) => { const own = answers.filter((one) => isRecord(one) && one.q === `step${n + 1}`); return SHOWS_IN_RESULT.has(check) && own.length && own.every((one) => isRecord(one) && one.grade === 'fine' && saysWhatIsThere(one)) ? [n] : []; }); };

function answersIn(text: string, results: number, stages: number, sizes: readonly (readonly [number, number] | null)[], goals: readonly string[]): readonly Finding[] | null {
  const said = jsonIn(text);
  if (!isRecord(said) || !Array.isArray(said.answers) || !said.answers.length) return null;
  return said.answers.flatMap((one: unknown): Finding[] => {
    // A doubted step that is not fine stays told as its tool said it.
    if (!isRecord(one) || typeof one.q !== 'string' || /^step\d+$/u.test(one.q)) return [];
    const { at, grade, picture, q, stage, unasked } = one, isBack = grade === 'back', about = aboutOf(q, goals), own = saysWhatIsThere(one) ? one.see as string : '';
    const see = own !== '' ? own : GOAL.test(q) && about ? `Claude says that this is not so, and not why: ${about}.` : `Claude found a fault and did not say what it is${about ? `. It was asked about ${about}` : ''}.`;
    // What a small model sees at the first glance and calls small is a true fault where it names a small place; any other small thing is not worth a new stage.
    if (!isBack && !(grade === 'small' && q === 'first')) return [];
    const nth = Number.isInteger(picture) && Number(picture) >= 1 && Number(picture) <= results ? Number(picture) - 1 : 0;
    return [{ id: q, by: 'eye', why: see.slice(0, MOST_SEEN), weight: isBack ? 2 : 1, ...(isBack || isSmallPlace(at, sizes[nth]) ? {} : { isVague: true as const }), ...(q === 'same' || unasked === true || UNASKED.test(own) ? { isUnasked: true as const } : {}), picture: nth, at: isPlace(at) ? at : null, stage: Number.isInteger(stage) && Number(stage) >= 1 && Number(stage) <= stages ? Number(stage) - 1 : null }];
  });
}
/** What the looks say beside what they found: a goal that is missed by little, for the writer set it and the wish may not ask for it, and what no look gave an answer to. */
function besideIn(texts: readonly string[], asked: readonly string[], goals: readonly string[], found: readonly Finding[]): readonly string[] {
  const all = texts.flatMap(answersOf).filter(isGraded), silent = asked.filter((id) => !/^step\d+$/u.test(id) && !all.some(({ q }) => q === id)).flatMap((id) => aboutOf(id, goals) ?? []);
  const missed = goals.flatMap((goal, n) => {
    const id = `g${(n + 1).toString()}`, one = all.find(({ grade, q }) => q === id && grade === 'small');
    return one && !found.some((each) => each.id === id) ? [[`Not quite as the program set out: “${goal}”.`, (saysWhatIsThere(one) ? one.see as string : '').trim().slice(0, MOST_SEEN)].filter(Boolean).join(' ')] : [];
  });
  return [...missed, ...(silent.length ? [`Claude was asked about ${silent.join(', ')} and did not answer.`] : [])];
}
/** One finding a question: the heavier one, and of two alike the one that names more. */
function joined(all: readonly Finding[]): readonly Finding[] {
  const worth = ({ at, isVague, stage, weight }: Finding): number => weight * 4 + (at && !isVague ? 2 : 0) + (stage === null ? 0 : 1), best = new Map<string, Finding>();
  for (const one of all) { const key = `${one.by} ${one.id} ${one.by === 'code' ? one.why : ''}`, before = best.get(key); if (!before || worth(one) > worth(before)) best.set(key, one); }
  return [...best.values()];
}
/** What a stage after the last one that touched the place did cannot be the fault there; an earlier one, such as a mask, can. */
const blamed = (named: number | null, changedBy: readonly number[]): number | null => { const last = changedBy.at(-1) ?? null; return last === null ? named : named === null || named > last ? last : named; };

export async function openResultEye({ env, folder, photos: files, signal: until, store, tools }: { readonly env?: string; readonly folder: string; readonly photos: readonly string[]; readonly signal: AbortSignal; readonly store: string; readonly tools: DeskTools }, ask: AskModel, photoNames: readonly string[]): Promise<ResultEye> {
  const desk: PyDesk = await openPyDesk({ folder, photos: files, store, tools: { ...tools, close: () => undefined }, signal: until, ...(env ? { env } : {}) });
  let isFree: Promise<unknown> = Promise.resolve();
  /** One after the other: the desk runs one cell at a time, and a look and a comparison may go side by side. */
  const run = (code: string): Promise<CellResult> => { const mine = isFree.then(() => desk.run(code, { ms: MEASURE_MS })); isFree = mine.catch(() => undefined); return mine; };
  const glance = async (call: string): Promise<{ readonly said: unknown; readonly views: readonly string[] }> => {
    const { printed, views, why }: CellResult = await run(`import glance\nglance.${call}`);
    if (why !== null) throw new Error(`The result could not be measured. ${why}`);
    return { said: JSON.parse(printed.trim().split('\n').at(-1)!), views: views.map(({ file }) => join(folder, 'views', file)) };
  };
  const lay = async (from: string, name: string): Promise<string> => { await layOver(from, join(folder, 'given', name)); return name; };
  const nameOf = (made: MadeResult, picture: number): string => `${made.name}-${picture + 1}-${made.files[picture]!.split('/').at(-1)!}`;
  const texts = (value: unknown): readonly string[] => (Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string') : []);

  const photos: GivenPhoto[] = [], lost: string[] = [], wholes = new Map<string, (string | null)[]>();
  try {
    for (const name of photoNames) { const { said, views } = await glance(`given(${JSON.stringify(name)}, has_ruler=False, layered=${photoNames.filter((one) => LAYERED_FILE.test(one)).length})`); if (isRecord(said) && texts(said.unread).length) { lost.push(name); continue; } photos.push({ name, says: isRecord(said) ? String(said.says) : '', view: views[0] ?? null, ...(isRecord(said) && typeof said.outline === 'string' ? { outline: said.outline } : {}) }); }
    // A wish about nothing is never sent.
    if (lost.length && !photos.length) throw new Error('None of the photos can be read.');
  } catch (error) { await desk.close(); throw error; }
  const given = (): Said[] => photos.flatMap(({ name, says, view }): Said[] => (view ? [`Given: ${name} (${says}):`, { jpeg: view }] : []));

  const withStages = async (made: MadeResult, findings: readonly Finding[], sizes: readonly (readonly [number, number] | null)[]): Promise<readonly Finding[]> => {
    const seen: (readonly [number, string, number, number])[] = [];
    for (const [n, { picture }] of made.stages.entries()) if (picture) seen.push([n, await lay(picture.path, `${made.name}-stage-${n + 1}.jpg`), picture.width, picture.height]);
    const out: Finding[] = [];
    for (const one of findings) {
      const size = sizes[one.picture], at = one.at && size ? within(one.at, size) : null;
      // What an eye doubts can come from any stage: where nothing tells which, the last stands for it, so that it is written again.
      const named = (stage: number | null): number | null => stage ?? (one.by === 'eye' && made.stages.length ? made.stages.length - 1 : null);
      if (!at || !size) { out.push({ ...one, at: null, stage: named(one.stage) }); continue; }
      const { said } = await glance(`stages_at(${JSON.stringify(size)}, ${JSON.stringify(seen)}, ${JSON.stringify([at])}, ${JSON.stringify(photoNames)})`), by = Array.isArray(said) && Array.isArray(said[0]) ? said[0] as number[] : [];
      out.push({ ...one, at, stage: named(blamed(one.stage, by)) });
    }
    return out;
  };

  /** Words that a layered file holds only as pixels: they can never be changed there. */
  const wordsLost = async (wish: string, made: MadeResult, picture: number): Promise<readonly Finding[]> => {
    const named = made.files.map((_, n) => nameOf(made, n));
    for (const [n, file] of made.files.entries()) await lay(file, named[n]!);
    const { said } = await glance(`file_words(${JSON.stringify(named[picture])}, ${JSON.stringify([wish, ...made.goals])}, ${SETS_WORDS.test(made.code) ? 'True' : 'False'}, ${JSON.stringify(named.filter((_, n) => n !== picture && !LAYERED_FILE.test(made.files[n]!)))})`);
    return isRecord(said) ? [{ id: 'words', by: 'code', why: `The words in ${made.files[picture]!.split('/').at(-1)!} are only pixels: nobody can change them there as text.`, mend: 'Set each of them with cg.text and lay what it gives, unchanged, into the file with doc.add of a cg.doc: only so do they stay text.', weight: 2, picture, at: null, stage: null }] : [];
  };

  return {
    photos,
    measure: async (wish, made) => {
      const looked: Said[] = [], facts: string[] = [], broken: string[] = [], byCode: Finding[] = [], sizes: (readonly [number, number] | null)[] = [], unread = new Set<string>(lost);
      const seen: (string | null)[] = [];
      wholes.set(made.name, seen);
      for (const [n, file] of made.files.entries()) {
        const name = await lay(file, nameOf(made, n)), { said, views } = await glance(`result(${JSON.stringify(name)}, ${JSON.stringify(photoNames)}, ${JSON.stringify(made.goals)}, ${made.files.length}, ${JSON.stringify(wish)}, ${TURNS.test(made.code) ? 'True' : 'False'})`);
        seen.push(isRecord(said) && said.isPicture === true ? views[0]! : null);
        if (!isRecord(said) || said.isPicture !== true) { facts.push(`result ${n + 1} is a file that is not looked at; somebody named it ${JSON.stringify(file.split('/').at(-1)!)}`); sizes.push(null); continue; }
        const own = texts(said.facts), size = /^(\d+) wide, (\d+) high/u.exec(own[0] ?? '');
        sizes.push(size ? [Number(size[1]), Number(size[2])] : null);
        facts.push(...own.map((fact) => `result ${n + 1}: ${fact}`)); broken.push(...texts(said.broken));
        for (const one of texts(said.unread)) unread.add(one);
        if (n < MOST_LOOKED_AT) {
          // In a call of its own, for one puts up no more than six views.
          const close = await glance('feet_and_rims()');
          for (const [titles, files] of [[said.views, views], [isRecord(close.said) ? close.said.views : [], close.views]] as const) looked.push(...texts(titles).flatMap((title, k): Said[] => [`Finished picture ${n + 1}, ${title}:`, { jpeg: files[k]! }]));
          if (isRecord(close.said)) broken.push(...texts(close.said.broken));
        }
        for (const one of Array.isArray(said.findings) ? said.findings : []) if (isRecord(one)) byCode.push({ id: String(one.id), by: 'code', why: String(one.why), weight: 2, picture: n, at: isPlace(one.at) ? one.at : null, stage: null, ...(typeof one.share === 'number' ? { share: one.share } : {}) });
      }
      for (const [n, file] of made.files.entries()) if (LAYERED_FILE.test(file)) byCode.push(...await wordsLost(wish, made, n));
      const notSeen = made.files.flatMap((file, n) => (n < MOST_LOOKED_AT && seen[n] ? [] : [file.split('/').at(-1)!]));
      if (made.files.length > MOST_LOOKED_AT) facts.push(`you see the first ${MOST_LOOKED_AT} of ${made.files.length} results`);
      return { findings: await withStages(made, byCode, sizes), broken, facts, unread: [...unread], notSeen, shown: looked, sizes };
    },
    look: async (wish, made, { broken, facts, findings: byCode, notSeen, shown: looked, sizes, unread = [] }, signal) => {
      const doubted = made.doubted ?? [], goals = made.goals.map((goal, n) => `g${n + 1}: Is this true: ${JSON.stringify(goal)}`), questions = [...goals, ...Object.entries(QUESTIONS).map(([id, text]) => `${id}: ${text}`), ...stepsAsked(doubted)].join('\n');
      const words = `The wish: ${JSON.stringify(wish)}\n\nFacts:\n${[`${made.files.length} result${made.files.length === 1 ? '' : 's'}, ${photoNames.length} photo${photoNames.length === 1 ? '' : 's'} given`, ...facts].map((fact) => `- ${fact}`).join('\n')}\n\nThe stages of the program:\n${made.stages.map(({ title }, n) => `${n + 1}. ${JSON.stringify(title)}`).join('\n')}\n\nThe questions, by name:\n${questions}`, ids = questions.split('\n').map((one) => one.slice(0, one.indexOf(':')));
      if (!looked.length) return { findings: byCode, unseen: 'The result is no picture that can be looked at.', notSeen: [], broken, facts, unread };
      const look = async (): Promise<{ readonly found: readonly Finding[]; readonly text: string; readonly settled: readonly number[]; readonly isClose: boolean; readonly isLook: boolean } | null> => {
        const { text } = await ask({ to: 'eye', about: 'look', page: EYE_PAGE, said: [...given(), ...looked, words] }, signal), found = answersIn(text, Math.min(made.files.length, MOST_LOOKED_AT), made.stages.length, sizes, made.goals);
        return found && { found, text, settled: settledIn(text, doubted), isClose: isCloseIn(text, ids), isLook: isLook(text) };
      };
      const [first, second] = await Promise.allSettled([look(), look()]);
      signal.throwIfAborted();
      if ([first, second].some((one) => one.status === 'rejected' && isToolTaint(one.reason))) {
        return { findings: byCode, unseen: 'Nobody could look at the result.', notSeen: [], broken, facts, unread, settled: [] };
      }
      const heard = [first, second].flatMap((one) => (one.status === 'fulfilled' && one.value ? [one.value] : [])), doubts = await withStages(made, joined(heard.flatMap(({ found }) => found)), sizes);
      // One look alone settles nothing, nor do two that did not see every result.
      const settled = heard.length === 2 && heard.every((one) => one.isLook) && !notSeen.length ? heard[0]!.settled.filter((n) => heard[1]!.settled.includes(n)) : [];
      const looks = heard.filter((one) => one.isLook).length, isCloseOnly = looks === 2 && !notSeen.length && !byCode.length && doubts.length === 1 && heard.every(({ isClose }) => isClose);
      const beside = looks ? besideIn(heard.filter((one) => one.isLook).map(({ text }) => text), ids, made.goals, doubts) : [], remarks = beside.length ? { remarks: beside } : {};
      // Two looks may have found two small things, and both are told.
      if (isCloseOnly) return { findings: [{ ...doubts[0]!, why: [...new Set(heard.flatMap(({ found }) => found.map(({ why }) => why)))].join(' ') }], unseen: null, notSeen, broken, facts, unread, settled, isCloseOnly, ...remarks };
      return { findings: [...byCode, ...doubts], unseen: looks ? null : 'Nobody could look at the result.', notSeen: looks ? notSeen : [], broken, facts, unread, settled, ...remarks };
    },
    compare: async (wish, older, newer, { at, picture, why }, signal) => {
      const before = nameOf(older, picture), after = newer.files[picture] ? nameOf(newer, picture) : null;
      const isSeen = wholes.get(older.name)?.[picture] && wholes.get(newer.name)?.[picture];
      if (!after || !isSeen || newer.files.length < older.files.length) return null;
      const asked = async (isNewFirst: boolean): Promise<'better' | 'worse' | null> => {
        const names = isNewFirst ? [after, before] : [before, after], { said, views } = pairs[isNewFirst ? 1 : 0]!;
        const answer = jsonIn((await ask({ to: 'eye', about: 'compare', page: TWO_PAGE, said: [`The wish: ${JSON.stringify(wish)}\nThe fault: ${JSON.stringify(why)}`, ...(isRecord(said) ? texts(said.views) : []).flatMap((title, n): Said[] => [`${title}:`, { jpeg: views[n]! }])] }, signal)).text), mine = names.indexOf(after) + 1;
        if (!isRecord(answer)) return null;
        return answer.place === mine && (answer.whole === mine || answer.whole === 0) ? 'better' : answer.whole === 3 - mine ? 'worse' : null;
      };
      // The place counts in the older one.
      const pairs = [await glance(`two(${JSON.stringify(before)}, ${JSON.stringify(after)}, ${at ? JSON.stringify(at) : 'None'})`)];
      pairs.push({ said: pairs[0]!.said, views: pairs[0]!.views.flatMap((_, n, all) => all[n % 2 ? n - 1 : n + 1] ?? []) });
      const said = await Promise.allSettled([asked(false), asked(true)]);
      signal.throwIfAborted();
      if (said.some((one) => one.status === 'rejected' && isToolTaint(one.reason))) return null;
      const [first, second] = said.map((one) => (one.status === 'fulfilled' ? one.value : null));
      return first === second ? first ?? null : null;
    },
    wholeOf: ({ name }, pictures) => (wholes.get(name) ?? []).flatMap((jpeg, n): Said[] => (jpeg && (n < MOST_LOOKED_AT || pictures.includes(n)) ? [`Result ${n + 1}, all of it:`, { jpeg }] : [])),
    closeUp: async (made, { at, picture }) => {
      if (!at) return [];
      const { views } = await glance(`place(${JSON.stringify(nameOf(made, picture))}, ${JSON.stringify(at)})`);
      return ['The place, enlarged:', { jpeg: views[0]! }];
    },
    close: () => desk.close(),
  };
}
