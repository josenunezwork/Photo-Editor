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
const SET_ANEW = /\b(?:size|fills|at)\b\s*:/u;
/** What the program says of the shadow itself; without it a new ground lays one under the thing's lowest part. */
const OWN_SHADOW = /\b(?:shadow|on)\b\s*:/u;
/** The long side of the copy in which the foot is read; how much of the thing's height counts as its foot; and how far beside it the weight may lie, as a share of the width: on one of two feet nothing stands. */
const FOOT_EDGE = 400, FOOT = 0.05, ASIDE = 0.15;
const HALF_STANDS = 'it stands on feet at two heights, and the shadow lies only under the lower one';

export interface CodeHeld extends Held { /** With this nothing was made that anybody could use: the photo counts as left. */ readonly never: string | null }
/** `coverOf`: the mask of the thing that the picture was made with, in the size it is asked for; null where there is none. */
export function heldByCode(name: string, photo: Pixels, result: Pixels, coverOf: ((size: Size) => Uint8Array) | null, program: string): CodeHeld {
  const turns = new Set([...program.matchAll(/\.\s*([A-Za-z]\w*)\s*\(/gu)].flatMap(([, step]) => (Object.hasOwn(TURNS, step!) ? TURNS[step!]! : ANYTHING)));
  if (turns.has('ground') && SET_ANEW.test(program)) turns.add('moved');
  const never = isEmptied('', result, [photo]) ? 'Nothing but an empty ground is left in it.' : isUntouched(result, [photo]) ? 'It is the photo as it was: nothing that a person sees was changed.' : null;
  const held = heldAgainst(name, photo, result, coverOf, { hasNewGround: turns.has('ground'), isMoved: turns.has('moved'), keepsColor: !turns.has('thing'), keepsRest: turns.size === 0 || (turns.size === 1 && turns.has('thing')) });
  const isAside = turns.has('ground') && !OWN_SHADOW.test(program) && !isClear(result) && coverOf !== null && standsAside(photo, coverOf);
  return { ...held, faults: isAside ? [...held.faults, { why: HALF_STANDS, at: null }] : held.faults, never };
}

/** A cut-out on no ground has no shadow either: its corner is see-through. */
const isClear = ({ data }: Pixels): boolean => data[3]! < 255;
/** Whether the middle of the thing's weight lies well beside its foot. */
function standsAside({ height, width }: Size, coverOf: (size: Size) => Uint8Array): boolean {
  const by = Math.min(1, FOOT_EDGE / Math.max(width, height)), w = Math.max(1, Math.round(width * by)), h = Math.max(1, Math.round(height * by)), cover = coverOf({ width: w, height: h }), lowest = new Int32Array(w).fill(-1);
  let across = 0, many = 0, top = h, bottom = 0;
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) if (cover[y * w + x]! >= 128) { lowest[x] = y; across += x; many += 1; top = Math.min(top, y); bottom = y; }
  // Where the photo ends the thing nobody sees its foot.
  if (!many || bottom >= h - 2) return false;
  const columns = [...lowest.keys()].filter((x) => lowest[x]! >= 0), foot = columns.filter((x) => lowest[x]! >= bottom - Math.max(1, (bottom - top) * FOOT)), wide = columns.at(-1)! - columns[0]! + 1, middle = across / many;
  return Math.max(foot[0]! - middle, middle - foot.at(-1)!) > wide * ASIDE;
}
