/** What cg.print_on, shading_of and sticker reach in the app: the functions that Ask's kit has for them. All of it is code on this Mac; no model runs and nothing is sent. */
import type { Picture } from '@/lib/automation/programBox/kit/pictures';
import { faceOf, printOn, type PrintOptions } from '@/lib/automation/programBox/kit/printOn';
import type { Corner } from '@/lib/automation/programBox/kit/straight';
import { EFFECTS } from '@/lib/automation/programBox/pixelKit/pixelEffects';
import { OVER } from '@/lib/automation/programBox/pixelKit/pixelOver';
import { SHADING } from '@/lib/automation/programBox/pixelKit/pixelShading';

import type { NamedAnswer, NamedTool } from '../pydesk/deskToolsPort';
import { areaOf, asPicture, bytesOf, isColor, isIn, isMaskOf, isOneOf, maskIn, MOST_SIDE, refused, toldBy, type Refusals } from './pyDeskPictures';

/** Goes into the print of each call: raise it when a function behind these gives something else, or old answers are given out for new ones. */
const MADE = 4;

const SIX = 'its body without handle and lid: top left, top middle, top right, bottom right, bottom middle, bottom left. The middle ones lie on the front edge, where it bows towards you';
const PRINT_REFUSED: Refusals = [
  [/edges of this face are not where you say/u, () => 'The edges of that face are not where face says. Read the four corners of the face itself again, not those of the place for the print. Cloth, or a bag without straight edges, is on="cloth".'],
  [/sides of this body are not where you say/u, () => `The sides of that round body are not where face says. Read the six points again, on the outline of ${SIX}.`],
  [/on: 'round' needs/u, () => `For on="round" face is six points on the outline of ${SIX}.`],
  [/around an open area/u, () => 'face must be four corners around an open area, clockwise from its top left.'],
  [/this logo is empty/u, () => 'mark is empty: nothing in it is painted.'],
  [/lies outside of the photo/u, () => 'That face lies outside of the picture.'],
  [/too small to see there/u, () => 'The print would be too small to see there. Give it more size.'],
];
const SOMETHING_ELSE = /something else lies where the logo was laid/u;
/** What the kit doubts, all of it at once, and does only when it is told that it is right as it is. Here the print is made, and the program hears why it may not look right. */
const DOUBTS: Refusals = [
  [SOMETHING_ELSE, () => 'Something else lies where it was laid: lettering, a strap, a handle, another thing. Take a free place on the same thing, or name what lies over it: in_front=its mask.'],
  [/a deep fold runs under the logo/u, () => 'A zip, a seam, a strap or a deep fold runs under it. Give a free piece of the cloth beside it, or a smaller size.'],
  [/an edge runs across the logo[^.]*\. (?:Give the corners|In the photo they are (?<faces>.*?)\. Take the one)/u, (faces) => `An edge runs across it, so it lies on two faces, like a box and its lid.${faces ? ` They are ${faces}.` : ''} Give the corners of the one that is meant.`],
];
/** The kit then prints it in a light or dark form and says so. A program has no person beside it who reads that, so here it keeps its colors, and the program hears that it can hardly be seen. */
const FAINT = /nearly the color of what it lies on/u, IS_FAINT = 'The print has nearly the color of what it lies on and can hardly be seen. Lay a label under it, or ask for another color: a logo is not recolored unasked.';
const NOTES: Refusals = [
  [/only (\d+) pixels wide and was enlarged to (\d+)/u, (own, now) => `The mark is only ${own!} pixels wide and was enlarged to ${now!}: it looks soft.`],
  [/only (\d+) pixels wide in this photo/u, (now) => `The print is only ${now!} pixels wide: fine lines and small lettering in it cannot be read.`],
];

const WAYS = ['flat', 'round', 'cloth'] as const, GROUNDS = [null, 'stays', 'gone', 'outside'] as const, SIZES = ['small', 'medium', 'large'] as const;
const isCorner = (one: unknown): one is Corner => Array.isArray(one) && one.length === 2 && one.every((side) => isIn(side, -MOST_SIDE, MOST_SIDE));

/** The kit counts a place on a face in shares of it, and here every place counts the pixels of the photo. `wide`: how many of them the face has across there. */
function shareOn(photo: Picture, corners: readonly Corner[], on: (typeof WAYS)[number], at: Corner | null, isRight: boolean, isJust: boolean): { readonly at: Corner; readonly wide: number } | null {
  const face = faceOf(photo, corners, on === 'cloth' || isJust ? 'asGiven' : on, isRight), found = at ? face.shareAt(...at) : [0.5, 0.5] as const;
  if (!found) return null;
  const [share, down] = found, along = (from: Corner, to: Corner): Corner => [from[0] + (to[0] - from[0]) * down, from[1] + (to[1] - from[1]) * down];
  const [left, right] = on === 'round' ? [along(corners[0]!, corners[5]!), along(corners[2]!, corners[3]!)] : [face.point(0, down), face.point(1, down)], across: Corner = [right[0] - left[0], right[1] - left[1]], wide = Math.hypot(...across);
  // Of a round body the kit takes a share of what is seen of it, and not of its turn.
  const own = on === 'round' && at ? ((at[0] - left[0]) * across[0] + (at[1] - left[1]) * across[1]) / wide ** 2 : share;
  return isIn(own, 0, 1) && isIn(down, 0, 1) ? { at: [own, down], wide } : null;
}

