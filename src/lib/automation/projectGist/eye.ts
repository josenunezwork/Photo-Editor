/** One look over a whole project: a sheet of small photos, group by group, and what code knows already in words. The answer is short; code sorts and measures, the eye says what things are, what must stay and what comes again. */
import type { SetAsk } from '@/lib/automation/askSet/types';
import type { Box, Pixels } from '@/lib/automation/askChain/types';
import { photosSheet } from '@/lib/automation/askSet/sheets';
import { isRecord } from '@/lib/guards';

import type { Grouped, Matter } from './groups';

/** On one sheet; of a larger project a spread of each group and all that is odd. */
export const MOST_SEEN = 30;
export interface Again { readonly what: string; readonly photos: readonly string[]; /** Where it is seen best, in shares of that photo: cut out there it is shown once, large. */ readonly best: string; readonly box: Box | null }
export interface Seen {
  readonly project: string;
  readonly stay: string;
  /** What must come out alike on every photo, with its values: each group is worked on by itself. */
  readonly same: string;
  readonly groups: readonly { readonly name: string; readonly photos: readonly string[]; /** What the wish means for these. */ readonly work: string }[];
  readonly again: readonly Again[];
  readonly odd: readonly { readonly name: string; readonly why: string }[];
  readonly matters: readonly Matter[];
}

export const EYE_PAGE = `You see all photos of one project small, on one sheet, each with its number. Code has sorted them by ground, light and size already and says so in words. You look once, so that whoever works on them understands the whole and does not have to open every photo.
Say only what the sheet shows. Small pictures hide fine things: where you cannot tell, write "?" and do not guess.
- groups: photos that need the SAME work for this wish. Start from the groups of the code; join two where the work is the same, take a photo out where its work is another one (a hand holds it, a stand carries it, other things lie around it). Another color, pattern or make of the thing is no other work. Every photo is in exactly one group. A group of which the wish asks nothing has an empty "work", and its photos stay as they are.
- again: what comes again on several photos and is not the thing that is sold: a stand, a hand, a label, a logo, a prop, a stain, a watermark. Say on which photos, on which it is seen best, and its box there in percent of that photo: left, top, right, bottom.
- odd: photos that do not belong to the others or need a person's word: a screenshot, a double, a cut-off thing, another shop's picture. Few or none is a good answer.
- same: only what the wish itself wants alike on ALL photos, with one exact value that every group will use: "warm beige" becomes one #rrggbb, a shadow one kind of shadow. What is laid on the photos (a badge, a price, words) looks the same on all of them: name its one color as #rrggbb that shows on every one of these photos and goes with the shop, and its one corner, where most photos are free. What the wish does not name stays as each photo has it: no size, no place and no frame, unless the wish names one. What code measured is no wish.
- matters: which of ground, light, color, size, writing this wish turns on.
Answer with one JSON object alone, in few words:
{"project": "in at most 20 words what is sold here and how it was photographed", "stay": "in at most 20 words what must stay as it is on every photo", "same": "in at most 25 words, with values", "groups": [{"name": "2 to 4 words", "photos": [1, 2], "work": "in at most 15 words what is to be done on these"}], "again": [{"what": "2 to 5 words", "photos": [3, 4], "best": 3, "box": [10, 20, 60, 90]}], "odd": [{"n": 5, "why": "in at most 8 words"}], "matters": ["ground"]}`;

/** Which photos are shown, in the order of the groups: all of a small project, else a spread of each group with its middle and its hardest. */
export function shownOf({ groups, odd }: Grouped, most = MOST_SEEN): string[] {
  const all = groups.flatMap(({ names }) => names);
  if (all.length <= most) return all;
  const must = new Set([...groups.flatMap(({ hardest, middle }) => [middle, hardest]), ...odd.map(({ name }) => name)].slice(0, most)), room = most - must.size;
  for (const { names } of groups) { const free = names.filter((name) => !must.has(name)), take = Math.floor(room * names.length / all.length); for (let n = 0; n < take && free.length; n += 1) must.add(free[Math.floor(n * free.length / take)]!); }
  return all.filter((name) => must.has(name));
}

