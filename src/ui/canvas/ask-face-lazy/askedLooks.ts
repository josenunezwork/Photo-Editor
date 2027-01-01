/** A sentence of the program that sends the person looking somewhere. With a place it is a doubt that is marked on the photo; without one it says where in words and orders nobody to zoom. */
import type { AskFaceDoubt } from '@/lib/automation/askFace/askFace';
import type { AskLiveBox } from '@/lib/automation/askLive/askLiveEvents';

import { ASK_FACE_COPY as COPY } from './askFaceCopy';

export interface KnownPlace { readonly name: string; readonly box: AskLiveBox }

const ASKS = /(?:^|\bplease\s+|,\s*|\band\s+)(?:zoom(?:\s+right)?\s+in|look\s+(?:closely|close\s+up))\b/iu;
/** Words of a layer's name that name no thing. */
const NO_THING: ReadonlySet<string> = new Set(['layer', 'removed', 'added', 'photo', 'picture', 'image', 'result', 'with', 'from', 'behind', 'under', 'over', 'after', 'before', 'small', 'large', 'copy', 'left', 'right', 'them', 'this', 'that', 'there', 'where', 'here']);
/** A place that is most of the photo is none. */
const MOST_OF_PHOTO = 0.5;

const thingsIn = (words: string): readonly string[] => (words.toLowerCase().match(/\p{L}{3,}/gu) ?? []).filter(word => !NO_THING.has(word)).map(word => word.replace(/s$/u, ''));
const asLook = (sentence: string): string => sentence.replace(/\bzoom(?:\s+right)?\s+in(\s+(?:on|to|into)\b(?!\s+(?:check|see|make|compare|look|be)\b))?/giu, (found, onto: string | undefined) => `${found.startsWith('Z') ? 'Look' : 'look'} closely${onto ? ' at' : ''}`);

export function askedLooks(lines: readonly string[], places: readonly KnownPlace[], photo: { readonly width: number; readonly height: number }): { readonly lines: readonly string[]; readonly doubts: readonly AskFaceDoubt[] } {
  const near = places.filter(({ box }) => box.width * box.height < MOST_OF_PHOTO * photo.width * photo.height), doubts: AskFaceDoubt[] = [];
  const left = lines.map(line => line.split(/(?<=[.!?])\s+/u).flatMap((sentence) => {
    if (!ASKS.test(sentence)) return [sentence];
    const named = thingsIn(sentence), found = named.map(thing => near.filter(({ name }) => thingsIn(name).includes(thing))).find(({ length }) => length > 0), why = asLook(sentence);
    // Two layers of one name: a mark on the wrong one would be a lie.
    if (found?.length !== 1) return [why];
    doubts.push({ why, from: COPY.asksToLook, box: found[0]!.box });
    return [];
  }).join(' ')).filter(line => line !== '');
  return { lines: left, doubts };
}
