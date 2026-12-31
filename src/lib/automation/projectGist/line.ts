/** One short program for each group of a project, written once from its middle photo and its hardest one. What differs from photo to photo each photo brings itself, in `own`: nobody is asked for it. */
import { photosSheet } from '@/lib/automation/askSet/sheets';
import type { SetAsk } from '@/lib/automation/askSet/types';
import type { Pixels } from '@/lib/automation/askChain/types';

import type { Seen } from './eye';
import type { PhotoGist } from './facts';
import type { GistGroup } from './groups';

/** What a photo brings to the line of its group, in its own pixels. */
export interface Own { readonly file: string; readonly width: number; readonly height: number; /** Around the thing and all that touches it: left, top, right, bottom. */ readonly box: readonly [number, number, number, number]; readonly ground: string; readonly light: number }

const ROOM = 0.06;
const hex = (color: readonly number[]): string => `#${color.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
/** Null where code found no thing: that photo needs a look of its own. */
export function ownOf({ facts, ground, height, light, name, width }: PhotoGist): Own | null {
  if (!facts || !ground) return null;
  const { bottom, left, right, top } = facts.box, more = Math.max((right - left) * width, (bottom - top) * height) * ROOM;
  return { file: name, width, height, box: [Math.max(0, Math.round(left * width - more)), Math.max(0, Math.round(top * height - more)), Math.min(width, Math.round(right * width + more)), Math.min(height, Math.round(bottom * height + more))], ground: hex(ground.color), light: Math.round(light) };
}
/** The program as it runs on one photo. */
export const forPhoto = (line: string, own: Own): string => `const own = ${JSON.stringify(own)};\n${line}`;

/** Behind the page of the photo tools. */
export const LINE_PAGE = `

---

# One program for a group of photos

These photos need the same work. You write ONE program, and it runs on each of them by itself; nobody writes one for a single photo, and nobody looks before all are made. So it is short, uses the calls above, and leaves out what only might be needed.
- Each photo brings what is its own in \`own\`, which is there before your first line: \`own.file\` (give it to \`readPicture\`), \`own.width\`, \`own.height\`, \`own.box\` (in real pixels, around the thing with some room, given to \`cutOut\` as it is, without \`seen\`), \`own.ground\` (the color of its ground), \`own.light\` (0 to 255). Never write a place, a box or a file name of your own: they would be true of one photo only. \`seen\` is not there.
- The words for \`cutOut\` fit EVERY photo of the group ("the ring", "the clay figure"), and say what does not belong to the thing where something touches it ("the stone without the clear plastic stand under it").
- Save one picture for each photo: \`savePicture(…, own.file.replace(/\\.\\w+$/, '.png'))\`. End with \`answer({say: '…', value: {sure: true or false, why: '…'}})\`; \`sure\` is false when \`cutOut\` said a \`sure\` under 0.7 or named something \`wrong\`.
- A thing keeps the size and the place it has in its photo, unless the wish names another.
- What must come out alike on all photos of the project is given with its values: use exactly these, other groups do the same.
Answer with the program alone, in one \`\`\`js block.`;

/** `photos`: small copies of the group's photos; `large`: the middle and the hardest, 640 pixels. `faults`: what was wrong with what the line before it made. */
export function askLine(wish: string, seen: Pick<Seen, 'project' | 'same' | 'stay'>, group: Seen['groups'][number], trial: Pick<GistGroup, 'middle' | 'hardest' | 'hard'>, photos: ReadonlyMap<string, Pixels>, large: ReadonlyMap<string, Pixels>, owns: ReadonlyMap<string, Own>, page: string, before: { readonly line: string; readonly faults: string; readonly results: readonly Pixels[] } | null = null): SetAsk {
  const two = [...new Set([trial.middle, trial.hardest])], say = (name: string): string => { const { file: _, ...own } = owns.get(name)!; return JSON.stringify(own); };
  return {
    for: 'program', page: page + LINE_PAGE,
    pictures: [photosSheet(group.photos.flatMap((name) => photos.get(name) ?? [])), ...two.map((name) => large.get(name)!), ...before?.results ?? []],
    words: [
      `The wish for the whole project: “${wish}”`, `The project: ${seen.project}`, `Alike on all of it: ${seen.same || 'as the wish says'}`, `Stays: ${seen.stay}`,
      `Your group, ${group.photos.length.toString()} photos: ${group.name}. ${group.work}`, 'First picture: all of the group, small.',
      ...two.map((name, n) => `Picture ${(n + 2).toString()}: ${n === 0 ? 'its middle photo' : `its hardest one${trial.hard ? ` (${trial.hard})` : ''}`}. Its \`own\`: ${say(name)}`),
      ...(before ? [`Then what this program made of them:\n\`\`\`js\n${before.line}\n\`\`\`\nWrong with it: ${before.faults}\nWrite it again, mended at the cause.`] : []),
    ].join('\n'),
  };
}
/** The program out of an answer; null when there is none, or when it names a photo or a place of its own. */
export function lineIn(text: string): string | null {
  const line = (/```(?:js|javascript)?\n([\s\S]*?)```/u.exec(text)?.[1] ?? '').trim();
  return line && !/\bseen\(|readPicture\(\s*['"`]/u.test(line) ? line : null;
}

/** Middle and hardest of a group as the eye left it: of the photos that are in it. */
export function trialOf(group: Seen['groups'][number], grouped: readonly GistGroup[], hardnessOf: (name: string) => number): Pick<GistGroup, 'middle' | 'hardest' | 'hard'> {
  const inIt = new Set(group.photos), from = grouped.map((one) => ({ one, count: one.names.filter((name) => inIt.has(name)).length })).reduce((best, now) => (now.count > best.count ? now : best)).one;
  const sorted = [...group.photos].sort((a, b) => hardnessOf(a) - hardnessOf(b)), hardest = inIt.has(from.hardest) ? from.hardest : sorted.at(-1)!, usual = inIt.has(from.middle) ? from.middle : sorted[(sorted.length - 1) >> 1]!;
  return { middle: usual, hardest: usual === hardest ? [...sorted].reverse().find((name) => name !== usual) ?? usual : hardest, hard: inIt.has(from.hardest) ? from.hard : '' };
}
