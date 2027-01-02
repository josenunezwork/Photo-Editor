/** The closed box and the photo tools of this Mac, as the command line has them: the same box as the app's, started alone (askHarness/boxPort.ts). */
import { clearAway } from '@/lib/automation/askRoad/clearAway';
import { cutOut } from '@/lib/automation/askRoad/cutOut';
import { imagine } from '@/lib/automation/askRoad/imagine';
import { printOf } from '@/lib/automation/askRoad/passes';
import { NoAnswer, type Pixels } from '@/lib/automation/askChain/types';
import { cutOut as cutFree } from '@/lib/automation/cutTool/cutOut';
import { lookAtFiles, lookAtOutcome, type LookTools } from '@/lib/automation/program/programLook';
import { ProgramBoxError, type ProgramBoxGiven } from '@/lib/automation/programBox/programBox';
import { runProgramInBox } from '@/lib/automation/programBox/programBoxRun';

import { openBox } from '../askHarness/boxPort';
import { fillHere } from '../askHarness/fillHere';
import { cutterIn, type Cutter, type OnChip } from '../askHarness/setCuts';
import { factsOf } from '../askHarness/wishFolder';
import { ToldFailure } from '../pydesk/deskToolsPort';
import type { AskBox, BoxJob, Jpeg, MacTools } from './askHands';
import { isDiskFull, Sentence } from './askWords';

export async function openAskBox(): Promise<AskBox> {
  const box = await openBox().catch((error: unknown) => { throw new Sentence(error instanceof ToldFailure ? error.message : 'The box that programs run in did not open. Try again when this Mac is less busy.'); });
  let isFree: Promise<unknown> = Promise.resolve();
  /** One box, and one program in it at a time. */
  const inTurn = <T,>(work: () => Promise<T>): Promise<T> => { const mine = isFree.then(work); isFree = mine.catch(() => undefined); return mine; };
  const readFile = ({ photos }: BoxJob) => (name: string): Promise<ProgramBoxGiven | null> => { const own = photos.get(name); return Promise.resolve(own ? { width: own.width, height: own.height, data: new Uint8Array(own.data.buffer, own.data.byteOffset, own.data.byteLength) } : null); };
  const looking = (job: BoxJob, jpeg: Jpeg): LookTools => ({ port: box.port, readFile: readFile(job), signal: job.signal, jpeg: ({ bytes, height, width }) => jpeg({ width, height, data: new Uint8ClampedArray(bytes) }) });
  return {
    // The start of every program of the command line: what is said with it goes into this one call.
    run: (program, job, tools, kept, start) => inTurn(() => {
      const { given: { folder, names }, signal } = job, own = readFile(job);
      const once = (): ReturnType<typeof runProgramInBox> => runProgramInBox(box.port, {
        folder: { files: [...names, ...kept?.names ?? []], open: null }, program, ...start, ...(tools ? { tools } : {}), readFacts: (name) => factsOf(folder, name),
        readFile: (name) => { const held = kept?.read(name); return held ? Promise.resolve(held) : own(name); },
        ...(kept?.onResult ? { pack: (one) => { kept.onResult!(one); return Promise.resolve(one); } } : {}),
      }, signal);
      // A full Mac ends the box or does not open it, and that says nothing of the program.
      return once().catch((error: unknown) => { if (!(error instanceof ProgramBoxError) || !['crashed', 'unavailable'].includes(error.code) || signal.aborted) throw error; return once(); });
    }),
    see: (job, jpeg, front) => inTurn(() => lookAtFiles(looking(job, jpeg), job.given.names, true, front)),
    glance: (job, jpeg, outcome) => inTurn(() => lookAtOutcome(looking(job, jpeg), job.given.names, outcome)),
    close: () => { box.close(); },
  };
}

/** No model is fetched: what is not on this Mac is not there. Each mask stays in `masks` under the print of its photo. `onChip`: the cut-out model on the graphics chip, asked before the one on the processor. */
export function macTools(masks: string, onChip?: OnChip, cutter: Cutter = cutterIn(masks, onChip)): MacTools {
  let lacks = false, isFree: Promise<unknown> = Promise.resolve();
  /** The model takes much memory: one photo at a time. */
  const inTurn = <T,>(work: () => Promise<T>): Promise<T> => { const mine = isFree.then(work); isFree = mine.catch(() => undefined); return mine; };
  return {
    cutOut, imagine, clear: clearAway, cut: cutFree, fill: fillHere, lacksCutter: () => lacks,
    cutout: (photo: Pixels, signal) => inTurn(async () => {
      signal.throwIfAborted();
      try {
        return await cutter.cover(photo, await printOf(photo), signal);
      } catch (error) {
        if (signal.aborted || isDiskFull(error)) throw error;
        lacks = true;
        throw new NoAnswer('The cut-out model is not on this Mac.');
      }
    }),
    close: () => { cutter.close(); },
  };
}
