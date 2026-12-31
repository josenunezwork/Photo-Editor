import { deskGuide4 } from '@/lib/automation/program/chainPage4';
import { partsFor } from '@/lib/automation/program/chainPage';
import { needsOf, writerPage } from '@/lib/automation/program/writerPage';
import type { Front } from '@/lib/automation/programBox/programBox';

/** The page at the desk: how to work there, and the commands of the kit as they are for every program, told for pictures that are looked at with a ruler. */
const PLACES = /seen\((?:photo|scene), (\[(?:[^()]*?)\]|points|…)\)/gu;
/** Lines of the kit's pages that hold only for one program that does all. */
const ONLY_ALONE = [/^`seen\(photo, \[left.*$/mu, /^`answer\(\{say.*$/mu, /^`rename\(name.*$/mu, /^`console\.log.*$/mu, /^`doubles\(.*$|^`await doubles\(.*$/mu, /^`await variants\(.*$/mu, /^`layers\(.*$/mu];
/** The same in the lists of commands. */
const LISTED_ALONE = /`(?:await variants|await doubles|rename|layers)\([^`]*\)` ?/gu;
/** Whether one must be generated is no question where none can be, and how is of no use. */
const GENERATES = /^\*\*Must a picture be generated\?\*\*.*\n+/mu, DRAWS = /^`await imagine\(.*\n(?: `keep`: things that .*\n)?/mu;

/** What the commands say to whoever writes one program, as it holds at the desk: there `finish` and `ask` are tools, and places are read off a ruler. */
export const saidAtDesk = (words: string): string => words.replaceAll(PLACES, '$1')
  .replaceAll(/`answer\(\{did: 'ask'\}\)`/gu, '`ask`').replaceAll(/\banswer with did: 'ask'/gu, 'use the tool `ask`').replaceAll(/\banswer with did: 'refuse'/gu, 'call `finish` without pictures').replaceAll(/`did: 'ask'`|\bdid: 'ask'/gu, '`ask`').replaceAll('`answer`', '`finish`')
  .replaceAll(/\boff (?:the|a) small picture\b/gu, 'off the ruler').replaceAll('Look at the small picture again', 'Look at that place again, enlarged,');

const NO_IMAGES = 'There is no image model here, so `imagine` is not there. Where the text below names it, do that by hand: `clear`, the ground carried on from beside it, or the thing cut out and laid on a new ground. Where one has to be generated all the same, offer nothing that cannot be had and make nothing up by hand: `finish` without pictures, and say plainly that this needs a generated picture, and of what.';
const NO_IMAGES_4 = NO_IMAGES.replace('`clear`', '`erase`');
/** The part of the kit's page that explains `imagine` goes along only by the words of the wish. */
const IMAGES = 'To generate is `await imagine(photo, words, {keep, see, at})`, and only when you found that it must be: `at` for one place, `keep` for the goods, which stay to the pixel. The owner sees the price and is asked first; after a no, do what can be done by hand or say what is missing.';

/** Masks and cuts are explained there, and the desk's own page counts on them. */
const ALWAYS = 'Cut and place';
/** `canPaint`: whether there is an image model, and somebody who may say yes to its price. */
export function deskPage(desk: string, page: string, canPaint: boolean, /** Only what these words need of the commands is explained; the others stand in the list. */ task: Parameters<typeof needsOf>[0] | null = null, /** Whose words `desk` is written in: under 4 the guide for lines stands behind it, in place of the commands. */ front: Front = 3): string {
  if (front === 4) {
    // No layered file is written there.
    const more = task ? partsFor(page, { about: task.about.replaceAll(/\.ps[db]\b/giu, '') }, 4) : '';
    return `${(canPaint ? desk : desk.replace(GENERATES, '')).trim()}\n\n${canPaint ? IMAGES : NO_IMAGES_4}\n\n---\n\n${[deskGuide4(canPaint), more].filter(Boolean).join('\n\n')}\n`;
  }
  const needs = task && needsOf(task);
  let kit = needs ? writerPage(page, new Set([...needs, ALWAYS])) : page;
  for (const line of ONLY_ALONE) kit = kit.replace(line, '');
  if (!canPaint) kit = kit.replace(DRAWS, '').replace(/ ?`await imagine\([^`]*\)`$/mu, '');
  kit = saidAtDesk(kit.replaceAll(LISTED_ALONE, '')).replaceAll('`savePicture`', '`keep`').replaceAll('one savePicture', 'one `keep`');
  kit = kit.replace(/ End with `finish`\./u, ' There is no `answer` and no `savePicture`: `keep(name, picture)`, and the tool `finish` ends the work.').replace(/ · `savePicture\(picture, name, \{quality: 90\}\)`[^·\n]*/u, '').replaceAll('savePicture(', 'keep(')
    .replace(/keep\((newGround\(photo, jar, '#f2f2f0'\)), 'jar\.png'\);/u, "keep('result', $1);").replace(/keep\(doc\.draw\(\), 'jar-1200\.png'\);/u, "keep('result', doc.draw());").replace(/keep\(row\(small, \{gap: 20, color: '#ffffff'\}\), 'all\.jpg'\);/u, "keep('all', row(small, {gap: 20, color: '#ffffff'}));")
    .replace(/^answer\(\{.*\n/gmu, '').replaceAll(/(?:, )?as you see (?:it|them) there\b/gu, '').replace(/\n{3,}/gu, '\n\n');
  return `${(canPaint ? desk : desk.replace(GENERATES, '')).trim()}\n\n${canPaint ? IMAGES : NO_IMAGES}\n\n---\n\n${kit.trim()}\n`;
}
