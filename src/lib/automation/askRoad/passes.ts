/**
 * Runs a program whose steps `cutOut` and `imagine` work outside of the box. The program runs from its start to its end; a step
 * that is not done yet gets a stand-in, and is noted. Then all that is noted and real is done side by side, and the program runs
 * again: every step that was done is remembered under what it was asked. The run without a stand-in counts.
 */
import { isUndressingWish } from '@/lib/automation/agent/creativePartner/regions/personRecolorWords';
import { cut } from '@/lib/automation/askChain/picture';
import { NoAnswer, type Box, type Pixels, type Size } from '@/lib/automation/askChain/types';
import type { PictureRef } from '@/lib/automation/programBox/kit/photoTools';
import { ProgramBoxError, type ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';
import type { ProgramBoxTools } from '@/lib/automation/programBox/programBoxRun';
import { isRecord } from '@/lib/guards';

import type { CutOut, Imagine, Thing, Tooled, ToolPorts } from './contract';

/** Runs of one program: cut-outs, a drawing, one on top of it, the result, and one more. */
export const MOST_PASSES = 5;
const MOST_TRIES = 3;

/** The tool was busy, and nothing left this Mac: the step is asked again after a while, and nobody mends the program for it. */
export class NotSent extends Error { constructor(message: string, readonly afterMs = 4000) { super(message); } }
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
  readonly tool: 'cutOut' | 'imagine';
  readonly words: string;
  /** The file it is of, or what made the picture. */
  readonly of: string;
  state: 'noted' | 'doing' | 'done' | 'refused';
  /** Refused for want of money or of an answer, and not for what was asked. */
  isOnlyNow?: boolean;
  made: Lifted | { readonly picture: Pixels } | null;
  said: string;
  usd: number;
  ms: number;
}
/** What was done for one job, by key: it outlives a program, not the job. */
export interface Memory {
  readonly steps: Map<string, Step>;
  readonly prints: Map<string, string>;
  /** `held`: for pictures that are being drawn, so that several at once cannot pass the limit together. `agreed`: what the person said when they were asked. */
  readonly paid: { pictures: number; usd: number; held: number; agreed: Promise<boolean> | null };
}
export const newMemory = (): Memory => ({ steps: new Map(), prints: new Map(), paid: { pictures: 0, usd: 0, held: 0, agreed: null } });
/** For the next sentence about the same files: what was done stays done, what nobody paid for or answered may be asked again, and the person is asked anew before anything is paid. */
export const goingOn = ({ prints, steps }: Memory): Memory => ({ ...newMemory(), prints, steps: new Map([...steps].filter(([, { isOnlyNow }]) => !isOnlyNow)) });
/** What a job may cost when nothing else was agreed, and what one picture is held for. */
const AGREED = { pictures: 6, usd: 0.5 }, PICTURE = 0.07;
/** What is about to be paid for. `mostUsd`: with all that may have to be drawn again. */
export interface PassPlan { readonly pictures: readonly { readonly of: string; readonly words: string; readonly at: Box | null }[]; readonly aboutUsd: number; readonly mostUsd: number }

export interface PassJob {
  readonly wish: string;
  readonly run: (program: string, tools: ProgramBoxTools) => Promise<ProgramBoxOutcome>;
  readonly photo: (name: string) => Promise<Pixels | null>;
  readonly memory: Memory;
  readonly ports: ToolPorts;
  readonly cutOut: CutOut;
  readonly imagine: Imagine;
  readonly signal: AbortSignal;
  readonly agreed?: { readonly pictures: number; readonly usd: number };
  /** Asked once, before the first picture is paid; false: none is. */
  readonly agree?: (plan: PassPlan) => Promise<boolean>;
  /** All that was paid so far, after each picture. */
  readonly onSpent?: (usd: number) => void;
  /** Its writer has seen the mistake, and says that it only comes from the pictures that are not drawn yet. */
  readonly standsBy?: boolean;
  /** Told whenever a step changes. */
  readonly onStep?: (step: Step) => void;
}

