/** A picture laid flat on a photo (photoChain.ts, `add`): how large it is there, where it has room, and the laying itself. */
import { Calm, marginOf, meet, NoRoom, roomsBy, type Near } from './lettering/place';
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

export interface OnTop { readonly photo: Picture; /** Where the picture lies now. */ readonly mask: Mask; /** That place as a person says it. */ readonly where: string; readonly wrong: readonly string[]; /** The picture by itself, as large as it lies there. */ readonly own: Picture }
/** `keep`: what was named to stay free; `found`: what stands in the photo, which a place that nobody named stays off as well. */
export interface StaysFree { readonly keep: Mask | null; readonly found: readonly Mask[] }
/** `near`: against a place of the photo instead of `at`. `calmest`: finds the free corner where the least is going on, null where none is free; without it the corners are held against each other here. */
export interface WhereOnTop extends Omit<AddHow<never>, 'at' | 'keep'> { readonly at?: Corner | readonly [number, number]; readonly near?: Near; /** In this box of the photo, as large as it has room there. */ readonly within?: Box; readonly calmest?: (size: { readonly width: number; readonly height: number }, keep: readonly Mask[]) => Box | null }

const said = (word: Corner): string => (word === 'middle' ? 'in the middle' : `at the ${word}`);
const covered = (masks: readonly Mask[], { bottom, left, right, top }: Box): number => { let many = 0; for (const { data, height, width } of masks) for (let y = Math.max(0, top); y < Math.min(height, bottom); y += 1) for (let x = Math.max(0, left); x < Math.min(width, right); x += 1) if (data[y * width + x]! >= HALF) many += 1; return many; };

/** A picture over a photo, with its own `left` and `top` counted in it. */
export function laidAt(photo: Picture, { data, height, left, top, width }: Picture, opacity = 1): Picture {
  const out = new Uint8ClampedArray(photo.data);
  for (let y = Math.max(0, -top); y < Math.min(height, photo.height - top); y += 1) for (let x = Math.max(0, -left); x < Math.min(width, photo.width - left); x += 1) {
    const from = (y * width + x) * 4, to = ((y + top) * photo.width + x + left) * 4, over = data[from + 3]! / 255 * opacity, under = out[to + 3]! / 255 * (1 - over), all = over + under;
    if (!over) continue;
    for (let c = 0; c < 3; c += 1) out[to + c] = (data[from + c]! * over + out[to + c]! * under) / all;
    out[to + 3] = all * 255;
  }
  return { ...photo, data: out };
}
const wordAt = (x: number, y: number): Corner => WORDS[(y < 1 / 3 ? 0 : y > 2 / 3 ? 6 : 3) + (x < 1 / 3 ? 0 : x > 2 / 3 ? 2 : 1)]!;
/** Centered to that place and right next to it; throws `NoRoom` where it has none. */
function nextTo(photo: Picture, { height, width }: { readonly width: number; readonly height: number }, { box: by, side }: Near, stay: readonly Mask[]): Box {
  const edge = marginOf(photo) * 0.3, gap = marginOf(photo) * 0.4, keep = stay.map(({ box }) => box).filter((one) => !meet(one, by)), rooms = roomsBy(photo, by, keep, edge), held = (value: number, long: number, all: number): number => Math.max(edge, Math.min(all - edge - long, value));
  const x = held((by.left + by.right - width) / 2, width, photo.width), y = held((by.top + by.bottom - height) / 2, height, photo.height), needs = (side === 'beside' ? width : height) + (side === 'on' ? 0 : gap);
  const at: readonly [number, number] | null = side === 'on' ? (width <= by.right - by.left && height <= by.bottom - by.top ? [(by.left + by.right - width) / 2, (by.top + by.bottom - height) / 2] : null)
    : side === 'under' ? (rooms.under >= needs ? [x, by.bottom + gap] : null) : side === 'above' ? (rooms.above >= needs ? [x, by.top - gap - height] : null)
    : Math.max(rooms.left, rooms.right) < needs ? null : rooms.right >= rooms.left ? [by.right + gap, y] : [by.left - gap - width, y];
  if (!at) throw new NoRoom(side, needs, rooms);
  const [left, top] = at.map(Math.round) as [number, number];
  return { left, top, right: left + width, bottom: top + height };
}

export function laidOnTop(photo: Picture, given: Picture, { at, calmest, fills = FILLS, near, opacity = 1, within }: WhereOnTop, { found, keep }: StaysFree): OnTop {
  const whole = checkedPicture(given), ink = inkBox(whole);
  if (!ink) throw new Error('add: this picture is clear all over, so there is nothing to lay on the photo.');
  inRange(fills, 0.01, 1, 'fills', "It is the picture's longer side as a share of the photo's shorter one, 0.15 by itself.");
  inRange(opacity, 0, 1, 'opacity');
  const own = cut(whole, ink), long = Math.max(1, Math.round(within ? Math.min((within.right - within.left) / own.width, (within.bottom - within.top) / own.height) * Math.max(own.width, own.height) : fills * Math.min(photo.width, photo.height))), { data, height, width } = resize(own, own.width >= own.height ? { width: long } : { height: long });
  const margin = marginOf(photo), roomX = Math.max(0, Math.min(margin, (photo.width - width) / 2)), roomY = Math.max(0, Math.min(margin, (photo.height - height) / 2));
  const placed = (x: number, y: number): Box => { const left = Math.round(x), top = Math.round(y); return { left, top, right: left + width, bottom: top + height }; };
  const boxAt = (word: Corner): Box => placed(word.includes('left') ? roomX : word.includes('right') ? photo.width - width - roomX : (photo.width - width) / 2, word.includes('top') ? roomY : word.includes('bottom') ? photo.height - height - roomY : (photo.height - height) / 2);
  const wrong: string[] = [];
  let box: Box, where: string;
  const calm = at === undefined && !near && !within ? calmest?.({ width, height }, [...(keep ? [keep] : []), ...found]) : null;
  if (near) { box = nextTo(photo, { width, height }, near, [...(keep ? [keep] : []), ...found]); where = { above: 'above it', beside: 'beside it', on: 'on it', under: 'under it' }[near.side]; }
  else if (within) { const x = (within.left + within.right) / 2, y = (within.top + within.bottom) / 2; box = placed(x - width / 2, y - height / 2); where = said(wordAt(x / photo.width, y / photo.height)); }
  else if (calm) { box = calm; where = said(wordAt((calm.left + calm.right) / 2 / photo.width, (calm.top + calm.bottom) / 2 / photo.height)); }
  else if (at === undefined) {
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
    where = said(wordAt(x, y));
  }
  if (at !== undefined && keep && covered([keep], box)) wrong.push(`The picture lies ${where} on what \`keep\` names. Give it another place, or leave \`at\` out: then it goes to a corner that is free.`);
  const { left, top } = box;
  const lies = { width, height, left, top, data };
  return { photo: laidAt(photo, lies, opacity), own: lies, mask: new Mask(photo, laidIn(photo, (p) => Math.round(data[p * 4 + 3]! * opacity), { left, top, width, height })), where, wrong };
}
