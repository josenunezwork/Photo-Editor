/**
 * One road from a wish to a result. A writer answers with one program, it runs with its photo tools (passes.ts), somebody who did
 * not make it looks close, and what they would send back goes to the writer. The loop is the one of every wish
 * (program/writeProgram.ts); here stands who is asked, and when nobody needs to be.
 */
import { view } from '@/lib/automation/askChain/shown';
import { NoAnswer, NotSent, type Box, type ModelAsk, type Pixels } from '@/lib/automation/askChain/types';
import { lookAgain } from '@/lib/automation/askLook/again';
import type { Doubt, Finished, Looked } from '@/lib/automation/askLook/look';
import { pairOf } from '@/lib/automation/askLook/pairs';
import { inPhoto } from '@/lib/automation/askLook/partOf';
import { signsOf as measuredIn } from '@/lib/automation/askLook/signs';
import { breakerFor } from '@/lib/automation/crafts/providerBreaker';
import type { Look } from '@/lib/automation/program/programLook';
import { keptIn, picturesFor, programIn, promptFor, PROGRAMS_AFTER_A_LOOK, PROGRAMS_FOR_A_WISH, type EarlierTry, type ProgramTask, type SeenPicture } from '@/lib/automation/program/programTask';
import { BY_THE_SMALL, writeProgram, WriterError, type Who, type WishJob, type WrittenProgram } from '@/lib/automation/program/writeProgram';
import { ProgramBoxError, type ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';
import { namesOf } from '@/lib/automation/programBox/manyNames';
import { signsOf } from '@/lib/automation/programBox/seenWords';

import { FEWEST_ASKS, type ToolPorts } from './contract';
import { finishedIn, type Compare, MOST_LOOKED_AT, standingIn, tooSmall } from './finishedIn';
import { lookHere, type LookPort } from './overLook';
import { cardOf, newMemory, NotDrawnYet, runInPasses, type Memory, type PassJob, type Step } from './passes';
import { namesAPlace, thingsOf } from './unasked';

export interface RoadJob extends Omit<PassJob, 'memory' | 'standsBy'> {
  /** Of an earlier sentence about the same files: what was done then is not done again. */
  readonly memory?: Memory;
  /** The commands, in words. */
  readonly page: string;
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
  /** What a script finds missing in a result, in words: it weighs as much as what somebody saw missing (goalChecks.ts). */
  readonly mustBe?: (outcome: ProgramBoxOutcome) => readonly string[];
  /** For a step that saves its things each in a picture of its own: what the one called so is held against. Nothing counts as missing then that one of the others shows. */
  readonly wishOf?: (name: string, all: readonly string[]) => string;
  /** Hears that a result has another in its place, with a fault mended in it. */
  readonly onMended?: (was: ProgramBoxOutcome, now: ProgramBoxOutcome) => void;
  readonly jpeg: (picture: Pixels) => Promise<Uint8Array<ArrayBuffer>>;
  readonly onStage: WishJob['onStep'];
  /** Hears of what stands so far, each time that changes: who stops now keeps this, and what was paid for it. Without `looks` nobody has looked yet. */
  readonly onStands?: (stands: Omit<RoadEnd, 'memory'>) => void;
}
export interface RoadEnd extends WrittenProgram { /** Of each finished picture that was looked at close; what is still in doubt is told to the person. */ readonly looks: readonly Looked[]; readonly memory: Memory; /** For the person, after a second look: what nobody looked at again. Without it there was none. */ readonly notes?: readonly string[] }

const isIn = ({ at }: Step, { place }: Doubt): boolean => { const box = place?.was ?? place?.box; return Boolean(at && box && at.left < box.right && box.left < at.right && at.top < box.bottom && box.top < at.bottom); };
/** After a crop a place of the picture is another one in the photo, and the steps know only that. */
const withPlaces = (looked: Looked, { part }: Finished): Looked => (part ? { ...looked, doubts: looked.doubts && looked.doubts.map((doubt) => (doubt.place ? { ...doubt, place: { ...doubt.place, was: inPhoto(doubt.place.box, part) } } : doubt)) } : looked);
/** What is not what they asked for weighs more than a bad place in it. */
const WHOLE = 2;
/** Close pictures of faults that go to the writer. */
const MOST_SHOWN = 4;

const faultsOf = (looks: readonly Looked[]): number => looks.reduce((all, { doubts }) => all + (doubts ?? []).reduce((sum, { isMissed, place }) => sum + (place && !isMissed ? 1 : WHOLE), 0), 0);
/** What a new program may cure. A fault at an edge goes to the tool that owns it (askLook/mended.ts), and what is left of it is told; but a filling with one is not given out, so its place needs another way. */
const forWriter = (looks: readonly Looked[], filled: readonly Step[]): Looked[] => looks.map((one) => ({ ...one, doubts: one.doubts && one.doubts.filter((doubt) => !doubt.kind || filled.some((step) => isIn(step, doubt))) }));
/** Whoever looks at one of several saved pictures easily misses in it what another one shows. So only what each of them lacks is missing; the end is looked at as a whole again. */
const notMissing = <T extends { readonly looked: Looked }>(all: T[]): T[] => (all.some(({ looked: { doubts } }) => doubts !== null && !doubts.some(({ isMissed }) => isMissed))
  ? all.map((one) => ({ ...one, looked: { ...one.looked, doubts: one.looked.doubts && one.looked.doubts.filter(({ isMissed }) => !isMissed) } })) : all);
/** Between two results: one that nobody saw is no better than one with a real fault. */
const riskOf = (looks: readonly Looked[]): number => faultsOf(looks) + looks.filter(({ doubts }) => doubts === null).length * WHOLE;
const said = ({ bottom, left, right, top }: Box): string => `[${[left, top, right, bottom].map(Math.round).join(', ')}]`;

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
const NOT_AGAIN = (names: readonly string[]): string => `Not looked at a second time: ${namesOf(names, 5)}.`;
export interface AgainOver extends Pick<RoadJob, 'glance' | 'jpeg' | 'lists' | 'onStage' | 'page' | 'pictures' | 'signal' | 'task' | 'wish'> {
  readonly first: WrittenProgram; readonly files: readonly string[]; readonly photo: RoadJob['photo'];
  readonly ask: ReturnType<typeof eyesOf>; readonly decide: ReturnType<typeof eyesOf>; /** Every word in several Photoshop files (wordsInFiles). */ readonly wordsIn: () => Promise<string>; readonly write: (prompt: string, pictures: readonly SeenPicture[], who: Who) => Promise<string>; readonly run: (program: string) => Promise<ProgramBoxOutcome>;
  readonly finished: (outcome: ProgramBoxOutcome) => Promise<readonly Finished[]>;
}
/** The second look at a result that nobody has looked at close yet (askLook/again.ts), and one more program when it finds something. A finished result is never lost by it. */
export async function seenAgain({ ask, decide, files, finished, first, glance, jpeg, lists, onStage, page, photo, pictures, run, signal, task, wish, wordsIn, write }: AgainOver): Promise<Pick<RoadEnd, 'doubts' | 'looks' | 'notes' | 'outcome' | 'program'>> {
  try {
    const { checked, looks, one, signs, told, unseen } = await lookAgain({
      wish, files, lists, first, kept: first.doubts, finished, photo, ask, decide,
      cameOut: async (outcome) => (await glance(outcome, 1)).words, about: async () => [task.about, await wordsIn()].filter(Boolean).join('\n'),
      anew: async (from, doubt, close, who): Promise<WrittenProgram | null> => {
        const earlier: EarlierTry[] = [{ program: from.program, happened: doubt, pictures: close && pictures.length ? [{ jpeg: await jpeg(close), width: close.width, height: close.height }] : [] }];
        try {
          onStage('mending');
          const program = programIn(await write(promptFor(page, task, earlier, 1), picturesFor(pictures, earlier), who));
          if (program === '') return null;
          onStage('running');
          return { program, outcome: await run(program), doubts: [] };
        } catch (error) { if (signal.aborted || !(error instanceof ProgramBoxError || error instanceof WriterError || error instanceof NoAnswer)) throw error; return null; }
      },
    });
    return { program: one.program, outcome: one.outcome, doubts: signs, looks: [...looks.filter(({ doubts }) => doubts?.length), ...[...told.doubts, ...checked].map(({ name, why }): Looked => ({ name, doubts: [{ place: null, why }], close: { places: [], isPair: false, ground: null } }))], notes: unseen.length ? [NOT_AGAIN(unseen)] : [] };
  } catch (error) {
    if (signal.aborted) throw error;
    return { ...first, looks: [], notes: [NOT_AGAIN(first.outcome.results.length ? first.outcome.results.map(({ name }) => name) : files)] };
  }
}

/** Whether somebody who looked close found a fault in a place that `clear` filled. */
const faultIn = (step: Step, looks: readonly Looked[]): string | null => looks.flatMap(({ doubts }) => doubts ?? []).find((doubt) => isIn(step, doubt))?.why ?? null;
/** A filling is free, so it is never kept with a fault in it: the photo stays as it is, and the person hears what a clean one needs. What was paid for and came, and the good ones of many, stay with their doubts. */
function withoutBadFill(end: RoadEnd, filled: readonly Step[]): RoadEnd {
  const { outcome } = end, why = outcome.results.length === 1 && ![...end.memory.steps.values()].some(({ state, usd }) => state === 'done' && usd > 0) ? filled.map((step) => faultIn(step, end.looks)).find((one) => one !== null) : undefined;
  return why ? { ...end, looks: [], outcome: { ...outcome, results: [], answer: { did: 'refuse', value: null, say: NOT_CLEAN(why) } } } : end;
}

/** No filling passed and no other way worked: the person hears where it failed, and not only that it did. */
function cannotClear({ steps }: Memory): string | null {
  const why = [...steps.values()].filter(({ state, tool }) => tool === 'clear' && state === 'refused').at(-1)?.said.replace(/^clear: /u, '').replace(/\s*`imagine`[^`]*$/u, '');
  return why ? NOT_CLEAN(why[0]!.toUpperCase() + why.slice(1)) : null;
}

/** What its writer reads and sees of a result that would be sent back. `isWorse`: than one before it, whose close pictures are worth the room more. */
async function sentBack(seen: readonly { readonly finished: Finished; readonly looked: Looked }[], memory: Memory, jpeg: RoadJob['jpeg'], isWorse: boolean, before: ReadonlySet<Step>): Promise<Look> {
  const bad = seen.filter(({ looked }) => looked.doubts?.length), close = bad.flatMap(({ looked: { doubts, name } }) => doubts!.flatMap(({ place, why }) => (place ? [{ pixels: pairOf(place), shows: `${name} close, inside ${said(place.box)}: ${why}` }] : []))).slice(0, MOST_SHOWN);
  const shown = [...bad.slice(0, isWorse ? 1 : 2).map(({ finished: { name, now } }) => ({ pixels: view(now, '').pixels, shows: `${name}, the whole of it` })), ...(isWorse ? [] : close)];
  return {
    words: [
      'It ran to its end, but it does not reach the person yet. Somebody who did not make it looked at the result, whole and close, and says that the person would send it back:',
      ...bad.flatMap(({ looked: { doubts, name } }) => doubts!.map(({ place, why }) => `- ${name}${place ? `, inside ${said(place.box)} of its own pixels` : ''}: ${why}`)),
      `What the photo tools did:\n${cardOf(memory, undefined, before)}`,
      'Look yourself, find what caused it and cure the cause. What imagine drew wrong: change its words, for the same words give the same picture again; or mend that one place of its picture with a second imagine and `at`. An edge: the words or the box of cutOut. A place, a size, a shadow, lettering: your own numbers. What nobody asked for goes back to how the photo has it: `newGround`, or `stand(thing)` without numbers. Leave the words and boxes of what was right as they are.',
    ].join('\n'),
    pictures: await Promise.all(shown.map(async ({ pixels, shows }) => ({ jpeg: await jpeg(pixels), width: pixels.width, height: pixels.height, shows }))),
  };
}

export async function takeRoad(job: RoadJob): Promise<RoadEnd> {
  const { eyes = lookHere, files, glance, jpeg, lists, look: gear, memory = newMemory(), onMended, onStage, onStands, page, photo, pictures, signal, task, together = (one) => one, wish, write } = job, ports = inLanes(job.ports);
  const judged: (Omit<RoadEnd, 'doubts' | 'memory'> & { /** Of its program, as the writer knows it. */ readonly number: number; /** As it came, before anything was mended in it. */ readonly ran: ProgramBoxOutcome; /** What `clear` filled for it. */ readonly filled: readonly Step[] })[] = [];
  let program = '', written = 0, runs = 0, mends = 0, usesTools = false, isPlain = false, last: (typeof judged)[number] | null = null, early: string | null = null, standsBy = false, filled: Step[] = [];
  const look = eyesOf(ports.ask, signal), decide = eyesOf(ports.ask, signal, 'large');
  const compare: Compare = (...all) => eyes.compare(all, signal), before = new Set(task.stage === undefined ? [] : memory.steps.values());
  /** The best so far, with its pictures. */
  let standing: { readonly one: (typeof judged)[number]; readonly finished: readonly Finished[] } | null = null;
  /** A doubt can be wrong, and then its mend costs a good result: a newer one takes the place only when less was found against it, and the same judge, who sees both side by side, does not like the older one better. */
  const isBetter = async (one: (typeof judged)[number], finished: readonly Finished[]): Promise<boolean> => {
    if (!standing) return true;
    const old = standing;
    if (riskOf(one.looks) >= riskOf(old.one.looks)) return false;
    const gains = await Promise.all(finished.map((now, n) => { const before = old.finished.find(({ name }) => name === now.name) ?? old.finished[n]; return before ? eyes.gain({ wish, before, now }, look, signal) : 0; }));
    return gains.reduce((sum, gain) => sum + gain, 0) >= 0;
  };
  const best = (): RoadEnd => { const { looks, outcome, program: text } = standing!.one; return { looks, outcome, program: text, doubts: [], memory }; };
  const bestOf = (): RoadEnd => withoutBadFill(best(), standing!.one.filled);
  let end: WrittenProgram;
  try {
    end = await writeProgram({
      look: 'always', onStep: onStage, page, pictures, signal, task,
      // A mend that made it worse, or came to nothing, is not mended again: the next one starts from the best there is.
      startFrom: () => (standing && standing.one !== last ? standing.one.number : null),
      run: async (text) => {
        const stands = standsBy, isLast = judged.length ? mends >= PROGRAMS_AFTER_A_LOOK : (runs += 1) >= PROGRAMS_FOR_A_WISH;
        program = text; usesTools = false; isPlain = false; last = null; early = null; standsBy = false; filled = [];
        try { return await runInPasses(text, { ...job, ports, memory, standsBy: stands, isLast, run: (one, tools) => job.run(one, { ...tools, answer: async (...asked) => { usesTools = true; const given = await tools.answer(...asked), step = typeof given.header.step === 'string' ? memory.steps.get(given.header.step) : undefined; if (step?.tool === 'clear' && !filled.includes(step)) filled.push(step); return given; } }) }); }
        catch (error) { if (error instanceof NotDrawnYet) early = text; throw error; }
      },
      lookAt: async (outcome, number) => {
        if (!judged.length && outcome.answer?.did === 'done' && outcome.results.length) onStands?.({ program, outcome, looks: [], doubts: [] });
        // What a photo tool made is looked at close, always: its faults are small. Many pictures without one are the work of one simple rule: a glance at a sheet, and close only where our own code finds a sign, or somebody had a doubt before.
        const shown = together(outcome), isMade = outcome.answer?.did === 'done' && shown.results.some(({ kind }) => kind === 'picture'), isClose = isMade && (usesTools || (gear === 'always' && shown.results.filter(({ kind }) => kind === 'picture').length <= MOST_LOOKED_AT));
        const glanced = isClose ? null : await glance(outcome, number), told = signsOf(glanced?.words ?? ''), isTold = ({ name }: { readonly name: string }): boolean => told.some((sign) => sign.includes(name));
        if (glanced && !isMade) { isPlain = outcome.answer !== null && gear === 'never' && !told.length; return glanced; }
        const finished = await finishedIn({ ...shown, results: [...shown.results.filter(isTold), ...shown.results.filter((one) => !isTold(one))] }, files, photo, lists, compare);
        if (glanced && !told.length && !judged.length && !finished.some(({ before, now }) => measuredIn(before, now).length)) { isPlain = gear === 'never'; return glanced; }
        const photos = await Promise.all(files.map(photo)), given = photos.filter((one) => one !== null), found = given.length === 1 && !namesAPlace(wish) ? thingsOf(memory, files[photos.findIndex((one) => one !== null)]!, given[0]!) : null, seen = await Promise.all(finished.map(async (one) => {
          // A layer lies on the photo, and only the picture of both was looked at: there is nothing to put back.
          const own = outcome.results.find((result) => result.kind === 'picture' && !result.packed && !result.laid?.length && result.name === one.name), { looked, now } = await eyes.over({ wish: job.wishOf?.(one.name, finished.map(({ name }) => name)) ?? wish, one, known: [one.known, ...told.filter((sign) => sign.includes(one.name))].filter(Boolean).join('\n'), pictures: finished.length, given, canMend: own !== undefined, ...(found?.things.length ? { found } : {}) }, look, decide, signal).then((over) => ({ ...over, looked: withPlaces(over.looked, one) })), small = tooSmall(one.now, given, wish), signs = [...(small ? [small] : []), ...standingIn(outcome.printed, one.name)].map((why) => ({ place: null, why }));
          return { finished: now ? { ...one, now } : one, own: now && own ? own : null, looked: signs.length ? { ...looked, doubts: [...signs, ...looked.doubts ?? []] } : looked };
        })).then((all) => (job.wishOf ? notMissing(all) : all)), missing = seen.length ? (job.mustBe?.(outcome) ?? []).map((why) => ({ place: null, why, isMissed: true as const })) : [];
        if (missing.length) seen[0] = { ...seen[0]!, looked: { ...seen[0]!.looked, doubts: [...missing, ...seen[0]!.looked.doubts ?? []] } };
        const isMended = seen.some(({ own }) => own), result: ProgramBoxOutcome = isMended ? { ...outcome, results: outcome.results.map((one) => { const now = seen.find(({ own }) => own === one)?.finished.now.data; return now ? { ...one, bytes: new Uint8Array(now.buffer, now.byteOffset, now.byteLength) } : one; }) } : outcome, mine = { program, outcome: result, ran: outcome, number, filled, looks: seen.map(({ looked }) => looked) };
        if (isMended) onMended?.(outcome, result);
        judged.push(mine);
        // The same filling is not handed out again: its place needs another outline, or a drawing.
        for (const step of filled) { const why = faultIn(step, mine.looks); if (why) { step.state = 'refused'; step.said = `clear: it was filled, and somebody who looked at it says: ${why} So it was not used. \`imagine\` is the way here.`; } }
        const after = seen.map((one) => one.finished);
        if (await isBetter(mine, after)) standing = { one: mine, finished: after };
        onStands?.(bestOf());
        // A sign that eyes cannot settle, like a copy that nobody needs, is its writer's to answer.
        if (glanced && told.length && !faultsOf(mine.looks)) return glanced;
        last = mine;
        return sentBack(seen.map((one, n) => ({ ...one, looked: forWriter(mine.looks, filled)[n]! })), memory, jpeg, standing?.one !== mine, before);
      },
      ask: async (prompt, seen, stop) => {
        // Nobody is asked what is known: nothing was found, no program is left, or no look is due.
        if (isPlain || (last && (!faultsOf(forWriter(last.looks, last.filled)) || mends >= PROGRAMS_AFTER_A_LOOK))) return 'KEEP';
        if (judged.length) mends += 1;
        const text = await write(early === null ? prompt : `${prompt}\n\nBut if the mistake only comes from a picture that is not drawn yet, answer with the one word KEEP: then the pictures are drawn, and this program runs on.`, seen, written >= BY_THE_SMALL ? 'large' : 'small', stop);
        if (keptIn(text) === null) { written += 1; return text; }
        if (early === null) return text;
        standsBy = true;
        return `\`\`\`js\n${early}\n\`\`\``;
      },
    });
  } catch (error) {
    const why = !judged.length && !signal.aborted && error instanceof ProgramBoxError && error.code === 'program' ? cannotClear(memory) : null;
    if (why) return { program, outcome: { answer: { did: 'refuse', say: why, value: null }, printed: '', results: [] }, doubts: [], looks: [], memory };
    // What was good is not lost with a mend that failed.
    if (!judged.length || signal.aborted || !(error instanceof ProgramBoxError || error instanceof WriterError || error instanceof NoAnswer)) throw error;
    return bestOf();
  }
  if (judged.some(({ ran }) => ran === end.outcome)) return bestOf();
  // Its writer cannot cure a small fault and gives up: the result is not lost with that, and the fault is told. When something they asked for is missing the refusal counts; in a step of several the goals say what is missing (loop.ts).
  if (standing && end.outcome.answer?.did === 'refuse' && (task.stage !== undefined || !(standing as { one: (typeof judged)[number] }).one.looks.some(({ doubts }) => doubts?.some(({ isMissed }) => isMissed)))) return bestOf();
  const plain: RoadEnd = { ...end, looks: [], memory };
  if (end.outcome.answer?.did !== 'done') return plain;
  onStands?.(plain);
  const seen = await seenAgain({
    ask: look, decide, files, first: end, wordsIn: job.wordsIn ?? (() => Promise.resolve('')), glance, jpeg, lists, onStage, page, photo, pictures, signal, task, wish,
    finished: (outcome) => finishedIn(together(outcome), files, photo, lists, compare), run: (text) => runInPasses(text, { ...job, ports, memory }),
    write: (prompt, shown, who) => write(prompt, shown, written >= BY_THE_SMALL ? 'large' : who, signal),
  });
  return { ...seen, memory };
}
