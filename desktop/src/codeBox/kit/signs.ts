/**
 * Signs that a program did something else than it says, told by our own code from the files it made, for no tokens. A sign is
 * no verdict: its writer is shown it and decides, because a complete set, a hidden price or an emptied file can be wanted.
 */
import type { Doc, Layer } from './kit';

/** How each sign begins: a runner that goes without a look takes one when it finds this at the start of a line. */
export const CAREFUL = 'Careful: ';

export interface Signs {
  /** Copies in which nothing is changed. The person would get these files twice. */
  readonly same: readonly { readonly name: string; readonly from: string }[];
  /** Pictures and Photoshop files made, those copies among them. */
  readonly made: number;
  readonly inFiles: readonly string[];
}

export const isSameBytes = (one: Uint8Array, other: Uint8Array): boolean => one.byteLength === other.byteLength && one.every((byte, at) => byte === other[at]);

const some = (names: readonly string[]): string => `${names.slice(0, 40).join(', ')}${names.length > 40 ? ` and ${(names.length - 40).toString()} more` : ''}`;
const seenIn = (doc: Doc): Layer[] => doc.all().filter(({ height, kind, shown, width }) => shown && width > 0 && height > 0 && kind !== 'group' && kind !== 'adjustment');

/** How far each seen layer hangs over the edge, by its path. */
const overIn = (doc: Doc): Map<string, number> => new Map(seenIn(doc).map(({ bottom, left, path, right, top }) => [path, Math.max(0, -left, -top, right - doc.width, bottom - doc.height)]));

/** Without a file it comes from, only words that run off the page count: nobody knows what was seen before. New words that are switched off, layers that hang over the edge now, and a file that lost most of what was seen in it. */
export function signsInFile(name: string, before: Doc | null, now: Doc): string[] {
  if (!before) {
    const over = seenIn(now).filter(({ bottom, kind, left, right, top }) => kind === 'text' && (left < 0 || top < 0 || right > now.width || bottom > now.height)).map(({ path }) => `“${path}”`);
    return over.length ? [`in ${name} these words run off the page: ${some(over)}.`] : [];
  }
  const old = new Set(before.all().map(({ text }) => text)), unseen = now.all().filter(({ shown, text }) => text !== null && !shown && !old.has(text)).map(({ path }) => `“${path}”`);
  const was = overIn(before), over = [...overIn(now)].filter(([path, by]) => by > (was.get(path) ?? 0) + 2).map(([path, by]) => `“${path}” by ${by.toString()} pixels`);
  const had = seenIn(before).length, has = seenIn(now).length;
  return [
    ...(unseen.length ? [`in ${name} the new words of ${some(unseen)} cannot be seen: the layer or a group around it is hidden. If the person wants it seen, set hidden = false on the layer and on each group around it.`] : []),
    ...(over.length ? [`in ${name} this runs off the page now: ${some(over)}.`] : []),
    ...(had > 1 && has * 2 <= had ? [`of ${had.toString()} layers that were seen, ${name} has ${has.toString()} left. Removing a group removes all that is in it.`] : []),
  ];
}

export function signsInWords({ inFiles, made, same }: Signs): string {
  const copies = same.length ? [`nothing at all is changed in ${some(same.map(({ from, name }) => `${name} (from ${from})`))}. ${made > same.length
    ? 'The person has these files already. Save only what had to change, unless they asked for a complete set or for copies.'
    : 'Either what they asked for did not happen, or it needs no copy: a new name or folder is `rename`.'}`] : [];
  return [...copies, ...inFiles].map((sign) => `${CAREFUL}${sign}`).join('\n');
}
