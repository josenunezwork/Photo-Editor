/** Which three photos of a set its writer sees: the one furthest from the usual, and the two least like it and like each other. */
import { SOFT } from './kit';
import { usualOf } from './measure';
import type { PhotoFacts } from './types';

type Known = PhotoFacts & { readonly facts: NonNullable<PhotoFacts['facts']>; readonly product: NonNullable<PhotoFacts['product']> };
const isKnown = (one: PhotoFacts): one is Known => one.not === null && one.facts !== null && one.product !== null;

/** What a program can stumble over, each about 0 to 1 apart: shape, room, ground, light or dark product, size in pixels, shadow, loose pieces. */
function traits({ facts, product }: Known): number[] {
  const { ground: [r, g, b], shadow, size } = facts, light = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  return [Math.log2(product.width / product.height) / 2, size, light, Math.max(r, g, b) / 255 - Math.min(r, g, b) / 255, Math.abs(product.brightness - light), Math.log2(Math.max(product.width, product.height)) / 4, shadow.strength, Math.min(1, (product.pieces - 1) / 3)];
}
const apart = (one: readonly number[], other: readonly number[]): number => Math.hypot(...one.map((v, n) => v - other[n]!));

export function threeThatDiffer(all: readonly PhotoFacts[], most = 3): string[] {
  const known = all.filter(isKnown);
  if (known.length <= most) return known.map(({ name }) => name);
  const rows = known.map((one) => ({ name: one.name, at: traits(one) })), usual = rows[0]!.at.map((_, n) => rows.map(({ at }) => at[n]!).sort((a, b) => a - b)[rows.length >> 1]!);
  const chosen: typeof rows = [];
  // Of two alike the first in the list, so that the same set always shows the same three.
  while (chosen.length < most) {
    let best = rows[0]!, far = -1;
    for (const one of rows) { if (chosen.includes(one)) continue; const by = chosen.length ? Math.min(...chosen.map(({ at }) => apart(at, one.at))) : apart(usual, one.at); if (by > far) { far = by; best = one; } }
    chosen.push(best);
  }
  return chosen.map(({ name }) => name);
}

/** The product that is laid down is a few pixels smaller than the one that was measured. */
const MARGIN = 0.98;
/** The largest place, in pixels, for which no product gets so large that it looks softer than the others. One far smaller than the others does not hold them all down: it falls out as too small. */
export function largestPlace(all: readonly PhotoFacts[]): number {
  const long = all.filter(isKnown).map(({ product }) => Math.max(product.width, product.height)).sort((a, b) => a - b), usual = long[long.length >> 1] ?? 0;
  return Math.floor((long.find((one) => one >= usual / 2) ?? usual) * SOFT * MARGIN / 20) * 20;
}

/** The set in a few lines for its writer: how large the products are, and what the photos are like. Only of those that have a place in it. */
export function setInWords(all: readonly PhotoFacts[]): string {
  const known = all.filter(isKnown);
  if (!known.length) return '';
  const range = (of: (one: Known) => number): string => { const some = known.map(of).sort((a, b) => a - b), [least, middle, most] = [some[0]!, some[some.length >> 1]!, some.at(-1)!]; return least === most ? `${least.toString()}` : `${least.toString()} to ${most.toString()} (the middle one ${middle.toString()})`; };
  const usual = usualOf(known.map(({ facts }) => facts)), shapes = [known.filter(({ product: { height, width } }) => height > width * 1.25).length, known.filter(({ product: { height, width } }) => width > height * 1.25).length];
  return [
    `The products alone are ${range(({ product }) => product.width)} pixels wide and ${range(({ product }) => product.height)} pixels tall.`,
    `${shapes[0]!.toString()} are taller than wide, ${shapes[1]!.toString()} wider than tall, ${(known.length - shapes[0]! - shapes[1]!).toString()} about square.`,
    `The photos are ${range(({ width }) => width)} wide and ${range(({ height }) => height)} tall; the usual ground is #${usual.ground.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}.`,
    `Give \`fit\` a width and a height of at most ${largestPlace(all).toString()}, or the smallest get soft; choose the size of the picture to go with that.`,
  ].join(' ');
}
