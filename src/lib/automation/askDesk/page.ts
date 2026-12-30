import { needsOf, writerPage } from '@/lib/automation/program/writerPage';

/** The page at the desk: how to work there, and the commands of the kit as they are for every program, told for pictures that are looked at with a ruler. */
const PLACES = /seen\((?:photo|scene), (\[(?:[^()]*?)\])\)/gu;
/** Lines of the kit's pages that hold only for one program that does all. */
const ONLY_ALONE = [/^`seen\(photo, \[left.*$/mu, /^`answer\(\{say.*$/mu, /^`rename\(name.*$/mu, /^`console\.log.*$/mu, /^`doubles\(.*$|^`await doubles\(.*$/mu];

const NO_IMAGES = 'There is no image model here, so `imagine` is not there. Where the text below names it, do that by hand: `clear`, the ground carried on from beside it, or the thing cut out and laid on a new ground.';

/** Masks and cuts are explained there, and the desk's own page counts on them. */
const ALWAYS = 'Cut and place';
/** `canPaint`: whether there is an image model, and somebody who may say yes to its price. */
export function deskPage(desk: string, page: string, canPaint: boolean, /** Only what these words need of the commands is explained; the others stand in the list. */ task: Parameters<typeof needsOf>[0] | null = null): string {
  const needs = task && needsOf(task);
  let kit = needs ? writerPage(page, new Set([...needs, ALWAYS])) : page;
  for (const line of ONLY_ALONE) kit = kit.replace(line, '');
  kit = kit.replaceAll(PLACES, '$1').replaceAll("`did: 'ask'`", '`ask`').replaceAll('`answer`', '`finish`');
  kit = kit.replace(/ End with `finish`\./u, ' There is no `answer` and no `savePicture`: `keep(name, picture)`, and the tool `finish` ends the work.').replace(/ · `savePicture\(picture, name, \{quality: 90\}\)`[^·\n]*/u, '').replaceAll('savePicture(', 'keep(')
    .replace(/keep\((newGround\(photo, jar, '#f2f2f0'\)), 'jar\.png'\);/u, "keep('result', $1);").replace(/keep\(doc\.draw\(\), 'jar-1200\.png'\);/u, "keep('result', doc.draw());").replace(/keep\(row\(small, \{gap: 20, color: '#ffffff'\}\), 'all\.jpg'\);/u, "keep('all', row(small, {gap: 20, color: '#ffffff'}));")
    .replace(/^answer\(\{.*\n/gmu, '').replaceAll(/(?:, )?as you see (?:it|them) there\b/gu, '').replaceAll('read off the small picture', 'read off the ruler').replace(/\n{3,}/gu, '\n\n');
  return `${desk.trim()}${canPaint ? '' : `\n\n${NO_IMAGES}`}\n\n---\n\n${kit.trim()}\n`;
}
