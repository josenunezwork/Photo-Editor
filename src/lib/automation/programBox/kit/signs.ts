/**
 * Signs that a program did something else than it says, told by our own code from the files it made, for no tokens. A sign is
 * no verdict: its writer is shown it and decides, because a complete set, a hidden price or an emptied file can be wanted.
 */
import { countNoun } from '@/lib/shell/copyFormat';
import { oneLine } from '@/lib/automation/programBox/fileNames';
import { CAREFUL } from '@/lib/automation/programBox/seenWords';
import type { Doc, Layer } from './kit';

export interface Signs {
  /** Copies in which nothing is changed. The person would get these files twice. */
  readonly same: readonly { readonly name: string; readonly from: string }[];
  /** Pictures and Photoshop files made, those copies among them. */
  readonly made: number;
  readonly inFiles: readonly string[];
}

const some = (names: readonly string[]): string => `${names.slice(0, 40).join(', ')}${names.length > 40 ? ` and ${(names.length - 40).toString()} more` : ''}`;
const seenIn = (doc: Doc): Layer[] => doc.all().filter(({ height, kind, shown, width }) => shown && width > 0 && height > 0 && kind !== 'group' && kind !== 'adjustment');

/** How far each seen layer hangs over the edge, by its path. */
const overIn = (doc: Doc): Map<string, number> => new Map(seenIn(doc).map(({ bottom, left, path, right, top }) => [path, Math.max(0, -left, -top, right - doc.width, bottom - doc.height)]));

/** How wide a letter is, roughly, beside the others of its font. */
const wide = (line: string): number => [...line].reduce((sum, letter) => sum + (/[ijl.,:;'’|!]/u.test(letter) ? 0.27 : /[frtI\s()-]/u.test(letter) ? 0.34 : /[mwMW@]/u.test(letter) ? 0.86 : /\p{Lu}/u.test(letter) ? 0.69 : 0.55), 0);
const widest = (words: string): number => Math.max(...words.split(/[\r\n]+/u).map(wide), 0.1);
/** Longer words whose picture is still the old one: how wide they will be is reckoned from the old words. In a box they go on in the next line. */
function tooLong(before: Doc, now: Doc): string[] {
  const old = new Map(before.all().map((layer) => [layer.path, layer]));
  return seenIn(now).flatMap((layer) => {
    const was = old.get(layer.path), { height, left, path, right, text, width } = layer;
    if (text === null || !was?.text || was.text === text || width !== was.width || height !== was.height || was.right > now.width || layer.isBoxOfWords) return [];
    const more = width * (widest(text) / widest(was.text) - 1), isMiddle = Math.abs(left + right - now.width) < now.width * 0.04, over = isMiddle ? more / 2 - left : right + more - now.width;
    return over > now.width * 0.02 ? [`“${path}”`] : [];
  });
}

/** Things that lay apart, or words that are new, and now lie on each other. What fills most of the page is its ground, and what is clipped to a layer lies on it on purpose. */
function onEachOther(before: Doc, now: Doc): string[] {
  const things = (doc: Doc): Layer[] => seenIn(doc).filter(({ clipping, height, width }) => !clipping && width * height < doc.width * doc.height * 0.5), old = new Map(things(before).map((layer) => [layer.path, layer])), all = things(now), found: string[] = [];
  if (all.length > 300) return [];
  const shared = (a: Layer, b: Layer): number => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)) / Math.min(a.width * a.height, b.width * b.height);
  for (const [index, one] of all.entries()) for (const other of all.slice(index + 1)) {
    const was = old.get(one.path), wasOther = old.get(other.path), areWords = one.kind === 'text' && other.kind === 'text';
    if (shared(one, other) > 0.2 && (was && wasOther ? shared(was, wasOther) < 0.02 : areWords)) found.push(`“${one.path}” and “${other.path}”`);
  }
  return found;
}

/** Without a file it comes from, only words that run off the page count: nobody knows what was seen before. New words that are switched off, layers that hang over the edge now, and a file that lost most of what was seen in it. */
export function signsInFile(name: string, before: Doc | null, now: Doc): string[] {
  if (!before) {
    const over = seenIn(now).filter(({ bottom, kind, left, right, top }) => kind === 'text' && (left < 0 || top < 0 || right > now.width || bottom > now.height)).map(({ path }) => `“${path}”`);
    return over.length ? [`in ${name} these words run off the page: ${some(over)}.`] : [];
  }
  const old = new Set(before.all().map(({ text }) => text)), unseen = now.all().filter(({ shown, text }) => text !== null && !shown && !old.has(text)).map(({ path }) => `“${path}”`);
  const was = overIn(before), over = [...overIn(now)].filter(([path, by]) => by > (was.get(path) ?? 0) + 2).map(([path, by]) => `“${path}” by ${by.toString()} pixels`);
  const long = tooLong(before, now), covered = onEachOther(before, now);
  const had = seenIn(before).length, has = seenIn(now).length;
  return [
    ...(unseen.length ? [`in ${name} the new words of ${some(unseen)} cannot be seen: the layer or a group around it is hidden. If the person wants it seen, set hidden = false on the layer and on each group around it.`] : []),
    ...(over.length ? [`in ${name} this runs off the page now: ${some(over)}.`] : []),
    ...(long.length ? [`in ${name} the new words of ${some(long)} are too long for their place and run off the page once they are drawn. Make them smaller, or break the line.`] : []),
    ...(covered.length ? [`in ${name} these lie on each other now and did not before: ${some(covered)}. Things that change places take everything of theirs along, and words stand in one layer.`] : []),
    ...(had > 1 && has * 2 <= had ? [`of ${countNoun(had, 'layer')} that were seen, ${name} has ${has.toString()} left. Removing a group removes all that is in it.`] : []),
  ];
}

export function signsInWords({ inFiles, made, same }: Signs): string {
  const copies = same.length ? [`nothing at all is changed in ${some(same.map(({ from, name }) => `${name} (from ${from})`))}. ${made > same.length
    ? 'The person has these files already. Save only what had to change, unless they asked for a complete set or for copies.'
    : 'Either what they asked for did not happen, or it needs no copy: a new name or folder is `rename`.'}`] : [];
  return [...copies, ...inFiles].map((sign) => `${CAREFUL}${oneLine(sign)}`).join('\n');
}