const printTool: NamedTool = ({ anyway, at, face, front, ground, just, on, size }, [photo, mark, before, ...more]) => {
  if (!photo || !mark || more.length || typeof anyway !== 'boolean' || typeof front !== 'boolean' || typeof just !== 'boolean' || (just && on === 'round') || (front ? !isMaskOf(before, photo) : before !== undefined) || !isOneOf(on, WAYS) || !isOneOf(ground, GROUNDS)) return null;
  if (!Array.isArray(face) || face.length !== (on === 'round' ? 6 : 4) || !face.every(isCorner) || !(at === null || isCorner(at)) || !(isOneOf(size, SIZES) || isIn(size, 1, MOST_SIDE))) return null;
  return {
    args: { made: MADE, anyway, at, face, front, ground, just, on, size },
    make: ([own, logo, over]) => {
      const of = asPicture(own!), isWidth = typeof size === 'number';
      const work = (isRight: boolean, doubts: readonly string[] = []): NamedAnswer => {
        const notes: string[] = [];
        let isFaint = false;
        const there = at || isWidth ? shareOn(of, face, on, at, isRight, just) : null, width = isWidth && there ? size / there.wide : 0;
        if (at && !there) return refused(`at=(${at.join(', ')}) lies beside that face.`);
        if (width > 1) return refused(`The face is only about ${Math.round(there!.wide).toString()} pixels wide there.`);
        const how: PrintOptions = { on, ...(just ? { just } : {}), ...(isWidth ? { width: Math.max(0.03, width) } : { size }), ...(at ? { at: there!.at } : {}), ...(ground ? { ground } : {}), ...(over ? { keep: maskIn(of, over).cut('what lies over it', true) } : {}), ...(isRight ? { anyway: true } : {}) };
        const made = printOn(of, asPicture(logo!), face, how, (words) => {
          isFaint ||= FAINT.test(words);
          const room = /only room for ([\d.]+) of the width/u.exec(words)?.[1], note = toldBy(NOTES, words) ?? (room && `There was room for only about ${Math.round(Number(room) * there!.wide).toString()} pixels of width.`);
          if (note) notes.push(note);
        }, 'own');
        if (isFaint && !isRight) return work(true, [IS_FAINT]);
        return { value: { why: null, doubts, notes }, blocks: [bytesOf(made)] };
      };
      try { return Promise.resolve(work(anyway)); } catch (error) {
        const { message } = error as Error, all = DOUBTS.filter(([part]) => part.test(message)), why = toldBy(PRINT_REFUSED, message);
        // What lies over the place was named, and the kit counts it as something else all the same.
        if (all.length) return Promise.resolve(work(true, all.filter(([part]) => !over || part !== SOMETHING_ELSE).map((one) => toldBy([one], message)!)));
        return why ? Promise.resolve(refused(why)) : Promise.reject(error as Error);
      }
    },
    sizes: ({ why }) => (why === null ? [areaOf(photo)] : []),
  };
};

const shadingTool: NamedTool = ({ masked }, [photo, mask, ...more]) => (!photo || more.length || typeof masked !== 'boolean' || (masked ? !isMaskOf(mask, photo) : mask !== undefined) ? null : {
  args: { made: MADE, masked },
  make: ([own, cover]) => {
    const of = asPicture(own!);
    try { return Promise.resolve({ value: { why: null }, blocks: [SHADING.shadingOf(of, cover && maskIn(of, cover)).data] }); }
    catch (error) { return (error as Error).message.includes('nothing of the picture is painted there') ? Promise.resolve(refused('Nothing of the picture is painted there, so there is no light to read.')) : Promise.reject(error as Error); }
  },
  sizes: ({ why }) => (why === null ? [photo.width * photo.height] : []),
});

const stickerTool: NamedTool = ({ color, rim }, [cut, ...more]) => (!cut || more.length || !isColor(color) || !isIn(rim, 0.5, 500) ? null : {
  args: { made: MADE, color, rim },
  make: ([own]) => {
    const thing = asPicture(own!), below = EFFECTS.outline(thing, { color, width: rim }), { data, height, width } = OVER.composite(below, thing, { left: -below.left, top: -below.top });
    return Promise.resolve({ value: { width, height }, blocks: [new Uint8Array(data.buffer, data.byteOffset, data.byteLength)] });
  },
  sizes: ({ height, width }) => [areaOf({ width: Number(width), height: Number(height) })],
});

export const PRINTING_TOOLS: Readonly<Record<string, NamedTool>> = { print_on: printTool, shading_of: shadingTool, sticker: stickerTool };
