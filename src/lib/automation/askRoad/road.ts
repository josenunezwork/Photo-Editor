/**
 * One road from a wish to a result. A writer answers with one program, it runs with its photo tools (passes.ts), somebody who did
 * not make it looks close, and what they would send back goes to the writer. The loop is the one of every wish
 * (program/writeProgram.ts); here stands who is asked, and when nobody needs to be.
 */
import { view } from '@/lib/automation/askChain/shown';
import { NoAnswer, NotSent, type Box, type ModelAsk, type Pixels } from '@/lib/automation/askChain/types';
import type { FoundThing } from '@/lib/automation/askDesk/found';
import { lookAgain, type AgainJob } from '@/lib/automation/askLook/again';
import { isCutsOnly } from '@/lib/automation/askLook/cutsOnly';
import { isLightOnly } from '@/lib/automation/askLook/lightOnly';
import type { Doubt, Finished, Looked } from '@/lib/automation/askLook/look';
import { pairOf } from '@/lib/automation/askLook/pairs';
import { signsOf as measuredIn } from '@/lib/automation/askLook/signs';
import { breakerFor } from '@/lib/automation/crafts/providerBreaker';
import type { Look } from '@/lib/automation/program/programLook';
import { keptIn, picturesFor, programIn, promptFor, PROGRAMS_AFTER_A_LOOK, PROGRAMS_FOR_A_WISH, type EarlierTry, type ProgramTask, type SeenPicture } from '@/lib/automation/program/programTask';
import { BY_THE_SMALL, writeProgram, WriterError, type Who, type WishJob, type WrittenProgram } from '@/lib/automation/program/writeProgram';
import { ProgramBoxError, type Front, type ProgramBoxOutcome, type ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import { KEPT, lineKeyIn, nameOfOut } from '@/lib/automation/programBox/keptNames';
import { forgetKeptNames, isStandInAnswer, withoutKeptNames, type KeptShelf } from '@/lib/automation/programBox/keptShelf';
import { namesOf } from '@/lib/automation/programBox/manyNames';
import { seenEdge, toldPlace } from '@/lib/automation/programBox/seenUnit';
import { sized, toldDoubt } from '@/lib/automation/askDesk/placeTold';
import { signsOf } from '@/lib/automation/programBox/seenWords';

import { countNoun } from '@/lib/shell/copyFormat';


import { withoutEmpty } from './bestLeft';
import { FEWEST_ASKS, type ToolPorts } from './contract';
import { cropCuts } from './cropCuts';
import { cropForRemoval } from './cropTold';
import { finishedIn, type Compare, MOST_LOOKED_AT, standingIn, tooSmall } from './finishedIn';
import { lookHere, type LookPort } from './overLook';
import { isEmptied } from './emptied';
import { foundFirst, type KeptFiles, type Lent } from './foundFirst';
import { endInWords, isUntouched, withoutHeld } from './neverOut';
import { neverSaved } from './neverSaved';
import { cardOf, newMemory, NotDrawnYet, runInPasses, type Memory, type PassJob, type Step } from './passes';
import { leftOutSaid } from './wishWritten';
import { loneIn, photosOf } from './photosOf';
import { plainlyNot, plainlySaid } from './plainlyNot';
import { namesAPlace, thingsOf } from './unasked';
import { besideNo, goneIn, isIn, looksOf, losesGood, olderOf, stepsIn, withOthers, withPlaces, type Judgement, type SeenOne } from './whatStands';
import { isMany, isRefusedIn, unmadeIn, unmadeSaid, withoutThem, type Without } from './withoutOne';
import { coverOn, refusedOn } from './wrongIn';

export interface RoadJob extends Omit<PassJob, 'memory' | 'run' | 'standsBy'> {
  /** `kept`: files that only the box reads, besides the given ones (foundFirst.ts); with a shelf it also hears of each result as it leaves the box, and says true of what is kept there. `front`: the one below, handed on with every program. */
  readonly run: (...given: [...Parameters<PassJob['run']>, kept?: KeptFiles & { readonly onResult?: (result: ProgramBoxResult) => unknown }, front?: Front]) => ReturnType<PassJob['run']>;
  /** Of an earlier sentence about the same files: what was done then is not done again. */
  readonly memory?: Memory;
  /**
   * What the programs of this wish keep for each other, and what the road lays beside it: the masks that were found, `result` when a look sends
   * one back, `refused` of a cut that was. It goes on with the next sentence about the same files, as `memory` does. Its list is among the files
   * that the box reads, so only a door whose programs find `keep` and `kept` hands one in; without it nothing is kept and no writer is told of it.
   */
  readonly shelf?: KeptShelf;
  /** Beside a shelf: the kept recipes, what each photo brings, the project's note and the brand. */
  readonly recipes?: Lent;
  /** The commands, in words. */
  readonly page: string;
  /** The front that `page` is written for: whoever hands the guide on says it with it. Without a word it is 3. */
  readonly front?: Front;
  readonly task: ProgramTask;
  /** The given photos, each a small picture of its own: places are read off them. */
  readonly pictures: readonly SeenPicture[];
  readonly files: readonly string[];
  /** What the lists among them say, for whoever compares lettering. */
  readonly lists: string;
  readonly write: (prompt: string, pictures: readonly SeenPicture[], who: Who, signal: AbortSignal) => Promise<string>;
  /** Every word in several given Photoshop files (wordsInFiles). */
  readonly wordsIn?: () => Promise<string>;
  /** The look at an answer, a list, layers or very many pictures, and at a program that only looked. */
  readonly glance: WishJob['lookAt'];
  /** Whether such a look goes to the writer, or only a sign that our own code finds; and whether a picture that no photo tool had a hand in is looked at close, too. */
  readonly look: WishJob['look'];
  /** Who measures and looks close: in the app away from the window. */
  readonly eyes?: LookPort;
  /** New layers as the picture they make on the open photo, for whoever looks close. */
  readonly together?: (outcome: ProgramBoxOutcome) => ProgramBoxOutcome;
  /** What stands out in a photo, where the model for it is on this Mac already: null where it is not, and nothing is offered for it. */
  readonly standsOut?: (photo: Pixels, signal: AbortSignal) => Promise<Uint8Array | null>;
  /** What stands in the photo, looked for on this Mac, often before the wish was sent (askDesk/found.ts). */
  readonly things?: (photo: Pixels, signal: AbortSignal) => Promise<readonly FoundThing[]>;
  /** Hears that a result has another in its place, with a fault mended in it. */
  readonly onMended?: (was: ProgramBoxOutcome, now: ProgramBoxOutcome) => void;
  readonly jpeg: (picture: Pixels) => Promise<Uint8Array<ArrayBuffer>>;
  readonly onStage: WishJob['onStep'];
  /** Hears of what stands so far, each time that changes: who stops now keeps this, and what was paid for it. Without `looks` nobody has looked yet. */
  readonly onStands?: (stands: Omit<RoadEnd, 'memory'>) => void;
}
export interface RoadEnd extends WrittenProgram { /** Of each finished picture that was looked at close; what is still in doubt is told to the person. */ readonly looks: readonly Looked[]; readonly memory: Memory; /** For the person, after a second look: what nobody looked at again. Without it there was none. */ readonly notes?: readonly string[]; /** The steps of the photo tools that what is handed out was made with. */ readonly used?: readonly Step[]; /** The photos whose pictures were left out. */ readonly gone?: ReadonlySet<string>; /** The recipes that its program declared, and what it learned for the project: to be proposed to the person, for nothing of it is kept here. */ readonly declared?: Declared }
type Declared = ReturnType<Lent['declaredIn']>;

/** What is not what they asked for weighs more than a bad place in it. */
const WHOLE = 2;
/** Close pictures of faults that go to the writer. */
const MOST_SHOWN = 4;

const faultsOf = (looks: readonly Looked[]): number => looks.reduce((all, { doubts }) => all + (doubts ?? []).reduce((sum, { isMissed, place }) => sum + (place && !isMissed ? 1 : WHOLE), 0), 0);
/** What a new program may cure. A fault at an edge goes to the tool that owns it (askLook/mended.ts), and what is left of it is told; but a filling with one is not given out, so its place needs another way. And a picture that would be held back for it is its writer's to mend first (`held`). */
const forWriter = (looks: readonly Looked[], filled: readonly Step[], held: ReadonlySet<string>, files: readonly string[], made: readonly ProgramBoxResult[]): Looked[] => looks.map((one) => {
  const isSent = (doubt: Doubt): boolean => !doubt.isFaint && ((!doubt.kind && !doubt.isSlight) || held.has(one.name) || filled.some((step) => isIn(step, doubt) && looksOf(step, looks, files, made, true).includes(one)));
  // A faint one begins no round, and goes along with what does.
  return { ...one, doubts: one.doubts && (one.doubts.some(isSent) ? one.doubts.filter((doubt) => doubt.isFaint || isSent(doubt)) : []) };
});
/** Between two results: one that nobody saw is no better than one with a real fault. */
const riskOf = (looks: readonly Looked[]): number => faultsOf(looks) + looks.filter(({ doubts }) => doubts === null).length * WHOLE;
const said = (box: Box): string => toldPlace(box, null, 'own');

/** At most so many at once: the model on this Mac takes much memory, and a provider sends too many back. */
function lane<A extends unknown[], T>(most: number, work: (...all: A) => Promise<T>): (...all: A) => Promise<T> {
  const waiting: (() => void)[] = [];
  let free = most;
  return async (...all) => {
    if (free > 0) free -= 1; else await new Promise<void>((go) => { waiting.push(go); });
    try { return await work(...all); } finally { const next = waiting.shift(); if (next) next(); else free += 1; }
  };
}
/** One that is busy is asked again a little later: nobody mends a program for that. One that stays away is let be for a while. */
const breaker = (): ReturnType<typeof breakerFor> => breakerFor((error) => (error instanceof NotSent ? { kind: 'busy', afterMs: error.afterMs } : null));
export const askInLanes = (ask: ToolPorts['ask'], most = FEWEST_ASKS): ToolPorts['ask'] => lane(most, breaker()(ask));
const inLanes = ({ ask, cutout, paint, ...more }: ToolPorts): ToolPorts => ({ ...more, cutout: lane(1, cutout), ask: askInLanes(ask, more.asks), ...(paint ? { paint: lane(4, breaker()(paint)) } : {}) });

/** Without an answer nobody has looked: that is told, and the result is not lost with it. */
export const eyesOf = (ask: ToolPorts['ask'], signal: AbortSignal, model: ModelAsk['model'] = 'small') => async (question: Omit<ModelAsk, 'model'>): Promise<string | null> => { try { return (await ask({ ...question, model }, signal)).text; } catch (error) { if (error instanceof NoAnswer && !signal.aborted) return null; throw error; } };

const NOT_CLEAN = (why: string): string => `It could not be taken away cleanly, so your photo is as it was. ${why.replace(/[.\s]*$/u, '.')} What lies behind it has to be drawn there by an image model.`;
/** Of many the number says more than their names. */
const NOT_AGAIN = (names: readonly string[]): string => (names.length > 2 ? `${countNoun(names.length, 'picture')} were not looked at a second time.` : `Not looked at a second time: ${namesOf(names)}.`);
export interface AgainOver extends Pick<RoadJob, 'glance' | 'jpeg' | 'lists' | 'onStage' | 'page' | 'pictures' | 'signal' | 'task' | 'wish'> {
  readonly first: WrittenProgram; readonly files: readonly string[]; readonly photo: RoadJob['photo'];
  readonly ask: ReturnType<typeof eyesOf>; readonly decide: ReturnType<typeof eyesOf>; /** Every word in several Photoshop files (wordsInFiles). */ readonly wordsIn: () => Promise<string>; readonly write: (prompt: string, pictures: readonly SeenPicture[], who: Who) => Promise<string>; readonly run: (program: string) => Promise<ProgramBoxOutcome>;
  readonly finished: (outcome: ProgramBoxOutcome) => Promise<readonly Finished[]>;
  /** The close look at what a photo tool had a hand in (askLook/again.ts). */
  readonly over?: AgainJob<WrittenProgram>['over'];
  /** Hears of a result that is sent back, before its writer is asked. */
  readonly onSentBack?: (from: WrittenProgram) => void;
}
/** The second look at a result that nobody has looked at close yet (askLook/again.ts), and one more program when it finds something. A finished result is never lost by it. */
export async function seenAgain({ ask, decide, files, finished, first, glance, jpeg, lists, onSentBack, onStage, over, page, photo, pictures, run, signal, task, wish, wordsIn, write }: AgainOver): Promise<Pick<RoadEnd, 'doubts' | 'looks' | 'notes' | 'outcome' | 'program'> & { /** What nobody looked at, as the notes say. */ readonly unseen: readonly string[] }> {
  try {
    const { checked, looks, one, signs, told, unseen } = await lookAgain({
      wish, files, lists, first, kept: first.doubts, finished, photo, ask, decide, ...(over ? { over } : {}),
      cameOut: async (outcome) => (await glance(outcome, 1)).words, about: async () => [task.about, await wordsIn()].filter(Boolean).join('\n'),
      anew: async (from, doubt, close, who): Promise<WrittenProgram | null> => {
        const earlier: EarlierTry[] = [{ program: from.program, happened: doubt, pictures: close && pictures.length ? [{ jpeg: await jpeg(close), width: close.width, height: close.height }] : [] }];
        try {
          onStage('mending'); onSentBack?.(from);
          const program = programIn(await write(promptFor(page, task, earlier, 1), picturesFor(pictures, earlier), who));
          if (program === '') return null;
          onStage('running');
          return { program, outcome: await run(program), doubts: [] };
        } catch (error) { if (signal.aborted || !(error instanceof ProgramBoxError || error instanceof WriterError || error instanceof NoAnswer)) throw error; return null; }
      },
    });
    const outcome = await withoutEmpty(wish, [first.outcome, one.outcome], files, photo);
    return { program: outcome === first.outcome ? first.program : one.program, outcome, doubts: signs, looks: [...looks.filter(({ answered, doubts }) => doubts?.length || answered?.length), ...[...told.doubts, ...checked].map(({ name, why }): Looked => ({ name, doubts: [{ place: null, why }], close: { places: [], isPair: false, ground: null } }))], notes: unseen.length ? [NOT_AGAIN(unseen)] : [], unseen };
  } catch (error) {
    if (signal.aborted) throw error;
    const unseen = first.outcome.results.length ? first.outcome.results.map(({ name }) => name) : files;
    return { ...first, outcome: await withoutEmpty(wish, [first.outcome], files, photo), looks: [], notes: [NOT_AGAIN(unseen)], unseen };
  }
}

/** Whether somebody who looked close found a fault in a place that `clear` filled. */
const faultIn = (step: Step, looks: readonly Looked[], files: readonly string[], made: readonly ProgramBoxResult[]): string | null => looksOf(step, looks, files, made).flatMap(({ doubts }) => doubts ?? []).find((doubt) => !doubt.isFaint && isIn(step, doubt))?.why ?? null;
/** Something of what was to go is still there. Then the filling is no bad one, it only did not reach that far, and the rest can be taken away on top of it. */
const REST = /\b(?:remnants?|left ?overs?|left over|remains?|remaining|residue|traces?|fragments?|still (?:visible|there|shows?|left|in place|partly)|(?:is|are|was|were) (?:still )?left\b)/iu;
const STILL_THERE = (why: string): string => `clear: it was filled, but something of what was to go is still there, says somebody who looked at it: ${why} Take that away too: \`clear\` once more on the picture it made, with a box of its own around the rest and some ground on each side.`;
/** A picture or an outline was paid for and came. The cent for a look at a free cut-out, or an outline that never came, is no reason to hand out what is bad. */
const hasBought = ({ steps }: Memory): boolean => [...steps.values()].some(({ made, state, tool, usd }) => state === 'done' && made !== null && ('thing' in made ? made.thing.exact : tool === 'imagine' && usd > 0));
/** A filling is free, so it is never kept with a fault in it: the photo stays as it is, and the person hears what a clean one needs. What was paid for and came, and the good ones of many, stay with their doubts. */
function withoutBadFill(end: RoadEnd, filled: readonly Step[], files: readonly string[]): RoadEnd {
  const { outcome } = end, why = outcome.results.length === 1 && !hasBought(end.memory) ? filled.map((step) => faultIn(step, end.looks, files, outcome.results)).find((one) => one !== null) : undefined;
  return why ? { ...end, looks: [], outcome: { ...outcome, results: [], answer: { did: 'refuse', value: null, say: NOT_CLEAN(why) } } } : end;
}

/** No filling passed and no other way worked: the person hears where it failed, and not only that it did. */
function cannotClear({ steps }: Memory): string | null {
  const why = [...steps.values()].filter(({ state, tool }) => tool === 'clear' && state === 'refused').at(-1)?.said.replace(/^clear: /u, '').replace(/\s*`imagine`[^`]*$/u, '');
  return why ? NOT_CLEAN(why[0]!.toUpperCase() + why.slice(1)) : null;
}

/** What its writer reads and sees of a result that would be sent back. `isWorse`: than one before it, whose close pictures are worth the room more. */
/** What refused cuts found, on the small photo that their writer knows: who mends a mask must see it. */
const MOST_REFUSED = 2;
const refusedBy = ({ detail }: ProgramBoxError, { steps }: Memory): Step[] => [...steps.values()].filter(({ nearly, of, said, state }) => state === 'refused' && nearly && nearly.is !== 'other' && !of.startsWith('what ') && detail.includes(said.slice(0, 60)));
async function refusedCuts(error: ProgramBoxError, memory: Memory, photo: RoadJob['photo'], jpeg: RoadJob['jpeg']): Promise<SeenPicture[]> {
  const all = refusedBy(error, memory).slice(-MOST_REFUSED);
  return (await Promise.all(all.map(async ({ nearly, of, words }) => { const from = await photo(of); if (!from) return []; const now = refusedOn(from, nearly!.thing); return [{ jpeg: await jpeg(now), width: now.width, height: now.height, shows: `${of} again, just as large, with a pink line round what the refused cutOut of “${words}” found` }]; }))).flat();
}
async function sentBack(seen: readonly { readonly finished: Finished; readonly looked: Looked }[], memory: Memory, jpeg: RoadJob['jpeg'], isWorse: boolean, more = '', front: Front = 3): Promise<Look> {
  const bad = seen.filter(({ looked }) => looked.doubts?.length), close = bad.flatMap(({ looked: { doubts, name } }) => doubts!.flatMap(({ place, why }) => (place ? [{ pixels: pairOf(place), shows: `${name} close, inside ${said(place.box)}: ${why}` }] : []))).slice(0, MOST_SHOWN);
  const shown = [...bad.slice(0, isWorse ? 1 : 2).map(({ finished: { name, now } }) => ({ pixels: view(now, '', undefined, seenEdge(front)).pixels, shows: `${name}, the whole of it` })), ...(isWorse ? [] : close)];
  return {
    words: [
      'It ran to its end, but it does not reach the person yet. Somebody who did not make it looked at the result, whole and close, and says that the person would send it back:',
      ...bad.flatMap(({ finished: { now }, looked: { doubts, name } }) => sized(doubts!, now).map(({ hint, place, why }) => `- ${name}${place ? `, inside ${front === 4 ? toldDoubt({ place }, 4) : `${said(place.box)} of its own pixels`}` : ''}: ${why}${hint ? ` ${hint}` : ''}`)),
      ...(more ? [more] : []),
      `What the photo tools did:\n${cardOf(memory)}`,
      `Look yourself, find what caused it and cure the cause. What imagine drew wrong: change its words, for the same words give the same picture again; or mend that one place of its picture with a second imagine and \`at\`. An edge: the words or the box of ${front === 4 ? '`find`' : 'cutOut'}. A place, a size, a shadow, lettering: your own numbers. What nobody asked for goes back to how the photo has it: ${front === 4 ? '`background` without `at` and `fills`' : '`newGround`, or `stand(thing)` without numbers'}. Leave the words and boxes of what was right as they are.`,
    ].join('\n'),
    pictures: await Promise.all(shown.map(async ({ pixels, shows }) => ({ jpeg: await jpeg(pixels), width: pixels.width, height: pixels.height, shows }))),
  };
}

const ALL_AGAIN = 'The next program saves the pictures of all photos under the same names, not only the one it mends.';
const ALL_LOST = 'What it had saved before that is lost with it: the next program makes the pictures of all photos, not only this one.';
/** Before the first question: what stands in the one photo goes to the writer with numbers, and the box can take it by them. */
async function withNumbers(job: RoadJob): Promise<RoadJob> {
  const { jpeg, pictures, run, task } = job, first = task.inLines && pictures.length ? await foundFirst(job) : null;
  if (!first) return job;
  const { height, width } = first.sheet;
  // On a shelf they lie with all else that is kept, and its files go in with every program.
  if (job.shelf) first.lay(job.shelf);
  return { ...job, pictures: [...pictures, { jpeg: await jpeg(first.sheet), width, height, shows: 'what is found, with numbers' }], task: { ...task, pictures: pictures.length + 1, found: first.words }, run: (program, tools, kept, front) => run(program, tools, kept ?? first.kept, front) };
}
/** Whoever looked, and where nobody did: a given picture that has no finished one is named. */
export async function takeRoad(job: RoadJob): Promise<RoadEnd> {
  const end = await roadOf(job), lone = loneIn(job.wish, job.files, end.outcome, end.looks, end.doubts);
  return lone.length ? { ...end, looks: [...end.looks, ...lone] } : end;
}
async function roadOf(given: RoadJob): Promise<RoadEnd> {
  const job = await withNumbers(given);
  const { eyes = lookHere, files, front, glance, jpeg, lists, look: gear, memory = newMemory(), onMended, onStage, onStands, page, photo, pictures, recipes, shelf, signal, together = (one) => one, wish, write } = job, ports = inLanes(job.ports);
  // These two are of the wish before, and a mend would go on from them.
  for (const own of ['result', 'refused']) shelf?.pictures.delete(own);
  /** With a shelf a mend is told what stands on it, and goes on from there. */
  const task: ProgramTask = shelf ? { ...job.task, about: [job.task.about, recipes?.told].filter(Boolean).join('\n'), kept: () => shelf.told() } : job.task;
  const judged: Judgement[] = [];
  /** What the pass that is running has kept so far, and whether it was handed a stand-in. Each pass begins anew: the one without a stand-in counts. */
  const caught: ProgramBoxResult[] = [];
  let hadStandIn = false, keptLast: readonly string[] = [];
  /** What a kept thing was made with, so that a program which goes on from it is looked at, held back and told of like one that did all of it itself. */
  const madeWith = new Map<string, { readonly used: readonly Step[]; readonly usesTools: boolean; readonly learned: Declared['learned'] }>();
  /** By program, and what the kept things that the running one goes on from had learned. */
  const declaredBy = new Map<string, Declared>(), learnedBefore = new Map<string, unknown>(), declaredOf = (text: string): Pick<RoadEnd, 'declared'> => { const said = declaredBy.get(text); return said && (said.recipes.size || said.learned.size) ? { declared: said } : {}; };
  /** The photo of a step, which may have worked on a kept thing. */
  const photoOf = (name: string): Promise<Pixels | null> => { const own = shelf?.under(name); return own ? Promise.resolve(own.pixels) : photo(name); };
  /** What each program asked of the photo tools. */
  const askedBy = new Map<string, Step[]>(), noting = (steps: Step[], onFill?: (step: Step) => void, onKept?: (usesTools: boolean) => void): PassJob['run'] => async (one, tools) => {
    caught.length = 0; hadStandIn = false; learnedBefore.clear();
    const lies = shelf?.files((kept) => { caught.push(kept); }), shelfFiles = lies && { ...lies, isShelf: true as const, names: [...lies.names, ...recipes?.files.names ?? []], read: (name: string) => {
      const before = name.endsWith('.png') ? madeWith.get(name.slice(KEPT.length, -4)) : undefined;
      if (before) { for (const step of before.used) { if (!steps.includes(step)) steps.push(step); if (step.tool === 'clear') onFill?.(step); } onKept?.(before.usesTools); for (const [key, one] of before.learned) learnedBefore.set(key, one); }
      return lies.read(name) ?? recipes?.files.read(name) ?? null;
    } };
    const outcome = await job.run(one, { ...tools, answer: async (...asked) => { const given = await tools.answer(...asked), step = typeof given.header.step === 'string' ? memory.steps.get(given.header.step) : undefined; if (isStandInAnswer(given)) hadStandIn = true; if (step && !steps.includes(step)) steps.push(step); if (step?.tool === 'clear') onFill?.(step); return given; } }, shelfFiles, front);
    // Nothing that is called like a kept thing is a result a person gets.
    const left = shelf ? withoutKeptNames(outcome.results) : outcome.results;
    return left.length === outcome.results.length ? outcome : { ...outcome, results: left };
  };
  /** One program in its passes. With a shelf, what it kept is taken in when it is over; of one that stopped with a stand-in in hand only what it kept before that. */
  const inPasses = async (text: string, passes: PassJob): Promise<ProgramBoxOutcome> => {
    if (!shelf) return runInPasses(text, passes);
    // The same name may hold another picture by now.
    forgetKeptNames(memory.prints);
    const over = (error?: unknown): void => {
      // A recipe and what was learned are no things on the shelf, and of a program that stopped neither counts.
      const isDeclared = ({ name }: ProgramBoxResult): boolean => { const kept = nameOfOut(name); return kept !== null && kept.startsWith('~') && lineKeyIn(kept) === null; }, all = caught.splice(0), now = error ? undefined : recipes?.declaredIn(all.filter(isDeclared));
      declaredBy.set(text, { recipes: now?.recipes ?? new Map(), learned: new Map([...learnedBefore, ...now?.learned ?? []]) });
      keptLast = shelf.takeIn(all.filter((one) => !isDeclared(one)), hadStandIn || error instanceof NotDrawnYet).names;
      for (const name of keptLast) madeWith.set(name, { used: askedBy.get(text) ?? [], usesTools, learned: declaredBy.get(text)!.learned });
    };
    try { const outcome = await runInPasses(text, { ...passes, photo: photoOf, madeThing: (name, on) => shelf.madeThing(name, on) }); over(); return outcome; }
    catch (error) { if (error instanceof ProgramBoxError && error.code !== 'cancelled' && !signal.aborted) over(error); throw error; }
  };
  /** One that is called done and left nothing goes back to its writer like any other mistake. */
  const cameOf = async (text: string, passes: PassJob): Promise<ProgramBoxOutcome> => { const outcome = await inPasses(text, passes), lost = neverSaved(text, outcome, front); if (lost) throw new ProgramBoxError('program', lost); return outcome; };
  /** What a refused cut had lies on the shelf as `refused`, with where it is wrong, unless the program kept one under that name itself. */
  const layRefused = async (error: ProgramBoxError): Promise<void> => {
    const { nearly, of } = refusedBy(error, memory).at(-1) ?? {}, from = shelf && nearly && of !== undefined && !keptLast.includes('refused') ? await photoOf(of) : null;
    if (shelf && nearly && of !== undefined && from) { shelf.layMask('refused', coverOn(nearly.thing, from), from, of, nearly.wrong ?? []); madeWith.delete('refused'); }
  };
  /** The picture that a look sends back lies on the shelf as `result`. Of several pictures none is the one, and layers are not the picture they make. */
  const layResult = ({ results }: ProgramBoxOutcome, used: readonly Step[], text: string): void => {
    const [one, ...more] = results;
    if (!shelf || more.length || one?.kind !== 'picture' || one.packed) return;
    shelf.lay('result', { width: one.width, height: one.height, data: new Uint8ClampedArray(one.bytes.buffer as ArrayBuffer, one.bytes.byteOffset, one.bytes.byteLength) }); madeWith.set('result', { used, usesTools: used.length > 0, learned: declaredBy.get(text)?.learned ?? new Map() });
  };
  /** Photos that were left out of an outcome before anybody looked at it. */
  const goneOf = new WeakMap<ProgramBoxOutcome, ReadonlySet<string>>(), madeBy = (text: string, outcome: ProgramBoxOutcome): Pick<RoadEnd, 'declared' | 'gone' | 'used'> => { const gone = goneOf.get(outcome) ?? new Set<string>(); return { gone, used: stepsIn(askedBy.get(text) ?? [], files, gone), ...declaredOf(text) }; };
  let program = '', written = 0, runs = 0, mends = 0, usesTools = false, /** It went on from a kept picture, so its text does not say all that was done. */ goesOn = false, isPlain = false, last: Judgement | null = null, early: string | null = null, standsBy = false, filled: Step[] = [], used: Step[] = [];
  const look = eyesOf(ports.ask, signal), decide = eyesOf(ports.ask, signal, 'large');
  const compare: Compare = (...all) => eyes.compare(all, signal);
  /** The best so far, with its pictures. */
  let standing: { readonly one: Judgement; readonly seen: readonly SeenOne[] } | null = null;
  /** A doubt can be wrong, and then its mend costs a good result: a newer one takes the place only when no more was found against it, and the same judge, who sees both side by side, does not like the older one better. */
  const isBetter = async (one: Judgement, finished: readonly Finished[]): Promise<boolean> => {
    if (!standing) return true;
    const old = standing, isUsable = endOf(one).outcome.answer?.did === 'done';
    // One that is not handed out never stands before one that can be used, whatever else was found.
    if (isUsable !== (endOf(old.one).outcome.answer?.did === 'done')) return isUsable;
    const more = riskOf(one.looks) - riskOf(old.one.looks);
    if (more > 0 || losesGood(one, old.one, files)) return false;
    // At equal doubts one that nobody could look at does not take the place of one that was seen.
    if (more === 0 && one.looks.some(({ doubts }) => doubts === null)) return false;
    const gains = await Promise.all(finished.map((now) => { const before = olderOf(now.name, finished, old.seen.map((each) => each.finished), files, { now: one.outcome.results, old: old.one.outcome.results }); return before ? eyes.gain({ wish, before, now, known: leftOutSaid(wish, one.program) }, look, signal) : 0; }));
    return gains.reduce((sum, gain) => sum + gain, 0) >= 0;
  };
  const canPaint = ports.paint !== undefined, endOf = ({ emptied, filled: fills, looks, outcome, program: text, programOf, ran, untouched, used: steps }: Judgement, also?: ReadonlyMap<string, string>): RoadEnd => {
    const one = withoutBadFill({ looks, outcome, program: text, doubts: [], memory }, fills, files), left = withoutHeld(one, { wish, program: text, programOf, used: steps, memory, looks: one.looks, emptied, untouched, canPaint, files, inLines: task.inLines, ...(also ? { also } : {}) }), gone = new Set([...goneOf.get(ran) ?? [], ...goneIn(outcome, left.outcome, files)]);
    return { ...left, gone, used: stepsIn(steps, files, gone), ...declaredOf(text) };
  }, bestOf = (): RoadEnd => endOf(standing!.one);
  /** Its pictures that the person would not get as it is now. */
  const heldIn = (one: Judgement): ReadonlySet<string> => { const left = new Set(endOf(one).outcome.results.map(({ name }) => name)); return new Set(one.outcome.results.flatMap(({ name }) => (left.has(name) ? [] : [name]))); };
  let hasLarge = true;
  /** After two programs the next model writes; a plan that has none, or no more of it, goes on with the first. */
  const byLarge = async (asked: (who: Who) => Promise<string>, who: Who, stop: AbortSignal): Promise<string> => {
    const next = written >= BY_THE_SMALL && hasLarge ? 'large' : hasLarge ? who : 'small';
    try { return await asked(next); } catch (error) { if (next === 'small' || stop.aborted || !(error instanceof WriterError) || (error.code !== 'failed' && error.code !== 'plan-used-up')) throw error; hasLarge = false; return asked('small'); }
  };
  /** The first result is seen before anybody looked at it, and with cuts that are still being looked at. */
  let isShown: ProgramBoxOutcome | null = null;
  const showFirst = (outcome: ProgramBoxOutcome): void => {
    if (judged.length || outcome === isShown || outcome.answer?.did !== 'done' || !outcome.results.length) return;
    isShown = outcome;
    onStands?.({ program, outcome, looks: [], doubts: [], ...madeBy(program, outcome) });
  };
  /** A small fault of what is only cut out and laid on a plain ground is told, and begins nothing anew: each cut had its own look, none was unsure and none was drawn. */
  const isEasy = (): boolean => files.length === 1 && isCutsOnly(program) && used.length > 0 && used.every(({ made, nearly, tool }) => tool === 'cutOut' && !nearly && !(made && 'thing' in made && made.thing.exact));
  /** What a result is held against, once for each. */
  const heldAgainst = new WeakMap<ProgramBoxOutcome, Promise<Finished[]>>();
  const finishedOf = (outcome: ProgramBoxOutcome, stop: AbortSignal): Promise<Finished[]> => { const had = heldAgainst.get(outcome), all = had ?? finishedIn(together(outcome), files, photo, lists, (...given) => eyes.compare(given, stop)); if (!had) heldAgainst.set(outcome, all); return all; };
  type Over = Awaited<ReturnType<LookPort['over']>>;
  /** The close look at one picture. `more`: what else is known of it. */
  const overOne = async (one: Finished, count: number, more: readonly string[], canMend: boolean, given: readonly Pixels[], stop: AbortSignal): Promise<Over> => {
    const photos = await Promise.all(files.map(photo)), found = given.length === 1 && !namesAPlace(wish) ? thingsOf(memory, files[photos.findIndex((is) => is !== null)]!, given[0]!) : null, asks = stop === signal ? { small: look, large: decide } : { small: eyesOf(ports.ask, stop), large: eyesOf(ports.ask, stop, 'large') };
    return eyes.over({ wish, one, known: [one.known, one.besides, leftOutSaid(wish, program), ...more].filter(Boolean).join('\n'), pictures: count, given, canMend, isLight: !usesTools && !goesOn && isLightOnly(program), ...(isEasy() ? { isCuts: true } : {}), ...(found?.things.length ? { found } : {}) }, asks.small, asks.large, stop);
  };
  /** The last look, begun while the cuts of the result are still being looked at. */
  let ahead: { readonly outcome: ProgramBoxOutcome; readonly over: Promise<Over | null> } | null = null;
  /** It is thrown away when a cut changes, so it only begins where every cut is measured as good. */
  const showEarly = (outcome: ProgramBoxOutcome, isClean: boolean): (() => void) | undefined => {
    showFirst(outcome);
    if (!isClean || judged.length || outcome.answer?.did !== 'done' || outcome.results.length !== 1 || outcome.results[0]!.kind !== 'picture' || !isEasy()) return undefined;
    const end = new AbortController(), stop = AbortSignal.any([signal, end.signal]);
    const over = (async () => { const [[one], given] = await Promise.all([finishedOf(outcome, stop), Promise.all(files.map(photo))]); return one ? overOne(one, 1, [], false, given.filter((is) => is !== null), stop) : null; })().catch(() => null);
    ahead = { outcome, over };
    return () => { end.abort(); if (ahead?.outcome === outcome) ahead = null; };
  };
  /** From here on this is the program that runs: what is known of the one before is not known of it. */
  const passesOf = (text: string, more: Pick<PassJob, 'isLast' | 'onEarly' | 'standsBy'> = {}): PassJob => {
    program = text; usesTools = false; isPlain = false; last = null; early = null; standsBy = false; goesOn = false; filled = []; used = []; askedBy.set(text, used);
    return { ...job, ports, memory, ...more, run: (one, tools) => noting(used, (step) => { if (!filled.includes(step)) filled.push(step); }, (tooled) => { goesOn = true; if (tooled) usesTools = true; })(one, { ...tools, answer: (...asked) => { usesTools = true; return tools.answer(...asked); } }) };
  };
  let end: WrittenProgram;
  try {
    end = await writeProgram({
      look: 'always', onStep: onStage, page, pictures, signal, task,
      // A mend that made it worse, or came to nothing, is not mended again: the next one starts from the best there is.
      startFrom: () => (standing && standing.one !== last ? standing.one.number : null),
      run: async (text) => {
        const stands = standsBy, isLast = judged.length ? mends >= PROGRAMS_AFTER_A_LOOK : (runs += 1) >= PROGRAMS_FOR_A_WISH;
        const passes = passesOf(text, { standsBy: stands, isLast, onEarly: showEarly });
        try { return await cameOf(text, passes); }
        catch (error) {
          if (error instanceof NotDrawnYet) early = text;
          if (error instanceof ProgramBoxError && pictures.length) error.pictures = await refusedCuts(error, memory, photoOf, jpeg);
          if (error instanceof ProgramBoxError) await layRefused(error);
          if (!isMany(files) || !(error instanceof ProgramBoxError) || error.code !== 'program') throw error;
          // Its writer took what stood before the mistake for saved, and made only the one photo again.
          if (!isLast || judged.length || !isRefusedIn(memory)) throw text.includes('savePicture') ? new ProgramBoxError(error.code, `${error.detail} ${ALL_LOST}`, error.line, error.printed) : error;
          // No program is left, and one photo stood in the way: the others are not lost with it. Nothing new is paid for that.
          const without: Without = new Map(), { paint: _paint, ...free } = ports, rest = await inPasses(text, { ...passes, ports: free, without }).catch((again: unknown) => { if (signal.aborted || !(again instanceof ProgramBoxError)) throw again; return null; }), left = rest && withoutThem(rest, files, without);
          if (!left) throw error;
          goneOf.set(left, new Set(without.keys()));
          return left;
        }
      },
      lookAt: async (outcome, number) => {
        showFirst(outcome);
        // What a photo tool made is looked at close, always: its faults are small. Many pictures without one are the work of one simple rule: a glance at a sheet, and close only where our own code finds a sign, or somebody had a doubt before.
        const shown = together(outcome), isMade = outcome.answer?.did === 'done' && shown.results.some(({ kind }) => kind === 'picture'), isClose = isMade && (usesTools || (gear === 'always' && shown.results.filter(({ kind }) => kind === 'picture').length <= MOST_LOOKED_AT));
        const glanced = isClose ? null : await glance(outcome, number), told = signsOf(glanced?.words ?? ''), isTold = ({ name }: { readonly name: string }): boolean => told.some((sign) => sign.includes(name));
        if (glanced && !isMade) { isPlain = outcome.answer !== null && gear === 'never' && !told.length; return glanced; }
        const finished = told.length ? await finishedIn({ ...shown, results: [...shown.results.filter(isTold), ...shown.results.filter((one) => !isTold(one))] }, files, photo, lists, compare) : await finishedOf(outcome, signal);
        const photoBy = new Map(await Promise.all(files.map(async (name) => [name, await photo(name)] as const))), given = [...photoBy.values()].filter((one) => one !== null), namesOf = (is: (now: Pixels) => boolean): ReadonlySet<string> => new Set(finished.filter(({ now }) => is(now)).map(({ name }) => name)), emptied = namesOf((now) => isEmptied(wish, now, given)), untouched = namesOf((now) => isUntouched(now, given));
        const { standsOut } = job, cuts = new Map(standsOut && given.length === 1 ? (await Promise.all(finished.map(async ({ before, name, now, part }) => [name, before && !part ? null : await cropCuts(wish, now, given[0]!, (one) => standsOut(one, signal)).catch((error: unknown) => { if (signal.aborted || !(error instanceof NoAnswer)) throw error; return null; })] as const))).flatMap(([name, cut]) => (cut ? [[name, cut] as const] : [])) : []);
        const needed = photosOf(files, (name) => photoBy.get(name) ?? null, [...judged.map((one) => one.program), program].join('\n'));
        const plainly = (made: ProgramBoxOutcome): Looked[] => plainlyNot({ wish, files: needed, sizeOf: (name) => photoBy.get(name) ?? null, program, outcome: made });
        if (glanced && !told.length && !emptied.size && !cuts.size && !judged.length && !plainly(outcome).length && !finished.some(({ before, now }) => measuredIn(before, now).length)) { isPlain = gear === 'never'; return glanced; }
        const begun = ahead?.outcome === outcome ? await ahead.over : null, seen = await Promise.all(finished.map(async (one) => {
          // A layer lies on the photo, and only the picture of both was looked at: there is nothing to put back.
          const own = outcome.results.find((result) => result.kind === 'picture' && !result.packed && !result.laid?.length && result.name === one.name), { looked, now } = await Promise.resolve(begun ?? overOne(one, finished.length, told.filter((sign) => sign.includes(one.name)), own !== undefined, given, signal)).then((over) => ({ ...over, looked: withPlaces(over.looked, one, given[0]) })), small = tooSmall(one.now, given, wish), cut = cuts.get(one.name), away = cropForRemoval(wish, one.lost), signs: Doubt[] = [...(away ? [away] : []), ...(emptied.has(one.name) ? [{ place: null, why: 'Nothing but an empty ground is left in this picture.', isMissed: true as const }] : []), ...(cut ? [{ place: null, ...cut }] : []), ...[...(small ? [small] : []), ...standingIn(outcome.printed, one.name)].map((why) => ({ place: null, why }))];
          return { finished: now ? { ...one, now } : one, own: now && own ? own : null, looked: signs.length ? { ...looked, doubts: [...signs, ...looked.doubts ?? []] } : looked };
        }));
        const isMended = seen.some(({ own }) => own), result: ProgramBoxOutcome = isMended ? { ...outcome, results: outcome.results.map((one) => { const now = seen.find(({ own }) => own === one)?.finished.now.data; return now ? { ...one, bytes: new Uint8Array(now.buffer, now.byteOffset, now.byteLength) } : one; }) } : outcome;
        if (isMended) onMended?.(outcome, result);
        // Of several photos a mend often makes only the one that was sent back: the good ones of the others stay with it.
        const whole = withOthers({ program, outcome: result, ran: outcome, number, filled, used, emptied, untouched, looks: seen.map(({ looked }) => looked), programOf: new Map() }, seen, standing, files);
        // That one was left out is no reason not to make it.
        const all: readonly SeenOne[] = whole.seen,
          made = { ...whole.one.outcome, answer: outcome.answer }, unmade = unmadeIn(wish, needed, made, number > 1), plain = plainly(made).filter(({ name }) => !unmade.some((one) => one.name === name)), mine: Judgement = { ...whole.one, looks: [...all.map(({ looked }) => looked), ...unmade, ...plain] };
        judged.push(mine);
        // The same filling is not handed out again: its place needs another outline, or a drawing.
        for (const step of filled) { const why = faultIn(step, mine.looks, files, mine.outcome.results); if (why && REST.test(why)) step.said = STILL_THERE(why); else if (why) { step.state = 'refused'; step.said = `clear: it was filled, and somebody who looked at it says: ${why} So it was not used. \`imagine\` is the way here.`; } }
        if (await isBetter(mine, seen.map((one) => one.finished))) standing = { one: mine, seen: all };
        onStands?.(bestOf());
        // A sign that eyes cannot settle, like a copy that nobody needs, is its writer's to answer.
        if (glanced && told.length && !faultsOf(mine.looks)) return glanced;
        last = mine;
        const sent = forWriter(mine.looks, mine.filled, heldIn(mine), files, mine.outcome.results);
        if (faultsOf(sent)) { const best = standing?.one ?? mine; layResult(best.outcome, best.used, best.program); }
        return sentBack(all.map((one, n) => ({ ...one, looked: sent[n]! })), memory, jpeg, standing?.one !== mine, [unmadeSaid(unmade), plainlySaid(plain), ...(isMany(files) && all.length > 1 ? [ALL_AGAIN] : [])].filter(Boolean).join('\n'), front);
      },
      ask: async (prompt, seen, stop) => {
        // Nobody is asked what is known: nothing was found, no program is left, or no look is due.
        if (isPlain || (last && (!faultsOf(forWriter(last.looks, last.filled, heldIn(last), files, last.outcome.results)) || mends >= PROGRAMS_AFTER_A_LOOK))) return 'KEEP';
        if (judged.length) mends += 1;
        const text = await byLarge((who) => write(early === null ? prompt : `${prompt}\n\nBut if the mistake only comes from a picture that is not drawn yet, answer with the one word KEEP: then the pictures are drawn, and this program runs on.`, seen, who, stop), 'small', stop);
        if (keptIn(text) === null) { written += 1; return text; }
        if (early === null) return text;
        standsBy = true;
        return `\`\`\`js\n${early}\n\`\`\``;
      },
    });
  } catch (error) {
    // Never an end without a word: what stood in the way, and the way on.
    const isOver = !judged.length && !signal.aborted && ((error instanceof ProgramBoxError && error.code === 'program') || (error instanceof WriterError && (error.code === 'not-kept' || error.code === 'no-program'))), why = isOver ? cannotClear(memory) ?? endInWords(memory, canPaint) : null;
    if (why) return { program, outcome: { answer: { did: 'refuse', say: why, value: null }, printed: '', results: [] }, doubts: [], looks: [], memory };
    // What was good is not lost with a mend that failed.
    if (!judged.length || signal.aborted || !(error instanceof ProgramBoxError || error instanceof WriterError || error instanceof NoAnswer)) throw error;
    return bestOf();
  }
  if (judged.some(({ ran }) => ran === end.outcome)) return bestOf();
  const stood = (standing as { readonly one: Judgement } | null)?.one;
  if (stood && end.outcome.answer?.did !== 'done') { const before = besideNo(stood, end.outcome.answer?.say ?? '', files, endOf); if (before) return before; }
  const plain: RoadEnd = { ...end, looks: [], memory, ...madeBy(end.program, end.outcome) };
  if (end.outcome.answer?.did !== 'done') return plain;
  onStands?.(plain);
  const seen = await seenAgain({
    ask: look, decide, files, first: end, wordsIn: job.wordsIn ?? (() => Promise.resolve('')), glance, jpeg, lists, onStage, page, photo, pictures, signal, task, wish, onSentBack: ({ outcome, program: text }) => { layResult(outcome, askedBy.get(text) ?? [], text); },
    finished: (outcome) => finishedIn(together(outcome), files, photo, lists, compare), // Its first result had no photo tool, but the program that mends it may cut or clear, and that is looked at as closely as any other.
    over: ({ program: text }, one, count) => (usesTools && text === program ? Promise.all(files.map(photo)).then(async (all) => { const given = all.filter((is) => is !== null); return withPlaces((await overOne(one, count, [], false, given, signal)).looked, one, given[0]); }) : null),
    run: (text) => cameOf(text, passesOf(text)),
    write: (prompt, shown, given) => byLarge((who) => write(prompt, shown, who, signal), given, signal),
  });
  return { ...seen, memory, ...madeBy(seen.program, seen.outcome) };
}
