/** The same photo twice: in another size, or saved again. Told apart from photos that only look alike. */
import { resize, type Picture } from './pictures';

/** Measured on 130 shop photos and 30 smaller, newly saved copies: a copy differed by 5 of 255 at most, the nearest other photo by 56. */
const EDGE = 32, MOST = 10, SHAPE = 0.03;

export interface SmallCopy { readonly name: string; readonly pixels: number; readonly shape: number; readonly data: Uint8ClampedArray }

/** What is kept of a photo to compare it with all others. */
export function smallCopyOf(name: string, picture: Picture): SmallCopy {
  const { data } = resize(picture, { width: EDGE, height: EDGE, fit: 'stretch' });
  for (let at = 0; at < data.length; at += 4) { const a = data[at + 3]!; for (let channel = 0; channel < 3; channel += 1) data[at + channel] = data[at + channel]! * a / 255 + 255 - a; }
  return { name, pixels: picture.width * picture.height, shape: Math.log(picture.width / picture.height), data };
}

const isSame = (a: SmallCopy, b: SmallCopy): boolean => {
  if (Math.abs(a.shape - b.shape) > SHAPE) return false;
  for (let at = 0; at < a.data.length; at += 1) if (at % 4 < 3 && Math.abs(a.data[at]! - b.data[at]!) > MOST) return false;
  return true;
};

/** Names of the same photo together, the largest first. Each is compared with the largest of a group only, so that a chain of small steps joins nothing. */
export function groupDoubles(all: readonly SmallCopy[]): string[][] {
  const groups: SmallCopy[][] = [];
  for (const one of [...all].sort((a, b) => b.pixels - a.pixels)) {
    const group = groups.find(([first]) => isSame(first!, one));
    if (group) group.push(one); else groups.push([one]);
  }
  return groups.filter(({ length }) => length > 1).map((group) => group.map(({ name }) => name));
}