/** `smallOf`: a small copy of each photo that is shown. Numbers are those of the whole project. */
export function askEye(wish: string, names: readonly string[], grouped: Grouped, smallOf: ReadonlyMap<string, Pixels>, /** Groups that this project has a line for already. */ kept: readonly { readonly name: string; readonly work: string }[] = []): SetAsk {
  const shown = shownOf(grouped).filter((name) => smallOf.has(name)), number = new Map(names.map((name, n) => [name, n + 1])), list = (some: readonly string[]): string => some.map((name) => number.get(name)!.toString()).join(', ');
  const words = [
    `The wish: “${wish}”`,
    `${names.length.toString()} photos${shown.length < names.length ? `, of which the sheet shows ${shown.length.toString()}; the others are like their group` : ''}. The sheet goes group by group.`,
    ...grouped.groups.map(({ hard, hardest, letter, names: own, words: what }) => `${letter}: ${list(own)}. ${what}.${hard ? ` Hardest: ${number.get(hardest)!.toString()} (${hard}).` : ''}`),
    ...(grouped.odd.length ? [`Odd by measure: ${grouped.odd.map(({ name, why }) => `${number.get(name)!.toString()} ${why}`).join('; ')}.`] : []),
    ...(kept.length ? [`This project was worked on before and has a finished line for each of these: ${kept.map(({ name, work }) => `“${name}” (${work})`).join('; ')}. A photo of the same kind of thing that needs the same work goes into a group with exactly that name; any other thing or work gets a group with a new name.`] : []),
  ].join('\n');
  return { for: 'sort', page: EYE_PAGE, words, pictures: [photosSheet(shown.map((name) => smallOf.get(name)!), shown.map((name) => number.get(name)!))] };
}

const MATTERS: ReadonlySet<string> = new Set(['ground', 'light', 'color', 'size', 'writing']);
/** What it said. A photo it did not name stays with the group that code put it in; null when nothing of it can be read. */
export function seenBy(text: string, names: readonly string[], grouped: Grouped): Seen | null {
  let said: unknown;
  try { said = JSON.parse(text.slice(Math.max(0, text.indexOf('{')), text.lastIndexOf('}') + 1)); } catch { return null; }
  if (!isRecord(said) || !Array.isArray(said.groups)) return null;
  const words = (value: unknown): string => (typeof value === 'string' ? value.trim() : ''), nameOf = (n: unknown): string[] => { const one = names[Number(n) - 1]; return one === undefined ? [] : [one]; }, namesIn = (value: unknown): string[] => (Array.isArray(value) ? [...new Set(value.flatMap(nameOf))] : []), all = (value: unknown): Readonly<Record<string, unknown>>[] => (Array.isArray(value) ? value.filter(isRecord) : []);
  const taken = new Set<string>(), groups = all(said.groups).map((one) => ({ name: words(one.name) || 'photos', work: words(one.work), photos: namesIn(one.photos).filter((name) => !taken.has(name) && taken.add(name)) })).filter(({ photos }) => photos.length);
  if (!groups.length) return null;
  for (const { names: own } of grouped.groups) for (const name of own) if (!taken.has(name)) {
    // Not shown, or passed over: it goes with those of its group that were spoken of, else with the largest.
    const beside = groups.map((group) => ({ group, count: group.photos.filter((other) => own.includes(other)).length })).reduce((best, now) => (now.count > best.count ? now : best));
    beside.group.photos.push(name); taken.add(name);
  }
  const boxOf = (value: unknown): Box | null => { if (!Array.isArray(value) || value.length !== 4) return null; const [left, top, right, bottom] = value.map((v) => Math.max(0, Math.min(1, Number(v) / 100))) as [number, number, number, number]; return right > left && bottom > top ? { left, top, right, bottom } : null; };
  return {
    project: words(said.project), stay: words(said.stay), same: words(said.same), groups,
    again: all(said.again).flatMap((one) => { const photos = namesIn(one.photos), [best = photos[0]] = nameOf(one.best); return best !== undefined && words(one.what) ? [{ what: words(one.what), photos, best, box: boxOf(one.box) }] : []; }),
    odd: all(said.odd).flatMap((one) => nameOf(one.n).map((name) => ({ name, why: words(one.why) }))),
    matters: (Array.isArray(said.matters) ? said.matters : []).filter((one): one is Matter => typeof one === 'string' && MATTERS.has(one)),
  };
}
