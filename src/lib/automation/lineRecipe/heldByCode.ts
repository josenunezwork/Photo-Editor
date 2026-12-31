/**
 * What code alone says of a picture that a program made of a photo with nobody looking: it is held against the photo (projectGist/against.ts),
 * and what was meant to change is read off the steps the program calls. A step that is not known here may change anything, so less is held
 * against it: a fault that is named is one, and nothing is named on a guess.
 */
import { isEmptied } from '@/lib/automation/askRoad/emptied';
import { isUntouched } from '@/lib/automation/askRoad/neverOut';
import type { Pixels, Size } from '@/lib/automation/askChain/types';
import { heldAgainst, type Held } from '@/lib/automation/projectGist/against';

/** `ground`: a new ground. `thing`: the color or light of the thing itself. `rest`: what is beside it. `moved`: places are not where they were, or anything at all may differ. */
type Turns = 'ground' | 'thing' | 'rest' | 'moved';
const WHERE: readonly Turns[] = [], ANYTHING: readonly Turns[] = ['moved'];
/** The steps of the front by what they change, in the spelling of today and in the one that is told from front 4 on. */
const TURNS: Readonly<Record<string, readonly Turns[]>> = {
  find: WHERE, cutout: WHERE, part: WHERE, only: WHERE, feather: WHERE, join: WHERE, without: WHERE, grow: WHERE, shrink: WHERE, rim: WHERE, save: WHERE, say: WHERE,
  color: ['thing'], recolor: ['thing'], light: ['thing', 'rest'], blur: ['rest'], ground: ['ground'], background: ['ground'],
};
/** A new ground with a size or a place of its own sets the thing elsewhere. */
const SET_ANEW = /\b(?:size|fills|at)\b\s*[:,}]/u;

export interface CodeHeld extends Held { /** With this nothing was made that anybody could use: the photo counts as left. */ readonly never: string | null }
/** `coverOf`: the mask of the thing that the picture was made with, in the size it is asked for; null where there is none. */
export function heldByCode(name: string, photo: Pixels, result: Pixels, coverOf: ((size: Size) => Uint8Array) | null, program: string): CodeHeld {
  const turns = new Set([...program.matchAll(/\.\s*([A-Za-z]\w*)\s*\(/gu)].flatMap(([, step]) => (Object.hasOwn(TURNS, step!) ? TURNS[step!]! : ANYTHING)));
  if (turns.has('ground') && SET_ANEW.test(program)) turns.add('moved');
  const never = isEmptied('', result, [photo]) ? 'Nothing but an empty ground is left in it.' : isUntouched(result, [photo]) ? 'It is the photo as it was: nothing that a person sees was changed.' : null;
  return { ...heldAgainst(name, photo, result, coverOf, { hasNewGround: turns.has('ground'), isMoved: turns.has('moved'), keepsColor: !turns.has('thing'), keepsRest: turns.size === 0 || (turns.size === 1 && turns.has('thing')) }), never };
}
