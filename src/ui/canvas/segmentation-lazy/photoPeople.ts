import { THING_PLANE, hasCell, type PeopleMap } from '@/lib/segmentation/photoThings';
import { outlineBox } from '@/lib/segmentation/sameThing';
import type { PromptFrame } from './promptSegmentationProtocol';

// Where the photo shows people and pets, for the row of things to tap. The bundled people model reads 256 x 256 pixels,
// so somebody small vanishes in the whole photo: it is asked about the whole, then about tiles of half and a quarter
// of its longer side (27 looks on a 3:2 photo, ~11 ms each).

/** The model's square side in pixels, and its six classes: background, hair, body, face, clothes, other. */
export const PEOPLE_LOOK = 256;
const CLASSES = 6;
/** The model never quite says nothing: every class it does not see keeps about this much. */
const NOTHING = 0.02;

/** One square of the photo at the model's size, each pixel the mean of what it covers; outside the photo is black. */
export function photoSquare(frame: PromptFrame, left: number, top: number, side: number): Uint8Array {
  const out = new Uint8Array(PEOPLE_LOOK * PEOPLE_LOOK * 4);
  const step = side / PEOPLE_LOOK;
  for (let y = 0; y < PEOPLE_LOOK; y++) {
    const y0 = Math.floor(top + y * step), y1 = Math.max(y0 + 1, Math.floor(top + (y + 1) * step));
    for (let x = 0; x < PEOPLE_LOOK; x++) {
      const x0 = Math.floor(left + x * step), x1 = Math.max(x0 + 1, Math.floor(left + (x + 1) * step));
      let r = 0, g = 0, b = 0, n = 0;
      for (let v = Math.max(0, y0); v < Math.min(frame.height, y1); v++) for (let u = Math.max(0, x0); u < Math.min(frame.width, x1); u++) {
        const at = (v * frame.width + u) * 4;
        r += frame.rgba[at]!; g += frame.rgba[at + 1]!; b += frame.rgba[at + 2]!; n++;
      }
      const to = (y * PEOPLE_LOOK + x) * 4;
      if (n) { out[to] = r / n; out[to + 1] = g / n; out[to + 2] = b / n; }
      out[to + 3] = 255;
    }
  }
  return out;
}

/** What the model says of one share, without the little it gives to everything. */
const beyondNothing = (share: number) => Math.max(0, share - 1.5 * NOTHING);

/** The model itself: what it says of one {@link photoSquare}, six scores a pixel. */
type Scores = (square: Uint8Array) => Promise<Float32Array>;

/** What the model sees in an outline, in a look `reach` times its longer side wide; with `isAlone` all but the outline is grey. */
async function lookAt(frame: PromptFrame, bits: Uint32Array, scores: Scores, reach: number, isAlone = false) {
  const box = outlineBox(bits);
  if (!box) return { hair: 0, skin: 0, clothes: 0, isTall: false };
  const across = frame.width / THING_PLANE, down = frame.height / THING_PLANE;
  const wide = (box.right - box.left) * across, tall = (box.bottom - box.top) * down, side = Math.max(wide, tall) * reach;
  const left = ((box.left + box.right) * across - side) / 2, top = ((box.top + box.bottom) * down - side) / 2;
  const square = photoSquare(frame, left, top, side), inside: number[] = [];
  for (let v = 0; v < PEOPLE_LOOK; v++) for (let u = 0; u < PEOPLE_LOOK; u++) {
    const x = Math.floor((left + ((u + 0.5) * side) / PEOPLE_LOOK) / across), y = Math.floor((top + ((v + 0.5) * side) / PEOPLE_LOOK) / down), at = v * PEOPLE_LOOK + u;
    if (x >= 0 && y >= 0 && x < THING_PLANE && y < THING_PLANE && hasCell(bits, y * THING_PLANE + x)) inside.push(at);
    else if (isAlone) square.fill(128, at * 4, at * 4 + 3);
  }
  const answer = await scores(square);
  // Each class added up over the outline.
  const within = new Float32Array(CLASSES);
  for (const at of inside) {
    let highest = -Infinity, sum = 0;
    for (let k = 0; k < CLASSES; k++) highest = Math.max(highest, answer[at * CLASSES + k]!);
    for (let k = 0; k < CLASSES; k++) sum += Math.exp(answer[at * CLASSES + k]! - highest);
    for (let k = 0; k < CLASSES; k++) within[k]! += Math.exp(answer[at * CLASSES + k]! - highest) / sum;
  }
  const [hair, body, face, clothes] = [1, 2, 3, 4].map((k) => within[k]! / Math.max(1, inside.length)) as [number, number, number, number];
  return { hair: beyondNothing(hair), skin: beyondNothing(body) + beyondNothing(face), clothes, isTall: tall >= 2.5 * wide };
}

