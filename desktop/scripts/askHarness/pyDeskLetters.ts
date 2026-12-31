/** Words set as Ask sets them: by the kit's `words` in the app's closed program box, which opens at the first word and closes with the desk. */
import type { Picture } from '@/lib/automation/programBox/kit/pictures';
import { typeset } from '@/lib/automation/programBox/kit/lettering/type';
import { ProgramBoxError } from '@/lib/automation/programBox/programBox';
import { runProgramInBox } from '@/lib/automation/programBox/programBoxRun';

import { ToldFailure } from '../pydesk/deskToolsPort';
import { openBox } from './boxPort';

export interface WordsAsked { readonly text: string; readonly size: number; readonly color: string; readonly font: string; readonly bold: boolean }
/** `picture`: the ink alone, `left` and `top` where it lay when it was set. `text`: with the quotes and dashes that were set. */
export interface DeskLetters { readonly set: (asked: WordsAsked, signal: AbortSignal) => Promise<{ readonly picture: Picture; readonly text: string }>; readonly close: () => void }

const FORM = 'words.png';
export function lettersInBox(): DeskLetters {
  let box: ReturnType<typeof openBox> | null = null;
  const boxHere = async (): ReturnType<typeof openBox> => {
    box ??= openBox();
    // One that did not open is tried again at the next word.
    try { return await box; } catch (error) { box = null; throw error; }
  };
  return {
    set: async ({ bold, color, font, size, text }, signal) => {
      const { port } = await boxHere(), program = `const set = words(${JSON.stringify(text)}, ${JSON.stringify({ size, color, font, bold })}); savePicture(set, ${JSON.stringify(FORM)}); answer({ say: 'Set.', value: [set.left, set.top] });`;
      try {
        const { answer, results: [made] } = await runProgramInBox(port, { folder: { files: [], open: null }, program, readFile: () => Promise.resolve(null) }, signal), at = answer?.value;
        if (made?.kind !== 'picture' || !Array.isArray(at)) throw new Error('The box gave no words.');
        return { picture: { width: made.width, height: made.height, left: Number(at[0]), top: Number(at[1]), data: new Uint8ClampedArray(made.bytes) }, text: /courier|mono/iu.test(font) ? text : typeset(text) };
      } catch (error) { throw error instanceof ProgramBoxError && error.code === 'program' ? new ToldFailure(error.detail) : error; }
    },
    close: () => { void box?.then((one) => { one.close(); }, () => undefined); box = null; },
  };
}