interface Real { readonly step: Step; readonly photo: Pixels; readonly at: Box | null; readonly run: () => Promise<Tooled<Thing | Pixels>> }

const hex = async (...parts: readonly (string | Uint8Array | Uint8ClampedArray)[]): Promise<string> => {
  const each = await Promise.all(parts.map((one) => crypto.subtle.digest('SHA-256', (typeof one === 'string' ? new TextEncoder().encode(one) : new Uint8Array(one.buffer, one.byteOffset, one.byteLength)) as Uint8Array<ArrayBuffer>)));
  const all = await crypto.subtle.digest('SHA-256', new Uint8Array(each.flatMap((one) => [...new Uint8Array(one)])));
  return Array.from(new Uint8Array(all), (byte) => byte.toString(16).padStart(2, '0')).join('');
};
const wordsOf = (text: string): string[] => text.match(/\p{L}{3,}/gu) ?? [];

/** Words go to Google only when the writer or the person wrote them; a word out of a file never does. */
function wordsRefused(words: string, program: string, wish: string): string | null {
  const known = new Set([...wordsOf(program), ...wordsOf(wish)].map((one) => one.toLowerCase())), other = wordsOf(words).find((one) => !known.has(one.toLowerCase()));
  if (other !== undefined) return `“${other}” stands neither in this program nor in what the person said, so it came out of a file, and words out of files do not leave this Mac. Write what is to be drawn in words of your own; lettering is laid on with \`words\`.`;
  return isUndressingWish(words) || isUndressingWish(wish) ? 'Pictures of people without their clothes are not made here. Let `answer` refuse it.' : null;
}

const bytesOf = ({ data }: Pixels): Uint8Array => new Uint8Array(data.buffer, data.byteOffset, data.byteLength);

const mayPay = ({ agree, agreed = AGREED, memory: { paid } }: PassJob, pictures: PassPlan['pictures']): Promise<boolean> => (paid.agreed ??= agree ? agree({ pictures, aboutUsd: pictures.length * PICTURE, mostUsd: agreed.usd }) : Promise.resolve(true));
/** What an answer that cannot be used has cost; one that never came counts as paid. */
const costOf = (error: unknown): number => (isRecord(error) && typeof error.usd === 'number' ? error.usd : PICTURE);
/** The one gate before a picture is paid, for a drawing and for the edge of a cut-out alike. */
function gated(job: PassJob): ToolPorts {
  const { agreed = AGREED, memory: { paid }, onSpent, ports } = job, { paint } = ports;
  return !paint ? ports : { ...ports, paint: async (ask, signal) => {
    if (!await mayPay(job, [{ of: 'a thing whose edge this Mac cannot find', words: ask.words, at: null }])) throw new NotPaid('The person does not want to pay for pictures. Do it with the kit, or let `answer` say what is missing.');
    if (paid.pictures >= agreed.pictures || paid.usd + paid.held + PICTURE > agreed.usd + 1e-9) throw new NotPaid(`This wish may cost ${agreed.pictures.toString()} pictures and $${agreed.usd.toFixed(2)} at most, and that is used up. Use the pictures that are drawn, by the same words; do the rest with the kit, or let \`answer\` say what is missing.`);
    paid.pictures += 1; paid.held += PICTURE;
    try { const made = await paint(ask, signal); paid.usd += made.usd; return made; } catch (error) { if (error instanceof NotSent) paid.pictures -= 1; else paid.usd += costOf(error); throw error; } finally { paid.held -= PICTURE; onSpent?.(paid.usd); }
  } };
}
const pause = (ms: number, signal: AbortSignal): Promise<void> => new Promise((done, fail) => { const stop = (): void => { clearTimeout(timer); fail(signal.reason as Error); }, timer = setTimeout(() => { signal.removeEventListener('abort', stop); done(); }, ms); signal.addEventListener('abort', stop, { once: true }); });
/** A busy tool is asked again a little later. */
async function patient<T>(work: () => Promise<T>, signal: AbortSignal): Promise<T> {
  for (let n = 1; ; n += 1) try { return await work(); } catch (error) { if (!(error instanceof NotSent) || n >= MOST_TRIES) throw error; await pause(error.afterMs * n, signal); }
}

