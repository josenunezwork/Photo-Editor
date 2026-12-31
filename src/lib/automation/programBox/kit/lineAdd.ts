/** A picture laid flat on a photo (photoChain.ts, `add`): how large it is there, where it has room, and the laying itself. */
import { Calm, marginOf } from './lettering/place';
import type { AddHow, Corner } from './lineFront';
import { laidIn, Mask } from './maskOf';
import { HALF } from './maskPixels';
import { checkedPicture, cut, inkBox, inRange, resize, type Box, type Picture } from './pictures';
import { numbers } from './places';

const WORDS = ['top left', 'top', 'top right', 'left', 'middle', 'right', 'bottom left', 'bottom', 'bottom right'] as const satisfies readonly Corner[];
/** Where a badge goes first when all are as calm. */
const CORNERS = ['top right', 'top left', 'bottom right', 'bottom left'] as const satisfies readonly Corner[];
/** Its longer side as a share of the photo's shorter one, where nobody says. */
const FILLS = 0.15;
const AT = `at is ${WORDS.map((one) => `'${one}'`).join(', ')}, or [x, y] for its middle in shares of the photo, like [0.5, 0.9]`;

export interface OnTop { readonly photo: Picture; /** Where the picture lies now. */ readonly mask: Mask; /** That place as a person says it. */ readonly where: string; readonly wrong: readonly string[] }
/** `keep`: what was named to stay free; `found`: what stands in the photo, which a place that nobody named stays off as well. */
export interface StaysFree { readonly keep: Mask | null; readonly found: readonly Mask[] }

const said = (word: Corner): string => (word === 'middle' ? 'in the middle' : `at the ${word}`);
const covered = (masks: readonly Mask[], { bottom, left, right, top }: Box): number => { let many = 0; for (const { data, height, width } of masks) for (let y = Math.max(0, top); y < Math.min(height, bottom); y += 1) for (let x = Math.max(0, left); x < Math.min(width, right); x += 1) if (data[y * width + x]! >= HALF) many += 1; return many; };

export function laidOnTop(photo: Picture, given: Picture, { at, fills = FILLS, opacity = 1 }: Omit<AddHow<never>, 'keep'>, { found, keep }: StaysFree): OnTop {
  const whole = checkedPicture(given), ink = inkBox(whole);
  if (!ink) throw new Error('add: this picture is clear all over, so there is nothing to lay on the photo.');
  inRange(fills, 0.01, 1, 'fills', "It is the picture's longer side as a share of the photo's shorter one, 0.15 by itself.");
  inRange(opacity, 0, 1, 'opacity');
  const own = cut(whole, ink), long = Math.max(1, Math.round(fills * Math.min(photo.width, photo.height))), { data, height, width } = resize(own, own.width >= own.height ? { width: long } : { height: long });
  const margin = marginOf(photo), roomX = Math.max(0, Math.min(margin, (photo.width - width) / 2)), roomY = Math.max(0, Math.min(margin, (photo.height - height) / 2));
  const placed = (x: number, y: number): Box => { const left = Math.round(x), top = Math.round(y); return { left, top, right: left + width, bottom: top + height }; };
  const boxAt = (word: Corner): Box => placed(word.includes('left') ? roomX : word.includes('right') ? photo.width - width - roomX : (photo.width - width) / 2, word.includes('top') ? roomY : word.includes('bottom') ? photo.height - height - roomY : (photo.height - height) / 2);
  const wrong: string[] = [];
  let box: Box, where: string;
  if (at === undefined) {
    const calm = new Calm(photo), all = CORNERS.map((word) => { const place = boxAt(word), { over, rough, uneven } = calm.at(place); return { word, place, lies: covered([...(keep ? [keep] : []), ...found], place), busy: Math.round((16 * over + 5 * rough + 1.6 * uneven) * 1000) }; });
    const [best] = all.sort((one, other) => one.lies - other.lies || one.busy - other.busy) as [typeof all[number]];
    if (best.lies) wrong.push(`No corner is free of what stands in the photo: the picture lies ${said(best.word)} and covers some of it. Smaller it may fit: {fills: ${(Math.round(fills * 50) / 100).toString()}}. Or say where it goes: {at: 'top'}, {at: [0.5, 0.9]}.`);
    box = best.place; where = said(best.word);
  } else if (typeof at === 'string') {
    if (!WORDS.includes(at)) throw new Error(`${AT}, not '${at}'.`);
    box = boxAt(at); where = said(at);
  } else {
    if (!numbers(at, 2)) throw new Error(`${AT}.`);
    const [x, y] = at.map((one, n) => inRange(one, 0, 1, n ? 'y of at' : 'x of at', 'They are shares of the photo, for the middle of the picture.')) as [number, number];
    box = placed(x * photo.width - width / 2, y * photo.height - height / 2);
    where = said(WORDS[(y < 1 / 3 ? 0 : y > 2 / 3 ? 6 : 3) + (x < 1 / 3 ? 0 : x > 2 / 3 ? 2 : 1)]!);
  }
  if (at !== undefined && keep && covered([keep], box)) wrong.push(`The picture lies ${where} on what \`keep\` names. Give it another place, or leave \`at\` out: then it goes to a corner that is free.`);
  const out = new Uint8ClampedArray(photo.data), { left, top } = box;
  for (let y = Math.max(0, -top); y < Math.min(height, photo.height - top); y += 1) for (let x = Math.max(0, -left); x < Math.min(width, photo.width - left); x += 1) {
    const from = (y * width + x) * 4, to = ((y + top) * photo.width + x + left) * 4, over = data[from + 3]! / 255 * opacity, under = out[to + 3]! / 255 * (1 - over), all = over + under;
    if (!over) continue;
    for (let c = 0; c < 3; c += 1) out[to + c] = (data[from + c]! * over + out[to + c]! * under) / all;
    out[to + 3] = all * 255;
  }
  return { photo: { ...photo, data: out }, mask: new Mask(photo, laidIn(photo, (p) => Math.round(data[p * 4 + 3]! * opacity), { left, top, width, height })), where, wrong };
}