/** Whether an outline alone on grey is skin to the model. A hand or an arm it knows best so; a clay cup is skin to it as well. */
export const isSkinAlone = async (frame: PromptFrame, bits: Uint32Array, scores: Scores): Promise<boolean> => (await lookAt(frame, bits, scores, 2.2, true)).skin >= 0.5;

/**
 * Whether an outline is mostly a person or a part of one, such as a face or an arm. The model is asked about the
 * outline with less and more of what is around it, and what two of the three looks see counts, for in one of them a
 * dog may read as hair and a clay cup as skin. A shoe, a bag or a dress is clothes and stays a thing; clothes with skin
 * or hair in them are somebody, and so is a tall figure in clothes seen from behind.
 *
 * Much skin alone is somebody's too, seen in the photo or on grey ({@link isSkinAlone}), if the widest look sees some of
 * it: there a clay cup is a cup. Grey tells nothing about the likes of such a cup; `isLikeSkin` says not to ask it.
 * A leg with nobody above it the model mostly misses.
 */
export async function isMostlyPerson(frame: PromptFrame, bits: Uint32Array, scores: Scores, isLikeSkin = false): Promise<boolean> {
  const look = (reach: number) => lookAt(frame, bits, scores, reach);
  const widest = await look(4), looks = [await look(1.15), await look(2.2), widest];
  const inTwo = (of: (seen: typeof widest) => number) => looks.map(of).sort((a, b) => a - b)[1]!;
  const skin = inTwo((seen) => seen.skin), clothes = inTwo((seen) => seen.clothes);
  return (widest.skin >= 0.1 && (skin >= 0.3 || (!isLikeSkin && await isSkinAlone(frame, bits, scores))))
    || inTwo(({ hair }) => hair) >= 0.5
    || (clothes >= 0.5 && inTwo((seen) => seen.skin + seen.hair) >= 0.05) || (clothes >= 0.3 && skin >= 0.12)
    || (widest.isTall && looks.some((seen) => seen.clothes >= 0.4));
}

/** Even starts for tiles of `side` along `length`, each at least a quarter over its neighbour. */
function starts(length: number, side: number): number[] {
  const count = Math.max(1, Math.ceil((length - side * 0.25) / (side * 0.75)));
  return count === 1 ? [(length - side) / 2] : Array.from({ length: count }, (_, i) => (i * (length - side)) / (count - 1));
}

/** `scores` answers one square with the model's raw class scores, 256 x 256 x 6. */
export async function readPhotoPeople(frame: PromptFrame, scores: Scores): Promise<PeopleMap> {
  const long = Math.max(frame.width, frame.height);
  const looks: { person: Uint8Array; living: Uint8Array }[] = [];
  for (const side of [long, long / 2, long / 4]) {
    const person = new Uint8Array(THING_PLANE * THING_PLANE), living = new Uint8Array(THING_PLANE * THING_PLANE);
    for (const top of starts(frame.height, side)) for (const left of starts(frame.width, side)) {
      const answer = await scores(photoSquare(frame, left, top, side));
      const cellsFrom = (start: number, length: number) => Math.max(0, Math.ceil((start * THING_PLANE) / length - 0.5));
      for (let y = cellsFrom(top, frame.height); y < THING_PLANE; y++) {
        const v = Math.floor(((((y + 0.5) * frame.height) / THING_PLANE - top) * PEOPLE_LOOK) / side);
        if (v >= PEOPLE_LOOK) break;
        for (let x = cellsFrom(left, frame.width); x < THING_PLANE; x++) {
          const u = Math.floor(((((x + 0.5) * frame.width) / THING_PLANE - left) * PEOPLE_LOOK) / side);
          if (u >= PEOPLE_LOOK) break;
          const at = (Math.max(0, v) * PEOPLE_LOOK + Math.max(0, u)) * CLASSES;
          let highest = -Infinity, sum = 0;
          for (let k = 0; k < CLASSES; k++) highest = Math.max(highest, answer[at + k]!);
          for (let k = 0; k < CLASSES; k++) sum += Math.exp(answer[at + k]! - highest);
          const share = (k: number) => Math.max(0, Math.exp(answer[at + k]! - highest) / sum - NOTHING);
          const alive = share(1) + share(2) + share(3);
          const whole = Math.round(Math.min(1, alive + share(4)) * 255), cell = y * THING_PLANE + x;
          if (whole > person[cell]!) { person[cell] = whole; living[cell] = Math.round(alive * 255); }
        }
      }
    }
    looks.push({ person, living });
  }
  return { looks };
}
