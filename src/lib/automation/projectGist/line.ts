/** One short program for each group of a project, written once from its middle photo and its hardest one. It is in the lines of the kit's front (programBox/kit/lineFront.ts). What differs from photo to photo each photo brings itself, in `own`: nobody is asked for it. */
import { photosSheet } from '@/lib/automation/askSet/sheets';
import type { SetAsk } from '@/lib/automation/askSet/types';
import type { Pixels } from '@/lib/automation/askChain/types';
import type { Front } from '@/lib/automation/programBox/programBox';
import { toSeen, type CountedAs } from '@/lib/automation/programBox/seenUnit';

import type { Seen } from './eye';
import type { PhotoGist } from './facts';
import type { GistGroup } from './groups';

/** What a photo brings to the line of its group. */
export interface Own { readonly file: string; readonly width: number; readonly height: number; /** Around the thing and all that touches it: left, top, right, bottom, in the unit of the front that the line is written in, as every place in it. All of the photo where code found no thing. */ readonly box: readonly [number, number, number, number]; /** The same around its largest part alone, where several things stand apart from each other. */ readonly main: readonly [number, number, number, number]; readonly ground: string | null; readonly light: number }

const ROOM = 0.06;
const hex = (color: readonly number[]): string => `#${color.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
const ALL = { left: 0, top: 0, right: 1, bottom: 1 };
export function ownOf({ facts, ground, height, light, name, thing, width }: PhotoGist, front: CountedAs = 3): Own {
  const around = ({ bottom, left, right, top }: typeof ALL): Own['box'] => { const more = Math.max((right - left) * width, (bottom - top) * height) * ROOM, [l, t, r, b] = toSeen([Math.max(0, left * width - more), Math.max(0, top * height - more), Math.min(width, right * width + more), Math.min(height, bottom * height + more)], { width, height }, front) as [number, number, number, number]; return [Math.floor(l), Math.floor(t), Math.ceil(r), Math.ceil(b)]; }, box = around(facts?.box ?? ALL);
  return { file: name, width, height, box, main: facts && thing && thing.pieces > 1 ? around(thing.main) : box, ground: ground && hex(ground.color), light: Math.round(light) };
}
/** The program as it runs on one photo. */
export const forPhoto = (line: string, own: Own): string => `const own = ${JSON.stringify(own)};\n${line}`;

/** Behind the guide for lines (program/chainPage.ts). */
export const LINE_PAGE = `

---

# One line for a group of photos

These photos need the same work. You write ONE program, one line where that does it, and it runs on each of them by itself: \`photo\` is each time another one of them. Nobody writes one for a single photo, and nobody looks before all are made. Leave out what only might be needed.
- Nothing is numbered here, so there is no \`found\`. What is its own, each photo brings in \`own\`, which is there already: \`own.box\` around the thing and all that touches it, with some room, to be given as it is: \`photo.find('the ring', own.box)\`; \`own.width\` and \`own.height\` in real pixels; \`own.ground\`, the color of its ground; \`own.light\`, 0 to 255. Never a place, an outline or a file name of your own: it would be true of one photo only.
- The words for \`find\` fit EVERY photo of the group ("the ring", "the clay figure"), and say what does not belong to the thing where something touches it ("the stone without the clear plastic stand under it").
- A thing keeps the size and the place it has in its photo, unless the wish names another.
- What must come out alike on all photos of the project is given with its values: use exactly these, other groups do the same. A badge gets them all, \`{as: 'badge', color: '#7a3b22', at: 'top right', shape: 'round', small: true}\`, words their \`color\` and \`at\`: else each photo chooses its own; \`small\` keeps a badge at one size.
- Where words are laid on, \`keep\` is the thing itself, \`photo.find('the mug', own.box)\`, and not the box: a box takes the free corners along.
- No \`save\` and no \`say\`: each result is saved by itself under the name of its photo.
Answer with the program alone, in one \`\`\`js block.`;

/** Under front 4 a place has one unit, wherever it is written. */
export const linePage = (front: Front): string => (front === 4 ? LINE_PAGE.replace('with some room, to be given as it is', 'with some room, counted as every place on a line is, to be given as it is') : LINE_PAGE);

