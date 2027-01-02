/** Words set as Ask sets them: by the kit's `words` in the app's closed program box, which opens at the first word and closes with the desk. */
import type { Picture } from '@/lib/automation/programBox/kit/pictures';
import { typeset } from '@/lib/automation/programBox/kit/lettering/type';
import { ProgramBoxError, type ProgramBoxGiven, type ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';
import { runProgramInBox } from '@/lib/automation/programBox/programBoxRun';

import { ToldFailure } from '../pydesk/deskToolsPort';
import { openBox } from './boxPort';

export interface WordsAsked { readonly text: string; readonly size: number; readonly color: string; readonly font: string; readonly bold: boolean }
/** `picture`: the ink alone, `left` and `top` where it lay when it was set. `text`: with the quotes and dashes that were set. */
export interface DeskLetters { readonly set: (asked: WordsAsked, signal: AbortSignal) => Promise<{ readonly picture: Picture; readonly text: string }>; readonly run?: RunInBox; readonly close: () => void }
/** Runs one of our own programs in that box. `given`: pictures that it reads by their names. */
export type RunInBox = (program: string, signal: AbortSignal, given?: Readonly<Record<string, ProgramBoxGiven>>) => Promise<ProgramBoxOutcome>;

const FORM = 'words.png';
export function lettersInBox(open = openBox): DeskLetters & { readonly run: RunInBox } {
  let box: ReturnType<typeof openBox> | null = null;
  const boxHere = async (): ReturnType<typeof openBox> => {
    box ??= open();
    // One that did not open is tried again at the next word.
    try { return await box; } catch (error) { box = null; throw error instanceof ToldFailure ? error : new ToldFailure('Words cannot be set here: the box that sets them did not open.', { cause: error }); }
  };
  const run: RunInBox = async (program, signal, given = {}) => { const { port } = await boxHere(); return runProgramInBox(port, { folder: { files: Object.keys(given), open: null }, program, readFile: (name) => Promise.resolve(given[name] ?? null) }, signal); };
  return {
    run,
    set: async ({ bold, color, font, size, text }, signal) => {
      const program = `const set = words(${JSON.stringify(text)}, ${JSON.stringify({ size, color, font, bold })}); savePicture(set, ${JSON.stringify(FORM)}); answer({ say: 'Set.', value: [set.left, set.top] });`;
      try {
        const { answer, results: [made] } = await run(program, signal), at = answer?.value;
        if (made?.kind !== 'picture' || !Array.isArray(at)) throw new Error('The box gave no words.');
        return { picture: { width: made.width, height: made.height, left: Number(at[0]), top: Number(at[1]), data: new Uint8ClampedArray(made.bytes) }, text: /courier|mono/iu.test(font) ? text : typeset(text) };
      } catch (error) { throw error instanceof ProgramBoxError && error.code === 'program' ? new ToldFailure(error.detail) : error; }
    },
    close: () => { void box?.then((one) => { one.close(); }, () => undefined); box = null; },
  };
}