export async function runInPasses(program: string, job: PassJob): Promise<ProgramBoxOutcome> {
  const { memory: { prints, steps }, onStep, photo, signal, standsBy = false, wish } = job, ports = gated(job), now = Date.now();
  /** The picture itself, and its print; null when it is a stand-in, or a step that is not done. */
  const really = async (ref: PictureRef): Promise<{ readonly pixels: Pixels; readonly print: string; readonly said: string; readonly lifted: Lifted | null } | null> => {
    if ('standIn' in ref) return null;
    if ('file' in ref) {
      const pixels = await photo(ref.file);
      if (!pixels) return null;
      let print = prints.get(ref.file);
      if (print === undefined) { print = await hex(`${pixels.width.toString()} ${pixels.height.toString()}`, pixels.data); prints.set(ref.file, print); }
      return { pixels, print, said: ref.file, lifted: null };
    }
    const step = steps.get(ref.step);
    if (step?.state !== 'done' || !step.made) return null;
    return { print: step.key, said: `what ${step.tool} made of ${step.of}`, ...('picture' in step.made ? { pixels: step.made.picture, lifted: null } : { pixels: step.made.thing.pixels, lifted: step.made }) };
  };

  for (let pass = 1; ; pass += 1) {
    const noted = new Map<string, Real>();
    let gave: 'nothing' | 'drawing' | 'cut-out' = 'nothing', isOpen = false;
    const answer: ProgramBoxTools['answer'] = async (question) => {
      const { box, keep, of, own, see, tool, words } = question;
      const refused = wordsRefused(words, program, wish);
      if (refused) return { header: { refused } };
      // Pixels a program put together may hold a stand-in, once it was handed one.
      const standsIn = gave !== 'nothing', main = own ? { pixels: { width: own.width, height: own.height, data: new Uint8ClampedArray(own.data.buffer, own.data.byteOffset, own.data.byteLength) as Uint8ClampedArray<ArrayBuffer> }, print: await hex(`${own.width.toString()} ${own.height.toString()}`, own.data), said: 'a picture the program made', lifted: null } : await really(of as PictureRef);
      const others = await Promise.all(see.map(really)), kept = await Promise.all(keep.map(really)), isReal = main !== null && !(own && standsIn) && others.every((one) => one !== null) && kept.every((one) => one?.lifted);
      const standIn = async (): Promise<Awaited<ReturnType<ProgramBoxTools['answer']>>> => {
        if (tool === 'imagine') { if (gave === 'nothing') gave = 'drawing'; return { header: { same: true } }; }
        gave = 'cut-out';
        const from = main?.pixels ?? ('file' in of ? await photo(of.file) : null), area = box ?? { left: 0, top: 0, right: 1, bottom: 1 };
        const left = Math.max(0, Math.round(area.left)), top = Math.max(0, Math.round(area.top)), width = Math.max(1, Math.min(from?.width ?? Infinity, Math.round(area.right)) - left), height = Math.max(1, Math.min(from?.height ?? Infinity, Math.round(area.bottom)) - top);
        const part = from ? cut(from, { left, top, right: left + width, bottom: top + height }) : { width, height, data: new Uint8ClampedArray(width * height * 4).fill(255) };
        return { header: { left, top, width: part.width, height: part.height, foot: top + part.height, cutOff: [] }, data: bytesOf(part) };
      };
      if (!isReal) { isOpen = true; return standIn(); }
      if (kept.some((one) => one!.lifted!.on.width !== main.pixels.width || one!.lifted!.on.height !== main.pixels.height)) return { header: { refused: '`keep` holds things of the very photo that imagine changes. Let imagine change that photo first, and lay it into another picture afterwards.' } };
      // What decides the answer decides the key: the place counts for a drawing, too.
      const key = await hex(JSON.stringify([tool, words, box]), main.print, ...others.map((one) => one!.print), '|', ...kept.map((one) => one!.print)), before = steps.get(key);
      if (before?.state === 'refused') return { header: { refused: before.said } };
      if (before?.state === 'done' && before.made) {
        if ('picture' in before.made) return { header: { step: key }, data: bytesOf(before.made.picture) };
        const { box: { left, top }, cutOff, foot, pixels } = before.made.thing;
        return { header: { left, top, width: pixels.width, height: pixels.height, foot, cutOff, step: key }, data: bytesOf(pixels) };
      }
      const step: Step = before ?? { key, tool, words, of: main.said, state: 'noted', made: null, said: '', usd: 0, ms: 0 };
      steps.set(key, step);
      if (!before) onStep?.(step);
      noted.set(key, { step, photo: main.pixels, at: box, run: () => (tool === 'cutOut'
        ? job.cutOut({ photo: main.pixels, words, box: box! }, ports, signal)
        : job.imagine({ photo: main.pixels, words, see: others.map((one) => one!.pixels), keep: kept.map((one) => one!.lifted!.thing), at: box }, ports, signal)) });
      return standIn();
    };

    let outcome: ProgramBoxOutcome | null = null, failure: ProgramBoxError | null = null;
    try { outcome = await job.run(program, { now, seed: 1, answer }); } catch (error) { if (!(error instanceof ProgramBoxError) || error.code !== 'program') throw error; failure = error; }
    signal.throwIfAborted();
    if (gave === 'nothing') { if (failure) throw failure; return outcome!; }
    // Cut-outs are free and come first: what a program does with a real outline may be something else.
    const cuts = [...noted.values()].filter(({ step }) => step.tool === 'cutOut'), todo = cuts.length ? cuts : [...noted.values()];
    if (failure && !cuts.length && !standsBy) throw new NotDrawnYet(failure);
    // Nothing is paid that no run is left to use.
    if (!todo.length || pass >= MOST_PASSES) throw failure ?? new ProgramBoxError('program', isOpen && !todo.length ? 'Its steps wait for each other without end' : `It needs more than ${MOST_PASSES.toString()} rounds of cutOut and imagine. Ask for what does not depend on another picture at once, one after the other in the program.`);
    // Asked once, and for all that is drawn now.
    if (!cuts.length && ports.paint) { await mayPay(job, todo.map(({ at, step }) => ({ of: step.of, words: step.words, at }))); signal.throwIfAborted(); }
    await Promise.all(todo.map(async ({ photo: of, run, step }) => {
      const from = Date.now();
      step.state = 'doing'; onStep?.(step);
      try {
        const { usd, ...did } = await patient(run, signal);
        step.usd += usd;
        if (did.ok) { step.made = 'box' in did.made ? { thing: did.made, on: { width: of.width, height: of.height } } : { picture: did.made }; step.said = did.said; step.state = 'done'; } else { step.said = did.say; step.state = 'refused'; }
      } catch (error) {
        step.state = 'noted';
        // The program can do without it, or say so: that is for its writer to decide.
        if (!(error instanceof NotPaid || error instanceof NotSent || error instanceof NoAnswer)) throw error;
        step.state = 'refused'; step.isOnlyNow = true; step.usd += error instanceof NoAnswer ? costOf(error) : 0;
        step.said = error instanceof NotPaid ? error.message : `${step.tool} “${step.words}”: no picture came. ${error.message} Say it in other words, do it with the kit, or let \`answer\` say what is missing.`;
      } finally { step.ms += Date.now() - from; onStep?.(step); }
    }));
  }
}

/** One line for each step, for whoever mends the program. */
export const cardOf = ({ steps }: Memory, most = 12): string => [...steps.values()].filter(({ state }) => state === 'done' || state === 'refused').slice(-most).map(({ of, said, state }) => `- ${of}: ${said}${state === 'refused' ? ' (refused)' : ''}`).join('\n');
