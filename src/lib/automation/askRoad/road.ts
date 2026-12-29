/**
 * One road from a wish to a result. A writer answers with one program, it runs with its photo tools (passes.ts), somebody who did
 * not make it looks close, and what they would send back goes to the writer. The loop is the one of every wish
 * (program/writeProgram.ts); here stands who is asked, and when nobody needs to be.
 */
import { view } from '@/lib/automation/askChain/shown';
import type { Box, Pixels } from '@/lib/automation/askChain/types';
import { lookAt, type Finished, type Looked } from '@/lib/automation/askLook/look';
import type { Look } from '@/lib/automation/program/programLook';
import { keptIn, PROGRAMS_AFTER_A_LOOK, type ProgramTask, type SeenPicture } from '@/lib/automation/program/programTask';
import { writeProgram, WriterError, type WishJob, type WrittenProgram } from '@/lib/automation/program/writeProgram';
import { ProgramBoxError } from '@/lib/automation/programBox/programBox';
import { signsOf } from '@/lib/automation/programBox/seenWords';

import type { ToolPorts } from './contract';
import { finishedIn, MOST_LOOKED_AT, tooSmall } from './finishedIn';
import { cardOf, newMemory, NotDrawnYet, runInPasses, type Memory, type PassJob } from './passes';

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
  readonly write: (prompt: string, pictures: readonly SeenPicture[], who: 'small' | 'large', signal: AbortSignal) => Promise<string>;
  /** The look at an answer, a list, layers or very many pictures, and at a program that only looked. */
  readonly glance: WishJob['lookAt'];
  /** Whether such a look goes to the writer, or only a sign that our own code finds. */
  readonly look: WishJob['look'];
  readonly jpeg: (picture: Pixels) => Promise<Uint8Array<ArrayBuffer>>;
  readonly onStage: WishJob['onStep'];
}
export interface RoadEnd extends WrittenProgram { /** Of each finished picture that was looked at close; what is still in doubt is told to the person. */ readonly looks: readonly Looked[]; readonly memory: Memory }

/** Programs the small model writes before the large one is asked. */
const BY_THE_SMALL = 2;
/** What is not what they asked for weighs more than a bad place in it. */
const WHOLE = 2;
/** Close pictures of faults that go to the writer. */
const MOST_SHOWN = 4;
/** What a look asks besides, when things were moved, drawn or lettered. */
const ALSO = [
  '- a thing that floats, leans or sinks in where it should stand level on something, or whose shadow does not touch it',
  '- things whose sizes cannot be true beside each other, or that are lost in the room they have',
  '- lettering no shop would print: other words than they asked for, misspelled, cut off, too small to read, or lying on something',
  '- a thing that should have stayed exactly as it is and was drawn anew: another form, other parts, other lettering',
];

const faultsOf = (looks: readonly Looked[]): number => looks.reduce((all, { doubts }) => all + (doubts ?? []).reduce((sum, { place }) => sum + (place ? 1 : WHOLE), 0), 0);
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
const inLanes = ({ ask, cutout, paint }: ToolPorts): ToolPorts => ({ cutout: lane(1, cutout), ask: lane(4, ask), ...(paint ? { paint: lane(4, paint) } : {}) });

/** What its writer reads and sees of a result that would be sent back. */
async function sentBack(seen: readonly { readonly finished: Finished; readonly looked: Looked }[], memory: Memory, jpeg: RoadJob['jpeg']): Promise<Look> {
  const bad = seen.filter(({ looked }) => looked.doubts?.length), close = bad.flatMap(({ looked: { doubts, name } }) => doubts!.flatMap(({ place, why }) => (place ? [{ pixels: place.picture, shows: `${name} close, inside ${said(place.box)}: ${why}` }] : []))).slice(0, MOST_SHOWN);
  const shown = [...bad.slice(0, 2).map(({ finished: { name, now } }) => ({ pixels: view(now, '').pixels, shows: `${name}, the whole of it` })), ...close];
  return {
    words: [
      'It ran to its end, but it does not reach the person yet. Somebody who did not make it looked at the result, whole and close, and says that the person would send it back:',
      ...bad.flatMap(({ looked: { doubts, name } }) => doubts!.map(({ place, why }) => `- ${name}${place ? `, inside ${said(place.box)} of its own pixels` : ''}: ${why}`)),
      `What the photo tools did:\n${cardOf(memory)}`,
      'Look yourself, find what caused it and cure the cause. What imagine drew wrong: change its words, for the same words give the same picture again; or mend that one place of its picture with a second imagine and `at`. An edge: the words or the box of cutOut. A place, a size, a shadow, lettering: your own numbers. Leave the words and boxes of what was right as they are.',
    ].join('\n'),
    pictures: await Promise.all(shown.map(async ({ pixels, shows }) => ({ jpeg: await jpeg(pixels), width: pixels.width, height: pixels.height, shows }))),
  };
}

