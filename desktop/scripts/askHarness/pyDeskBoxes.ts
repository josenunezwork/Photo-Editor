/**
 * The app's closed program box for what needs the letters of this Mac: layered files with other words, variants from a list, words fitted into a
 * place. The programs that run in it are our own and always the same. What a cell says goes in as a file that they read, never as a part of them.
 */
import { totalmem } from 'node:os';
import { setTimeout } from 'node:timers/promises';

import { places } from '@/lib/automation/askSet/sideBySide';
import { boxesAtOnce, ProgramBoxError, type ProgramBoxGiven, type ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';
import { runProgramInBox } from '@/lib/automation/programBox/programBoxRun';

import type { ProgramBoxFailureCode } from '@/lib/programBoxFailures';

import { ToldFailure } from '../pydesk/deskToolsPort';
import { openBox } from './boxPort';

export type BoxFiles = Readonly<Record<string, ProgramBoxGiven>>;
export interface DeskBoxes {
  /** So many programs side by side. */
  readonly most: number;
  readonly run: (program: string, files: BoxFiles, signal: AbortSignal) => Promise<ProgramBoxOutcome>;
  readonly close: () => void;
}
type Box = Awaited<ReturnType<typeof openBox>>;

/** What the kit says of its own refusal, for a cell. */
export const toldBy = ({ detail }: Pick<ProgramBoxError, 'detail'>): ToldFailure => new ToldFailure(detail.replace(/^(?:Error: |Nothing was (?:saved|made): )+/u, '').split('\n')[0]!.replace(/\bnull\b/gu, 'None').slice(0, 600));
/** A full Mac ends a box, or opens none. That says nothing of the program, so it is tried so many times, with a rest between two. */
const TRIES = 3, REST_MS = 4000, OF_MAC: readonly ProgramBoxFailureCode[] = ['crashed', 'unavailable'];
const FULL = `This Mac is so busy or so short of memory that ${TRIES} times it ended the box in which the app sets words and changes layered files. The same call may go through in a few minutes.`;
const TOO_LONG = 'It took longer than the app lets one of its programs run. That comes of a very busy Mac, or of a very large file.';

/** Each opens when it is needed first. */
export function deskBoxes(most = boxesAtOnce(totalmem()), open = openBox, restMs = REST_MS): DeskBoxes {
  const free: Box[] = [], all = new Set<Box>(), inTurn = places(most);
  const inBox = async (program: string, files: BoxFiles, signal: AbortSignal): Promise<ProgramBoxOutcome> => {
    const box = free.pop() ?? await open();
    all.add(box);
    let isWhole = false;
    try {
      const outcome = await runProgramInBox(box.port, { folder: { files: Object.keys(files), open: null }, program, readFile: (name) => Promise.resolve(files[name] ?? null) }, signal);
      isWhole = true;
      return outcome;
    } catch (error) { isWhole = error instanceof ProgramBoxError && error.code === 'program'; throw error; } finally { if (isWhole && all.has(box)) free.push(box); else { all.delete(box); box.close(); } }
  };
  return {
    most,
    run: (program, files, signal) => inTurn(async () => {
      for (let left = TRIES; ; left -= 1) {
        try { return await inBox(program, files, signal); } catch (error) {
          if (!(error instanceof ProgramBoxError) || signal.aborted) throw error;
          if (error.code === 'program') throw toldBy(error);
          if (error.code === 'time') throw new ToldFailure(TOO_LONG, { cause: error });
          if (!OF_MAC.includes(error.code)) throw error;
          if (left === 1) throw new ToldFailure(FULL, { cause: error });
          await setTimeout(restMs);
        }
      }
    }),
    close: () => { for (const box of all) box.close(); all.clear(); free.length = 0; },
  };
}
