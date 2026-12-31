/**
 * The app's closed program box for what needs the letters of this Mac: layered files with other words, variants from a list, words fitted into a
 * place. The programs that run in it are our own and always the same. What a cell says goes in as a file that they read, never as a part of them.
 */
import { totalmem } from 'node:os';

import { places } from '@/lib/automation/askSet/sideBySide';
import { boxesAtOnce, ProgramBoxError, type ProgramBoxGiven, type ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';
import { runProgramInBox } from '@/lib/automation/programBox/programBoxRun';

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
const isOfProgram = (error: unknown): error is ProgramBoxError => error instanceof ProgramBoxError && error.code === 'program';
/** The Mac ended the box or did not open it, and that says nothing of the program. */
const isOfMac = (error: unknown): boolean => error instanceof ProgramBoxError && ['crashed', 'unavailable'].includes(error.code);

/** Each opens when it is needed first. */
export function deskBoxes(most = boxesAtOnce(totalmem())): DeskBoxes {
  const free: Box[] = [], all = new Set<Box>(), inTurn = places(most);
  const inBox = async (program: string, files: BoxFiles, signal: AbortSignal): Promise<ProgramBoxOutcome> => {
    const box = free.pop() ?? await openBox();
    all.add(box);
    let isWhole = false;
    try {
      const outcome = await runProgramInBox(box.port, { folder: { files: Object.keys(files), open: null }, program, readFile: (name) => Promise.resolve(files[name] ?? null) }, signal);
      isWhole = true;
      return outcome;
    } catch (error) { isWhole = isOfProgram(error); throw error; } finally { if (isWhole && all.has(box)) free.push(box); else { all.delete(box); box.close(); } }
  };
  return {
    most,
    run: (program, files, signal) => inTurn(async () => {
      const once = (): Promise<ProgramBoxOutcome> => inBox(program, files, signal);
      try { return await once().catch((error: unknown) => { if (!isOfMac(error) || signal.aborted) throw error; return once(); }); } catch (error) { throw isOfProgram(error) ? toldBy(error) : error; }
    }),
    close: () => { for (const box of all) box.close(); all.clear(); free.length = 0; },
  };
}
