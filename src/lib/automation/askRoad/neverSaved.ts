/** A program that draws a picture, never saves it, and says that it is done: the person would read of a change that nobody can see. */
import type { Front, ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';

const DRAWS = /\bnewFile\s*\(|\.draw\s*\(/u, SAVES = /\bsave\w*\s*\(/u;
/** For its writer; null where something came out, or where only words were wanted. */
export const neverSaved = (program: string, { answer, results }: Pick<ProgramBoxOutcome, 'answer' | 'results'>, front: Front = 3): string | null => (answer?.did === 'done' && !results.length && DRAWS.test(program) && !SAVES.test(program)
  ? front === 4 ? 'The program drew a picture and never handed it over, so the person gets nothing, though it says that it is done. Hand it over: `open(page.draw())`.'
    : 'The program drew a picture and never saved it, so the person gets nothing, though `answer` says that it is done. Save it: `savePicture(picture, \'name.png\')`.' : null);
