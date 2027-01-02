/**
 * One wish done by two programs that know nothing of each other. A look at both results (betterResult.ts) says which is the better one: that one is handed
 * over, and the other is kept beside it for a person to see. Both run at once only while this Mac has the memory for it.
 */
import { cp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

import { durationText } from '@/lib/shell/timeFormat';

import { lookAtBoth, type Picked, type PickResult, type Which } from './betterResult';
import { COMPARE_MS, MEASURER, PROGRAM_BYTES, READ_MEMORY_MS, TRY_MS } from './deskLimits';
import { callDigest, pictureDigest } from './deskStore';
import type { DeskAnswer, DeskPicture, DeskTools } from './deskToolsPort';
import { watchDesks } from './endPythons';
import { endedBy, goInOneGo, type GoRecord, type OneGoAsk, type OneGoEnd } from './oneGo';
import type { AskModel, Question } from './resultEye';
import { mayTrySideBySide, readMacMemory, type MacMemory } from './tryMemory';

/** What this Mac has free, and what macOS says of it. */
export type Room = Pick<MacMemory, 'freeBytes' | 'level' | 'totalBytes'>;
export interface TwoTriesAsk extends OneGoAsk {
  /** The time of one try, asked for at the start of each: both have as long as one alone. What is done is handed over, whatever happens to the other. */
  readonly late?: () => AbortSignal;
  /** Read before both start, and again and again while they run. */
  readonly readMemory?: () => Promise<Room>;
  readonly readEveryMs?: number;
  readonly now?: () => number;
  /** Without a word `lookAtBoth`. */
  readonly pick?: PickResult;
}
export interface OneTry { /** Of this try alone, with all that `goInOneGo` leaves in it. */ readonly folder: string; readonly end: OneGoEnd; readonly record: Readonly<GoRecord> }
export interface TwoTries extends OneTry {
  /** The try that was not kept; null where it made nothing. */
  readonly other: { readonly folder: string; readonly files: readonly string[] } | null;
  /** For the person: which was kept and why, and how much longer two took than one. */
  readonly said: readonly string[];
  /** `more`: over what one try alone took, the middle of both. `choice`: laying both side by side and looking at them. */
  readonly ms: { readonly all: number; readonly more: number; readonly choice: number };
}
/** Neither try was done in its time. */
export class TriesLate extends Error {}
/** `lost`: why nothing came back from a try. */
interface Tried { readonly ran: OneTry | null; readonly lost: 'broke off' | 'late' | 'stopped' | 'halted' | 'left out' | null; readonly error: unknown }

const NAMES = ['first', 'second'] as const;
/** Whether both tries have room at once on this Mac as it is now. */
export const hasRoomForTwo = (room: Room): boolean => mayTrySideBySide({ ...room, budgetBytes: PROGRAM_BYTES, running: [MEASURER, MEASURER] });
/** Both one after the other, with the look at both. */
const MOST_SAID = `at most ${durationText(2 * TRY_MS + COMPARE_MS)} in all`;

/** For the person, before the yes: what two tries use, and about how much longer they take on this Mac as it is now. */
export async function twiceNotice(read: () => Promise<Room> = readMacMemory): Promise<string> {
  const isSideBySide = hasRoomForTwo(await read());
  return `Two programs are written for your wish, and the better result is kept: that uses your plan about twice. ${isSideBySide ? 'They run side by side, which takes about a minute longer than one. Should memory get short meanwhile, the second waits for the first, and it takes about twice as long as one,' : 'This Mac has too little memory free for both at once, so they run one after the other, which takes about twice as long as one,'} ${MOST_SAID}.`;
}

/** Both tries and the look after them want the same cut-outs, often at the same moment: each is made once. */
function madeOnce(tools: DeskTools): DeskTools {
  const made = new Map<string, Promise<DeskAnswer>>();
  const once = <Asked extends object>(tool: string, make: (photo: DeskPicture, asked: Asked, signal: AbortSignal) => Promise<DeskAnswer>) => async (photo: DeskPicture, asked: Asked, signal: AbortSignal): Promise<DeskAnswer> => {
    const { data, height, width } = photo, print = callDigest({ tools: tools.name, tool, args: asked, pictures: [pictureDigest(width, height, new Uint8Array(data.buffer, data.byteOffset, data.byteLength))] });
    // A call that was stopped together with the other try's cell is made anew for this one.
    const before = await made.get(print)?.catch(() => null);
    signal.throwIfAborted();
    if (before) return before;
    const answer = make(photo, asked, signal);
    made.set(print, answer);
    return answer;
  };
  return { ...tools, find: once('find', tools.find), cutout: once('cutout', tools.cutout), close: () => undefined };
}

/** What a try was answered before it was halted is given to it again for the same words: nothing is asked of a model twice. */
function keptAnswers(ask: AskModel): { readonly keep: AskModel; readonly again: AskModel } {
  const answers = new Map<string, Awaited<ReturnType<AskModel>>[]>(), wordsOf = ({ about, page, said }: Question): string => JSON.stringify([about, page, said.filter((one) => typeof one === 'string')]);
  return {
    keep: async (question, signal) => { const answer = await ask(question, signal), words = wordsOf(question); answers.set(words, [...answers.get(words) ?? [], answer]); return answer; },
    again: async (question, signal) => { const answer = answers.get(wordsOf(question))?.shift(); return answer ? { ...answer, usd: 0 } : ask(question, signal); },
  };
}

/** Takes what `goInOneGo` takes, and gives for the better try what that gives. `folder` holds both tries, each in a folder of its own. */
export async function goTwice({ late = () => AbortSignal.timeout(TRY_MS), now = Date.now, onStep = () => undefined, pick = lookAtBoth, readEveryMs = READ_MEMORY_MS, readMemory = readMacMemory, tools: own, ...asked }: TwoTriesAsk): Promise<TwoTries> {
  const { folder, signal } = asked, started = watchDesks(), tools = madeOnce(own), from = now(), at = (name: string): string => join(folder, name), took: [number, number] = [0, 0], answers = keptAnswers(asked.ask);
  const goOnce = async (n: Which, ask: AskModel, halt?: AbortSignal): Promise<Tried> => {
    const mine = at(NAMES[n]), start = now(), time = late(), until = AbortSignal.any([signal, time, ...(halt ? [halt] : [])]);
    try {
      await mkdir(mine, { recursive: true });
      const ran = await goInOneGo({ ...asked, ask, tools, folder: mine, signal: until, onStep: (step) => { if (!halt?.aborted) onStep(`Try ${n + 1}: ${step}`); } });
      // One that had to make room for the other begins again, whatever it had.
      if (halt?.aborted && ran.end.isCutOff) return { ran: null, lost: 'halted', error: null };
      return { ran: { folder: mine, ...ran }, lost: null, error: null };
    } catch (error) { return { ran: null, lost: halt?.aborted ? 'halted' : signal.aborted ? 'stopped' : time.aborted ? 'late' : 'broke off', error }; } finally { took[n] = now() - start; }
  };
  const goSecond = async (first: Tried, ask: AskModel): Promise<Tried> => {
    // What the first made is safe. A second one is worth less than a Mac that holds, and none begins after a Stop.
    if (signal.aborted || (first.ran?.end.files.length && (await readMemory()).level === 'critical')) return { ran: null, lost: 'left out', error: signal.reason };
    return goOnce(1, ask);
  };
  const goBoth = async (): Promise<readonly [Tried, Tried]> => {
    if (!hasRoomForTwo(await readMemory())) { const first = await goOnce(0, asked.ask); return [first, await goSecond(first, asked.ask)]; }
    const mine = at(NAMES[1]), halt = new AbortController(), over = new AbortController();
    let isShort = false;
    // Without a writer a result that is there is handed over as it is, with what was found against it.
    const askSecond: AskModel = (question, stop) => (isShort && question.to === 'writer' ? Promise.reject(new Error('This Mac is short of memory, so nothing more is mended.')) : answers.keep(question, stop));
    const running = [goOnce(0, asked.ask), goOnce(1, askSecond, halt.signal)] as const;
    const watch = async (): Promise<void> => {
      while (!over.signal.aborted) {
        await wait(readEveryMs, undefined, { signal: over.signal }).catch(() => undefined);
        if (over.signal.aborted) return;
        const { level } = await readMemory();
        if (level === 'normal' && !isShort) continue;
        const hasResult = (await readdir(join(mine, 'tries')).catch(() => [])).length > 0;
        if (!isShort) onStep(`This Mac is short of memory. ${hasResult ? 'The second try has its result, and that is kept as it is.' : `The second try starts again once the first is done: both take about twice as long as one, ${MOST_SAID}.`}`);
        isShort = true;
        // What is made is not made again. Only its program goes, which holds the most; what looks at it goes, too, where the Mac itself is in danger.
        if (!hasResult) halt.abort(); else await started.end(mine, level === 'critical');
      }
    };
    const watching = watch();
    await Promise.race(running);
    over.abort();
    await watching;
    const [first, second] = await Promise.all(running);
    if (second.lost !== 'halted') return [first, second];
    await rm(mine, { recursive: true, force: true });
    return [first, await goSecond(first, answers.again)];
  };
  try {
    const tried = await goBoth(), tries = tried.map(({ ran }) => ran), [one, two] = tries.map((ran) => (ran?.end.files.length ? ran : null)), done = now();
    if (!tries[0] && !tries[1]) { const broke = tried.find(({ lost }) => lost !== 'late'); throw broke ? broke.error : new TriesLate('Neither try was done in its time.'); }
    let choice: Picked = { better: 'split', why: 'Nobody could compare them.' }, trouble: string | null = null;
    if (one && two && !signal.aborted) {
      onStep('Both tries have a result. The two are laid side by side, and the better one is kept.');
      try { choice = await pick({ ...asked, tools, folder: at('beside'), signal: AbortSignal.any([signal, AbortSignal.timeout(COMPARE_MS)]), earlier: { name: NAMES[0], files: one.end.files }, later: { name: NAMES[1], files: two.end.files } }); } catch (error) { trouble = error instanceof Error ? error.message : String(error); }
    }
    // Where nothing tells two apart, the one that nothing was found against. Where neither made anything, the one that asks: it says more to the person; else one that had finished something before it stopped.
    const kept: Which = one && two ? choice.better === 'earlier' ? 0 : choice.better === 'later' ? 1 : (one.end.end !== 'done' && two.end.end === 'done' ? 1 : 0) : one ? 0 : two || !tries[0] || (tries[0].end.question === null && (tries[1]?.end.question || tries[1]?.end.unchecked?.files.length && !tries[0].end.unchecked?.files.length)) ? 1 : 0;
    const left: Which = kept === 0 ? 1 : 0, mine = tries[kept]!, other = [one, two][left], lost = tried[left].lost, question = tries[left]?.end.question, nth = `The ${NAMES[left]}`;
    const why = one && two ? signal.aborted && choice.better === 'split' ? `${endedBy(signal)} before they were compared.` : choice.why : !one && !two ? 'Neither made anything.'
      : lost === 'left out' ? `The second was left out, because ${signal.aborted ? 'it was stopped' : 'this Mac is short of memory'}.` : lost === 'stopped' ? `${endedBy(signal)} before the ${NAMES[left]} had a result.` : lost === 'late' ? `${nth} did not finish in the ${durationText(TRY_MS)} that each has.` : question ? `${nth} asked: ${question}` : `${nth} came to nothing.`;
    const all = now() - from, ended = took.filter((_, n) => tries[n]), ms = { all, more: all - ended.reduce((sum, each) => sum + each, 0) / ended.length, choice: now() - done };
    const said = lost === 'left out' ? [`One try was made. ${why}`, `It took ${durationText(all)}.`] : [`Two tries were made${one ?? two ? `, and the ${NAMES[kept]} is kept` : ''}. ${why}`.trim(), `Together they took ${durationText(all)}, ${durationText(ms.more)} more than one alone.`];
    // Both are done by now: nothing that is only kept for later may cost a result.
    await writeFile(at('two-tries.json'), `${JSON.stringify({ is: 'creative-gates-two-tries', version: 1, kept: NAMES[kept], why, looks: choice.looks ?? [], trouble, ends: tried.map(({ lost: how, ran }) => ran?.end.end ?? how), ms: { ...ms, tries: took } }, null, 1)}\n`).catch(() => undefined);
    // A program of one's own that goes on in this folder finds the cut-outs there.
    await cp(join(mine.folder, 'store'), at('store'), { recursive: true }).catch(() => { said.push('Its cut-outs could not be kept. A program of your own that goes on with it makes them again.'); });
    return { ...mine, other: other ? { folder: other.folder, files: other.end.files } : null, ms, said };
  } finally { started.close(); await own.close(); }
}