/** `photos`: small copies of the group's photos; `large`: the middle and the hardest, as large as a writer of `front` is shown a photo. `faults`: what was wrong with what the line before it made. */
export function askLine(wish: string, seen: Pick<Seen, 'project' | 'same' | 'stay'>, group: Seen['groups'][number], trial: Pick<GistGroup, 'middle' | 'hardest' | 'hard'>, photos: ReadonlyMap<string, Pixels>, large: ReadonlyMap<string, Pixels>, owns: ReadonlyMap<string, Own>, page: string, before: { readonly line: string; readonly faults: string; readonly results: readonly Pixels[] } | null = null, /** The one that `page` is written for. */ front: Front = 3): SetAsk {
  const apart = group.photos.filter((name) => { const own = owns.get(name); return own && own.main.some((v, n) => v !== own.box[n]); }), two = [...new Set([trial.middle, trial.hardest])], say = (name: string): string => { const { file: _, main, ...own } = owns.get(name)!; return JSON.stringify(apart.length ? { ...own, main } : own); };
  return {
    for: 'program', page: page + linePage(front),
    pictures: [photosSheet(group.photos.flatMap((name) => photos.get(name) ?? [])), ...two.map((name) => large.get(name)!), ...before?.results ?? []],
    words: [
      `The wish for the whole project: “${wish}”`, `The project: ${seen.project}`, `Alike on all of it: ${seen.same || 'as the wish says'}`, `Stays: ${seen.stay}`,
      `Your group, ${group.photos.length.toString()} photos: ${group.name}. ${group.work}`, 'First picture: all of the group, small.',
      ...(apart.length ? [`On ${apart.length === group.photos.length ? 'these photos' : `${apart.length.toString()} of these photos`} several things stand apart from each other. \`own.box\` holds them ALL, and what is found in it takes all of them along, whatever the words say. \`own.main\` holds the largest one alone. Give \`own.main\` where the work is on that one and the others stay as they are (a mug, and the spoon beside it stays), and \`own.box\` where it is on all of them (a pair of earrings).`] : []),
      ...two.map((name, n) => `Picture ${(n + 2).toString()}: ${n === 0 ? 'its middle photo' : `its hardest one${trial.hard ? ` (${trial.hard})` : ''}`}. Its \`own\`: ${say(name)}`),
      ...(before ? [`Then what this program made of them:\n\`\`\`js\n${before.line}\n\`\`\`\nWrong with it: ${before.faults}\nWrite it again, mended at the cause.`] : []),
    ].join('\n'),
  };
}
const NUMBER = String.raw`\s*-?\d+(?:\.\d+)?\s*`, POINT = String.raw`\s*\[${NUMBER},${NUMBER}\]\s*`;
/** A box, an outline or a circle that somebody typed. Two numbers are a size, and what stays within 1 is a share or a curve. */
const TYPED = new RegExp(String.raw`\[${NUMBER}(?:,${NUMBER}){3}\]|\[${POINT}(?:,${POINT}){2,}\]|\{\s*c[xy]\s*:[^{}]*\}`, 'gu');
const namesAPlace = (line: string): boolean => (line.match(TYPED) ?? []).some((one) => (one.match(/\d+(?:\.\d+)?/gu) ?? []).some((value) => Number(value) > 1));
/** The program out of an answer; null when there is none, or when it names a photo or a number of its own, and under front 4 also a place that was typed: it would be true of one photo only. */
export function lineIn(text: string, front: Front = 3): string | null {
  const line = (/```(?:js|javascript)?\n([\s\S]*?)```/u.exec(text)?.[1] ?? '').trim();
  return line && !/\bseen\(|\bfound\b|(?:readPicture|open)\(\s*['"`]/u.test(line) && !(front === 4 && namesAPlace(line)) ? line : null;
}

/** Middle and hardest of a group as the eye left it: of the photos that are in it. */
export function trialOf(group: Seen['groups'][number], grouped: readonly GistGroup[], hardnessOf: (name: string) => number): Pick<GistGroup, 'middle' | 'hardest' | 'hard'> {
  const inIt = new Set(group.photos), from = grouped.map((one) => ({ one, count: one.names.filter((name) => inIt.has(name)).length })).reduce((best, now) => (now.count > best.count ? now : best)).one;
  const sorted = [...group.photos].sort((a, b) => hardnessOf(a) - hardnessOf(b)), hardest = inIt.has(from.hardest) ? from.hardest : sorted.at(-1)!, usual = inIt.has(from.middle) ? from.middle : sorted[(sorted.length - 1) >> 1]!;
  return { middle: usual, hardest: usual === hardest ? [...sorted].reverse().find((name) => name !== usual) ?? usual : hardest, hard: inIt.has(from.hardest) ? from.hard : '' };
}
