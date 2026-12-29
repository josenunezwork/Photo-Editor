/**
 * Runs a program whose steps `cutOut` and `imagine` work outside of the box. The program runs from its start to its end; a step
 * that is not done yet gets a stand-in, and is noted. Then all that is noted and real is done side by side, and the program runs
 * again: every step that was done is remembered under what it was asked. The run without a stand-in counts.
 */
import { isUndressingWish } from '@/lib/automation/agent/creativePartner/regions/personRecolorWords';
import { cut } from '@/lib/automation/askChain/picture';
import { lifted } from '@/lib/automation/askChain/programPort';
import type { Pixels } from '@/lib/automation/askChain/types';
import type { PictureRef } from '@/lib/automation/programBox/kit/photoTools';
import { ProgramBoxError, type ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';
import type { ProgramBoxTools } from '@/lib/automation/programBox/programBoxRun';

import type { CutOut, Imagine, Thing, Tooled, ToolPorts } from './contract';

/** Runs of one program: cut-outs, a drawing, one on top of it, the result, and one more. */
export const MOST_PASSES = 5;
const MOST_TRIES = 3;

/** The tool was busy, or nothing left this Mac: the step is asked again, and nobody mends the program for it. */
export class NotSent extends Error {}
/** The money or the pictures that were agreed are used up. */
class NotAgreed extends Error {}
/** The program stopped before its pictures were drawn. Nothing was paid; its writer sees the mistake first. */
export class NotDrawnYet extends ProgramBoxError {
  constructor(error: ProgramBoxError) { super('program', `${error.detail}\nThis was found before the picture is drawn: \`imagine\` stood for the photo as it is, and nothing was paid for it. Keep the words of every cutOut and imagine that is right.`, error.line, error.printed); this.name = 'NotDrawnYet'; }
}

export interface Step {
  readonly key: string;
  readonly tool: 'cutOut' | 'imagine';
  readonly words: string;
  /** The file it is of, or what made the picture. */
  readonly of: string;
  state: 'noted' | 'doing' | 'done' | 'refused';
  made: { readonly thing: Thing; readonly photo: Pixels } | { readonly picture: Pixels } | null;
  said: string;
  usd: number;
  ms: number;
}
/** What was done for one job, by key: it outlives a program, not the job. */
export interface Memory { readonly steps: Map<string, Step>; readonly attempts: Map<string, number>; readonly prints: Map<string, string>; /** Held before a picture is sent, so that several at once cannot pass the limit together. */ readonly paid: { pictures: number; usd: number } }
export const newMemory = (): Memory => ({ steps: new Map(), attempts: new Map(), prints: new Map(), paid: { pictures: 0, usd: 0 } });
/** What a job may cost when nothing else was agreed, and what one picture is held for. */
const AGREED = { pictures: 6, usd: 0.5 }, PICTURE = 0.07;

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
  /** Its writer has seen the mistake, and says that it only comes from the pictures that are not drawn yet. */
  readonly standsBy?: boolean;
  /** Told whenever a step changes. */
  readonly onStep?: (step: Step) => void;
}

interface Real { readonly step: Step; readonly photo: Pixels; readonly run: () => Promise<Tooled<Thing | Pixels>> }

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

type Lifted = { readonly thing: Thing; readonly photo: Pixels };
/** A thing as a picture: its own pixels in its own box, clear around it. */
const aloneOf = ({ photo, thing }: Lifted): Pixels => lifted({ name: '', box: thing.box, cover: thing.cover, from: () => photo });
const bytesOf = ({ data }: Pixels): Uint8Array => new Uint8Array(data.buffer, data.byteOffset, data.byteLength);