export async function takeRoad(job: RoadJob): Promise<RoadEnd> {
  const { files, glance, jpeg, lists, look, memory = newMemory(), onStage, page, photo, pictures, signal, task, wish, write } = job, ports = inLanes(job.ports);
  const judged: (Omit<RoadEnd, 'doubts' | 'memory'>)[] = [];
  let program = '', written = 0, mends = 0, usesTools = false, isPlain = false, last: (typeof judged)[number] | null = null, early: string | null = null, standsBy = false;
  const best = (): RoadEnd => ({ ...[...judged].reverse().sort((one, two) => faultsOf(one.looks) - faultsOf(two.looks))[0]!, doubts: [], memory });
  let end: WrittenProgram;
  try {
    end = await writeProgram({
      look: 'always', onStep: onStage, page, pictures, signal, task,
      run: async (text) => {
        const stands = standsBy;
        program = text; usesTools = false; isPlain = false; last = null; early = null; standsBy = false;
        try { return await runInPasses(text, { ...job, ports, memory, standsBy: stands, run: (one, tools) => job.run(one, { ...tools, answer: (...asked) => { usesTools = true; return tools.answer(...asked); } }) }); }
        catch (error) { if (error instanceof NotDrawnYet) early = text; throw error; }
      },
      lookAt: async (outcome) => {
        // A picture is looked at close, whether or not a photo tool had a hand in it. Many of them are the work of one simple rule: a glance at a sheet.
        const count = outcome.results.filter(({ kind }) => kind === 'picture').length;
        if (outcome.answer?.did !== 'done' || count === 0 || (!usesTools && count > MOST_LOOKED_AT)) { const seen = await glance(outcome); isPlain = outcome.answer !== null && look === 'never' && !signsOf(seen.words).length; return seen; }
        const finished = await finishedIn(outcome, files, photo, lists), given = (await Promise.all(files.map(photo))).filter((one) => one !== null), seen = await Promise.all(finished.map(async (one) => {
          const looked = await lookAt(wish, one, async (question) => (await ports.ask({ ...question, model: 'small' }, signal)).text, ALSO), small = tooSmall(one.now, given, wish);
          return { finished: one, looked: small ? { ...looked, doubts: [{ place: null, why: small }, ...looked.doubts ?? []] } : looked };
        }));
        last = { program, outcome, looks: seen.map(({ looked }) => looked) };
        judged.push(last);
        return sentBack(seen, memory, jpeg);
      },
      ask: async (prompt, seen, stop) => {
        // Nobody is asked what is known: nothing was found, no program is left, or no look is due.
        if (isPlain || (last && (!faultsOf(last.looks) || mends >= PROGRAMS_AFTER_A_LOOK))) return 'KEEP';
        if (judged.length) mends += 1;
        const text = await write(early === null ? prompt : `${prompt}\n\nBut if the mistake only comes from a picture that is not drawn yet, answer with the one word KEEP: then the pictures are drawn, and this program runs on.`, seen, written >= BY_THE_SMALL ? 'large' : 'small', stop);
        if (keptIn(text) === null) { written += 1; return text; }
        if (early === null) return text;
        standsBy = true;
        return `\`\`\`js\n${early}\n\`\`\``;
      },
    });
  } catch (error) {
    // What was good is not lost with a mend that failed.
    if (!judged.length || signal.aborted || !(error instanceof ProgramBoxError || error instanceof WriterError)) throw error;
    return best();
  }
  return judged.some(({ outcome }) => outcome === end.outcome) ? best() : { ...end, looks: [], memory };
}
