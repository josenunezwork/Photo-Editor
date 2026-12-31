/** A program that draws a picture, never saves it, and says that it is done: the person would read of a change that nobody can see. */
import type { ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';

const DRAWS = /\bnewFile\s*\(|\.draw\s*\(/u, SAVES = /\bsave\w*\s*\(/u;
/** For its writer; null where something came out, or where only words were wanted. */
export const neverSaved = (program: string, { answer, results }: ProgramBoxOutcome): string | null => (answer?.did === 'done' && !results.length && DRAWS.test(program) && !SAVES.test(program)
  ? 'The program drew a picture and never saved it, so the person gets nothing, though `answer` says that it is done. Save it: `savePicture(picture, \'name.png\')`.' : null);