/** The one gate before a picture is paid, for a drawing and for the edge of a cut-out alike. */
const gated = (ports: ToolPorts, { paid }: Memory, agreed: NonNullable<PassJob['agreed']>): ToolPorts => ({ ...ports, ...(ports.paint ? { paint: async (ask, signal) => {
  if (paid.pictures >= agreed.pictures || paid.usd + PICTURE > agreed.usd + 1e-9) throw new NotAgreed(`This wish may cost ${agreed.pictures.toString()} pictures and $${agreed.usd.toFixed(2)} at most, and that is used up. Use the pictures that are drawn, by the same words; do the rest with the kit, or let \`answer\` say what is missing.`);
  paid.pictures += 1; paid.usd += PICTURE;
  try { const made = await ports.paint!(ask, signal); paid.usd += made.usd - PICTURE; return made; } catch (error) { if (error instanceof NotSent) { paid.pictures -= 1; paid.usd -= PICTURE; } throw error; }
} } : {}) });

export async function runInPasses(program: string, job: PassJob): Promise<ProgramBoxOutcome> {
  const { memory: { attempts, prints, steps }, onStep, photo, signal, standsBy = false, wish } = job, ports = gated(job.ports, job.memory, job.agreed ?? AGREED), now = Date.now(), tries = new Map<string, number>();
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
    return { print: step.key, said: `what ${step.tool} made of ${step.of}`, ...('picture' in step.made ? { pixels: step.made.picture, lifted: null } : { pixels: aloneOf(step.made), lifted: step.made }) };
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
      if (kept.some((one) => one!.lifted!.photo.width !== main.pixels.width || one!.lifted!.photo.height !== main.pixels.height)) return { header: { refused: '`keep` holds things of the very photo that imagine changes. Let imagine change that photo first, and lay it into another picture afterwards.' } };
      // What decides the answer decides the key: the place counts for a drawing, too.
      const base = await hex(JSON.stringify([tool, words, box]), main.print, ...others.map((one) => one!.print), '|', ...kept.map((one) => one!.print)), key = await hex(base, String(attempts.get(base) ?? 1)), before = steps.get(key);
      if (before?.state === 'refused') return { header: { refused: before.said } };
      if (before?.state === 'done' && before.made) {
        if ('picture' in before.made) return { header: { step: key }, data: bytesOf(before.made.picture) };
        const { box: { left, top }, cutOff, foot } = before.made.thing, alone = aloneOf(before.made);
        return { header: { left, top, width: alone.width, height: alone.height, foot, cutOff, step: key }, data: bytesOf(alone) };
      }
      const step: Step = before ?? { key, tool, words, of: main.said, state: 'noted', made: null, said: '', usd: 0, ms: 0 };
      steps.set(key, step);
      if (!before) onStep?.(step);
      noted.set(key, { step, photo: main.pixels, run: () => (tool === 'cutOut'
        ? job.cutOut({ photo: main.pixels, words, box: box! }, ports, signal)
        : job.imagine({ photo: main.pixels, words, wish, see: others.map((one) => one!.pixels), keep: kept.map((one) => one!.lifted!.thing), at: box, attempt: attempts.get(base) ?? 1 }, ports, signal)) });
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
    await Promise.all(todo.map(async ({ photo: of, run, step }) => {
      const from = Date.now();
      step.state = 'doing'; onStep?.(step);
      try {
        const { usd, ...did } = await run();
        step.usd += usd;
        if (did.ok) { step.made = 'cover' in did.made ? { thing: did.made, photo: of } : { picture: did.made }; step.said = did.said; step.state = 'done'; } else { step.said = did.say; step.state = 'refused'; }
      } catch (error) {
        if (error instanceof NotAgreed) { step.said = error.message; step.state = 'refused'; return; }
        const n = (tries.get(step.key) ?? 0) + 1;
        tries.set(step.key, n); step.state = 'noted';
        if (!(error instanceof NotSent) || n >= MOST_TRIES) throw error;
      } finally { step.ms += Date.now() - from; onStep?.(step); }
    }));
  }
}

/** One line for each step, for whoever mends the program. */
export const cardOf = ({ steps }: Memory, most = 12): string => [...steps.values()].filter(({ state }) => state === 'done' || state === 'refused').slice(-most).map(({ of, said, state }) => `- ${of}: ${said}${state === 'refused' ? ' (refused)' : ''}`).join('\n');
