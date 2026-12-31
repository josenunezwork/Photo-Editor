/**
 * One photo alone through a program, as a set runs each of its photos: with the photo tools, what came out held against its photo by a
 * script, and kept under the print of photo and program, so that it is found again and never made twice.
 */
import type { Pixels } from '@/lib/automation/askChain/types';
import type { ForAll, OneMade } from '@/lib/automation/askDesk/forAll';
import { faultsIn } from '@/lib/automation/askDesk/handOver';
import type { DeskTask } from '@/lib/automation/askDesk/takeDesk';
import { hashOf, newMemory, runInPasses, type Memory, type PassJob } from '@/lib/automation/askRoad/passes';
import { ProgramBoxError, type ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';
import type { ProgramBoxTools } from '@/lib/automation/programBox/programBoxRun';
import { isRecord } from '@/lib/guards';

import { SetError } from './runSet';
import { places } from './sideBySide';
import { PhotoGone, type RunOne, type SetRecord } from './types';
import { whyNot } from './words';

/** Goes up when a program would come out otherwise for the same photo: then nothing that was kept counts. */
const MADE_BY = 3;
export const madeKey = (print: string, program: string): Promise<string> => hashOf(`once ${MADE_BY.toString()}`, print, program);

/** Runs a program over these files alone; `desk` where it runs at the desk. */
export type RunsProgram = (program: string, names: readonly string[], tools: ProgramBoxTools, desk: Parameters<DeskTask['run']>[2] | null) => Promise<ProgramBoxOutcome>;
export interface AloneHands {
  readonly wish: string;
  /** The lists of the job, as one text. */
  readonly lists: string;
  /** Throws `PhotoGone` where it cannot be read. */
  readonly load: (name: string) => Promise<Pixels>;
  readonly run: RunsProgram;
  readonly work: Pick<DeskTask, 'agree' | 'clear' | 'cutOut' | 'eyes' | 'imagine' | 'ports'>;
  readonly signal: AbortSignal;
  /** Where nobody looks at the cuts: what is doubtful about one is told of the picture that was made with it. */
  readonly tellsCuts?: true;
}
export type Short = Partial<Pick<PassJob, 'endsAtCut' | 'ports'>>;
/** `isMac`: neither the program's fault nor the photo's: this Mac did not get it done, and may the next time. */
export interface Alone { readonly made: OneMade; readonly faults: readonly string[]; readonly isMac?: true }

const stops = (signal: AbortSignal): void => { if (signal.aborted) throw new SetError('cancelled', 'Stopped.'); };

export async function runAlone({ lists, load, run, signal, tellsCuts, wish, work }: AloneHands, program: string, name: string, memory: Memory = newMemory(), short: Short = {}): Promise<Alone> {
  stops(signal);
  const own = await load(name), photo = (one: string): Promise<Pixels | null> => Promise.resolve(one === name ? own : null);
  try {
    const outcome = await runInPasses(program, { ...work, ...short, wish, photo, memory, signal, run: (text, tools) => run(text, [name], tools, null) }), { answer, printed, results } = outcome;
    stops(signal);
    const pictures = results.flatMap((one) => (one.kind === 'picture' ? [one] : [])), [one] = pictures;
    if (answer?.did === 'refuse' || answer?.did === 'ask') return { made: { picture: null, why: answer.say || 'It refused this photo.', isProgram: true }, faults: [] };
    if (!one || pictures.length > 1) return { made: { picture: null, why: one ? 'It saved more than one picture: one photo gives one.' : `It saved no picture.${printed ? ` It printed: ${printed.slice(0, 600)}` : ''}`, isProgram: true }, faults: [] };
    const { faults } = await faultsIn({ ...outcome, results: [one] }, { wish, files: [name], photo, lists, memory, program, compare: work.eyes ? (...all) => work.eyes!.compare(all, signal) : undefined }), never = faults.find((fault) => fault.never);
    if (never) return { made: { picture: null, why: never.why, isProgram: true }, faults: [] };
    const says = answer && isRecord(answer.value) ? answer.value : {};
    return {
      made: { picture: { width: one.width, height: one.height, data: new Uint8ClampedArray(one.bytes.buffer, one.bytes.byteOffset, one.bytes.byteLength) as Uint8ClampedArray<ArrayBuffer> }, isSure: typeof says.sure === 'boolean' ? says.sure : null, why: typeof says.why === 'string' ? says.why.slice(0, 300) : '', printed },
      faults: [...faults.map(({ why }) => why), ...(tellsCuts ? new Set([...memory.steps.values()].flatMap(({ doubt }) => doubt ?? [])) : [])],
    };
  } catch (error) {
    if (signal.aborted || !(error instanceof ProgramBoxError) || error.code === 'cancelled') { stops(signal); throw error; }
    return { made: { picture: null, why: `It stopped${error.line ? ` in line ${error.line.toString()}` : ''}: ${error.detail || error.code}`, isProgram: true }, faults: [], ...(['crashed', 'reply', 'busy', 'unavailable'].includes(error.code) ? { isMac: true as const } : {}) };
  }
}

export type MadeOne = Extract<RunOne, { made: object }>;
/** What stands for one photo: its picture, what its program or a script says against it, and the program it was made by. */
export interface Stands { readonly one: MadeOne; readonly doubt: string; readonly set: ForAll }
export interface EachHands extends AloneHands {
  /** Tells the bytes of this photo apart from those of any other, and what else this program is told with it. Throws `PhotoGone` where it cannot be read. */
  readonly print: (name: string, program: string) => Promise<string>;
  readonly record: SetRecord;
  /** Keeps a result, and gives the name it is kept under. */
  readonly keep: (name: string, hash: string, picture: Pixels) => Promise<string>;
  /** Photos in hand at once. */
  readonly atOnce: number;
  /** Where another part of the same run holds them, too. */
  readonly stands?: Map<string, Stands>;
  readonly left?: Map<string, string>;
}
export interface EachPhoto {
  /** Each photo's program over it by itself. `none` hears what a program could not do; `onDone` hears of every photo, whatever came of it. */
  readonly make: (setOf: (name: string) => ForAll, names: readonly string[], none: (name: string, why: string) => void, onDone: (name: string) => void, short?: Short) => Promise<void>;
  readonly stands: Map<string, Stands>;
  /** Photos of which nothing could be made, and why: they cannot be read, or this Mac was too busy. */
  readonly left: Map<string, string>;
}

export function eachPhoto(hands: EachHands): EachPhoto {
  const { keep, record, signal } = hands, stands = hands.stands ?? new Map<string, Stands>(), left = hands.left ?? new Map<string, string>(), inHand = places(hands.atOnce);
  const orGone = async (work: () => Promise<void>): Promise<void> => { try { await work(); } catch (error) { if (!(error instanceof PhotoGone)) throw error; left.set(error.photo, whyNot('unread')); stands.delete(error.photo); } };
  return {
    stands, left,
    async make(setOf, names, none, onDone, short = {}) {
      let busy = 0;
      await Promise.all(names.map((name) => inHand(async () => {
        stops(signal);
        await orGone(async () => {
          const set = setOf(name), key = await madeKey(await hands.print(name, set.program), set.program), before = await record.get(key);
          if (before?.made) { stands.set(name, { one: before, doubt: before.say, set }); return; }
          let run = await runAlone(hands, set.program, name, newMemory(), short);
          if (run.isMac) run = await runAlone(hands, set.program, name, newMemory(), short);
          const { faults, made } = run;
          if (run.isMac) { busy += 1; if (!stands.has(name)) left.set(name, whyNot('busy')); if (busy * 2 > names.length) throw new SetError('too-busy', 'This Mac is too busy right now. Start it again later: nothing is asked or made twice.'); return; }
          if (!made.picture) { none(name, made.why); return; }
          const say = [made.isSure === false ? made.why || 'its program is not sure of it' : '', ...faults].filter(Boolean).join('; '), one: MadeOne = { made: { name, facts: null, kept: await keep(name, key.slice(0, 8), made.picture) }, say };
          stands.set(name, { one, doubt: say, set });
          await record.put(key, one);
        });
        onDone(name);
      })));
      stops(signal);
    },
  };
}
