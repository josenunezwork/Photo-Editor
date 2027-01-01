/**
 * Runs a program whose steps `cutOut` and `imagine` work outside of the box. The program runs from its start to its end; a step
 * that is not done yet gets a stand-in, and is noted. Then all that is noted and real is done side by side, and the program runs
 * again: every step that was done is remembered under what it was asked. The run without a stand-in counts.
 */
import { isUndressingWish } from '@/lib/automation/agent/creativePartner/regions/personRecolorWords';
import { cut } from '@/lib/automation/askChain/picture';
import { PICTURE_HOLD_USD, PICTURE_USD } from '@/lib/automation/askChain/picturePrice';
import { sentOf } from '@/lib/automation/askChain/shown';
import { NoAnswer, NotSent, type Box, type Pixels, type Size } from '@/lib/automation/askChain/types';
import type { PhotoTool, PictureRef } from '@/lib/automation/programBox/kit/photoTools';
import { ProgramBoxError, type ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';
import type { ProgramBoxTools } from '@/lib/automation/programBox/programBoxRun';
import { THE_THING } from '@/lib/automation/programBox/seenWords';
import { isOver } from '@/lib/automation/askDesk/isOver';
import { isRecord } from '@/lib/guards';

import { boughtIn, mayBeOne, type BoughtOutline } from './boughtOutlines';
import { BY_ITS_COLORS, type ClearAway, type CutOut, type Imagine, type Nearly, type Thing, type Tooled, type ToolPorts } from './contract';
import { freeFirst } from './freeFirst';
import { withoutPainter } from './noPainter';

/** Runs of one program: cut-outs, a drawing, one on top of it, the result, and one more. */
export const MOST_PASSES = 5;

/** Nobody pays for it: the person does not want to, or what they agreed to is used up. */
class NotPaid extends Error {}
/** The program stopped before its pictures were drawn. Nothing was paid; its writer sees the mistake first. */
export class NotDrawnYet extends ProgramBoxError {
  constructor(error: ProgramBoxError) { super('program', `${error.detail}\nThis was found before the picture is drawn: \`imagine\` stood for the photo as it is, and nothing was paid for it. Keep the words of every cutOut and imagine that is right.`, error.line, error.printed); this.name = 'NotDrawnYet'; }
}

/** `on`: the size of the photo it was cut out of. */
interface Lifted { readonly thing: Thing; readonly on: Size }
export interface Step {
  readonly key: string;
  readonly tool: PhotoTool;
  readonly words: string;
  /** The file it is of, or what made the picture. */
  readonly of: string;
  /** Every file that something of it may come from. */
  readonly from: readonly string[];
  /** The place it names there. */
  at: Box | null;
  /** The places that it filled, each by itself. */
  places?: readonly Box[];
  /** Of `clear`: the steps whose things it was to take away. */
  readonly takes?: readonly string[];
  state: 'noted' | 'doing' | 'done' | 'refused';
  /** Refused for want of money or of an answer, and not for what was asked. */
  isOnlyNow?: boolean;
  made: Lifted | { readonly picture: Pixels } | null;
  /** What the person has to look at, whatever anybody says of the result. */
  doubt?: string;
  /** Of a cut that was refused: what there was. */
  nearly?: Nearly;
  /** Of a cut that is used already and still being looked at: what it comes to. */
  sure?: Promise<Tooled<Thing>>;
  /** Of such a cut: nothing that was measured speaks against it. */
  isClean?: boolean;
  said: string;
  usd: number;
  ms: number;
}
/** What was done for one job, by key: it outlives a program, not the job. */
export interface Memory {
  readonly steps: Map<string, Step>;
  readonly prints: Map<string, string>;
  /** Outlines that were paid for, by the print of their photo. */
  readonly outlines: Map<string, BoughtOutline[]>;
  /** `held`: pictures that are being drawn now, counted so that several at once cannot pass the limit together. `isRefused`: the person said no. `guessed`: by step, what was counted for a reply whose price nobody knows. */
  readonly paid: { pictures: number; usd: number; held: number; isRefused: boolean; readonly guessed: Map<string, number>; /** Why the image model draws nothing now, whatever it is asked: words for the person. */ refusal: string | null };
}
export const newMemory = (): Memory => ({ steps: new Map(), prints: new Map(), outlines: new Map(), paid: { pictures: 0, usd: 0, held: 0, isRefused: false, guessed: new Map(), refusal: null } });
/** For the next sentence about the same files: what was done stays done, what nobody paid for or answered may be asked again, and after a no the person may be asked anew. What was paid counts for all of the wish. */
export const goingOn = ({ outlines, paid, prints, steps }: Memory): Memory => ({ outlines, paid: { ...paid, held: 0, isRefused: false, refusal: null }, prints, steps: new Map([...steps].filter(([, { isOnlyNow, sure }]) => !isOnlyNow && !sure)) });
/**
 * What a wish may cost with all its sentences. What one picture costs, and what one is held for until its price is known, is in
 * askChain/picturePrice.ts.
 */
export const AGREED = { pictures: 6, usd: 0.5 };
/** Antigravity draws in about one megapixel, whatever it is sent. */
const PLAN_DRAWS = 1024 * 1024;
const sharpOf = (at: Box | null, photo: Pixels): number => { const { bottom, left, right, top } = sentOf(at, photo); return Math.min(1, Math.sqrt(PLAN_DRAWS / ((right - left) * (bottom - top)))); };
/** One picture question, named before it leaves. */
export interface Paying {
  /** A cut-out pays for an edge that this Mac cannot find. */
  readonly tool: Step['tool'];
  /** The photo it is about, or what that picture was made of. */
  readonly of: string;
  /** Other photos that go along. */
  readonly others: readonly string[];
  readonly words: string;
  /** Only this place of it goes, with ground around it. */
  readonly at: Box | null;
  /** It was paid before and its reply was lost. */
  readonly isAgain: boolean;
  /** So sharp comes back what is new, against the photo; below 1 it is softer. Only told of Antigravity, which draws no larger. */
  readonly sharp?: number;
}
/** `mostUsd`: of the whole wish; no picture is begun that could take it past that. */
export interface PassPlan { readonly pictures: readonly Paying[]; readonly aboutUsd: number; readonly mostUsd: number }

export interface PassJob {
  readonly wish: string;
  readonly run: (program: string, tools: ProgramBoxTools) => Promise<ProgramBoxOutcome>;
  readonly photo: (name: string) => Promise<Pixels | null>;
  /** A thing that a program made itself and kept, as it lies in a photo of that size; null when it is none (askDesk/desk.ts). */
  readonly madeThing?: (name: string, on: Size) => Thing | null;
  readonly memory: Memory;
  readonly ports: ToolPorts;
  readonly cutOut: CutOut;
  readonly imagine: Imagine;
  readonly clear?: ClearAway;
  readonly signal: AbortSignal;
  readonly agreed?: { readonly pictures: number; readonly usd: number };
  /** Asked before pictures are paid, with all that goes for them. A yes is for these and for nothing else; after a no nothing more is asked. There is always somebody to ask: nothing is paid by itself. */
  readonly agree: (plan: PassPlan) => Promise<boolean>;
  /** The files this run has read so far: a picture that the program put together may hold something of each. */
  readonly read?: () => readonly string[];
  /** All that was paid so far, after each picture. `guessUsd`: what may have been paid besides, where no answer said it. */
  readonly onSpent?: (usd: number, guessUsd: number) => void;
  /** Its writer has seen the mistake, and says that it only comes from the pictures that are not drawn yet. */
  readonly standsBy?: boolean;
  /** No program can follow this one: it is not sent another way any more. */
  readonly isLast?: boolean;
  /** One of these short programs that stand and fall with their cut: a run ends at a cut that is not there yet, and does not go on with a stand-in, which takes as long as the run that counts. */
  readonly endsAtCut?: boolean;
  /** The last try over many photos: what is refused gets a stand-in, and its photo is noted here, with '' for one that nobody can name. */
  readonly without?: Map<string, Step | null>;
  /** Told whenever a step changes. */
  readonly onStep?: (step: Step) => void;
  /** Told of a result that is there while its cuts are still being looked at; what a look changes is made again, and the result comes once more. What it gives back is called when that happens: this result is no longer the one. */
  readonly onEarly?: (outcome: ProgramBoxOutcome, /** Every cut in it is measured as good. */ isClean: boolean) => (() => void) | undefined;
}

interface Real { readonly step: Step; /** It works on what an earlier step gave, and not on a file. */ readonly isMade: boolean; /** Whatever is found is wanted, to be mended. */ readonly isRough: boolean; readonly photo: Pixels; readonly print: string; /** Names of the other photos it shows. */ readonly others: readonly string[]; readonly run: (ports: ToolPorts) => Promise<Tooled<Thing | Pixels>> }

export const hashOf = async (...parts: readonly (string | Uint8Array | Uint8ClampedArray)[]): Promise<string> => {
  const each = await Promise.all(parts.map((one) => crypto.subtle.digest('SHA-256', (typeof one === 'string' ? new TextEncoder().encode(one) : new Uint8Array(one.buffer, one.byteOffset, one.byteLength)) as Uint8Array<ArrayBuffer>)));
  const all = await crypto.subtle.digest('SHA-256', new Uint8Array(each.flatMap((one) => [...new Uint8Array(one)])));
  return Array.from(new Uint8Array(all), (byte) => byte.toString(16).padStart(2, '0')).join('');
};
/** The print of a picture: the same for the same pixels, whatever it is called. */
export const printOf = ({ data, height, width }: Pixels): Promise<string> => hashOf(`${width.toString()} ${height.toString()}`, data);
const wordsOf = (text: string): string[] => text.match(/[\p{L}\p{N}]+/gu) ?? [];
/** Short pieces side by side as one word: a number or a name can be taken apart, “4 1 1 1”. */
const runsOf = (words: readonly string[]): string[] => words.map((one) => (one.length < 3 ? one : ' ')).join('').split(' ').filter((one) => one.length > 2);

/** Words go to Google only when the writer or the person wrote them; a word out of a file never does. */
function wordsRefused(words: string, program: string, wish: string): string | null {
  // A step reaches this cut in many ways (kit/photoChain.ts, `withThing`; kit/setHere.ts), so the way there is not looked at.
  const own = [program, wish, ...(words === THE_THING ? [THE_THING] : [])].map((one) => wordsOf(one.toLowerCase())), known = new Set(own.flat()), all = wordsOf(words);
  const other = all.find((one) => one.length > 2 && !known.has(one.toLowerCase())) ?? runsOf(all).find((one) => !own.some((some) => some.join('').includes(one.toLowerCase())));
  if (other !== undefined) return `“${other}” stands neither in this program nor in what the person said, so it came out of a file, and words out of files do not leave this Mac. Write what is to be drawn in words of your own; lettering is laid on with \`words\`.`;
  return isUndressingWish(words) || isUndressingWish(wish) ? 'Pictures of people without their clothes are not made here. Let `answer` refuse it.' : null;
}

const listed = new Intl.ListFormat('en', { type: 'conjunction', style: 'long' });
const madeOf = (names: readonly string[]): string => (names.length ? `a picture made of ${listed.format(names)}` : 'a picture the program made');
const bytesOf = ({ data }: Pixels): Uint8Array => new Uint8Array(data.buffer, data.byteOffset, data.byteLength);

const NO_MONEY = 'The person does not want to pay for pictures. Do it with the kit, or let `answer` say what is missing.';
const NO_PLAN = 'The person does not want pictures to be drawn for this. Do it with the kit, or let `answer` say what is missing.';
/** No to one more picture is no word against those that are there. */
const NO_MORE = 'The person wants no more pictures than are drawn. Use those, by the same words; do the rest with the kit, or let `answer` say what is still wrong.';
const usedUp = ({ pictures, usd }: typeof AGREED, isPlan: boolean): string => `This wish may cost ${pictures.toString()} pictures${isPlan ? '' : ` and $${usd.toFixed(2)}`} at most, and that is used up. Use the pictures that are drawn, by the same words; do the rest with the kit, or let \`answer\` say what is missing.`;
/** What an answer that cannot be used has cost; null when nobody knows, and then it counts as paid. */
const costOf = (error: unknown): number | null => (error instanceof NotSent ? 0 : isRecord(error) && typeof error.usd === 'number' ? error.usd : null);
const isLost = (error: unknown): boolean => isRecord(error) && error.isLost === true;

/** So many pictures can be begun with this money: before each the full hold must be free, as at the gate itself, so that nobody says yes to one that is then refused. */
const roomFor = (usd: number): number => Math.floor((usd - PICTURE_HOLD_USD) / PICTURE_USD + 1e-6) + 1;

/**
 * The one gate before a picture is paid, for a drawing and for the edge of a cut-out alike. The steps of a round wait here until
 * each of them has come to the gate or to its end: then one card names all that is about to leave, and its yes is for that alone.
 */
function gateFor({ agree, agreed = AGREED, memory: { paid }, onSpent, ports, signal }: PassJob, steps: number): { readonly portsFor: (what: Omit<Paying, 'isAgain'>, key: string) => ToolPorts; readonly isOver: () => void } {
  /** A plan has no price: only the number of pictures is held to. */
  const isPlan = ports.by === 'agy', price = isPlan ? 0 : PICTURE_USD;
  const waiting: { readonly what: Paying; readonly go: (no: Error | null) => void }[] = [], forRoom: (() => void)[] = [], { paint } = ports;
  let busy = steps;
  const ask = async (): Promise<void> => {
    const all = waiting.splice(0), fits = all.slice(0, Math.max(0, Math.min(agreed.pictures - paid.pictures, isPlan ? Infinity : roomFor(agreed.usd - paid.usd))));
    busy += all.length;
    let no: Error | null = null;
    try {
      signal.throwIfAborted();
      if (fits.length && !paid.isRefused) paid.isRefused = !await agree({ pictures: fits.map(({ what }) => what), aboutUsd: fits.length * price, mostUsd: isPlan ? 0 : agreed.usd });
      signal.throwIfAborted();
      if (paid.isRefused) no = new NotPaid(paid.pictures > 0 ? NO_MORE : isPlan ? NO_PLAN : NO_MONEY);
    } catch (error) { no = error as Error; }
    for (const [n, { go }] of all.entries()) go(no ?? (n < fits.length ? null : new NotPaid(usedUp(agreed, isPlan))));
  };
  const next = (): void => { if (busy === 0 && waiting.length) void ask(); };
  const yes = (what: Paying): Promise<void> => new Promise((done, fail) => { waiting.push({ what, go: (no) => { if (no) fail(no); else done(); } }); busy -= 1; next(); });
  const tell = (): void => { const guess = [...paid.guessed.values()].reduce((sum, one) => sum + one, 0); onSpent?.(paid.usd - guess, guess); };
  /** Nobody is asked for a yes to a picture that nobody draws. */
  const stopRefused = (): void => { if (paid.refusal !== null) throw Object.assign(new NoAnswer(paid.refusal), { usd: 0, isRefusal: true }); };
  const isTooMuch = (): boolean => !isPlan && paid.usd + (paid.held + 1) * PICTURE_HOLD_USD > agreed.usd + 1e-9;
  return {
    isOver: () => { busy -= 1; next(); },
    portsFor: (what, key) => (!paint ? ports : { ...ports, paint: async (question, stop) => {
      stopRefused();
      for (let attempt = question.attempt; ; attempt += 1) {
        await yes({ ...what, isAgain: attempt > question.attempt });
        while (paid.held > 0 && isTooMuch()) await new Promise<void>((go) => { forRoom.push(go); });
        stop.throwIfAborted(); stopRefused();
        if (isTooMuch()) throw new NotPaid(usedUp(agreed, isPlan));
        paid.pictures += 1; paid.held += 1;
        try {
          const made = await paint({ ...question, attempt }, stop);
          // What was only guessed at the first time is known now.
          paid.usd += made.usd - (made.usd > 0 ? paid.guessed.get(key) ?? 0 : 0);
          if (made.usd > 0) paid.guessed.delete(key);
          if (made.isGuess) paid.guessed.set(`${key} ${paid.pictures.toString()}`, made.usd);
          return made;
        } catch (error) {
          const usd = costOf(error) ?? price;
          paid.usd += usd;
          // One that went out on the plan counts, though it cost no money.
          if (isOver(error) || (isPlan ? costOf(error) === 0 && error instanceof NoAnswer && !isLost(error) : usd === 0)) paid.pictures -= 1;
          if (costOf(error) === null) paid.guessed.set(key, usd); else if (isRecord(error) && error.isGuess === true) paid.guessed.set(`${key} ${paid.pictures.toString()}`, usd);
          if (error instanceof Error && 'isRefusal' in error) paid.refusal = error.message;
          // Asked anew, and that needs a yes of its own.
          if (isLost(error) && paid.refusal === null && !stop.aborted) continue;
          // A reply that cannot be used is no end of the job: its writer hears of it, like of one that never came.
          throw stop.aborted || isOver(error) || error instanceof NoAnswer ? error : Object.assign(new NoAnswer(error instanceof Error ? error.message : String(error)), { usd, ...(error instanceof Error && 'isRefusal' in error ? { isRefusal: true } : {}) });
        } finally { paid.held -= 1; tell(); for (const go of forRoom.splice(0)) go(); }
      }
    } }),
  };
}

/** What a refused cut had, handed over with how sure it is (programBox/kit/unsure.ts) or to be mended: the step is done, and its doubt stays with whatever is made of it, so that it never passes for a clean cut. */
function asRough(step: Step, nearly: Nearly, on: Size): void {
  step.state = 'done'; step.made = { thing: nearly.thing, on: { width: on.width, height: on.height } }; step.nearly = nearly;
  step.said = `cutOut “${step.words}”: it did not come out right, and what was found was given with that said. ${nearly.why}`;
  step.doubt = `The outline of ${step.words} did not come out right by itself and was mended. Please look close at its edge.`;
}
const withoutPaint = ({ paint: _, ...ports }: ToolPorts): ToolPorts => ports;

/** Why a step gave nothing this time. The program can do without it, or say so: that is for its writer to decide. */
function gaveNothing(step: Step, error: NotPaid | NoAnswer, isPlan: boolean): void {
  step.state = 'refused'; step.isOnlyNow = true; step.usd += error instanceof NoAnswer ? costOf(error) ?? (isPlan ? 0 : PICTURE_USD) : 0;
  step.said = error instanceof NotPaid ? error.message : 'isRefusal' in error ? `${step.tool} “${step.words}”: no picture can be had for this wish, in any words. ${error.message} The app tells the person that by itself, so do not repeat it. Do it with the kit where that truly gives what they asked for, or refuse with \`answer\`.` : `${step.tool} “${step.words}”: no picture came. ${error.message} ${step.tool === 'cutOut' ? `Nobody looked at the photo, so other words or another box do not help. Take it ${BY_ITS_COLORS}. An outline of the whole by eye is worse: \`traced\` only where no color tells the thing from what is beside it.` : 'Say it in other words, do it with the kit, or let `answer` say what is missing.'}`;
}
/** What was used before it was looked at. True when the looks changed anything: then the program runs again. */
async function areChanged(steps: readonly Step[], canPaint: boolean, onStep: PassJob['onStep']): Promise<boolean> {
  const each = await Promise.all(steps.map(async (step) => {
    const { made, sure } = step, on = made && 'thing' in made ? made.on : null;
    try {
      const { usd, ...did } = await sure!;
      step.usd += usd;
      if (did.ok) { step.said = did.said; if (did.doubt) step.doubt = did.doubt; if (made && 'thing' in made && made.thing.pixels === did.made.pixels) return false;
        step.made = { thing: did.made, on: on ?? did.made.pixels }; return true; }
      // Where an outline may be bought it is asked for once more, with that way; else it comes back unsure, as one that nobody used before its look.
      if (did.nearly?.sure !== undefined && !canPaint && on) { asRough(step, did.nearly, on); return true; }
      step.said = did.say; if (did.nearly) step.nearly = did.nearly;
    } catch (error) { if (!(error instanceof NoAnswer)) throw error; gaveNothing(step, error, true); }
    step.state = 'refused'; step.made = null;
    return true;
  }).map((one, n) => one.finally(() => { delete steps[n]!.sure; onStep?.(steps[n]!); })));
  return each.some(Boolean);
}

/** All at once, but cut-outs that may be of one thing one after the other: what the first one buys serves the next. */
function oneByOne(all: readonly Real[], isPaid: boolean): Real[][] {
  if (!isPaid) return [[...all]];
  const rounds: Real[][] = [];
  for (const one of all) {
    const isBeside = (round: readonly Real[]): boolean => round.every(({ print, step }) => print !== one.print || !step.at || !one.step.at || step.tool !== 'cutOut' || one.step.tool !== 'cutOut' || !mayBeOne(step.at, one.step.at)), free = rounds.find(isBeside);
    if (free) free.push(one); else rounds.push([one]);
  }
  return rounds;
}

/** Of a refusal so many letters tell why; the ways on stand in the first one already. */
const WHY = 260, WAYS_ON = / (?:Go the free ways first|What it found is not lost)/u;
/** A program stops at its first refusal, and its writer has few turns: so with that one they hear how the other steps of the same program went. */
function withOthers(failure: ProgramBoxError, asked: readonly Step[]): ProgramBoxError {
  const whyOf = ({ said }: Step): string => { const why = said.split(WAYS_ON)[0]!; return why.length > WHY ? `${why.slice(0, why.lastIndexOf(' ', WHY))} …` : why; };
  const no = asked.filter(({ said, state }) => state === 'refused' && said !== '' && !failure.detail.includes(said.slice(0, 60))), done = asked.filter(({ state, tool }) => state === 'done' && tool === 'cutOut');
  if (!no.length) return failure;
  return new ProgramBoxError(failure.code, `${failure.detail}\nRefused in the same program, so change these too, all in one go:\n${no.map((step) => `- ${whyOf(step)}`).join('\n')}${done.length ? `\nDone, and there again for the same words and box: ${done.map(({ words }) => `“${words}”`).join(', ')}.` : ''}`, failure.line, failure.printed);
}

/** Front 4 is told of `imagine` only where it can be had, in what a program hears back, too. Front 3 hears what it always did. */
export async function runInPasses(program: string, job: PassJob): Promise<ProgramBoxOutcome> {
  if (job.ports.paint || job.ports.counted !== 4) return runEachPass(program, job, (words) => words);
  try { const outcome = await runEachPass(program, job, withoutPainter); return { ...outcome, printed: withoutPainter(outcome.printed) }; } catch (error) {
    if (!(error instanceof ProgramBoxError) || error instanceof NotDrawnYet || error.code !== 'program') throw error;
    throw Object.assign(new ProgramBoxError(error.code, withoutPainter(error.detail), error.line, withoutPainter(error.printed)), error.pictures ? { pictures: error.pictures } : {});
  }
}
async function runEachPass(program: string, job: PassJob, advised: (words: string) => string): Promise<ProgramBoxOutcome> {
  const { memory: { outlines, prints, steps }, onStep, photo, signal, standsBy = false, wish, without } = job, now = Date.now();
  /** The picture itself, and its print; null when it is a stand-in, or a step that is not done. */
  const really = async (ref: PictureRef): Promise<{ readonly pixels: Pixels; readonly print: string; readonly said: string; readonly from: readonly string[]; readonly lifted: Lifted | null } | null> => {
    if ('standIn' in ref) return null;
    if ('file' in ref) {
      const pixels = await photo(ref.file);
      if (!pixels) return null;
      let print = prints.get(ref.file);
      if (print === undefined) { print = await printOf(pixels); prints.set(ref.file, print); }
      return { pixels, print, said: ref.file, from: [ref.file], lifted: null };
    }
    const step = steps.get(ref.step);
    if (step?.state !== 'done' || !step.made) return null;
    return { print: step.key, said: `what ${step.tool} made of ${step.from.length > 0 ? listed.format(step.from) : step.of}`, from: step.from, ...('picture' in step.made ? { pixels: step.made.picture, lifted: null } : { pixels: step.made.thing.pixels, lifted: step.made }) };
  };
  const withBought = (print: string, ports: ToolPorts): ToolPorts => { const all = outlines.get(print) ?? []; outlines.set(print, all); return { ...ports, bought: boughtIn(all) }; };

  const asked = new Set<Step>(), /** Cuts that did not come through a look: where an outline may be bought they are asked for once more, with that way. */ isLooked = new Set<string>();
  for (let pass = 1; ; pass += 1) {
    const noted = new Map<string, Real>();
    let gave: 'nothing' | 'drawing' | 'cut-out' = 'nothing', isOpen = false;
    without?.clear();
    const answer: ProgramBoxTools['answer'] = async (question) => {
      const { box, keep, keepPlaces = [], of, own, places = [], rough = false, see, tool, words } = question;
      // `clear` is always asked with this one word of ours, also by a line that says `away`.
      const refused = wordsRefused(tool === 'clear' && words === 'clear' ? '' : words, program, wish);
      if (refused) return { header: { refused } };
      // At once, and not after a pass with a stand-in: nobody will draw it.
      if (tool === 'imagine' && !job.ports.paint && job.ports.counted === 4) return { header: { refused: 'imagine: there is no image model here. Do it with the kit, or let `answer` say that it cannot be done.' } };
      // Pixels a program put together may hold a stand-in, once it was handed one.
      const standsIn = gave !== 'nothing', main = own ? { pixels: { width: own.width, height: own.height, data: new Uint8ClampedArray(own.data.buffer, own.data.byteOffset, own.data.byteLength) as Uint8ClampedArray<ArrayBuffer> }, print: await hashOf(`${own.width.toString()} ${own.height.toString()}`, own.data), said: madeOf(job.read?.() ?? []), from: job.read?.() ?? [], lifted: null } : await really(of as PictureRef);
      const asThing = async (ref: PictureRef): ReturnType<typeof really> => { const one = await really(ref), thing = one && !one.lifted && main && 'file' in ref ? job.madeThing?.(ref.file, main.pixels) : null; return one && thing ? { ...one, print: await hashOf(one.print, JSON.stringify(thing.box)), lifted: { thing, on: { width: main!.pixels.width, height: main!.pixels.height } } } : one; };
      const others = await Promise.all(see.map(asThing)), kept = await Promise.all(keep.map(asThing)), isReal = main !== null && !(own && standsIn) && others.every((one) => one !== null) && kept.every((one) => one?.lifted);
      const standIn = async (): Promise<Awaited<ReturnType<ProgramBoxTools['answer']>>> => {
        if (tool !== 'cutOut') { if (gave === 'nothing') gave = 'drawing'; return { header: { same: true } }; }
        gave = 'cut-out';
        const from = main?.pixels ?? ('file' in of ? await photo(of.file) : null), area = box ?? { left: 0, top: 0, right: 1, bottom: 1 };
        const left = Math.max(0, Math.round(area.left)), top = Math.max(0, Math.round(area.top)), width = Math.max(1, Math.min(from?.width ?? Infinity, Math.round(area.right)) - left), height = Math.max(1, Math.min(from?.height ?? Infinity, Math.round(area.bottom)) - top);
        const part = from ? cut(from, { left, top, right: left + width, bottom: top + height }) : { width, height, data: new Uint8ClampedArray(width * height * 4).fill(255) };
        return { header: { left, top, width: part.width, height: part.height, foot: top + part.height, cutOff: [] }, data: bytesOf(part) };
      };
      // What is kept there is no stand-in: no other pass makes a thing of it.
      if (kept.some((one, n) => one && !one.lifted && 'file' in keep[n]!)) return { header: { refused: 'What is to go or to stay is no thing that lies in this photo: it needs clear pixels around it, and its place, left and top, as in the photo.' } };
      if (!isReal) { isOpen = true; return standIn(); }
      if (kept.some((one) => one!.lifted!.on.width !== main.pixels.width || one!.lifted!.on.height !== main.pixels.height)) return { header: { refused: tool === 'clear' ? 'clear takes things away from the very photo they were cut out of, and this picture has another size.' : '`keep` holds things of the very photo that imagine changes. Let imagine change that photo first, and lay it into another picture afterwards.' } };
      // What decides the answer decides the key: the place counts for a drawing, too.
      const plainKey = await hashOf(JSON.stringify([tool, words, box, ...(tool === 'clear' ? [places, keepPlaces] : [])]), main.print, ...others.map((one) => one!.print), '|', ...kept.map((one) => one!.print)), plain = steps.get(plainKey), key = rough && plain?.state !== 'done' ? await hashOf('rough', plainKey) : plainKey;
      // A refused cut is there already, and handed over as it is.
      if (rough && plain?.state === 'refused' && plain.nearly && !steps.has(key)) { const { doubt: _, ...of } = plain; const step: Step = { ...of, key, usd: 0, ms: 0 }; asRough(step, plain.nearly, main.pixels); steps.set(key, step); onStep?.(step); }
      const before = steps.get(key);
      if (before) asked.add(before);
      if (before?.state === 'refused') {
        if (!without) return { header: { refused: before.said } };
        for (const name of 'file' in of ? [of.file] : main.from.length === 1 ? main.from : ['']) without.set(name, before);
        return standIn();
      }
      if (before?.state === 'done' && before.made) {
        if ('picture' in before.made) return { header: { step: key, ...(tool === 'clear' && before.doubt ? { doubt: before.said } : {}) }, data: bytesOf(before.made.picture) };
        const { box: { left, top }, cutOff, foot, pixels } = before.made.thing;
        return { header: { left, top, width: pixels.width, height: pixels.height, foot, cutOff, step: key, ...(rough || before.nearly ? { wrong: before.nearly?.wrong ?? [] } : {}), ...(!rough && before.nearly?.sure !== undefined ? { sure: before.nearly.sure, ...(before.nearly.is === null ? { unmeasured: 'unseen' } : before.nearly.is === 'other' ? { unmeasured: 'other' } : {}) } : {}) }, data: bytesOf(pixels) };
      }
      const free = tool === 'imagine' && !before && !job.isLast && 'file' in of ? freeFirst(wish, program, job.memory, of.file) : null;
      if (free !== null) return { header: { refused: free } };
      const step: Step = before ?? { key, tool, words, ...(tool === 'clear' ? { takes: kept.map((one) => one!.print) } : {}), of: main.said, from: [...new Set([main, ...others, ...kept].flatMap((one) => one!.from))], at: box, state: 'noted', made: null, said: '', usd: 0, ms: 0 };
      steps.set(key, step); asked.add(step);
      if (!before) onStep?.(step);
      noted.set(key, { step, isMade: 'step' in of, isRough: rough, photo: main.pixels, print: main.print, others: others.map((one) => one!.said), run: (ports) => (tool === 'cutOut'
        ? job.cutOut({ photo: main.pixels, words, box: box!, wish, ...(job.onEarly && !rough && !isLooked.has(key) ? { isEarly: true } : {}) }, rough || (job.onEarly && !isLooked.has(key)) ? withoutPaint(ports) : ports, signal)
        : tool === 'clear' ? (job.clear?.({ photo: main.pixels, places, things: kept.map((one) => one!.lifted!.thing), keep: [...keepPlaces, ...others.flatMap((one) => one!.lifted?.thing ?? [])] }, ports, signal) ?? Promise.resolve({ ok: false, say: 'clear: the ground here is not even. `imagine` is the way here.', usd: 0 }))
        : job.imagine({ photo: main.pixels, words, see: others.map((one) => one!.pixels), keep: kept.map((one) => one!.lifted!.thing), at: box }, ports, signal)) });
      if (job.endsAtCut && tool === 'cutOut') { gave = 'cut-out'; return { header: { refused: 'It is being cut out.' } }; }
      return standIn();
    };

    let outcome: ProgramBoxOutcome | null = null, failure: ProgramBoxError | null = null;
    try { outcome = await job.run(program, { now, seed: 1, answer }); } catch (error) { if (!(error instanceof ProgramBoxError) || error.code !== 'program') throw error; failure = error; }
    signal.throwIfAborted();
    const unsure = [...asked].filter(({ sure }) => sure);
    if (unsure.length) {
      const drop = outcome && !failure && gave === 'nothing' && !noted.size ? job.onEarly?.(outcome, [...asked].every(({ doubt, isClean, nearly, sure, tool }) => tool === 'cutOut' && !doubt && !nearly && (!sure || isClean === true))) : undefined;
      const isAgain = await areChanged(unsure, job.ports.paint !== undefined, onStep).catch((error: unknown) => { drop?.(); throw error; });
      if (isAgain) drop?.();
      signal.throwIfAborted();
      if (job.ports.paint) for (const { key, state } of unsure) if (state === 'refused') { isLooked.add(key); steps.delete(key); }
      if (isAgain) { pass -= 1; continue; }
    }
    if (failure) failure = withOthers(failure, [...asked]);
    if (gave === 'nothing') { if (failure) throw failure; return outcome!; }
    // What is free comes first: what a program does with a real outline may be something else.
    const free = [...noted.values()].filter(({ step }) => step.tool !== 'imagine'), todo = free.length ? free : [...noted.values()];
    if (failure && !free.length && !standsBy) throw new NotDrawnYet(failure);
    if (!todo.length && outcome && without?.size) return outcome;
    // Nothing is paid that no run is left to use.
    if (!todo.length || pass >= MOST_PASSES) throw failure ?? new ProgramBoxError('program', isOpen && !todo.length ? 'Its steps wait for each other without end' : `It needs more than ${MOST_PASSES.toString()} rounds of cutOut, clear and imagine. Ask for what does not depend on another picture at once, one after the other in the program.`);
    for (const round of oneByOne(todo, job.ports.paint !== undefined)) {
      const gate = gateFor(job, round.length);
      await Promise.all(round.map(async ({ isMade, isRough, others, photo: of, print, run, step }) => {
        const from = Date.now();
        step.state = 'doing'; onStep?.(step);
        try {
          const { usd, ...did } = await run(withBought(print, gate.portsFor({ tool: step.tool, of: step.of, others, words: step.words, at: step.at, ...(job.ports.by === 'agy' && step.tool === 'imagine' ? { sharp: sharpOf(step.at, of) } : {}) }, step.key)));
          step.usd += usd;
          if (did.ok) { step.made = 'box' in did.made ? { thing: did.made, on: { width: of.width, height: of.height } } : { picture: did.made }; step.said = did.said; step.state = 'done'; if (did.doubt) step.doubt = did.doubt; if (did.sure) { step.sure = did.sure as Promise<Tooled<Thing>>; step.isClean = did.isClean === true; } if (did.at) step.at = did.at; if (did.places) step.places = did.places; }
          // A second step that finds nothing to do must not take the good first one with it.
          else if (did.isSame && isMade) { step.made = { picture: of }; step.said = `${did.say} So this step gave the picture back as it got it. Do not say that it did what it was asked for, unless the picture shows it.`; step.state = 'done'; } else if (did.nearly && (isRough || did.nearly.sure !== undefined)) asRough(step, did.nearly, of); else { step.said = advised(did.say); step.state = 'refused'; if (did.nearly) step.nearly = did.nearly; }
        } catch (error) {
          step.state = 'noted';
          if (!(error instanceof NotPaid || error instanceof NoAnswer)) throw error;
          gaveNothing(step, error, job.ports.by === 'agy');
        } finally { gate.isOver(); step.ms += Date.now() - from; onStep?.(step); }
      }));
    }
  }
}

/** One line for each step, for whoever mends the program. `before`: steps of an earlier turn, which this program knows nothing of. */
export const cardOf = ({ steps }: Memory, most = 12): string => [...steps.values()].filter((step) => (step.state === 'done' || step.state === 'refused')).slice(-most).map(({ of, said, state }) => `- ${of}: ${said}${state === 'refused' ? ' (refused)' : ''}`).join('\n');
